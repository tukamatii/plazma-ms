# Эксплуатация

[← README](../README.md)

## Переменные окружения

Файл `.env` в корне (пример — `.env.example`):

| Переменная | Назначение |
| --- | --- |
| `DOMAIN` | домен, на него выпускается сертификат |
| `ACME_EMAIL` | почта для уведомлений Let's Encrypt |
| `APP_USER`, `APP_PASSWORD` | логин и пароль для входа на страницу |
| `SESSION_SECRET` | ключ подписи cookie, `openssl rand -hex 32`; смена завершает все сессии |
| `HISTORY_KEEP_DAYS`, `HISTORY_KEEP_MB` | срок и объём истории загрузок и, отдельно, протоколов КХА, по умолчанию 365 и 50 |

Подтверждения (удаление, перенумерация, повтор номеров, замена порогов, выход и переход к другому анализу с
несохранёнными правками, закрытие протокола КХА) — окном страницы в цветах сайта, а не системным окном браузера;
Escape и щелчок мимо — «Отмена». «Вернуть» в уведомлении — ещё и Ctrl+Z. Логотип и «ПЛАЗМА-МС» ведут на стартовую,
переключатель анализов — кнопка с названием анализа. На стартовой видно, вошёл ли специалист, есть «Выйти», в подвале
— версия, коммит и значок тестов GitHub (версию и коммит пишет `deploy.sh` в `app/build.json`).

Защита страниц: CSP ставит само приложение (скрипты и стили только свои, без встроенных, без `'unsafe-eval'` и
`'unsafe-inline'`: шаблоны Vue компилирует сервер при старте, `lib/template.js`; у PDF и ZIP её нет — ломает
просмотрщик), HSTS и запрет фреймов — Traefik.
Excel читается по одному вместе со сборкой PDF; после распаковки лист — до 2 МБ, файл — до 4 МБ (у лаборатории
около 0,8 и 1 МБ): больше куча контейнера не выдержит.


Правки сохраняются сами. Закончилась сессия — после входа в другой вкладке правки досохраняются
при возврате на страницу. Конфликт с другой вкладкой останавливает только разошедшуюся часть
(общие поля, пороги или поля архива), правки проб сохраняются; «Обновить данные» перечитывает
её без перезагрузки. Сервер не ответил за 30 с (загрузка Excel и ZIP — 2 мин) — «сервер не
отвечает».

Сессия живёт 30 дней. «Выйти» завершает вход только в этом браузере, другие устройства
остаются в системе. Отозванные входы хранятся в `data/session.json` до истечения их 30 дней.
Завершить вход на всех устройствах — сменить `APP_PASSWORD` или `SESSION_SECRET`.
Неверный пароль отвечает 401 на `POST /sea/api/login` и `POST /kha/api/login` (до 2.2.0 —
`/api/login`, фильтр понимает все три) — только по этим строкам access-лога fail2ban банит перебор; сохранение с закончившейся сессией (тоже 401) не считается.

## Запуск

Сервер: Ubuntu 24.04, Docker из официального репозитория, проект в `/opt/plazma`.
Первый запуск — `data/` создать заранее, иначе Docker создаст её от root
и приложение не сможет писать (контейнер работает под uid 1000):

```bash
sudo install -d -o user -g user /opt/plazma
sudo install -d -m 700 -o 1000 -g 1000 /opt/plazma/data
# Traefik работает под nobody (65534): ему нужны сертификаты и логи
sudo install -d -m 700 -o 65534 -g 65534 /opt/plazma/traefik/acme
sudo install -d -o 65534 -g 65534 /opt/plazma/traefik/logs
# перенос данных со старой установки
sudo cp /root/server/{dia.json,rep.json,upload.xlsx} /opt/plazma/data/
sudo chown 1000:1000 /opt/plazma/data/*
sudo chmod 600 /opt/plazma/data/*
```

`data/` закрыта от других пользователей сервера (700): там база с данными клиентов и реквизиты лаборатории.

Дальше с рабочей машины (нужен `Host plazma` в `~/.ssh/config` и `.env`):

```bash
cp .env.example .env   # заполнить
./deploy.sh
```

`deploy.sh` копирует проект rsync'ом (без `data/`, `traefik/acme/`,
`traefik/logs/`, spec-kit и `.env*`), отдельно кладёт `.env` и пересобирает
контейнеры на сервере.

## Dev-стенд

https://plazma-dev.tukamat.ru — копия приложения рядом с продом, для проверки
перед выкладкой. Любая версия сначала выкладывается и проверяется здесь и
только потом идёт на прод. Отдельная папка `/opt/plazma-dev`, свои данные и пароль;
сеть и Traefik — прода (роутер `plazma-dev` в `traefik/dynamic.yml`, без
запущенного dev отвечает 502). На сервере 1 ГБ RAM, поэтому dev поднимается
по необходимости и получает лимит 256 МБ.

Первый раз на сервере:

```bash
sudo install -d -o user -g user /opt/plazma-dev
sudo install -d -m 700 -o 1000 -g 1000 /opt/plazma-dev/data
```

