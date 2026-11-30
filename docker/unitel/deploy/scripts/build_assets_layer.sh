#!/bin/sh
# Offline build on the server: 6.1.0-u1 + the built frontend assets -> 6.1.0-u2
set -e
cd /opt/superset_6.1.0/images
mkdir -p build-u2
tar xzf assets-6.1.0-u2.tgz -C build-u2
cat > build-u2/Dockerfile <<'EOF'
FROM unitel/superset:6.1.0-u1
USER root
COPY --chown=superset:superset assets/ /app/superset/static/assets/
USER superset
EOF
docker build -t unitel/superset:6.1.0-u2 build-u2
echo "== check"
docker run --rm --entrypoint sh unitel/superset:6.1.0-u2 -c \
  'ls /app/superset/static/assets | wc -l; test -f /app/superset/static/assets/manifest.json && echo manifest-ok; ls /app/superset/static/assets/images | grep -c UM_'
docker images unitel/superset --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}}'
