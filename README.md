# plazma

Генератор PDF-отчётов «Результаты анализа воды морского аквариума» для
лаборатории ПЛАЗМА-МС: загружаете Excel с результатами, задаёте пороги
элементов, получаете PDF со шкалами. Один файл Excel — много проб: по каждой
пробе свой отчёт, все отмеченные можно выгрузить одним PDF или ZIP-архивом.
Работает на https://plazma.tukamat.ru.

Стек: Node.js (Express 5, ExcelJS), PDF рисует PDFKit со шрифтом Fira Sans,
страница — Vue 3 без сборки, впереди Traefik с сертификатом Let's Encrypt.
Всё в Docker Compose.

## Структура

| Путь | Что это |
| --- | --- |
| `app/server.js` | вход, API, отдача страниц |
| `app/lib/db.js` | хранилище на SQLite: настройки, загрузки с историей, правки проб, автоочистка, перенос данных 2.0.0 |
| `app/lib/samples.js` | пробы файла, разбор маркировки, чтение ячеек пробы с пересчётом формул |
| `app/lib/formula.js` | вычислитель формул Excel (солёность, фосфат) |
| `app/lib/report.js` | расчёт строки отчёта (общий для итога, «Значений» и PDF) |
| `app/lib/pdf.js` | вёрстка PDF на PDFKit, один или несколько отчётов в документе |
| `app/lib/session.js` | сессии: подписанная cookie на 30 дней |
| `app/bin/snapshot.js` | целостная копия базы для бэкапа |
| `app/test/` | тесты (`npm test`), обезличенный файл лаборатории в `fixtures/` |
| `app/views/` | страницы входа и работы с отчётами |
| `app/public/` | CSS, JS, Vue, шрифты и логотип для страниц (`/assets/…`) |
| `app/img/`, `app/fonts/` | картинки шкал и шрифты Fira Sans для PDF |
| `app/defaults/` | начальные `dia.json` и `rep.json` для новой базы |
| `data/` | рабочие данные: `plazma.db`, `session.json` (в git не попадает) |
| `traefik/` | `dynamic.yml` (прод и dev-стенд); `acme/` и `logs/` создаются на сервере |
| `host/` | настройки сервера: iptables, fail2ban, sshd, бэкап, logrotate |
| `deploy.sh` | выкладка на прод и dev-стенд |
| `docker-compose.dev.yml` | dev-стенд https://plazma-dev.tukamat.ru |
| `.specify/`, `specs/`, `.claude/skills/` | spec-kit: конституция, спецификации фич, команды `/speckit-*` |

## Как работают пробы

Лист `Results`: строка 3 — формулы солёности и фосфата, строка 4 —
строка-шаблон (копия одной пробы, на неё настроены элементы), ниже — пробы,
по одной в строке, в столбце A маркировка `1М23.11.2026 Семенов 9981`.

- Пробы — строки ниже строки-шаблона с непустой маркировкой (до 200). Если
  ниже пусто, проба одна — строка-шаблон, как раньше.
- Элемент, настроенный на строку-шаблон, для пробы из строки N читается из
  строки N. Формулы, ссылающиеся на шаблон (солёность, фосфат), считаются
  заново так, будто проба стоит на месте шаблона; поддерживаются арифметика,
  сравнения, AVERAGE, SUM, MIN, MAX, ROUND, INT, ABS, SQRT, LOG10, IF,
  IFERROR, AND, OR, NOT. Формула с чем-то другим даёт «нет данных».
- Из маркировки берутся «Отчет №» (`1М23.11.2026`), дата отбора и заказчик;
  их можно поправить, объём вводится вручную. Правки переходят в следующую
  загрузку для проб с той же маркировкой.
- Дата отчёта, дата анализа и прибор — общие и меняются только вручную.
- Пороги элементов — общие, на вкладке «Элементы и пороги».
- Значение элемента округляется до 3 знаков после запятой. Если в столбце
  «Знач. цифр» стоит число, то до стольких значащих цифр: у кремния `3`, и
  222.56 печатается как `223`, 1234.5 — как `1230`. Норма и превышение
  считаются по напечатанному числу.

## История загрузок

Каждый загруженный файл хранится в `plazma.db`. Когда загружают новый файл,
предыдущий замораживает снимок порогов и общих полей — с ними уходили его
отчёты. У архивной загрузки переключатель «на момент загрузки / текущие».
Готовые PDF и ZIP не хранятся, собираются заново. Имя файла — дата выгрузки
по Москве, `ДЗ` и маркировка пробы (`2026_11_28_ДЗ_1М18.11.2026 Точаев.pdf`),
у общего PDF и ZIP — имя Excel без `.xlsx`.

Автоочистка при старте и после каждой загрузки удаляет загрузки старше
`HISTORY_KEEP_DAYS` дней и самые старые сверх `HISTORY_KEEP_MB` МБ; последняя
не удаляется никогда. Место возвращается диску (`auto_vacuum = INCREMENTAL`).

