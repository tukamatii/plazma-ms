#!/usr/bin/env bash
# Выкладка plazma на сервер; цели и аргументы — ./deploy.sh help
set -euo pipefail

usage() {
    cat <<'EOF'
./deploy.sh [prod|dev|dev-stop|dev-data|host-check|host-install] [host]
./deploy.sh rollback ВЕРСИЯ [host]
  prod          — выкладка в /opt/plazma (по умолчанию): образ версии из docker-compose.yml из GHCR;
                  в конце сверяет настройки сервера с host/ (как host-check), при расхождении предупреждает
  rollback      — запустить на проде образ другой версии из GHCR, например 2.3.1; файлы проекта не меняются
  dev           — выкладка и запуск dev-стенда в /opt/plazma-dev
  dev-stop      — остановить dev-стенд (контейнер удаляется, данные остаются)
  dev-data      — остановить dev и заменить его данные прод-данными; база — целостным снимком
                  (bin/snapshot.js в контейнере прода), копия под sudo, пароль спросит sudo на сервере
  host-check    — сравнить файлы host/ с установленными на сервере (sha256, без sudo);
                  код возврата 1, если что-то отличается или не установлено
  host-install  — напечатать команду установки отличающихся файлов host/ под sudo; сама ничего не ставит.
                  Ставит из /opt/plazma/host, поэтому сначала ./deploy.sh prod
  help          — эта справка
host — ssh-хост, по умолчанию plazma
EOF
}

TARGET="${1:-prod}"
if [ "$TARGET" = rollback ]; then
    VERSION="${2:-}"
    HOST="${3:-plazma}"
else
    HOST="${2:-plazma}"
fi
PROD_DIR="/opt/plazma"
DEV_DIR="/opt/plazma-dev"
DEV_COMPOSE="docker compose -p plazma-dev -f docker-compose.dev.yml"

cd "$(dirname "$0")"

# data/ и сертификаты живут только на сервере; спеки и настройки агента туда не нужны
sync_to() {
    rsync -az --delete \
        --exclude='.git' \
        --exclude='node_modules/' \
        --exclude='data/' \
        --exclude='traefik/acme/' \
        --exclude='traefik/logs/' \
        --exclude='.claude/' \
        --exclude='.specify/' \
        --exclude='specs/' \
        --exclude='.plans/' \
        --exclude='.github/' \
        --exclude='e2e/' \
        --exclude='.env' \
        --exclude='.env.dev' \
        ./ "$HOST:$1/"
}

