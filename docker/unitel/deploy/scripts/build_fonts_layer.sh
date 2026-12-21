#!/bin/sh
# Adds the fonts the Word templates and some charts ask for (Arial, Times New
# Roman, Aptos) to a Superset image. Without them LibreOffice (docx -> pdf)
# and the headless Chrome capture fall back to Liberation Sans / Noto Sans.
# The fonts are Microsoft's and are not in git: bring licensed .ttf files.
#
#   build_fonts_layer.sh FROM_TAG NEW_TAG FONTS_TGZ
#   e.g. build_fonts_layer.sh 6.1.0-u14 6.1.0-u15 msfonts.tgz
# FONTS_TGZ holds a msfonts/ directory of .ttf files.
set -e
FROM=$1; TO=$2; TGZ=$3
D=$(mktemp -d)
tar xzf "$TGZ" -C "$D"
cat > "$D/Dockerfile" <<DF
FROM unitel/superset:$FROM
USER root
COPY msfonts/ /usr/share/fonts/truetype/msfonts/
RUN chmod 644 /usr/share/fonts/truetype/msfonts/* && fc-cache -f >/dev/null
USER superset
DF
docker build -q -t "unitel/superset:$TO" "$D"
rm -rf "$D"
docker run --rm --entrypoint sh "unitel/superset:$TO" -c \
  'for f in Arial "Times New Roman" Aptos; do echo "$f -> $(fc-match "$f")"; done'
