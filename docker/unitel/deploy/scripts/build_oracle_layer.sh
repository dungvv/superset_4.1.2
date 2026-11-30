#!/bin/sh
# Offline build on the server: 6.1.0-u2 + Oracle Instant Client 21.16 (thick
# mode for cx_Oracle), copied read-only from the running 4.1.2 container.
set -e
cd /opt/superset_6.1.0/images
mkdir -p build-u3
docker cp superset_app:/opt/oracle/instantclient_21_16 build-u3/
docker cp superset_app:/usr/lib/x86_64-linux-gnu/libaio.so.1.0.2 build-u3/
cat > build-u3/Dockerfile <<'EOF'
FROM unitel/superset:6.1.0-u2
USER root
COPY instantclient_21_16/ /opt/oracle/instantclient_21_16/
COPY libaio.so.1.0.2 /usr/lib/x86_64-linux-gnu/libaio.so.1.0.2
RUN ln -sf libaio.so.1.0.2 /usr/lib/x86_64-linux-gnu/libaio.so.1 \
    && echo /opt/oracle/instantclient_21_16 > /etc/ld.so.conf.d/oracle-instantclient.conf \
    && ldconfig
USER superset
EOF
docker build -t unitel/superset:6.1.0-u3 build-u3
echo "== check"
docker run --rm --entrypoint python unitel/superset:6.1.0-u3 -c \
  'import cx_Oracle; print("cx_Oracle", cx_Oracle.version, "client", cx_Oracle.clientversion())'
docker run --rm --entrypoint sh unitel/superset:6.1.0-u3 -c \
  'test -f /app/superset/static/assets/manifest.json && echo assets-ok'