# Версия, коммит и дата сборки для подвала стартовой страницы; ветка — для значка тестов GitHub
write_build() {
    local version commit
    version="$(sed -n 's/.*image: "ghcr.io\/tukamatii\/plazma-ms:${PLAZMA_VERSION:-\([^}"]*\)}".*/\1/p' docker-compose.yml | head -n 1)"
    commit="$(git rev-parse --short HEAD)"
    git diff --quiet HEAD -- . || commit="$commit+правки"
    printf '{"version":"%s","commit":"%s","built":"%s","branch":"%s"}\n' \
        "$version" "$commit" "$(TZ=Europe/Moscow date +%d.%m.%Y)" "$1" > app/build.json
}

# Файлы host/ и куда они ставятся на сервере (docs/operations.md, «Настройки сервера»):
# файл в host/ | путь на сервере | права | что выполнить после установки (команды через "; ").
# restic.env.example — только образец: настоящий /etc/plazma/restic.env с ключами не сверяется.
HOST_FILES=(
    "iptables/rules.v4|/etc/plazma/rules.v4|644|systemctl restart plazma-firewall"
    "iptables/rules.v6|/etc/plazma/rules.v6|644|systemctl restart plazma-firewall"
    "iptables/plazma-firewall.service|/etc/systemd/system/plazma-firewall.service|644|systemctl enable plazma-firewall; systemctl restart plazma-firewall"
    "fail2ban/jail.d/plazma.local|/etc/fail2ban/jail.d/plazma.local|644|systemctl reload fail2ban"
    "fail2ban/filter.d/traefik-auth.conf|/etc/fail2ban/filter.d/traefik-auth.conf|644|systemctl reload fail2ban"
    "fail2ban/fail2ban.service.d/docker.conf|/etc/systemd/system/fail2ban.service.d/docker.conf|644|"
    "ssh/00-hardening.conf|/etc/ssh/sshd_config.d/00-hardening.conf|644|sshd -t; systemctl reload ssh"
    "docker/daemon.json|/etc/docker/daemon.json|644|# daemon.json: часть настроек применится только после systemctl restart docker"
    "monitoring/plazma-autoheal.sh|/usr/local/sbin/plazma-autoheal|755|"
    "monitoring/plazma-autoheal.service|/etc/systemd/system/plazma-autoheal.service|644|"
    "monitoring/plazma-autoheal.timer|/etc/systemd/system/plazma-autoheal.timer|644|systemctl enable --now plazma-autoheal.timer"
    "zabbix/timeweb.conf|/etc/zabbix/zabbix_agentd.d/timeweb.conf|644|systemctl restart zabbix-agent"
    "backup/plazma-backup.sh|/usr/local/sbin/plazma-backup|755|"
    "backup/plazma-restore-check.sh|/usr/local/sbin/plazma-restore-check|755|"
    "backup/plazma-restic-check.sh|/usr/local/sbin/plazma-restic-check|755|"
    "backup/plazma-backup.cron|/etc/cron.d/plazma-backup|644|"
    "logrotate/plazma-traefik|/etc/logrotate.d/plazma-traefik|644|"
    "sysctl/60-plazma-net.conf|/etc/sysctl.d/60-plazma-net.conf|644|sysctl -p /etc/sysctl.d/60-plazma-net.conf"
    "journald/size.conf|/etc/systemd/journald.conf.d/size.conf|644|systemctl restart systemd-journald"
    "apt/51plazma-unattended-upgrades|/etc/apt/apt.conf.d/51plazma-unattended-upgrades|644|"
)

sha256_local() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

# Печатает для каждого пути на сервере строку "ok SHA", "missing -" или "noaccess -".
# Работает без sudo: «нет файла» отличается от «нет прав», по ближайшему существующему каталогу —
# если в него можно зайти, файла действительно нет.
# shellcheck disable=SC2016  # $f и $d раскрываются на сервере
REMOTE_SHA='
for f do
    if [ -e "$f" ]; then
        if [ -r "$f" ] && s=$(sha256sum "$f" 2>/dev/null); then
            echo "ok ${s%% *}"
        else
            echo "noaccess -"
        fi
        continue
    fi
    d=$(dirname "$f")
    while [ "$d" != / ] && [ ! -e "$d" ]; do d=$(dirname "$d"); done
    if [ -d "$d" ] && [ -x "$d" ]; then echo "missing -"; else echo "noaccess -"; fi
done
'

# Заполняет HC_* по HOST_FILES: локальный sha, состояние установленного файла и копии в $PROD_DIR/host.
# Файлы, которых нет в репо, пропускает с предупреждением. Возвращает 2, если сервер не ответил.
host_scan() {
    HC_SRC=() HC_DST=() HC_MODE=() HC_AFTER=() HC_SHA=() HC_INST=() HC_INST_SHA=() HC_STAGED=()
    local entry src dst mode after
    for entry in "${HOST_FILES[@]}"; do
        IFS='|' read -r src dst mode after <<<"$entry"
        if [ ! -f "host/$src" ]; then
            echo "Предупреждение: host/$src нет в репо — пропущен" >&2
            continue
        fi
        HC_SRC+=("$src") HC_DST+=("$dst") HC_MODE+=("$mode") HC_AFTER+=("$after")
        HC_SHA+=("$(sha256_local "host/$src")")
    done

    local n=${#HC_SRC[@]} i out
    local paths=("${HC_DST[@]}")
    for ((i = 0; i < n; i++)); do paths+=("$PROD_DIR/host/${HC_SRC[$i]}"); done
    if ! out="$(ssh "$HOST" sh -s -- "${paths[@]}" <<<"$REMOTE_SHA")"; then
        echo "Не удалось проверить файлы на $HOST по ssh" >&2
        return 2
    fi
    local lines=()
    mapfile -t lines <<<"$out"
    if [ "${#lines[@]}" -ne $((2 * n)) ]; then
        echo "Неожиданный ответ $HOST при проверке файлов: ${#lines[@]} строк вместо $((2 * n))" >&2
        return 2
    fi
    local state sha
    for ((i = 0; i < n; i++)); do
        read -r state sha <<<"${lines[$i]}"
        HC_INST+=("$state") HC_INST_SHA+=("$sha")
        read -r state sha <<<"${lines[$((n + i))]}"
        if [ "$state" = ok ] && [ "$sha" = "${HC_SHA[$i]}" ]; then
            HC_STAGED+=(same)
        else
            HC_STAGED+=(stale)
        fi
    done
}

# Таблица «совпадает / отличается / нет на сервере / не проверено». 1 — есть расхождение, 2 — нет ответа.
host_check() {
    host_scan || return $?
    local i status rc=0 noaccess=0
    echo "Настройки сервера $HOST против host/ в репо:"
    for ((i = 0; i < ${#HC_SRC[@]}; i++)); do
        case "${HC_INST[$i]}" in
            ok)
                if [ "${HC_INST_SHA[$i]}" = "${HC_SHA[$i]}" ]; then
                    status="совпадает"
                else
                    status="ОТЛИЧАЕТСЯ"; rc=1
                fi
                ;;
            missing) status="НЕТ НА СЕРВЕРЕ"; rc=1 ;;
            *) status="не проверено (нет прав без sudo)"; noaccess=1 ;;
        esac
        printf '  %-52s %s\n' "${HC_DST[$i]}" "$status"
    done
    if [ "$rc" -ne 0 ]; then
        echo "Установить: ./deploy.sh host-install $HOST"
    fi
    if [ "$noaccess" -ne 0 ]; then
        echo "Файлы «не проверено» сверить можно только под sudo на сервере; ./deploy.sh host-install включает их в команду."
    fi
    return "$rc"
}

# Команда установки под sudo для владельца: только отличающиеся и непроверенные файлы,
# из копии $PROD_DIR/host, которую положил ./deploy.sh prod.
host_install() {
    host_scan || return $?
    local i cmds=() after=() stale=() reload=0 parts c x seen
    for ((i = 0; i < ${#HC_SRC[@]}; i++)); do
        if [ "${HC_INST[$i]}" = ok ] && [ "${HC_INST_SHA[$i]}" = "${HC_SHA[$i]}" ]; then
            continue
        fi
        if [ "${HC_STAGED[$i]}" != same ]; then
            stale+=("$PROD_DIR/host/${HC_SRC[$i]}")
            continue
        fi
        cmds+=("install -D -m ${HC_MODE[$i]} -o root -g root ${HC_SRC[$i]} ${HC_DST[$i]}")
        case "${HC_DST[$i]}" in /etc/systemd/system/*) reload=1 ;; esac
        IFS=';' read -ra parts <<<"${HC_AFTER[$i]}"
        for c in "${parts[@]}"; do
            c="${c# }"
            [ -n "$c" ] || continue
            seen=0
            for x in "${after[@]}"; do [ "$x" = "$c" ] && seen=1; done
            [ "$seen" -eq 1 ] || after+=("$c")
        done
    done

    if [ "${#stale[@]}" -gt 0 ]; then
        echo "В $PROD_DIR/host на $HOST не та версия, что в репо (или файла нет):" >&2
        printf '  %s\n' "${stale[@]}" >&2
        echo "Сначала ./deploy.sh prod, потом снова ./deploy.sh host-install." >&2
        return 1
    fi
    if [ "${#cmds[@]}" -eq 0 ]; then
        echo "Все файлы host/ на $HOST уже установлены — ставить нечего."
        return 0
    fi
    if [ "$reload" -eq 1 ]; then cmds+=("systemctl daemon-reload"); fi
    cmds+=("${after[@]}")

    echo "Команда для владельца сервера (sudo спросит пароль), запускать с рабочей машины:"
    echo
    echo "ssh -t $HOST 'cd $PROD_DIR/host && sudo sh -euxc \""
    printf '%s\n' "${cmds[@]}"
    echo "\"'"
    echo
    echo "Потом проверка: ./deploy.sh host-check $HOST"
}

case "$TARGET" in
    prod)
        if [ ! -f .env ]; then
            echo "Нет .env — скопируйте и заполните: cp .env.example .env" >&2
            exit 1
        fi
        # образ собирает CI по тегу vВЕРСИЯ (.github/workflows/release.yml); без него pull упадёт до перезапуска
        sync_to "$PROD_DIR"
        scp -q .env "$HOST:$PROD_DIR/.env"
        ssh "$HOST" "cd $PROD_DIR && chmod 600 .env && docker compose pull --quiet plazma && \
            docker compose up -d --remove-orphans && docker compose ps && docker compose logs --tail=20 plazma"
        # deploy.sh кладёт host/ только в $PROD_DIR/host: в /etc и /usr/local/sbin правки сами не доедут
        echo
        if ! host_check; then
            echo
            echo "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!"
            echo "!!! Настройки сервера не совпадают с host/ в репо (или не проверены по ssh)."
            echo "!!! Приложение выложено, но скрипты, cron и юниты на сервере старые."
            echo "!!! Команда установки: ./deploy.sh host-install $HOST"
            echo "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!"
        fi
        ;;
    rollback)
        if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]]; then
            echo "Укажите версию из GHCR: ./deploy.sh rollback 2.3.1" >&2
            exit 1
        fi
        # до следующего ./deploy.sh prod: он вернёт версию из docker-compose.yml
        ssh "$HOST" "cd $PROD_DIR && export PLAZMA_VERSION=$VERSION && docker compose pull --quiet plazma && \
            docker compose up -d plazma && docker compose ps plazma && docker compose logs --tail=20 plazma"
        ;;
    dev)
        if [ ! -f .env.dev ]; then
            echo "Нет .env.dev — скопируйте и заполните: cp .env.dev.example .env.dev" >&2
            exit 1
        fi
        write_build dev
        sync_to "$DEV_DIR"
        scp -q .env.dev "$HOST:$DEV_DIR/.env"
        ssh "$HOST" "cd $DEV_DIR && chmod 600 .env && \
            $DEV_COMPOSE up -d --build && $DEV_COMPOSE ps && $DEV_COMPOSE logs --tail=20 plazma-dev"
        ;;
    dev-stop)
        ssh "$HOST" "cd $DEV_DIR && $DEV_COMPOSE down"
        ;;
    dev-data)
        # База — целостным снимком из работающего прод-контейнера (docker exec, без sudo), а не копией
        # plazma.db посреди записи; snapshot.db кладётся на dev как plazma.db и убирается с прода
        # в любом случае. Остальное data/ копируется под sudo: data/ прода принадлежит uid 1000
        # контейнера. Старые plazma.db-journal/-wal/-shm dev удаляются, чтобы не накатиться на новую базу.
        # data/ обеих папок контролирует контейнер, поэтому root там файлы по пути не открывает: rsync
        # переносит символьные ссылки как ссылки, chown -h их не разыменовывает, а снимок выходит из
        # контейнера потоком (docker exec cat) и записывается от uid 1000, не от root.
        ssh -t "$HOST" "cd $DEV_DIR && $DEV_COMPOSE down && \
            trap 'docker exec plazma rm -f /app/data/snapshot.db' EXIT && trap 'exit 130' INT TERM HUP && \
            docker exec -e NODE_NO_WARNINGS=1 plazma node bin/snapshot.js && \
            sudo sh -c 'rsync -a --delete --delete-excluded \
                --exclude=/plazma.db --exclude=/plazma.db-journal --exclude=/plazma.db-wal --exclude=/plazma.db-shm \
                --exclude=/snapshot.db $PROD_DIR/data/ $DEV_DIR/data/ && chown -R -h 1000:1000 $DEV_DIR/data' && \
            docker exec plazma cat /app/data/snapshot.db | \
                sudo setpriv --reuid=1000 --regid=1000 --clear-groups \
                sh -c 'umask 077; cat > \"\$1.tmp\" && [ -s \"\$1.tmp\" ] && mv -f \"\$1.tmp\" \"\$1\"' x $DEV_DIR/data/plazma.db"
        ;;
    host-check)
        host_check
        ;;
    host-install)
        host_install
        ;;
    help | -h | --help)
        usage
        ;;
    *)
        echo "Неизвестная цель: $TARGET" >&2
        usage >&2
        exit 1
        ;;
esac
