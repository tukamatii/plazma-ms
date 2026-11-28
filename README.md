# plazma

Генератор PDF-отчётов «Результаты анализа воды морского аквариума» для
лаборатории ПЛАЗМА-МС: загружаете Excel с результатами, задаёте пороги
элементов, получаете PDF со шкалами. Работает на https://plazma.tukamat.ru.

Стек: Node.js (Express, ExcelJS), PDF рендерит Chromium через puppeteer-core,
впереди Traefik с сертификатом Let's Encrypt. Всё в Docker Compose.

## Структура

| Путь | Что это |
| --- | --- |
| `app/server.js` | API и рендер PDF |
| `app/public/` | фронтенд (Vue), отдаётся без авторизации |
| `app/tpl.html`, `app/dia.html` | шаблоны отчёта и одной шкалы |
| `app/defaults/` | начальные `dia.json` и `rep.json`, копируются в `data/` при первом старте |
| `data/` | рабочие данные: `dia.json`, `rep.json`, `upload.xlsx` (в git не попадает) |
| `traefik/` | `dynamic.yml`; `acme/` и `logs/` создаются на сервере |
| `host/` | настройки сервера: iptables, fail2ban, sshd, бэкап, logrotate |
| `deploy.sh` | выкладка на сервер |

## Переменные окружения

Файл `.env` в корне (пример — `.env.example`):

| Переменная | Назначение |
| --- | --- |
| `DOMAIN` | домен, на него выпускается сертификат |
| `ACME_EMAIL` | почта для уведомлений Let's Encrypt |
| `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD` | логин и пароль к API |

## Запуск

Сервер: Ubuntu 24.04, Docker из официального репозитория, проект в `/opt/plazma`.
Первый запуск — `data/` создать заранее, иначе Docker создаст её от root
и приложение не сможет писать (контейнер работает под uid 1000):

```bash
sudo install -d -o user -g user /opt/plazma
sudo install -d -o 1000 -g 1000 /opt/plazma/data
# перенос данных со старой установки
sudo cp /root/server/{dia.json,rep.json,upload.xlsx} /opt/plazma/data/
sudo chown 1000:1000 /opt/plazma/data/*
```

Дальше с рабочей машины (нужен `Host plazma` в `~/.ssh/config` и `.env`):

```bash
cp .env.example .env   # заполнить
./deploy.sh
```

`deploy.sh` копирует проект rsync'ом (без `data/`, `traefik/acme/`,
`traefik/logs/`) и пересобирает контейнеры на сервере.

A-записи `DOMAIN` и `www.DOMAIN` должны указывать на сервер, порты 80 и 443
свободны — иначе Let's Encrypt не выдаст сертификат.

## Настройки сервера (`host/`)

| Файл | Куда | Зачем |
| --- | --- | --- |
| `iptables/rules.v4`, `rules.v6` | `/etc/plazma/` | INPUT: 22, 80, 443, zabbix только с адресов Timeweb |
| `iptables/plazma-firewall.service` | `/etc/systemd/system/` | грузит правила через `iptables-restore -n` до Docker |
| `fail2ban/jail.d/plazma.local`, `filter.d/traefik-auth.conf` | `/etc/fail2ban/` | sshd, перебор basic auth, recidive |
| `fail2ban/fail2ban.service.d/docker.conf` | `/etc/systemd/system/fail2ban.service.d/` | fail2ban стартует после Docker |
| `logrotate/plazma-traefik` | `/etc/logrotate.d/` | ротация access-лога Traefik |
| `backup/plazma-backup.sh`, `.cron` | `/usr/local/sbin/plazma-backup`, `/etc/cron.d/plazma-backup` | ежедневная копия `dia.json` в `/root/backup`, 60 дней |
| `sshd-hardening.conf` | `/etc/ssh/sshd_config.d/00-hardening.conf` | вход только по ключу, без root |

Правила iptables трогают только цепочку INPUT: FORWARD и NAT принадлежат
Docker. Не делайте `iptables -F`, `iptables-restore` без `-n` и
`netfilter-persistent save/reload` — это сотрёт цепочки Docker и fail2ban.
Перечитать правила: `systemctl restart plazma-firewall`. Если цепочки всё же
стёрты: `systemctl restart docker fail2ban`.

## Отличия от старой версии (pm2 + nginx + html-pdf)

- PDF рендерит Chromium вместо phantomjs: phantomjs на Alpine не работает.
  Геометрия сохранена (`scale: 96/72`), из шаблонов убран `display: flex`,
  который phantomjs игнорировал.
- Шапка отчёта после рестарта берётся из `rep.json`, раньше до первой
  загрузки печатались `{{repNumber}}` и т.п.
- Ошибка записи или битый JSON в `/api/upload` больше не роняет процесс.
- Пароль basic auth — в `.env`, а не в коде.
- Пользовательские данные в шаблоне PDF экранируются (в названиях элементов
  разрешены только `<sub>`/`<sup>`), сеть Chromium отключена.
- PDF рендерятся по одному, при очереди больше трёх — 503.
- `dia.json`, `rep.json`, `upload.xlsx` пишутся атомарно (через `.tmp` и rename).
