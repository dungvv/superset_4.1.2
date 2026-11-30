"""Read-only sweep: run the saved query of every chart and record the result.

Runs inside a Superset container (works on 4.1.2 and 6.1):
    python chart_sweep.py OUT.jsonl [IDS_FILE] [DONE_GLOB]
Each chart runs in a forked child process that is killed after TIMEOUT
seconds: a signal alarm cannot interrupt a query blocked inside a database
driver (cx_Oracle), which hung the first version. Charts already present in
OUT (or in files matching DONE_GLOB) are skipped, so the sweep can resume.
One JSON line per chart: id, name, viz, db, status, error, secs. Charts
without a saved query_context are recorded as "no_query_context".
"""
import glob
import json
import os
import select
import signal
import sys
import time

from superset.app import create_app

OUT = sys.argv[1]
IDS_FILE = sys.argv[2] if len(sys.argv) > 2 else None
DONE_GLOB = sys.argv[3] if len(sys.argv) > 3 else None
TIMEOUT = 90


def run_chart(chart_id):
    """Runs in the child: returns the record for one chart."""
    from flask import g

    from superset.common.query_context_factory import QueryContextFactory
    from superset.extensions import db, security_manager
    from superset.models.slice import Slice

    g.user = security_manager.find_user(username="admin")
    rec = {"id": chart_id}
    try:
        s = db.session.query(Slice).get(chart_id)
        rec.update(name=s.slice_name, viz=s.viz_type)
        try:
            rec["db"] = s.datasource.database.database_name
        except Exception:  # noqa: BLE001
            rec["db"] = None
        if not s.query_context:
            rec["status"] = "no_query_context"
            return rec
        qc = json.loads(s.query_context)
        ctx = QueryContextFactory().create(
            datasource=qc["datasource"],
            queries=qc["queries"],
            form_data=qc.get("form_data"),
            result_type="full",
            result_format="json",
            force=True,
        )
        payload = ctx.get_payload()
        errors = [
            str(q.get("error"))
            for q in payload.get("queries", [])
            if q.get("error") or str(q.get("status", "")).endswith("FAILED")
        ]
        rec["status"] = "error" if errors else "ok"
        if errors:
            rec["error"] = errors[0][:500]
    except Exception as ex:  # noqa: BLE001
        msg = str(ex).splitlines()[0] if str(ex) else ""
        rec["status"] = "error"
        rec["error"] = f"{type(ex).__name__}: {msg}"[:500]
    return rec


def done_ids():
    files = [OUT] + (glob.glob(DONE_GLOB) if DONE_GLOB else [])
    ids = set()
    for f in files:
        if os.path.exists(f):
            for line in open(f):
                if line.strip():
                    ids.add(json.loads(line)["id"])
    return ids


app = create_app()
with app.app_context():
    from superset.extensions import db
    from superset.models.slice import Slice

    if IDS_FILE:
        ids = [int(x) for x in open(IDS_FILE).read().split()]
    else:
        ids = [r[0] for r in db.session.query(Slice.id).order_by(Slice.id).all()]
    skip = done_ids()
    ids = [i for i in ids if i not in skip]
    db.session.remove()
    db.engine.dispose()
    print(f"{time.strftime('%H:%M:%S')} to run {len(ids)} (skipped {len(skip)})", file=sys.stderr, flush=True)

    with open(OUT, "a") as out:
        for n, chart_id in enumerate(ids, 1):
            started = time.time()
            read_fd, write_fd = os.pipe()
            pid = os.fork()
            if pid == 0:  # child: fresh DB connections, run, report, exit
                os.close(read_fd)
                try:
                    db.engine.dispose()
                    rec = run_chart(chart_id)
                except Exception as ex:  # noqa: BLE001
                    rec = {"id": chart_id, "status": "error", "error": repr(ex)[:500]}
                os.write(write_fd, json.dumps(rec, ensure_ascii=False).encode())
                os.close(write_fd)
                os._exit(0)
            os.close(write_fd)
            chunks, deadline = [], started + TIMEOUT
            while True:
                left = deadline - time.time()
                ready, _, _ = select.select([read_fd], [], [], max(left, 0))
                if not ready:
                    os.kill(pid, signal.SIGKILL)
                    rec = {"id": chart_id, "status": "error", "error": f"timeout after {TIMEOUT}s"}
                    break
                chunk = os.read(read_fd, 65536)
                if not chunk:
                    try:
                        rec = json.loads(b"".join(chunks) or b"null") or {
                            "id": chart_id, "status": "error", "error": "child died"}
                    except ValueError:
                        rec = {"id": chart_id, "status": "error", "error": "bad child output"}
                    break
                chunks.append(chunk)
            os.close(read_fd)
            os.waitpid(pid, 0)
            rec["secs"] = round(time.time() - started, 1)
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            out.flush()
            if n % 25 == 0:
                print(f"{time.strftime('%H:%M:%S')} {n}/{len(ids)}", file=sys.stderr, flush=True)
    print(f"{time.strftime('%H:%M:%S')} DONE {len(ids)}", file=sys.stderr, flush=True)
