#!/bin/sh
# Проверка восстановления: последний снимок restic из S3 разворачивается во временную папку и сверяется
# с живыми данными в образе приложения:
#   - снимок не старше 26 часов;
#   - PRAGMA integrity_check восстановленной базы — ok, user_version — как у живой;
#   - в каждой таблице живой базы восстановлено не меньше 90 % строк, пустая при непустой живой — ошибка;
#   - каждый *.json живой data/ (kha-texts.json — реквизиты лаборатории) есть в снимке и разбирается.
# Удача пишет время в data/restore-ok, по нему /healthz/backup. Запуск раз в месяц из cron и вручную.
set -eu

SRC=${1:-/opt/plazma/data}
CONTAINER=${2:-plazma}
ENV_FILE=${RESTIC_ENV:-/etc/plazma/restic.env}
# Один замок на всё, что ходит в репозиторий restic: ночной бэкап, restic check и эта проверка
LOCK=${PLAZMA_BACKUP_LOCK:-/run/lock/plazma-backup.lock}
MAX_AGE=$((26 * 3600))
MIN_PERCENT=90

tmp=
cname=
cleanup() {
  if [ -n "$cname" ]; then docker rm -f "$cname" >/dev/null 2>&1 || true; fi
  if [ -n "$tmp" ]; then rm -rf "$tmp"; fi
}
# dash не зовёт ловушку EXIT при выходе по сигналу: сигнал переводим в exit, а он уже её вызывает
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "проверка восстановления не прошла: $*" >&2
  exit 1
}

# Отметку пишет uid 1000, а не root: data/ доступна на запись контейнеру, и подложенная там
# символьная ссылка не должна дать root-записи в чужой файл. env -i — чтобы до процесса uid 1000
# не дошло ничего из окружения root, а 9>&- — открытый на запись файл замка.
# shellcheck disable=SC2016 # $1 раскрывает внутренний sh
mark() {
  env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin "$(command -v setpriv)" --reuid=1000 --regid=1000 --clear-groups \
    sh -c 'date -u +%Y-%m-%dT%H:%M:%SZ > "$1.tmp" && mv -f "$1.tmp" "$1"' mark "$1" 9>&-
}

# Пароль репозитория и ключи S3 есть только в окружении самого restic. Первый аргумент — таймаут в секундах
run_restic() (
  limit=$1
  shift
  set -a
  # shellcheck source=/dev/null
  . "$ENV_FILE"
  set +a
  exec timeout -k 30 "$limit" restic "$@"
)

[ -f "$ENV_FILE" ] || fail "нет $ENV_FILE"
[ -f "$SRC/plazma.db" ] || fail "нет живой базы $SRC/plazma.db для сравнения"

exec 9>"$LOCK"
flock -w 3600 9 || fail "за час не дождались $LOCK: идёт бэкап или restic check"

started=$(date +%s)

# Свежесть: под замком новый снимок не появится, поэтому latest ниже — этот же снимок
snapshots=$(run_restic 600 snapshots --tag nightly --latest 1 --json) \
  || fail "restic snapshots не ответил"
latest=0
latest_time=
for t in $(printf '%s\n' "$snapshots" | grep -o '"time": *"[^"]*"' | sed 's/.*"\([^"]*\)"$/\1/'); do
  s=$(date -d "$t" +%s) || fail "не разобрать время снимка $t"
  if [ "$s" -gt "$latest" ]; then
    latest=$s
    latest_time=$t
  fi
done
[ "$latest" -gt 0 ] || fail "в репозитории нет снимков с тегом nightly"
age=$(( started - latest ))
echo "снимок restic: $latest_time, $(( age / 3600 )) ч $(( age % 3600 / 60 )) мин назад"
[ "$age" -le "$MAX_AGE" ] || fail "последний снимок старше $(( MAX_AGE / 3600 )) ч: ночной бэкап не идёт"

tmp=$(mktemp -d)
chmod 711 "$tmp"
run_restic 3600 restore latest --tag nightly --target "$tmp" --quiet \
  || fail "restic restore не удался"

dir="$tmp$SRC"
db=snapshot.db
[ -f "$dir/$db" ] || db=plazma.db
[ -f "$dir/$db" ] || fail "в снимке нет ни snapshot.db, ни plazma.db"

