---

description: "Задачи фичи «Много проб из одного Excel»"
---

# Tasks: Много проб из одного Excel

**Input**: Design documents from `/specs/001-multi-sample-reports/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): чистая логика — `node:test`.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1…US6)

---

## Phase 1: Setup

- [X] T001 Добавить скрипт `"test": "node --test test/"` в app/package.json
- [X] T002 [P] Добавить `app/test` в .dockerignore
- [X] T003 [P] Создать обезличенную фикстуру app/test/fixtures/results.xlsx из присланного файла: только лист `Results`, в столбце A фамилии → «Клиент N», номер пробы и дата сохранены (research R9); скрипт генерации не коммитить

---

## Phase 2: Foundational

**Purpose**: хранилище и читатель ячеек пробы — нужны всем историям.

- [X] T004 Создать app/lib/db.js: открытие `DatabaseSync` с `auto_vacuum=INCREMENTAL`, `foreign_keys=ON`, `busy_timeout=5000`, схема v1 (`user_version`): data-model.md `settings.key`, `settings.value`, `settings.rev`, `uploads.*`, `sample_edits.*` (PK, FK ON DELETE CASCADE)
- [X] T005 В app/lib/db.js: `getSettings()`, `saveSettings({common, commonRev, elements, elementsRev})` в транзакции с проверкой `rev` (research R7) и ошибкой конфликта; валидация по data-model.md `settings.value` (elements ≤ 500, строки ≤ 500)
- [X] T006 В app/lib/db.js: `addUpload({name, xlsx})`, `listUploads()`, `getUpload(id)` (с BLOB), `currentUploadId()`, `deleteUpload(id)` (не текущую), по data-model.md `uploads.name` (≤ 200, без управляющих символов), `uploads.uploaded_at`, `uploads.size`
- [X] T007 Создать app/lib/samples.js: `cellReader(workbook, { sheet, templateRow, sampleRow })` — для `sampleRow === templateRow` поведение 2.0.0 (значения, посчитанные Excel); иначе строка-шаблон на листе `sheet` подменяется строкой пробы; ячейки без формулы — как `cellValue` в app/lib/report.js
- [X] T008 Перевести `computeDia(dia, read)` в app/lib/report.js на читатель ячеек вместо книги; `cellValue` оставить для читателя
- [X] T009 Перевести app/lib/pdf.js на `computeDia(dia, read)`; `renderReport({arrDia, rep, read})`
- [X] T010 [P] Тесты app/test/db.test.js: схема, settings с `rev` и конфликтом, uploads CRUD, запрет удаления текущей, каскад правок

**Checkpoint**: хранилище и читатель готовы.

---

## Phase 3: User Story 1 — Отчёты по всем пробам из одного файла (P1) 🎯 MVP

**Goal**: загрузка файла → список проб с правками → PDF любой пробы.

**Independent Test**: quickstart сценарии 1, 2, 6, 11.

- [X] T011 [P] [US1] Тесты app/test/samples.test.js: на фикстуре 33 пробы (строки 7–39), строки 4–6 не пробы; файл только со строкой 4 → одна проба; разбор маркировки (`1М23.11.2026 …`, `1М8.11.2026` → `08.11.2026`, без даты); лимит 200 и `warning`; натрий строки 9 = 9.87
- [X] T012 [US1] В app/lib/samples.js: `parseMark(mark)` и `findSamples(workbook, common)` по data-model.md «Проба» (поиск, значения по умолчанию: `number` — маркировка до заказчика, `warning`)
- [X] T013 [US1] В app/lib/samples.js: `buildSamples(workbook, common, elements, edits)` — проба ∪ правки (data-model.md `sample_edits.number`, `sample_edits.zakaz4ik`, `sample_edits.dateOtb`, `sample_edits.obem`, `sample_edits.skip`) + `counts`; `sampleValues(...)` для одной пробы
- [X] T014 [US1] В app/lib/db.js: `getEdits(uploadId)`, `saveEdits(uploadId, edits)` — upsert по `(upload_id, mark)`, хранить только отличия от значений по умолчанию, пустую строку правок удалять; `addUpload` копирует правки предыдущей загрузки для маркировок нового файла (FR-005)
- [X] T015 [US1] В app/server.js: открыть базу через app/lib/db.js, LRU на 2 разобранные книги по id загрузки (research R6), маршруты `GET/PUT /api/settings`, `GET/POST /api/uploads`, `GET/PATCH /api/uploads/:id/samples`, `GET /api/uploads/:id/samples/:row/values`, `GET /api/uploads/:id/samples/:row/pdf` по contracts/api.md; `:id`/`:row` — положительные целые; удалить `/api/state`, `/api/excel`, `/api/pdf`, старый `/api/settings`; `/healthz` — `SELECT 1` и запись в `data/`
- [X] T016 [US1] В app/views/index.html и app/public/app.js: шаг 1 — общие поля (дата отчёта, дата анализа, прибор) и поиск проб (лист, столбец маркировки, строка-шаблон, найдено проб, предупреждения); шаг 2 — загрузка в `POST /api/uploads`; шаг 3 — таблица проб: флажок, маркировка, номер, заказчик, дата отбора, объём, итог-чипы, кнопка «PDF»; автосохранение `PUT /api/settings` (только изменённое, с `rev`) и `PATCH …/samples` (только изменённые пробы); убрать подстановку сегодняшней даты при открытии (research R8b)
- [X] T017 [US1] В app/public/main.css: стили таблицы проб и текущей строки в стиле реестра элементов; телефонная ширина без горизонтальной прокрутки страницы

**Checkpoint**: MVP — отчёты по каждой пробе (без пересчёта формул для строк ≠ шаблона).

---

## Phase 4: User Story 2 — Солёность и фосфат для каждой пробы (P1)

**Goal**: формулы, ссылающиеся на строку-шаблон, считаются для каждой пробы.

**Independent Test**: quickstart сценарии 3, 4, 5.

- [X] T018 [P] [US2] Тесты app/test/formula.test.js: арифметика и приоритеты, `%`, `&`, сравнения текста без регистра, диапазоны, AVERAGE/SUM/MIN/MAX по диапазону игнорируют текст, ROUND половина от нуля и отрицательные разряды, INT/LOG10/ABS, ленивые IF/IFERROR, `#DIV/0!`/`#VALUE!`/`#NAME?`, ссылки с листом и `$`, формулы файла (`AVERAGE(BI3:BJ3)`, `ROUND(BM1,2-INT(LOG10(ABS(BM1))))`, `IF(I4="< 50","< 0.15",I4*3/1000)`)
- [X] T019 [US2] Переписать app/lib/formula.js по research R5 (дерево разбора, FUNCTIONS, LAZY, `FormulaError`) до прохождения T018
- [X] T020 [US2] В app/lib/samples.js: `cellReader` вычисляет формулы через app/lib/formula.js рекурсивно с подменой строки (берёт `cell.formula`, чтобы работали shared formulas), кэш на пробу, глубина ≤ 50; `FormulaError` → значение `null` (статус «нет данных», FR-010)
- [X] T021 [US2] Дополнить app/test/samples.test.js: для каждой пробы фикстуры солёность `BK3` = ROUND(AVERAGE(Na/10500·35, Cl/19500·35), 2−INT(LOG10)) и фосфат `BL3` (`< 0.15` при `< 50`, иначе P·3/1000); строка 4 даёт результат, посчитанный Excel; P = 2700 → 8.1 «Превышение»

