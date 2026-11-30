#!/usr/bin/env bash
# ./deploy.sh [prod|dev|dev-stop|dev-data] [host]
#   prod      — выкладка в /opt/plazma (по умолчанию)
#   dev       — выкладка и запуск dev-стенда в /opt/plazma-dev
#   dev-stop  — остановить dev-стенд (контейнер удаляется, данные остаются)
#   dev-data  — остановить dev и заменить его данные копией прод-данных
set -euo pipefail

TARGET="${1:-prod}"
HOST="${2:-plazma}"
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
        --exclude='.env' \
        --exclude='.env.dev' \
        ./ "$HOST:$1/"
}

# Версия, коммит и дата сборки для подвала стартовой страницы; ветка — для значка тестов GitHub
write_build() {
    local version commit
    version="$(sed -n 's/.*image: "plazma:\([^"]*\)".*/\1/p' docker-compose.yml | head -n 1)"
    commit="$(git rev-parse --short HEAD)"
    git diff --quiet HEAD -- . || commit="$commit+правки"
    printf '{"version":"%s","commit":"%s","built":"%s","branch":"%s"}\n' \
        "$version" "$commit" "$(TZ=Europe/Moscow date +%d.%m.%Y)" "$1" > app/build.json
}

case "$TARGET" in
    prod)
        if [ ! -f .env ]; then
            echo "Нет .env — скопируйте и заполните: cp .env.example .env" >&2
            exit 1
        fi
        write_build main
        sync_to "$PROD_DIR"
        scp -q .env "$HOST:$PROD_DIR/.env"
        ssh "$HOST" "cd $PROD_DIR && chmod 600 .env && \
            docker compose up -d --build --remove-orphans && docker compose ps && docker compose logs --tail=20 plazma"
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
        # копия идёт под sudo: data/ прода принадлежит uid 1000 контейнера
        ssh -t "$HOST" "cd $DEV_DIR && $DEV_COMPOSE down && \
            sudo rsync -a --delete $PROD_DIR/data/ $DEV_DIR/data/ && sudo chown -R 1000:1000 $DEV_DIR/data"
        ;;
    *)
        echo "Неизвестная цель: $TARGET (prod | dev | dev-stop | dev-data)" >&2
        exit 1
        ;;
esac
