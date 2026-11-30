#!/bin/sh
# Chart sweep in its own one-off containers (not the app container, so app
# restarts no longer kill it). Same image, config and superset_home volume.
# Resumes: skips every chart already recorded in sweep*.jsonl.
cd /opt/superset_6.1.0
for i in $(seq 1 40); do
  pgrep -f "docker compose up" >/dev/null || break
  sleep 10
done
H=/app/superset_home
for part in a b; do
  docker rm -f superset6_sweep_$part >/dev/null 2>&1 || true
  docker compose run -d --no-deps --name superset6_sweep_$part \
    --entrypoint python superset \
    $H/chart_sweep.py $H/sweep3_$part.jsonl $H/ids_$part.txt "$H/sweep*.jsonl"
done
sleep 5
docker ps --filter name=superset6_sweep --format '{{.Names}} {{.Image}} {{.Status}}'