**Checkpoint**: значения всех проб совпадают с Excel (SC-002).

---

## Phase 5: User Story 5 — Перенос существующих данных (P1)

**Goal**: 2.0.0 → SQLite без потерь, идемпотентно.

**Independent Test**: quickstart сценарий 14.

- [X] T022 [P] [US5] Тесты в app/test/db.test.js: миграция из временной папки с `dia.json`, `rep.json`, `upload.xlsx`, `upload.json` → 60 элементов, общие поля, загрузка; повторный старт без дублей; битый `dia.json` → ошибка, `plazma.db` не создан; нет файлов → значения из app/defaults
- [X] T023 [US5] В app/lib/db.js: миграция по data-model.md «Миграция из 2.0.0» (сборка во `plazma.db.tmp`, затем `rename`; старые файлы не трогать); вызвать при старте в app/server.js до приёма запросов

**Checkpoint**: обновление не теряет настройки (SC-004).

---

## Phase 6: User Story 3 — Выгрузка всех отчётов сразу (P2)

**Goal**: общий PDF и ZIP по отмеченным пробам.

**Independent Test**: quickstart сценарии 7, 8.

- [X] T024 [US3] В app/lib/pdf.js: `renderReports({arrDia, reports: [{rep, read}]})` — отчёты подряд, каждый с новой страницы, `await setImmediate` между отчётами; `renderReport` — частный случай; вёрстку `drawHeader`/`drawRow` не менять
- [X] T025 [US3] В app/server.js: `GET /api/uploads/:id/pdf` и `GET /api/uploads/:id/zip` по contracts/api.md — только пробы с `include`, 409 если нет отмеченных, одна задача в очереди `serialPdf`, ZIP через jszip `STORE`, имена `Отчет <маркировка>.pdf` без `\/:*?"<>|`, дубли ` (2)`, ` (3)`
- [X] T026 [US3] В app/public/app.js и app/views/index.html: «Отметить все/снять все», кнопки «Все в один PDF (N)» и «Скачать ZIP (N)» с сохранением перед выгрузкой (FR-017), индикатор сборки, ZIP через `fetch` → Blob → скачивание, ошибки 409/503 текстом

