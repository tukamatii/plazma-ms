#!/bin/sh
# Еженедельная проверка репозитория restic в S3: структура и 10% данных, выбранных случайно
# (restic check --read-data-subset 10%). Удача пишет время в data/check-ok, по нему /healthz/backup;
# сбой оставляет отметку старой, и через 8 суток монитор присылает уведомление. Запуск из cron и вручную.
# Ждёт общий замок /run/lock/plazma-backup.lock: бэкап, проверка восстановления и эта проверка не
# идут одновременно: на сервере 1 ГБ памяти, и второй процесс restic упал бы на замке репозитория.
set -eu

SRC=${1:-/opt/plazma/data}
ENV_FILE=${RESTIC_ENV:-/etc/plazma/restic.env}
LOCK=${PLAZMA_BACKUP_LOCK:-/run/lock/plazma-backup.lock}

# Отметку пишет uid 1000, а не root: data/ доступна на запись контейнеру, и подложенная там
# символьная ссылка не должна дать root-записи в чужой файл. env -i — чтобы ключи restic из
# окружения не достались процессу uid 1000.
mark() {
  # shellcheck disable=SC2016 # $1 раскрывает внутренний sh
  env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin setpriv --reuid=1000 --regid=1000 --clear-groups \
    sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > "$1.tmp" && mv -f "$1.tmp" "$1"' mark "$1" 9>&-
}

if [ ! -f "$ENV_FILE" ]; then
  echo "нет $ENV_FILE: проверка restic пропущена" >&2
  exit 1
fi

exec 9>"$LOCK"
if ! flock -w 3600 9; then
  echo "замок $LOCK занят больше часа: проверка restic пропущена" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090 # путь задаётся снаружи
. "$ENV_FILE"
set +a

started=$(date +%s)
timeout 7200 restic check --read-data-subset 10%
echo "проверка restic прошла за $(( $(date +%s) - started )) с"

mark "$SRC/check-ok"
