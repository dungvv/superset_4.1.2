"""Read-only sweep: run the saved query of every chart and record the result.

Runs inside a Superset container (works on 4.1.2 and 6.1):
    python chart_sweep.py OUT.jsonl [IDS_FILE]
Each chart's saved query_context is executed as admin (force, no cache) with a
90 s limit. One JSON line per chart: id, name, viz, db, status, error, secs.
Charts without a saved query_context (never saved in the newer UI) are
recorded as "no_query_context" and not run.
"""
import json
import signal
import sys
import time

from superset.app import create_app

OUT = sys.argv[1]
IDS = None
if len(sys.argv) > 2:
    with open(sys.argv[2]) as f:
        IDS = {int(x) for x in f.read().split()}
TIMEOUT = 90


class ChartTimeout(Exception):
    pass


def on_alarm(signum, frame):
    raise ChartTimeout(f"timeout after {TIMEOUT}s")


signal.signal(signal.SIGALRM, on_alarm)
app = create_app()
with app.app_context():
    from flask import g

    from superset.common.query_context_factory import QueryContextFactory
    from superset.extensions import db, security_manager
    from superset.models.slice import Slice

    g.user = security_manager.find_user(username="admin")
    ids = [row[0] for row in db.session.query(Slice.id).order_by(Slice.id).all()]
    if IDS is not None:
        ids = [i for i in ids if i in IDS]
    done = 0
    with open(OUT, "w") as out:
        for chart_id in ids:
            started = time.time()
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
                else:
                    qc = json.loads(s.query_context)
                    signal.alarm(TIMEOUT)
                    try:
                        ctx = QueryContextFactory().create(
                            datasource=qc["datasource"],
                            queries=qc["queries"],
                            form_data=qc.get("form_data"),
                            result_type="full",
                            result_format="json",
                            force=True,
                        )
                        payload = ctx.get_payload()
                    finally:
                        signal.alarm(0)
                    errors = [
                        str(q.get("error"))
                        for q in payload.get("queries", [])
                        if q.get("error") or str(q.get("status", "")).endswith("FAILED")
                    ]
                    rec["status"] = "error" if errors else "ok"
                    if errors:
                        rec["error"] = errors[0][:500]
            except Exception as ex:  # noqa: BLE001
                rec["status"] = "error"
                rec["error"] = f"{type(ex).__name__}: {str(ex).splitlines()[0] if str(ex) else ''}"[:500]
            finally:
                try:
                    db.session.rollback()
                except Exception:  # noqa: BLE001
                    pass
            rec["secs"] = round(time.time() - started, 1)
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            out.flush()
            done += 1
            if done % 50 == 0:
                print(f"{time.strftime('%H:%M:%S')} {done}/{len(ids)}", file=sys.stderr, flush=True)
    print(f"{time.strftime('%H:%M:%S')} DONE {done}/{len(ids)}", file=sys.stderr, flush=True)