**Checkpoint**: 33 отчёта одним действием (SC-001, SC-003).

---

## Phase 7: User Story 4 — Пороги отдельно, значения пробы по кнопке (P2)

**Goal**: вкладка «Элементы и пороги», диалог «Значения».

**Independent Test**: quickstart сценарии 9, 10.

- [X] T027 [US4] В app/views/index.html и app/public/app.js: вкладки `role="tablist"` «Пробы» / «Элементы и пороги», активная в `location.hash`; таблица элементов переносится на вторую вкладку без столбца «Значение», с прежними правкой, добавлением, удалением с отменой, перестановкой
- [X] T028 [US4] В app/views/index.html и app/public/app.js: кнопка «Значения» у пробы открывает `<dialog>` с элементами пробы (`GET …/values`): название, значение, единица, чип статуса; Esc/«Закрыть» возвращают фокус на кнопку
- [X] T029 [US4] В app/public/app.js: 409 от `PUT /api/settings` → сообщение «изменили в другой вкладке, обновите страницу», без повторов; на `visibilitychange` вкладка без несохранённых правок перечитывает настройки и пробы
- [X] T030 [P] [US4] В app/public/main.css: вкладки, диалог, тёмная тема и телефонная ширина

---

## Phase 8: User Story 6 — История загрузок с автоочисткой (P3)

**Goal**: прошлые загрузки, снимок настроек, ручное удаление, автоочистка 365 дней / 50 МБ.

**Independent Test**: quickstart сценарии 12, 13.

