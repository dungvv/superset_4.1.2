"""Build /opt/superset_6.1.0/.env on the server from the old stack's files.

Reads /opt/superset/.env and the constants of /opt/superset/superset_custom_auth.py
(read only), generates new passwords for Postgres and Flower, and prints key
names only, never values.
"""
import ast
import os
import secrets
import sys

OLD_ENV = "/opt/superset/.env"
OLD_AUTH = "/opt/superset/superset_custom_auth.py"
NEW_ENV = "/opt/superset_6.1.0/.env"

if os.path.exists(NEW_ENV):
    sys.exit(f"{NEW_ENV} already exists, not overwriting")

old = {}
with open(OLD_ENV) as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        old[key.strip()] = value.strip()

consts = {}
with open(OLD_AUTH) as f:
    for node in ast.parse(f.read()).body:
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
        ):
            try:
                consts[node.targets[0].id] = ast.literal_eval(node.value)
            except ValueError:
                pass

db_password = secrets.token_urlsafe(24)
lines = [
    "# Superset 6.1.0 stack. Generated from /opt/superset/.env and",
    "# superset_custom_auth.py constants. chmod 600, never commit.",
    "POSTGRES_DB=superset",
    "POSTGRES_USER=superset",
    f"POSTGRES_PASSWORD={db_password}",
    "DATABASE_DIALECT=postgresql",
    "DATABASE_HOST=db",
    "DATABASE_PORT=5432",
    "DATABASE_DB=superset",
    "DATABASE_USER=superset",
    f"DATABASE_PASSWORD={db_password}",
    "REDIS_HOST=redis",
    "REDIS_PORT=6379",
    "REDIS_CELERY_DB=0",
    "REDIS_RESULTS_DB=1",
    "SUPERSET_ENV=production",
    "SUPERSET_LOAD_EXAMPLES=no",
    "FLOWER_USER=admin",
    f"FLOWER_PASSWORD={secrets.token_urlsafe(18)}",
]
copied = []
for key in ["SUPERSET_SECRET_KEY", "MAPBOX_API_KEY"] + sorted(
    k for k in old if k.startswith(("SMTP_", "SMS_"))
):
    if key in old:
        lines.append(f"{key}={old[key]}")
        copied.append(key)

ext = []
for const, key in [
    ("BASE_URL", "EXT_BASE_URL"),
    ("CLIENT_ID", "EXT_CLIENT_ID"),
    ("CLIENT_SECRET", "EXT_CLIENT_SECRET"),
    ("USERNAME", "EXT_USERNAME"),
    ("PASSWORD", "EXT_PASSWORD"),
    ("LOGIN_ID", "EXT_LOGIN_ID"),
    ("LOGIN_PASSWORD", "EXT_LOGIN_PASSWORD"),
]:
    value = consts.get(const)
    if isinstance(value, str) and value:
        lines.append(f"{key}={value}")
        ext.append(key)

missing = [k for k in ("SUPERSET_SECRET_KEY", "SMTP_HOST") if k not in copied]
if missing or len(ext) != 7:
    sys.exit(f"missing values: {missing} ext={ext}; .env not written")

old_umask = os.umask(0o077)
with open(NEW_ENV, "w") as f:
    f.write("\n".join(lines) + "\n")
os.umask(old_umask)
os.chmod(NEW_ENV, 0o600)
print("written", NEW_ENV)
print("copied:", " ".join(copied))
print("partner login:", " ".join(ext))
