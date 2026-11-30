#!/bin/sh
# Start db + redis of the 6.1.0 stack and restore the old metadata dump into
# the NEW Postgres. The old stack and its DB are not touched.
set -e
cd /opt/superset_6.1.0
DUMP=/backup/superset_2026-11-30.dump

echo "== $(date +%T) starting db and redis"
docker compose up -d db redis

echo "== $(date +%T) waiting for db healthy"
for i in $(seq 1 60); do
  status=$(docker inspect -f '{{.State.Health.Status}}' superset6_db 2>/dev/null || echo none)
  [ "$status" = healthy ] && break
  sleep 5
done
echo "db: $status"
[ "$status" = healthy ] || exit 1

existing=$(docker exec superset6_db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from information_schema.tables where table_schema='"'"'public'"'"'"')
if [ "$existing" != "0" ]; then
  echo "new DB already has $existing tables, not restoring again"
  exit 1
fi

echo "== $(date +%T) restoring $DUMP"
docker exec superset6_db sh -c "pg_restore -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --no-owner --no-privileges $DUMP" || echo "pg_restore exit $? (see messages above)"

echo "== $(date +%T) checking"
docker exec superset6_db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "select version_num from alembic_version" -c "select count(*) from dashboards" -c "select count(*) from slices" -c "select count(*) from report_schedule where active" -c "select count(*) from ab_user" -c "select count(*) from information_schema.tables where table_schema='"'"'public'"'"'"'
echo "== $(date +%T) done"
