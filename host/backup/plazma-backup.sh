#!/bin/sh
# Ночной бэкап data/ (plazma.db, session.json):
#   1. архив $DEST/dd-mm-yy.tgz на этом сервере, хранится 60 дней по дате в имени;
#   2. снимок restic в S3 в другом регионе (настройки в /etc/plazma/restic.env), хранение 7 дневных,
#      4 недельных и 6 месячных. Удачный снимок пишет время в data/backup-ok, по нему /healthz/backup.
# plazma.db берётся целостным снимком из работающего контейнера (data/snapshot.db, восстанавливать как
# plazma.db); без контейнера файл базы не меняется и копируется как есть.
set -eu

SRC=${1:-/opt/plazma/data}
DEST=${2:-/root/backup}
CONTAINER=${3:-plazma}
ENV_FILE=${RESTIC_ENV:-/etc/plazma/restic.env}
KEEP_DAYS=60

# Отметку пишет uid 1000, а не root: data/ доступна на запись контейнеру, и подложенная там
# символьная ссылка не должна дать root-записи в чужой файл.
mark() {
  setpriv --reuid=1000 --regid=1000 --clear-groups \
    sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > "$1.tmp" && mv -f "$1.tmp" "$1"' mark "$1"
}

install -d -m 700 "$DEST"
name="$DEST/$(date +%d-%m-%y).tgz"
base=$(basename "$SRC")

snapshot=0
if docker exec -e NODE_NO_WARNINGS=1 "$CONTAINER" node bin/snapshot.js 2>/dev/null; then
  snapshot=1
fi
cleanup() { rm -f "$SRC/snapshot.db"; }
trap cleanup EXIT

if [ "$snapshot" = 1 ]; then
  tar -C "$(dirname "$SRC")" -czf "$name.tmp" \
    --exclude="$base/plazma.db" --exclude="$base/plazma.db-journal" "$base"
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

if [ ! -f "$ENV_FILE" ]; then
  echo "нет $ENV_FILE: снимок в S3 пропущен" >&2
  exit 1
fi
set -a
. "$ENV_FILE"
set +a

if [ "$snapshot" = 1 ]; then
  restic backup --quiet --tag nightly --exclude "$SRC/plazma.db" --exclude "$SRC/plazma.db-journal" "$SRC"
else
  restic backup --quiet --tag nightly "$SRC"
fi
restic forget --quiet --tag nightly --prune --keep-daily 7 --keep-weekly 4 --keep-monthly 6

mark "$SRC/backup-ok"
echo "снимок в S3 готов"
