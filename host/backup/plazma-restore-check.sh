#!/bin/sh
# Проверка восстановления: последний снимок restic из S3 разворачивается во временную папку, база
# проверяется в образе приложения (PRAGMA integrity_check и число строк в главных таблицах).
# Удача пишет время в data/restore-ok, по нему /healthz/backup. Запуск раз в месяц из cron и вручную.
set -eu

SRC=${1:-/opt/plazma/data}
CONTAINER=${2:-plazma}
ENV_FILE=${RESTIC_ENV:-/etc/plazma/restic.env}

# Отметку пишет uid 1000, а не root: data/ доступна на запись контейнеру, и подложенная там
# символьная ссылка не должна дать root-записи в чужой файл.
mark() {
  setpriv --reuid=1000 --regid=1000 --clear-groups \
    sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > "$1.tmp" && mv -f "$1.tmp" "$1"' mark "$1"
}

set -a
. "$ENV_FILE"
set +a

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
chmod 711 "$tmp"
started=$(date +%s)
restic restore latest --tag nightly --target "$tmp" --quiet

dir="$tmp$SRC"
db=snapshot.db
[ -f "$dir/$db" ] || db=plazma.db
if [ ! -f "$dir/$db" ]; then
  echo "в снимке нет ни snapshot.db, ни plazma.db" >&2
  exit 1
fi

image=$(docker inspect -f '{{.Config.Image}}' "$CONTAINER")
result=$(docker run --rm --network none --read-only --user 1000:1000 -v "$dir:/restore:ro" -e DB="/restore/$db" \
  --entrypoint node "$image" -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.env.DB, { readOnly: true });
const ok = db.prepare("PRAGMA integrity_check").get().integrity_check;
const count = (t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
console.log(`${ok} uploads=${count("uploads")} kha_protocols=${count("kha_protocols")} sample_numbers=${count("sample_numbers")}`);
')
seconds=$(( $(date +%s) - started ))
echo "$db: $result, восстановление и проверка за $seconds с"
case "$result" in
  "ok "*) ;;
  *) echo "база из снимка не прошла проверку" >&2; exit 1 ;;
esac

mark "$SRC/restore-ok"
