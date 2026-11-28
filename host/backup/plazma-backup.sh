#!/bin/sh
# Daily archive of the data directory (plazma.db, session.json) to $DEST/dd-mm-yy.tgz,
# keeps 60 days by the date in the name. Off-site copies come from Timeweb backups.
# plazma.db is archived as a consistent snapshot taken inside the running container
# (data/snapshot.db, restore it as plazma.db); without the container the file is idle.
set -eu

SRC=${1:-/opt/plazma/data}
DEST=${2:-/root/backup}
CONTAINER=${3:-plazma}
KEEP_DAYS=60

install -d -m 700 "$DEST"
name="$DEST/$(date +%d-%m-%y).tgz"
base=$(basename "$SRC")

if docker exec -e NODE_NO_WARNINGS=1 "$CONTAINER" node bin/snapshot.js 2>/dev/null; then
  tar -C "$(dirname "$SRC")" -czf "$name.tmp" \
    --exclude="$base/plazma.db" --exclude="$base/plazma.db-journal" "$base"
  rm -f "$SRC/snapshot.db"
else
  tar -C "$(dirname "$SRC")" -czf "$name.tmp" "$base"
fi
mv -f "$name.tmp" "$name"

cutoff=$(date -d "-$KEEP_DAYS days" +%Y%m%d)
for f in "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].bak "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].tgz; do
  [ -e "$f" ] || continue
  b=$(basename "$f"); b=${b%.*}
  d=20${b#??-??-}$(echo "$b" | cut -c4-5)$(echo "$b" | cut -c1-2)
  [ "$d" -lt "$cutoff" ] && rm -f "$f"
done
exit 0