При первом старте новой версии данные 2.0.0 (`dia.json`, `rep.json`,
`upload.xlsx`, `upload.json`) переносятся в `plazma.db`; старые файлы
остаются как есть и больше не читаются.

## Переменные окружения

Файл `.env` в корне (пример — `.env.example`):

| Переменная | Назначение |
| --- | --- |
| `DOMAIN` | домен, на него выпускается сертификат |
| `ACME_EMAIL` | почта для уведомлений Let's Encrypt |
| `APP_USER`, `APP_PASSWORD` | логин и пароль для входа на страницу |
| `SESSION_SECRET` | ключ подписи cookie, `openssl rand -hex 32`; смена завершает все сессии |
| `HISTORY_KEEP_DAYS`, `HISTORY_KEEP_MB` | срок и объём истории загрузок, по умолчанию 365 и 50 |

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
`traefik/logs/`, spec-kit и `.env*`), отдельно кладёт `.env` и пересобирает
контейнеры на сервере.

## Тесты

```bash
cd app && npm ci && npm test
```

`node:test`, без зависимостей, ~20 с:

| Файл | Что проверяет |
| --- | --- |
| `formula.test.js` | вычислитель формул Excel: арифметика, ROUND, IF/IFERROR, диапазоны, ошибки |
| `report.test.js` | разбор чисел и ячеек, статусы элемента, множитель, шкала |
| `samples.test.js` | поиск проб, маркировка, значения строки пробы, солёность и фосфат всех 33 проб против формул Excel, shared formula, циклы |
| `db.test.js` | настройки и конфликт `rev`, история, снимок, автоочистка, перенос данных 2.0.0 |
| `session.test.js` | вход, подпись и срок cookie, «выйти везде», смена пароля |
| `pdf.test.js` | страницы и заголовок PDF, несколько отчётов в документе |
| `server.test.js` | настоящий `server.js` на временной папке: вход, Origin, загрузка (бомба, > 5 МБ), пробы, PDF, ZIP, 503 при второй выгрузке, история, запуск с битыми данными |
| `template.test.js` | шаблон страницы компилируется Vue, все имена из шаблона есть в компоненте |
| `repo.test.js` | синтаксис скриптов и модулей, `deploy.sh` и ignore-файлы не пропускают секреты |

Локальный запуск: `DATA_DIR=$(mktemp -d) APP_USER=lab APP_PASSWORD=test
SESSION_SECRET=$(openssl rand -hex 32) COOKIE_SECURE=false node server.js`,
дальше http://localhost:3001.

## Dev-стенд

https://plazma-dev.tukamat.ru — копия приложения рядом с продом, для проверки
перед выкладкой. Отдельная папка `/opt/plazma-dev`, свои данные и пароль;
сеть и Traefik — прода (роутер `plazma-dev` в `traefik/dynamic.yml`, без
запущенного dev отвечает 502). На сервере 1 ГБ RAM, поэтому dev поднимается
по необходимости и получает лимит 256 МБ.

Первый раз на сервере:

```bash
sudo install -d -o user -g user /opt/plazma-dev
sudo install -d -o 1000 -g 1000 /opt/plazma-dev/data
```

С рабочей машины:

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
| `fail2ban/jail.d/plazma.local`, `filter.d/traefik-auth.conf` | `/etc/fail2ban/` | sshd, перебор пароля входа (любой POST → 401), recidive |
| `fail2ban/fail2ban.service.d/docker.conf` | `/etc/systemd/system/fail2ban.service.d/` | fail2ban стартует после Docker |
| `ssh/00-hardening.conf` | `/etc/ssh/sshd_config.d/` | вход только по ключу пользователем `user`, без root и проброса портов |
| `docker/daemon.json` | `/etc/docker/` | `live-restore`, без userland-proxy, `no-new-privileges` |
| `monitoring/plazma-autoheal.*` | `/usr/local/sbin/plazma-autoheal`, `/etc/systemd/system/` | раз в минуту перезапускает контейнер со статусом unhealthy |
| `zabbix/timeweb.conf` | `/etc/zabbix/zabbix_agentd.d/` | настройки агента для мониторинга Timeweb (агент из repo.zabbix.com) |
| `backup/plazma-backup.sh`, `.cron` | `/usr/local/sbin/plazma-backup`, `/etc/cron.d/plazma-backup` | ежедневный архив `data/` в `/root/backup`, 60 дней; база — целостным снимком `snapshot.db` из контейнера (восстанавливать как `plazma.db`) |
| `logrotate/plazma-traefik` | `/etc/logrotate.d/` | ротация access-лога Traefik |
| `sysctl/60-plazma-net.conf`, `journald/size.conf`, `apt/51plazma-unattended-upgrades` | `/etc/sysctl.d/`, `/etc/systemd/journald.conf.d/`, `/etc/apt/apt.conf.d/` | без ICMP-редиректов, журнал до 500 МБ, автообновления Docker |

Правила iptables трогают только цепочку INPUT: FORWARD и NAT принадлежат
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