- [X] T031 [P] [US6] Тесты в app/test/db.test.js: `prune()` удаляет старше N дней и сверх M МБ, никогда — текущую; размер файла базы уменьшается после `incremental_vacuum`
- [X] T032 [US6] В app/lib/db.js: `prune({keepDays, keepMb})` по research R3; в app/server.js — вызов при старте и после `POST /api/uploads` (`removed` в ответе), `DELETE /api/uploads/:id`, настройки `HISTORY_KEEP_DAYS`/`HISTORY_KEEP_MB` из окружения
- [X] T033 [US6] В app/public/app.js и app/views/index.html: выбор загрузки над списком проб (имя, дата, текущая/архив), адрес `?upload=<id>`, удаление архивной с подтверждением, сообщение, если открытую загрузку удалили (404)
- [X] T045 [P] [US6] Тесты в app/test/db.test.js: `addUpload` пишет в предыдущую загрузку data-model.md `uploads.snapshot` с живыми elements/common; у текущей `snapshot` NULL; `settingsFor(upload, mode)` отдаёт снимок или живые
- [X] T046 [US6] В app/lib/db.js: столбец data-model.md `uploads.snapshot` в схеме v1, запись снимка в `addUpload` (research R8a), `settingsFor(uploadId, mode)`
- [X] T047 [US6] В app/server.js: параметр `?settings=snapshot|current` у маршрутов проб, значений, PDF и ZIP, `settingsMode`/`snapshotCommon` в ответе `…/samples`, `hasSnapshot` в списке загрузок (contracts/api.md)
- [X] T048 [US6] В app/public/app.js и app/views/index.html: у архивной загрузки переключатель «Пороги и общие поля: на момент загрузки / текущие» (по умолчанию снимок), подпись с датой отчёта, датой анализа и прибором снимка; режим передаётся во все запросы и в адрес страницы

---

## Phase 9: Polish

- [X] T034 [P] Создать app/bin/snapshot.js: `backup(db, data/snapshot.db)` из `node:sqlite` (research R4)
- [X] T035 [P] Обновить host/backup/plazma-backup.sh: `docker exec plazma node bin/snapshot.js`, `tar` без `plazma.db*`, удалить снимок; без контейнера — `tar` как раньше (на сервер не выкладывать)
- [X] T036 [P] Обновить docker-compose.yml: `HISTORY_KEEP_DAYS`, `HISTORY_KEEP_MB` (по умолчанию 365 и 50); `NODE_NO_WARNINGS` не ставить
- [X] T037 [P] Обновить README.md: структура (`lib/db.js`, `lib/formula.js`, `lib/samples.js`, `bin/`, `test/`), `data/plazma.db` и миграция, история и автоочистка, бэкап, `npm test`, пробы и выгрузка
- [X] T038 Пройти quickstart.md целиком локально, `npm test`; записать, что проверено и что нет

---

## Phase 10: Dev-стенд plazma-dev.tukamat.ru

**Purpose**: проверка и выкатка через контейнер рядом с продом (plan.md «Dev-стенд»).

- [X] T039 [P] Создать docker-compose.dev.yml: сервис `plazma-dev` (container_name/hostname `plazma-dev`), образ `plazma:dev`, `./data:/app/data`, внешняя сеть `plazma_plazma-network`, read-only, tmpfs, `cap_drop: ALL`, лимит 256 МБ, `NODE_OPTIONS=--max-old-space-size=160`, `PUBLIC_ORIGIN=https://plazma-dev.tukamat.ru`, healthcheck как у прода
- [X] T040 [P] Создать .env.dev.example: `APP_USER`, `APP_PASSWORD`, `SESSION_SECRET`, `HISTORY_KEEP_DAYS`, `HISTORY_KEEP_MB` (без `DOMAIN`/`ACME_EMAIL`)
- [X] T041 [P] В traefik/dynamic.yml: роутер `plazma-dev` на `Host(\`plazma-dev.tukamat.ru\`)` с middleware прода и `certResolver: le`, сервис `plazma-dev` → `http://plazma-dev:3001`
- [X] T042 В deploy.sh: цель `dev` — rsync в `/opt/plazma-dev` (те же исключения + `.claude/`, `.specify/`, `specs/`, `.plans/`), `docker compose -p plazma-dev -f docker-compose.dev.yml up -d --build`; цель `dev-stop` — остановить dev; цель `dev-data` — остановить dev и скопировать `/opt/plazma/data` в `/opt/plazma-dev/data` (владелец 1000); прод-цель тоже исключает `.claude/`, `.specify/`, `specs/`, `.plans/`
- [X] T043 В README.md: раздел «Dev-стенд» — первый запуск (`install -d -o 1000 -g 1000 /opt/plazma-dev/data`, `.env` из `.env.dev.example`), `./deploy.sh dev`, что роутер dev живёт в прод-Traefik
- [X] T044 С согласия владельца: выложить traefik/dynamic.yml на прод (перечитывается без рестарта), `deploy.sh dev-data`, `deploy.sh dev`, пройти quickstart на https://plazma-dev.tukamat.ru, затем `deploy.sh dev-stop`

