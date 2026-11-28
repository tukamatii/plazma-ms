---

description: "Задачи фичи «Общие поля архивной загрузки»"
---

# Tasks: Общие поля архивной загрузки

**Input**: Design documents from `/specs/009-archive-common-fields/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): `node:test` для хранилища и сервера.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1, US2)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.2.0-rc.6` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: снимок архива правится и отдаётся с ревизией (нужно обеим историям).

- [X] T002 В app/test/db.test.js: `saveSnapshotCommon(id, common, rev)` меняет у архива только `date`, `dataAnalize`, `pribor` (data-model.md «Снимок архива».common.date|dataAnalize|pribor), лист/столбец/строка и `elements` снимка прежние, `settingsFor(id).commonRev` растёт 0 → 1; `getSettings().common` и снимок другой загрузки не меняются; лишние ключи игнорируются, строка длиннее 500 обрезается
- [X] T003 В app/lib/db.js: `ARCHIVE_COMMON_FIELDS = ['date', 'dataAnalize', 'pribor']`; `settingsFor` в режиме `snapshot` возвращает `commonRev` (data-model.md «Снимок архива».commonRev; нет — 0); `saveSnapshotCommon(id, common, rev)` в транзакции: нет загрузки — `null`, нет снимка — `ConflictError('current')`, `rev` не совпал — `ConflictError('archiveCommon')`, иначе пишет снимок с `{ ...snapshot.common, ...pick(common, ARCHIVE_COMMON_FIELDS) }` и `commonRev: rev + 1`, возвращает новую ревизию (research R1, R2); экспорт

---

## Phase 3: User Story 1 - Поправить дату в отчётах старой загрузки (Priority: P1) 🎯 MVP

**Goal**: в режиме «на момент загрузки» три поля архива правятся и идут в его отчёты.

**Independent Test**: `npm test` — PDF архива с новым прибором; текущие поля прежние.

- [X] T004 [US1] В app/test/server.test.js: две загрузки; `PUT /api/uploads/<архив>/common` с `rev: 0` → 200 `{ rev: 1 }`; `GET …/samples` архива — `snapshotCommon.pribor` новый, `snapshotRev: 1`; PDF пробы архива собирается (текст PDF не проверить: шрифт встроен подмножеством; PDF берёт поля из того же снимка); `GET /api/settings` — прибор прежний; текущая загрузка → 409; несуществующая → 404; тело без `common` или с нецелым `rev` → 400 (contracts/api.md)
- [X] T005 [US1] В app/server.js `PUT /api/uploads/:id/common` (JSON до 10 КБ) по contracts/api.md: проверка тела, `store.saveSnapshotCommon`, `ConflictError` → 409 с текстом из `CONFLICT_TEXT` (добавить `archiveCommon` и `current`, research R2, R3); в ответе `GET /api/uploads/:id/samples` — `snapshotRev`
- [X] T006 [P] [US1] В app/views/index.html в блоке архива: три поля в `report-grid common-grid` (ids `arch-date`, `arch-analysed`, `arch-device`), в режиме `snapshot` — `v-model="archive.common.*"`, в `current` — `:value="common.*"` и `disabled`, подпись «Текущие общие поля — правятся у текущей загрузки»; строку-подсказку `snapshotCommon` убрать (research R4)
- [X] T007 [US1] В app/public/app.js: `archive: { id: null, common: {}, rev: 0, saved: '' }`; в `fetchSamples` при `snapshotCommon` и без несохранённой правки этого архива — заполнить; `dirtyArchive` (computed) учитывается в `dirty` и `saveNow`; `$watch` на `archive.common` → `scheduleSave`; во `flushSave` при `dirtyArchive` — `PUT /api/uploads/<archive.id>/common`, затем `archive.rev` и `archive.saved` (research R4)
- [X] T008 [P] [US1] В app/public/main.css: отступ между переключателем и полями в `.archive`, выключенные поля читаемы в светлой и тёмной теме

**Checkpoint**: правка поля архива видна в его PDF, текущие поля не меняются.

---

## Phase 4: User Story 2 - Правки из двух вкладок не теряются молча (Priority: P2)

**Goal**: устаревшая ревизия даёт сообщение, а не перезапись.

**Independent Test**: `npm test` — повтор со старым `rev` → 409, данные первой правки на месте.

- [X] T009 [US2] В app/test/db.test.js: `saveSnapshotCommon` со старым `rev` → `ConflictError('archiveCommon')`, снимок не изменился; загрузка без снимка → `ConflictError('current')`
- [X] T010 [US2] В app/test/server.test.js: повтор `PUT …/common` с `rev: 0` после принятой правки → 409 с `conflict: 'archiveCommon'` и текстом из contracts/api.md; `snapshotCommon` — от первой правки

**Checkpoint**: обе истории проходят `npm test`; на странице 409 включает режим конфликта автосохранения (существующий `ConflictError` в `flushSave`).

---

## Phase 5: Polish & Cross-Cutting

- [X] T011 [P] README.md: в «История загрузок» — у архива в режиме «на момент загрузки» правятся дата отчёта, дата анализа и прибор, только для этой загрузки
- [X] T012 [P] specs/001-multi-sample-reports/contracts/api.md: ссылка на specs/009-archive-common-fields/contracts/api.md
- [X] T013 Прогнать `cd app && npm test` — все тесты зелёные
- [X] T014 Пройти «Локально» из quickstart.md через HTTP (что можно без браузера) и проверить шаблон `template.test.js` (шаги 1–3 и конфликт пройдены через HTTP; поля на странице, «текущие» и 360 px в браузере не проверены — браузера нет)
- [X] T015 Коммит с `(2.2.0-rc.6)` поверх `dev`, `dev` перемотать на него; выкладка на dev — вместе со стартовым номером отчёта (решение владельца)
- [X] T016 Исправления по проверке удобства (2.2.0-rc.8): поля дат архива с проверкой и подсказками как у текущей загрузки; в режиме «текущие» поля `readonly` вместо `disabled` (читаются с клавиатуры) и подсказка, как поправить именно эту загрузку; правка удалённой в другой вкладке загрузки — 404 больше не повторяется без конца, сообщение «Загрузка удалена» и переход на последнюю (Edge Cases spec.md); переключатель режима не расходится с данными, если сохранить не удалось — app/views/index.html, app/public/app.js, app/public/main.css

---

## Dependencies & Execution Order

- T001 независим; T002 → T003 блокируют обе истории.
- US1: T004 → T005; T006 ‖ T008 после T005; T007 после T006 (имена из шаблона).
- US2: T009, T010 после T003 и T005.
- Polish: T011 ‖ T012; T013 → T014 → T015.

## Parallel Example

```text
T006 (index.html) ‖ T008 (main.css) — разные файлы
T011 (README) ‖ T012 (contract 001)
```

## Implementation Strategy

MVP — US1: это и есть запрос. US2 тем же релизом: без неё нарушается принцип III. Выпуск —
`2.2.0-rc.6` на dev поверх `2.2.0-rc.5`.