С рабочей машины, из ветки `dev` (dev-стенд выкладывается только из неё):

```bash
cp .env.dev.example .env.dev   # свой пароль и SESSION_SECRET, не как в проде
./deploy.sh dev-data           # остановить dev и взять копию прод-данных
./deploy.sh dev                # выложить и запустить
./deploy.sh dev-stop           # остановить, когда проверка закончена
```

Роутер dev живёт в прод-Traefik: чтобы он появился, нужен `./deploy.sh` на
прод (Traefik перечитывает `dynamic.yml` без перезапуска).

A-записи `DOMAIN` и `www.DOMAIN` должны указывать на сервер, порты 80 и 443
свободны — иначе Let's Encrypt не выдаст сертификат.

## Настройки сервера (`host/`)

| Файл | Куда | Зачем |
| --- | --- | --- |
| `iptables/rules.v4`, `rules.v6` | `/etc/plazma/` | INPUT: 22, 80, 443, zabbix только с адресов Timeweb |
| `iptables/plazma-firewall.service` | `/etc/systemd/system/` | грузит правила через `iptables-restore -n` до Docker |
| `fail2ban/jail.d/plazma.local`, `filter.d/traefik-auth.conf` | `/etc/fail2ban/` | sshd, перебор пароля входа (POST /sea/api/login и /api/login → 401, с параметрами в адресе тоже), recidive |
| `fail2ban/fail2ban.service.d/docker.conf` | `/etc/systemd/system/fail2ban.service.d/` | fail2ban стартует после Docker |
| `ssh/00-hardening.conf` | `/etc/ssh/sshd_config.d/` | вход только по ключу пользователем `user`, без root, проброса портов и сокетов |
| `docker/daemon.json` | `/etc/docker/` | `live-restore`, без userland-proxy, `no-new-privileges` |
| `monitoring/plazma-autoheal.*` | `/usr/local/sbin/plazma-autoheal`, `/etc/systemd/system/` | раз в минуту перезапускает контейнер со статусом unhealthy |
| `zabbix/timeweb.conf` | `/etc/zabbix/zabbix_agentd.d/` | настройки агента для мониторинга Timeweb (агент из repo.zabbix.com); команды и чтение файлов запрещены |
| `backup/plazma-backup.sh`, `.cron` | `/usr/local/sbin/plazma-backup`, `/etc/cron.d/plazma-backup` | ночью: архив `data/` в `/root/backup` (60 дней) и restic-снимок в S3; база — целостным снимком `snapshot.db` из контейнера (восстанавливать как `plazma.db`); по воскресеньям `restic check` 10 % данных |
| `backup/plazma-restore-check.sh` | `/usr/local/sbin/plazma-restore-check` | 1-го числа: восстанавливает последний снимок из S3 во временную папку и проверяет базу образом приложения |
| `backup/restic.env.example` | `/etc/plazma/restic.env` (root, 600) | адрес репозитория restic, его пароль и ключи S3 |
| `logrotate/plazma-traefik` | `/etc/logrotate.d/` | ротация access-лога Traefik |
| `sysctl/60-plazma-net.conf`, `journald/size.conf`, `apt/51plazma-unattended-upgrades` | `/etc/sysctl.d/`, `/etc/systemd/journald.conf.d/`, `/etc/apt/apt.conf.d/` | без ICMP-редиректов, журнал до 500 МБ, автообновления Docker; после нового ядра — перезагрузка в 04:30 |

`user` состоит в группе `docker`, чтобы `deploy.sh` работал без пароля sudo. Цена — владелец SSH-ключа фактически
root (через `docker run -v /:/host`), поэтому ключи держатся под паролем, а ключ потерянной машины сразу убирается из
`authorized_keys`.

Правила iptables трогают только цепочку INPUT
: FORWARD и NAT принадлежат
Docker. Не делайте `iptables -F`, `iptables-restore` без `-n` и
`netfilter-persistent save/reload` — это сотрёт цепочки Docker и fail2ban.
Перечитать правила: `systemctl restart plazma-firewall`. Если цепочки всё же
стёрты: `systemctl restart docker fail2ban`.

## Мониторинг

- `GET /healthz` отвечает `ok`, только если база отвечает и в `data/` можно
  писать; иначе 503. Его опрашивают healthcheck Docker и внешний монитор.
- Контейнер со статусом unhealthy перезапускает таймер `plazma-autoheal`
  (Docker без Swarm сам этого не делает), запись в `journalctl -t plazma-autoheal`.
- Снаружи сайт проверяет HetrixTools по `https://plazma.tukamat.ru/healthz`
  с уведомлением в Telegram; сервер и графики — мониторинг Timeweb через
  zabbix-агент. Бэкапы диска делает Timeweb.
- `GET /healthz/backup` отвечает 503 `stale: backup`, если последний удачный
  бэкап старше 26 часов, и `stale: restore`, если проверка восстановления
  старше 35 дней. Отметки пишут скрипты бэкапа в `data/backup-ok` и
  `data/restore-ok`. Его тоже опрашивает внешний монитор.
