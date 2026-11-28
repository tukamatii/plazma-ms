#!/bin/sh
# Daily archive of the data directory (dia.json, rep.json, upload.xlsx) to $DEST/dd-mm-yy.tgz,
# keeps 60 days by the date in the name. Off-site copies come from Timeweb backups.
set -eu

SRC=${1:-/opt/plazma/data}
DEST=${2:-/root/backup}
KEEP_DAYS=60

install -d -m 700 "$DEST"
name="$DEST/$(date +%d-%m-%y).tgz"
tar -C "$(dirname "$SRC")" -czf "$name.tmp" "$(basename "$SRC")"
mv -f "$name.tmp" "$name"

cutoff=$(date -d "-$KEEP_DAYS days" +%Y%m%d)
for f in "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].bak "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].tgz; do
  [ -e "$f" ] || continue
  b=$(basename "$f"); b=${b%.*}
  d=20${b#??-??-}$(echo "$b" | cut -c4-5)$(echo "$b" | cut -c1-2)
  [ "$d" -lt "$cutoff" ] && rm -f "$f"
done
exit 0
