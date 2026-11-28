# Implementation Plan: Много проб из одного Excel

**Branch**: `001-multi-sample-reports` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-multi-sample-reports/spec.md`

## Summary

Один загруженный Excel даёт список проб (строки ниже строки-шаблона). Значения каждой пробы
читаются из её строки, формулы (солёность, фосфат) пересчитываются своим вычислителем так,
будто проба стоит в строке-шаблоне. По каждой пробе — PDF, по отмеченным — общий PDF и ZIP.
Пороги — отдельная вкладка, значения пробы — диалог. Данные переезжают из JSON-файлов в
встроенный SQLite с историей загрузок, автоочисткой (365 дней / 50 МБ) и целостным снимком
для бэкапа. Архивная загрузка хранит снимок порогов и общих полей на момент смены файла;
переключатель выбирает снимок или текущие настройки. Подробности решений — [research.md](research.md).

## Technical Context

**Language/Version**: Node.js 24 (образ `node:24.22.3-alpine3.24`), локально 22.22; CommonJS

**Primary Dependencies**: Express 5.3, ExcelJS 4.4, PDFKit 0.20, JSZip 3.10 (уже есть); Vue 3.5 без сборки. Новых npm-зависимостей нет.

**Storage**: `node:sqlite` (`DatabaseSync`), файл `data/plazma.db`; `session.json` остаётся файлом

**Testing**: `node:test` + `node:assert`, `npm test`; фикстура — обезличенная копия файла лаборатории

**Target Platform**: Linux, Docker, контейнер read-only, uid 1000, лимит 320 МБ / куча 192 МБ

**Project Type**: веб-приложение (сервер + одна страница)

**Performance Goals**: 33 пробы — общий PDF/ZIP ≤ 30 с, `/healthz` отвечает во время сборки; список проб с итогами ≤ 1 с

**Constraints**: ≤ 200 проб; ≤ 2 разобранные книги в памяти; данные ≤ 55 МБ; ответ ≤ 60 с (Traefik)

**Scale/Scope**: 1 пользователь, десятки загрузок в месяц, ~60 элементов, ~33 пробы в файле

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота, минимум зависимостей | ✅ встроенные `node:sqlite`, `node:test`; свой вычислитель формул вместо пакета с 4 зависимостями (R5) | ✅ новых пакетов нет |
| II. Безопасность не ниже 2.0.0 | ✅ проверки загрузки, Origin, сессии сохраняются; новые маршруты под той же защитой; `:id`/`:row` — целые числа | ✅ контракт [api.md](contracts/api.md) |
| III. Целостность данных | ✅ транзакции, `rev` против затирания, идемпотентная миграция, снимок через backup API | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ `drawHeader`/`drawRow` не меняются; общий PDF — те же отчёты подряд; один `computeDia` для итога, «Значений» и PDF | ✅ |
| V. Русский интерфейс, доступность | ✅ вкладки `tablist`, `<dialog>`, клавиатура, aria-live | ✅ |
| VI. Проверка перед сдачей | ✅ тесты формул, проб, хранилища, миграции; [quickstart.md](quickstart.md) | ✅ |
| Порядок работы: без деплоя | ✅ изменение `host/backup/plazma-backup.sh` только в репозитории | ✅ |

Нарушений нет, Complexity Tracking не заполняется.

## Project Structure

### Documentation (this feature)

```text
specs/001-multi-sample-reports/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/api.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
app/
├── server.js            # маршруты по contracts/api.md; без чтения JSON-файлов
├── bin/
│   └── snapshot.js      # новый: целостная копия базы для бэкапа (R4)
├── lib/
│   ├── db.js            # новый: схема, миграция из JSON, settings/uploads/sample_edits, prune()
│   ├── formula.js       # новый: вычислитель формул Excel (R5)
│   ├── samples.js       # новый: поиск проб, разбор маркировки, читатель ячеек пробы, итоги
│   ├── report.js        # computeDia(dia, read) — читатель вместо книги
│   ├── pdf.js           # renderReports([...]) — несколько отчётов в одном документе
│   └── session.js       # без изменений
├── public/
│   ├── app.js           # вкладки, список проб, история, диалог «Значения», выгрузка
│   ├── app.css, main.css
├── views/index.html
├── test/
│   ├── fixtures/results.xlsx
│   ├── formula.test.js
│   ├── samples.test.js
│   └── db.test.js
└── package.json         # "test": "node --test test/"
host/backup/plazma-backup.sh   # снимок через docker exec перед tar
docker-compose.dev.yml         # dev-стенд: только приложение, внешняя сеть прода
traefik/dynamic.yml            # + роутер plazma-dev.tukamat.ru
deploy.sh                      # + цель dev
.env.dev.example               # пример окружения dev-стенда
.dockerignore                  # + app/test
README.md                      # хранение, история, автоочистка, бэкап, тесты
```

**Structure Decision**: структура проекта сохраняется (`app/` — сервер и страница). Новые
модули в `app/lib/` по одной ответственности: хранилище, формулы, пробы.

## Dev-стенд plazma-dev.tukamat.ru

Проверка и выкатка идут через отдельный контейнер на том же сервере, прод не трогаем.

- Отдельная копия проекта `/opt/plazma-dev` со своим compose-проектом `plazma-dev`: только
  сервис приложения `plazma-dev` (без своего Traefik), свои `data/`, `.env` с отдельными
  `APP_PASSWORD` и `SESSION_SECRET`, `PUBLIC_ORIGIN=https://plazma-dev.tukamat.ru`.
