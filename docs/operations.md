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
— версия, коммит и значок тестов GitHub (`app/build.json`: для прода его пишет CI при сборке образа, для dev — `deploy.sh`).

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
`traefik/logs/`, spec-kit и `.env*`), отдельно кладёт `.env`, скачивает образ
приложения из GHCR и перезапускает контейнеры. Образ на сервере не собирается.

## Релиз и откат

Версия живёт в одном месте — теге образа в `docker-compose.yml`
(`ghcr.io/tukamatii/plazma-ms:${PLAZMA_VERSION:-X.Y.Z}`). Порядок выпуска:

1. Ветка проверена на dev-стенде и влита в `main`, в `docker-compose.yml` новая версия.
2. Тег `vX.Y.Z` на этом коммите и `git push origin vX.Y.Z`.
3. CI (`.github/workflows/release.yml`) проверяет, что тег совпадает с версией в
   `docker-compose.yml`, гоняет тесты, собирает образ с `app/build.json`, запускает его
   read-only и гоняет по нему e2e (`e2e/`, Playwright), и только потом публикует
   `ghcr.io/tukamatii/plazma-ms:X.Y.Z`. Упал e2e — образ не публикуется. Опубликованную
   версию CI не перезаписывает.
4. `./deploy.sh` — прод скачивает образ и перезапускается.

Пробный прогон без публикации: Actions → «Образ в GHCR» → Run workflow, в поле тега —
ветка, галочка «Пробный прогон». Собирает образ и гоняет e2e, в GHCR ничего не уходит.

Пакет в GHCR публичный, сервер скачивает образ без токена. Собрать образ для старого
тега — Actions → «Образ в GHCR» → Run workflow с тегом, например `v2.3.1`.

Откат на любую опубликованную версию, без смены файлов проекта на сервере:

```bash
./deploy.sh rollback 2.3.1
```

Откат держится до следующего `./deploy.sh`: тот снова поднимет версию из
`docker-compose.yml`. Проверено 17.12.2026 на проде: откат 2.4.0 → 2.3.1 — 11 с до ответа
`/healthz`, возврат на 2.4.0 — 7 с. Перед откатом через изменение схемы базы — восстановить
базу из бэкапа той же даты (см. «Бэкапы»).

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
- Снаружи сайт проверяет Gatus на отдельном сервере (демо-стенд webops-test,
  проверки в `compose/monitoring/live/tukamat.yaml` репозитория
  [webops-stack](https://github.com/tukamatii/webops-stack)): `/healthz` раз в минуту,
  срок сертификата, уведомления в Telegram. Сервер и графики — мониторинг Timeweb
  через zabbix-агент. Бэкапы диска делает Timeweb.
- `GET /healthz/backup` отвечает 503 `stale: backup`, если последний удачный
  бэкап старше 26 часов, и `stale: restore`, если проверка восстановления
  старше 35 дней. Отметки пишут скрипты бэкапа в `data/backup-ok` и
  `data/restore-ok`. Gatus опрашивает его раз в 10 минут.

## Бэкапы

| Что | Где | Сколько хранится |
| --- | --- | --- |
| архив `data/` каждую ночь в 00:00 | `/root/backup/дд-мм-гг.tgz` на этом же сервере | 60 дней |
| снимок restic той же ночью | S3 Timeweb `tukamat-plazma-backups`, регион ru-1 (Санкт-Петербург; сервер — ru-3, Москва) | 7 дневных, 4 недельных, 6 месячных |
| диск сервера целиком | бэкапы Timeweb | по тарифу Timeweb |

База попадает в бэкап целостным снимком `snapshot.db` (`bin/snapshot.js` в работающем контейнере), а не
копией файла `plazma.db` посреди записи. Снимки restic зашифрованы паролем репозитория: без него данные в
бакете не прочитать. Пароль лежит в `/etc/plazma/restic.env` и отдельно у владельца в менеджере паролей —
без второй копии потеря сервера означает и потерю бэкапов.

Проверки:

- по воскресеньям в 03:30 `restic check --read-data-subset 10%` читает из бакета десятую часть данных
  (`journalctl -t plazma-restic-check`);
- 1-го числа в 05:00 `plazma-restore-check` восстанавливает последний снимок во временную папку и проверяет
  базу образом приложения: `PRAGMA integrity_check` и число записей (`journalctl -t plazma-restore-check`);
- `/healthz/backup` краснеет, если ночной бэкап или проверка восстановления не прошли (см. «Мониторинг»).

Ключ S3 у Timeweb один на весь аккаунт: с ним можно удалить объекты и в других бакетах аккаунта. Читать
снимки он не даёт (они зашифрованы), но удалить их — даёт. Поэтому на сервере он лежит только в
`/etc/plazma/restic.env` (root, 600), а вторая копия бэкапа — диск сервера у Timeweb.

### Восстановление

На сервере, под root. Последний снимок; другой — по ID из `restic snapshots`:

```bash
set -a; . /etc/plazma/restic.env; set +a
restic snapshots
t=$(mktemp -d)
restic restore latest --tag nightly --target "$t"
cd /opt/plazma && docker compose stop plazma
rsync -a --delete "$t/opt/plazma/data/" /opt/plazma/data/
mv -f /opt/plazma/data/snapshot.db /opt/plazma/data/plazma.db
chown -R 1000:1000 /opt/plazma/data && chmod 700 /opt/plazma/data
docker compose start plazma && rm -rf "$t"
```

Без S3 то же делается из `/root/backup/дд-мм-гг.tgz`: распаковать, `snapshot.db` переименовать в `plazma.db`.

Учения 17.12.2026: снимок из S3 развёрнут в данные dev-стенда, тот поднят на ветке 2.4.0. Данные из
бакета — меньше секунды (1,5 МБ), до ответа `/healthz` dev-стенда вместе со сборкой образа — 24 с.
`integrity_check` — ok, записей столько же, сколько в проде (загрузок 4, протоколов КХА 3, номеров проб 57),
остальные файлы `data/` совпали с продом побайтно; страницы, PDF и ZIP открылись без ошибок в консоли.
