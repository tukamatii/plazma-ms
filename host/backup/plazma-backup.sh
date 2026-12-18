#!/bin/sh
# Ночной бэкап всей папки data/: база, session.json, kha-texts.json и прочие файлы, что там лежат.
#   1. архив $DEST/dd-mm-yy.tgz на этом сервере, хранится 60 дней по дате в имени;
#   2. снимок restic в S3 в другом регионе (настройки в /etc/plazma/restic.env), хранение 7 дневных,
#      4 недельных и 6 месячных.
# База попадает в бэкап одним из двух способов, в журнал пишется, какой сработал:
#   - контейнер работает: bin/snapshot.js снимает целостную копию data/snapshot.db (восстанавливать её как
#     plazma.db), сам plazma.db в бэкап не идёт. Если снимок не удался, бэкап прерывается с ошибкой: копия
#     файла, в который в этот момент пишут, может оказаться битой;
#   - контейнер остановлен или его нет: файл базы никто не меняет, plazma.db копируется как есть.
# Отметка data/backup-ok (по ней /healthz/backup) ставится, только если удались и архив, и снимок в S3 с
# чисткой старых снимков. Любой сбой даёт код 1 и ошибку в stderr; архив и S3 выполняются независимо.
set -eu

SRC=${1:-/opt/plazma/data}
DEST=${2:-/root/backup}
CONTAINER=${3:-plazma}
ENV_FILE=${RESTIC_ENV:-/etc/plazma/restic.env}
# Общая блокировка с проверками restic check и plazma-restore-check: они не идут одновременно с бэкапом
LOCK=${PLAZMA_BACKUP_LOCK:-/run/lock/plazma-backup.lock}
KEEP_DAYS=60

# Причина сбоя по коду выхода: 124 — сработал timeout
why() {
  if [ "$1" = 124 ]; then echo "таймаут"; else echo "код $1"; fi
}

# Отметку пишет uid 1000, а не root: data/ доступна на запись контейнеру, и подложенная там
# символьная ссылка не должна дать root-записи в чужой файл. env -i: ключи S3 и пароль restic из
# restic.env не должны попасть в окружение процесса под uid 1000.
mark() {
  # shellcheck disable=SC2016 # $1 раскрывает внутренний sh
  env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin "$(command -v setpriv)" --reuid=1000 --regid=1000 --clear-groups \
    sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > "$1.tmp" && mv -f "$1.tmp" "$1"' mark "$1" 9>&-
}

exec 9>"$LOCK"
if ! flock -w 1800 9; then
  echo "за 30 минут не дождались блокировки $LOCK: идёт другой бэкап или проверка, бэкап пропущен" >&2
  exit 1
fi

install -d -m 700 "$DEST"
name="$DEST/$(date +%d-%m-%y).tgz"
base=$(basename "$SRC")

# dash не выполняет ловушку EXIT, если скрипт убит сигналом, поэтому сигналы переводятся в exit
cleanup() { rm -f "$SRC/snapshot.db" "$SRC/snapshot.db.tmp" "$name.tmp"; }
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

# Снимок прошлой ночи или недописанный не должен уйти в бэкап под видом нового
rm -f "$SRC/snapshot.db" "$SRC/snapshot.db.tmp"

# --type container: не спутать с образом или томом того же имени
if state=$(docker inspect --type container -f '{{.State.Running}}' "$CONTAINER" 2>&1); then
  :
elif docker info >/dev/null 2>&1; then
  state="нет контейнера"
else
  echo "docker не отвечает, не понять, работает ли $CONTAINER: $state" >&2
  exit 1
fi

if [ "$state" = true ]; then
  echo "режим: снимок базы из работающего контейнера $CONTAINER"
  if timeout 300 docker exec -e NODE_NO_WARNINGS=1 "$CONTAINER" node bin/snapshot.js; then
    :
  else
    rc=$?
    echo "снимок базы в работающем контейнере $CONTAINER не удался ($(why $rc)), бэкап прерван" >&2
    exit 1
  fi
  if [ ! -s "$SRC/snapshot.db" ]; then
    echo "после снимка нет $SRC/snapshot.db или он пустой, бэкап прерван" >&2
    exit 1
  fi
  snapshot=1
else
  echo "режим: контейнер $CONTAINER не запущен ($state), plazma.db копируется как есть"
  snapshot=0
fi

failed=0

# 1. Локальный архив
if [ "$snapshot" = 1 ]; then
  set -- --exclude="$base/plazma.db" --exclude="$base/plazma.db-journal"
else
  set --
fi
if tar -C "$(dirname "$SRC")" -czf "$name.tmp" "$@" "$base" && mv -f "$name.tmp" "$name"; then
  echo "архив $name готов"
else
  echo "архив $name не создан" >&2
  rm -f "$name.tmp"
  failed=1
fi

cutoff=$(date -d "-$KEEP_DAYS days" +%Y%m%d)
for f in "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].bak "$DEST"/[0-9][0-9]-[0-9][0-9]-[0-9][0-9].tgz; do
  [ -e "$f" ] || continue
  b=$(basename "$f"); b=${b%.*}
  d=20${b#??-??-}$(echo "$b" | cut -c4-5)$(echo "$b" | cut -c1-2)
  if [ "$d" -lt "$cutoff" ]; then
    rm -f "$f"
  fi
done
# Недописанные архивы прошлых запусков, убитых до своей очистки
rm -f "$DEST"/*.tgz.tmp

# 2. Снимок в S3, выполняется и при сбое архива
s3_ok=0
if [ ! -f "$ENV_FILE" ]; then
  echo "нет $ENV_FILE: снимок в S3 пропущен" >&2
  failed=1
else
  set -a
  # shellcheck disable=SC1090 # путь задаётся снаружи
  . "$ENV_FILE"
  set +a

  if [ "$snapshot" = 1 ]; then
    set -- --exclude "$SRC/plazma.db" --exclude "$SRC/plazma.db-journal"
  else
    set --
  fi
  # Без --quiet restic пишет в журнал сводку: ID снимка, сколько файлов и байт, — по ней видно
  # «похудевший» снимок. --retry-lock: блокировку оборванного запуска restic признаёт устаревшей сам
  # (процесс на этой машине мёртв или ей больше 30 минут), чужую живую — ждём.
  if timeout 3600 restic --retry-lock 10m backup --tag nightly "$@" "$SRC"; then
    if timeout 3600 restic --retry-lock 10m forget --quiet --tag nightly --prune \
      --keep-daily 7 --keep-weekly 4 --keep-monthly 6; then
      s3_ok=1
    else
      rc=$?
      echo "restic forget --prune упал ($(why $rc)): снимок в S3 сохранён, старые снимки не почищены" >&2
      failed=1
    fi
  else
    rc=$?
    echo "restic backup упал ($(why $rc)): снимка в S3 за эту ночь нет" >&2
    failed=1
  fi
fi

# Отметку ставим, только если прошло всё, включая локальный архив: /healthz/backup — единственный
# сигнал о сбое, журнал никто не читает. Не создавшийся архив (кончился диск, сломан tar) должен
# покраснеть так же, как сбой S3, а не прятаться за удачным снимком restic.
if [ "$s3_ok" = 1 ] && [ "$failed" = 0 ]; then
  mark "$SRC/backup-ok"
  echo "снимок в S3 готов, отметка backup-ok обновлена"
else
  echo "бэкап с ошибками, отметка backup-ok не обновлена" >&2
  exit 1
fi
