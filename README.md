# plazma

Генератор PDF-отчётов «Результаты анализа воды морского аквариума» для
лаборатории ПЛАЗМА-МС: загружаете Excel с результатами, задаёте пороги
элементов, получаете PDF со шкалами. Работает на https://plazma.tukamat.ru.

Стек: Node.js (Express 5, ExcelJS), PDF рисует PDFKit со шрифтом Fira Sans,
страница — Vue 3 без сборки, впереди Traefik с сертификатом Let's Encrypt.
Всё в Docker Compose.

## Структура

| Путь | Что это |
| --- | --- |
| `app/server.js` | вход, API, отдача страниц |
| `app/lib/report.js` | расчёт строки отчёта из ячейки Excel (общий для предпросмотра и PDF) |
| `app/lib/pdf.js` | вёрстка PDF на PDFKit |
| `app/lib/session.js` | сессии: подписанная cookie на 30 дней |
| `app/views/` | страницы входа и работы с отчётом |
| `app/public/` | CSS, JS, Vue, шрифты и логотип для страниц (`/assets/…`) |
| `app/img/`, `app/fonts/` | картинки шкал и шрифты Fira Sans для PDF |
| `app/defaults/` | начальные `dia.json` и `rep.json`, копируются в `data/` при первом старте |
| `data/` | рабочие данные: `dia.json`, `rep.json`, `upload.xlsx`, `upload.json` (в git не попадает) |
| `traefik/` | `dynamic.yml`; `acme/` и `logs/` создаются на сервере |
| `host/` | настройки сервера: iptables, fail2ban, sshd, бэкап, logrotate |
| `deploy.sh` | выкладка на сервер |

## Переменные окружения

Файл `.env` в корне (пример — `.env.example`):

| Переменная | Назначение |
| --- | --- |
| `DOMAIN` | домен, на него выпускается сертификат |
| `ACME_EMAIL` | почта для уведомлений Let's Encrypt |
| `APP_USER`, `APP_PASSWORD` | логин и пароль для входа на страницу |
| `SESSION_SECRET` | ключ подписи cookie, `openssl rand -hex 32`; смена завершает все сессии |

Сессия живёт 30 дней. Смена `APP_PASSWORD` тоже завершает все сессии.
Неверный пароль отвечает 401 на `POST /api/login` — по этим строкам access-лога
fail2ban банит перебор.

## Запуск

Сервер: Ubuntu 24.04, Docker из официального репозитория, проект в `/opt/plazma`.
Первый запуск — `data/` создать заранее, иначе Docker создаст её от root
и приложение не сможет писать (контейнер работает под uid 1000):

```bash
sudo install -d -o user -g user /opt/plazma
sudo install -d -o 1000 -g 1000 /opt/plazma/data
# Traefik работает под nobody (65534): ему нужны сертификаты и логи
sudo install -d -m 700 -o 65534 -g 65534 /opt/plazma/traefik/acme
sudo install -d -o 65534 -g 65534 /opt/plazma/traefik/logs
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
| `fail2ban/jail.d/plazma.local`, `filter.d/traefik-auth.conf` | `/etc/fail2ban/` | sshd, перебор пароля входа (любой POST → 401), recidive |
| `fail2ban/fail2ban.service.d/docker.conf` | `/etc/systemd/system/fail2ban.service.d/` | fail2ban стартует после Docker |
| `ssh/00-hardening.conf` | `/etc/ssh/sshd_config.d/` | вход только по ключу пользователем `user`, без root и проброса портов |
| `docker/daemon.json` | `/etc/docker/` | `live-restore`, без userland-proxy, `no-new-privileges` |
| `monitoring/plazma-autoheal.*` | `/usr/local/sbin/plazma-autoheal`, `/etc/systemd/system/` | раз в минуту перезапускает контейнер со статусом unhealthy |
| `zabbix/timeweb.conf` | `/etc/zabbix/zabbix_agentd.d/` | настройки агента для мониторинга Timeweb (агент из repo.zabbix.com) |
| `backup/plazma-backup.sh`, `.cron` | `/usr/local/sbin/plazma-backup`, `/etc/cron.d/plazma-backup` | ежедневный архив `data/` в `/root/backup`, 60 дней |
| `logrotate/plazma-traefik` | `/etc/logrotate.d/` | ротация access-лога Traefik |
| `sysctl/60-plazma-net.conf`, `journald/size.conf`, `apt/51plazma-unattended-upgrades` | `/etc/sysctl.d/`, `/etc/systemd/journald.conf.d/`, `/etc/apt/apt.conf.d/` | без ICMP-редиректов, журнал до 500 МБ, автообновления Docker |

Правила iptables трогают только цепочку INPUT: FORWARD и NAT принадлежат
Docker. Не делайте `iptables -F`, `iptables-restore` без `-n` и
`netfilter-persistent save/reload` — это сотрёт цепочки Docker и fail2ban.
Перечитать правила: `systemctl restart plazma-firewall`. Если цепочки всё же
стёрты: `systemctl restart docker fail2ban`.

## Мониторинг

- `GET /healthz` отвечает `ok`, только если данные читаются и в `data/` можно
  писать; иначе 503. Его опрашивают healthcheck Docker и внешний монитор.
- Контейнер со статусом unhealthy перезапускает таймер `plazma-autoheal`
  (Docker без Swarm сам этого не делает), запись в `journalctl -t plazma-autoheal`.
- Снаружи сайт проверяет HetrixTools по `https://plazma.tukamat.ru/healthz`
  с уведомлением в Telegram; сервер и графики — мониторинг Timeweb через
  zabbix-агент. Бэкапы диска делает Timeweb.

## Отличия от старой версии (pm2 + nginx + html-pdf)

- PDF рисует PDFKit, без браузера: образ 344 МБ вместо 1,6 ГБ, PDF за ~0,3 с,
  контейнер держится в пределах ~110 МБ. Формат A4, шрифт Fira Sans встроен.
  Геометрия шкал взята из старого HTML-шаблона.
- Вход через страницу и cookie вместо basic auth. Изменяющие запросы
  принимаются только как JSON или xlsx и только со своего сайта (`Origin`
  сверяется с `https://DOMAIN`, cookie `__Host-…; SameSite=Strict`). «Выйти»
  завершает все сессии.
- Excel до 5 МБ; размер после распаковки проверяется по оглавлению архива до
  разбора, чтобы xlsx-бомба не съела память. PDF собираются по одному, при
  очереди больше трёх — 503.
- На странице видно значение каждого элемента из Excel и его статус до
  открытия PDF; настройки сохраняются сами; Excel можно перетащить в окно;
  порядок строк меняется перетаскиванием или Alt+↑/↓; PDF открывается
  ссылкой по последнему загруженному файлу.
- Пустая ячейка, текст или формула без посчитанного значения печатаются как
  «нет данных», а не «0 / Пониженное содержание». Числа в тексте понимают
  запятую (`1,5`), знак и экспоненту.
- Блок элемента не разрывается между страницами, «Отступ» для переноса на
  новую страницу больше не нужен.
- Формулы в названиях хранятся тегами `<sub>`/`<sup>`, на странице
  показываются символами (SO₄²⁻).
- `dia.json`, `rep.json`, `upload.xlsx` пишутся атомарно; входные данные
  проверяются, Excel перед сохранением читается целиком.
- Шапка отчёта после рестарта берётся из `rep.json`; пароль — в `.env`.
