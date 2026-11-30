"""Resumable upload to the server through the `sshsuperset` alias.

Sends the file in chunks appended to the remote file. Before each chunk it
asks the server how many bytes it already has and continues from there, so a
dropped connection only costs the chunk in flight. Retries forever with a
backoff; checks the md5 at the end.

usage: python3 upload_resume.py LOCAL REMOTE [CHUNK_MB]
"""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import time

local, remote = sys.argv[1], sys.argv[2]
chunk = int(sys.argv[3] if len(sys.argv) > 3 else 16) * 1024 * 1024
total = os.path.getsize(local)
# One authenticated connection reused by every command (ControlMaster): the
# server authenticates through SSSD, which now and then rejects a good
# password, and each rejection may count toward a directory lockout.
CONTROL = os.path.expanduser("~/.ssh/cm-upload-%r@%h-%p")
SSH_OPTS = (
    "-o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "
    f"-o ControlMaster=auto -o ControlPath={CONTROL} -o ControlPersist=15m"
)
MAX_AUTH_FAILURES = 3
auth_failures = 0


def ssh(command: str, data: bytes | None = None, timeout: int = 900) -> str:
    result = subprocess.run(
        ["zsh", "-ic", f"sshsuperset {SSH_OPTS} '{command}'"],
        input=data,
        capture_output=True,
        timeout=timeout,
        check=True,
    )
    return result.stdout.decode().strip()


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def remote_size() -> int:
    out = ssh(f"stat -c %s {remote} 2>/dev/null || echo 0", timeout=60)
    return int(out.splitlines()[-1])


ssh(f"mkdir -p $(dirname {remote}) && touch {remote}", timeout=60)
backoff = 5
start, start_size = time.time(), None
while True:
    try:
        done = remote_size()
        if start_size is None:
            start_size = done
        if done == total:
            break
        if done > total:
            sys.exit(f"remote file is larger than local ({done} > {total})")
        with open(local, "rb") as f:
            f.seek(done)
            data = f.read(chunk)
        ssh(f"cat >> {remote}", data=data)
        sent = done + len(data)
        elapsed = time.time() - start
        rate = (sent - start_size) / elapsed if elapsed else 0
        eta = (total - sent) / rate if rate else 0
        log(
            f"{sent / 1e6:8.1f} / {total / 1e6:.1f} MB "
            f"({100 * sent / total:5.1f}%)  {rate / 1e3:6.0f} KB/s  "
            f"ETA {eta / 60:5.0f} min"
        )
        backoff = 5
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, ValueError) as ex:
        detail = (getattr(ex, "stderr", b"") or b"").decode(errors="replace")
        detail = " ".join(detail.split())[-160:]
        if "Permission denied" in detail:
            # SSSD hiccup or changed password: wait long, give up after a few
            # so a real wrong password cannot lock the account
            auth_failures += 1
            if auth_failures >= MAX_AUTH_FAILURES:
                log(f"AUTH FAILED {auth_failures} times, stopping ({detail})")
                sys.exit("authentication failed")
            log(f"auth rejected ({auth_failures}/{MAX_AUTH_FAILURES}), retry in 600s")
            time.sleep(600)
            continue
        log(f"connection problem ({type(ex).__name__}: {detail}), retry in {backoff}s")
        time.sleep(backoff)
        backoff = min(backoff * 2, 120)

log("upload complete, checking md5")
h = hashlib.md5()
with open(local, "rb") as f:
    for block in iter(lambda: f.read(1024 * 1024), b""):
        h.update(block)
local_md5 = h.hexdigest()
while True:
    try:
        remote_md5 = ssh(f"md5sum {remote}", timeout=300).split()[0]
        break
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        time.sleep(10)
log(f"local  md5 {local_md5}")
log(f"remote md5 {remote_md5}")
sys.exit(0 if local_md5 == remote_md5 else "MD5 MISMATCH")