# Сверка в образе приложения: обе папки только на чтение, без сети, живая база открывается readOnly
# и ждёт пишущее приложение до 30 с. Код печатает таблицу и выходит с 1 при любом расхождении
CHECK_JS=$(cat <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { RESTORE_DIR, LIVE_DIR, DB_NAME } = process.env;
const minPercent = Number(process.env.MIN_PERCENT);
const problems = [];

const open = (file) => {
	const db = new DatabaseSync(file, { readOnly: true });
	db.exec("PRAGMA busy_timeout = 30000");
	return db;
};
// Все счётчики одной базы — в одной транзакции чтения, чтобы цифры были согласованы
const stats = (db) => {
	db.exec("BEGIN");
	try {
		const version = db.prepare("PRAGMA user_version").get().user_version;
		const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
		const counts = new Map(tables.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM "${t}"`).get().n]));
		return { version, counts };
	} finally {
		db.exec("COMMIT");
	}
};

const live = open(path.join(LIVE_DIR, "plazma.db"));
const liveStats = stats(live);
live.close();

const restored = open(path.join(RESTORE_DIR, DB_NAME));
const integrity = restored.prepare("PRAGMA integrity_check").all().map((r) => r.integrity_check);
const restoredStats = stats(restored);
restored.close();

console.log(`${DB_NAME}: integrity_check ${integrity.slice(0, 5).join("; ")}`);
if (integrity.join() !== "ok") problems.push("integrity_check не ok");
console.log(`user_version: восстановлено ${restoredStats.version} / живая ${liveStats.version}`);
if (restoredStats.version !== liveStats.version) problems.push("user_version не совпадает с живой базой");

console.log("таблица: восстановлено / живая");
for (const [table, liveCount] of liveStats.counts) {
	const count = restoredStats.counts.get(table);
	console.log(`  ${table}: ${count ?? "нет таблицы"} / ${liveCount}`);
	if (count === undefined) problems.push(`в снимке нет таблицы ${table}`);
	else if (liveCount > 0 && count === 0) problems.push(`${table} пуста, а в живой ${liveCount}`);
	else if (count * 100 < liveCount * minPercent) problems.push(`${table}: ${count} из ${liveCount}, меньше ${minPercent} %`);
}

const isEmpty = (v) => v === null || (typeof v === "object" && Object.keys(v).length === 0);
const jsonFiles = fs.readdirSync(LIVE_DIR).filter((f) => f.endsWith(".json")).sort();
console.log("файлы: в снимке / *.json живой data/");
for (const name of jsonFiles) {
	let status = "ok";
	try {
		const value = JSON.parse(fs.readFileSync(path.join(RESTORE_DIR, name), "utf8"));
		let liveValue = null;
		try {
			liveValue = JSON.parse(fs.readFileSync(path.join(LIVE_DIR, name), "utf8"));
		} catch {
			// живой файл битый или исчез — сравнивать не с чем, достаточно того, что снимок разобрался
		}
		if (isEmpty(value) && !isEmpty(liveValue)) status = "пустой, а живой нет";
	} catch (e) {
		status = e.code === "ENOENT" ? "нет в снимке" : `не разбирается: ${e.message}`;
	}
	console.log(`  ${name}: ${status}`);
	if (status !== "ok") problems.push(`${name}: ${status}`);
}
if (!jsonFiles.length) console.log("  в живой data/ их нет");

for (const p of problems) console.error(`расхождение: ${p}`);
process.exit(problems.length ? 1 : 0);
EOF
)

image=$(docker inspect -f '{{.Config.Image}}' "$CONTAINER") || fail "нет контейнера $CONTAINER, не узнать образ"
cname=plazma-restore-check-$$
if ! timeout -k 30 600 docker run --rm --name "$cname" --network none --read-only --user 1000:1000 \
  --memory 256m --memory-swap 256m --pids-limit 64 --cap-drop ALL --security-opt no-new-privileges \
  -v "$dir:/restore:ro" -v "$SRC:/live:ro" \
  -e RESTORE_DIR=/restore -e LIVE_DIR=/live -e DB_NAME="$db" -e MIN_PERCENT="$MIN_PERCENT" -e NODE_NO_WARNINGS=1 \
  --entrypoint node "$image" -e "$CHECK_JS"; then
  fail "снимок не совпал с живыми данными или проверка не дошла до конца (см. выше)"
fi
cname=

mark "$SRC/restore-ok"
echo "итог: ok, снимок $latest_time восстановлен и проверен за $(( $(date +%s) - started )) с"
