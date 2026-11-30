#!/bin/sh
# Offline build on the server: 6.1.0-u7 + scheduled dashboard report code.
# Expects build-u8/report_export.py and build-u8/config.py uploaded first.
set -e
cd /opt/superset_6.1.0/images/build-u8
cat > Dockerfile <<'DF'
FROM unitel/superset:6.1.0-u7
USER root
COPY --chown=superset:superset report_export.py /app/superset/tasks/report_export.py
COPY --chown=superset:superset config.py /app/superset/config.py
RUN python -m compileall -q /app/superset/tasks/report_export.py /app/superset/config.py
USER superset
DF
docker build -q -t unitel/superset:6.1.0-u8 .
docker run --rm --entrypoint sh unitel/superset:6.1.0-u8 -c \
  'grep -c "def send_scheduled_dashboard_report" /app/superset/tasks/report_export.py; grep -c "DASHBOARD_REPORT_SCHEDULES" /app/superset/config.py'
