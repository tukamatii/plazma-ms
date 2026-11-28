#!/bin/sh
# Docker без Swarm только помечает контейнер unhealthy; перезапускаем такие сами.
# Остановленный вручную контейнер Docker тоже показывает unhealthy — его не трогаем.
for c in plazma plazma-traefik; do
	status=$(docker inspect -f '{{.State.Running}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null) || continue
	if [ "$status" = "true unhealthy" ]; then
		logger -t plazma-autoheal "$c is unhealthy, restarting"
		docker restart "$c" >/dev/null
	fi
done
