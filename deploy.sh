#!/usr/bin/env bash
set -euo pipefail

HOST="${1:-plazma}"
DIR="/opt/plazma"

cd "$(dirname "$0")"

if [ ! -f .env ]; then
    echo "Нет .env — скопируйте и заполните: cp .env.example .env" >&2
    exit 1
fi

# data/ и сертификаты живут только на сервере
rsync -az --delete \
    --exclude='.git' \
    --exclude='node_modules/' \
    --exclude='data/' \
    --exclude='traefik/acme/' \
    --exclude='traefik/logs/' \
    ./ "$HOST:$DIR/"

ssh "$HOST" "cd $DIR && chmod 600 .env && \
    docker compose up -d --build --remove-orphans && docker compose ps && docker compose logs --tail=20 plazma"