- Данные dev — копия `/opt/plazma/data` прода: так перенос 2.0.0 проверяется на настоящих
  порогах. `deploy.sh dev-data` копирует свежие данные прода в dev (dev при этом
  останавливается, текущие dev-данные затираются).
- Dev включается по необходимости: `deploy.sh dev` поднимает, `deploy.sh dev-stop`
  останавливает. Сервер не апгрейдим.
- Сеть — внешняя `plazma_plazma-network` прода, чтобы общий Traefik достучался до
  `http://plazma-dev:3001`.
- В `traefik/dynamic.yml` (прод) — роутер `Host(\`plazma-dev.tukamat.ru\`)` → сервис
  `plazma-dev` с теми же middleware и `certResolver: le`. Пока dev-контейнер не запущен,
  роутер отвечает 502 — прод это не затрагивает.
- DNS: `plazma-dev.tukamat.ru` уже указывает на сервер (200.165.226.230).
- Ресурсы: на сервере 1 ГБ RAM (доступно ~517 МБ), 1 CPU. Dev получает лимит 256 МБ и кучу
  160 МБ; прод 320 МБ без изменений. Тяжёлая выгрузка в обоих одновременно может уйти в swap.
- `deploy.sh dev` — rsync в `/opt/plazma-dev` и `docker compose -p plazma-dev -f
  docker-compose.dev.yml up -d --build`. Прод-выкладка (`deploy.sh` без аргумента) — как
  раньше.
- fail2ban: неверные пароли на dev попадают в тот же access-лог Traefik и банятся так же.
- Каждая выкладка (и на dev, и на прод) — только с согласия владельца в момент выкладки.

## Порядок реализации

1. `formula.js` + тесты на формулах файла (черновик уже есть, переписывается под R5).
2. `samples.js` + `report.js` (читатель) + тесты: 33 пробы, значения строк 9, фосфат, солёность
   сверяется с ROUND по правилам Excel.
3. `db.js` + миграция + `prune()` + тесты.
4. `server.js`: новые маршруты, удаление старых, `/healthz`.
5. `pdf.js`: несколько отчётов, уступка циклу событий; ZIP.
6. Страница: вкладки, пробы, история, диалог, выгрузка, конфликт `rev`.
7. `snapshot.js`, скрипт бэкапа, `.dockerignore`, README.
8. Проверка по quickstart локально.
9. Dev-стенд: `docker-compose.dev.yml`, роутер Traefik, `deploy.sh dev`; выкладка на dev и
   проверка там — с согласия владельца.

## Complexity Tracking

Нарушений конституции нет.
