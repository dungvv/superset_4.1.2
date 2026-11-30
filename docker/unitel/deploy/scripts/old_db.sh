#!/bin/sh
# Run a command in postgres:15 against the OLD metadata DB (read only use).
# Reads DATABASE_* from /opt/superset/.env at run time; stores and prints no
# secret. /opt/superset_6.1.0/backup is mounted on /backup.
# usage: old_db.sh psql -Atc "select 1"
set -e
eval "$(python3 - <<'EOF'
import shlex
names = {
    "DATABASE_HOST": "PGHOST",
    "DATABASE_PORT": "PGPORT",
    "DATABASE_USER": "PGUSER",
    "DATABASE_PASSWORD": "PGPASSWORD",
    "DATABASE_DB": "PGDATABASE",
}
for line in open("/opt/superset/.env"):
    if "=" in line and not line.lstrip().startswith("#"):
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key in names:
            print(f"export {names[key]}={shlex.quote(value)}")
EOF
)"
exec docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE \
  -v /opt/superset_6.1.0/backup:/backup postgres:15 "$@"
