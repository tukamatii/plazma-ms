#!/bin/sh
# Daily copy of dia.json to $DEST/dd-mm-yy.bak, keeps 60 days by the date in the name.
# Replaces the old /root/server/backup.ps1.
set -eu

SRC=${1:-/opt/plazma/data/dia.json}
DEST=${2:-/root/backup}
KEEP_DAYS=60

install -d -m 700 "$DEST"
name="$DEST/$(date +%d-%m-%y).bak"
cp "$SRC" "$name.tmp"
mv -f "$name.tmp" "$name"

cutoff=$(date -d "-$KEEP_DAYS days" +%Y%m%d)
for f in "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].bak; do
  [ -e "$f" ] || continue
  b=$(basename "$f" .bak)
  d=20${b#??-??-}$(echo "$b" | cut -c4-5)$(echo "$b" | cut -c1-2)
  [ "$d" -lt "$cutoff" ] && rm -f "$f"
done
exit 0