Примечание к T044: dynamic.yml смонтирован файлом, Traefik подхватил его только после `docker restart plazma-traefik` (с согласия владельца); dev по решению владельца оставлен запущенным.

---

## Phase 11: Дополнительные тесты и проверки

**Purpose**: покрыть то, что проверялось вручную (конституция VI).

- [X] T049 [P] Тесты app/test/report.test.js: `toNum`/`num` (запятая, знак, экспонента, hex и «12 mg» — не числа), `parseCell` (`<`, `≤`, пусто, текст), `computeDia` — все статусы, округление до 3 знаков, множитель, шкала в пределах 0…283, `invalid` при min > max и нечисловых настройках
- [X] T050 [P] Тесты app/test/session.test.js: проверка логина/пароля, cookie туда-обратно, подделанная подпись, истёкшая сессия, «выйти везде» (`revokeAll`, переживает пересоздание), смена пароля завершает сессии, имя cookie `__Host-` только при `secure`
- [X] T051 [P] Тесты app/test/pdf.test.js: `renderReports` — по отчёту на страницу и больше при длинном списке, заголовок документа, пустой список элементов, названия с `<sub>/<sup>`
- [X] T052 [P] Тесты app/test/template.test.js: шаблон app/views/index.html компилируется компилятором из app/public/vue-3.5.13.global.prod.js без ошибок и предупреждений; app/public/app.js синтаксически корректен; все обработчики и поля шаблона есть в `methods`/`data`/`computed`
- [X] T053 Интеграционные тесты app/test/server.test.js: настоящий server.js на временной папке и свободном порту — вход и 401, Origin, `/healthz`, настройки и 409, загрузка (не xlsx, битый zip, > 5 МБ), правки проб и валидация, значения, PDF пробы, общий PDF, ZIP с уникальными именами, 409 без отмеченных, 503 при второй выгрузке, история и удаление, снимок у архива, `?settings=current`, 404 на удалённую загрузку, автоочистка через `HISTORY_KEEP_*`
- [X] T054 [P] Дополнить app/test/samples.test.js и app/test/db.test.js: shared formula (ExcelJS `sharedFormula`), маркировка-дата, дубли маркировки делят правки, цикл формул → «нет данных»; неизвестная версия схемы, частичное сохранение настроек, перенос правок только для маркировок нового файла
- [X] T055 [P] Проверки в app/test/repo.test.js: `bash -n deploy.sh`, `sh -n host/backup/plazma-backup.sh`, `node --check` всех `app/**/*.js`

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 → истории.
- US1 (Phase 3) — основа интерфейса и маршрутов; US2, US5 от неё не зависят по логике, но US2
  проверяется через «Значения»/PDF из US1.
- US3 и US4 — после US1 (используют таблицу проб и маршруты).
- US6 — после US1 (выбор загрузки над списком проб).
- Polish — после историй; dev-стенд (Phase 10) T039–T043 можно делать в любой момент,
  T044 — последним и только с согласия владельца.

```text
Setup → Foundational → US1 ─┬─ US2
                            ├─ US5
                            ├─ US3
                            ├─ US4
                            └─ US6 → Polish → T044 (dev)
                     T039–T043 (dev-стенд) ───┘
```

## Parallel Example

```text
После T009: T010 (db.test.js), T011 (samples.test.js), T018 (formula.test.js) — разные файлы.
В Polish: T034, T035, T036, T037 — разные файлы.
```

## Implementation Strategy

1. MVP: Setup + Foundational + US1 + US2 + US5 — пробы с верными значениями, данные перенесены.
2. US3 — пакетная выгрузка.
3. US4 — вкладки и диалог.
4. US6 — история и автоочистка.
5. Polish и полная проверка по quickstart.
