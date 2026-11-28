---

description: "Задачи фичи «История загрузок и удаление проб»"
---

# Tasks: История загрузок и удаление проб

**Input**: Design documents from `/specs/004-upload-history-sample-delete/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): `node:test` для хранилища, проб и сервера.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1, US2, US3)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.2.0-rc.1` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: схема 2 и число проб у загрузки — нужны и истории, и удалению.

- [X] T002 Схема 2 в app/lib/db.js: `SCHEMA` с `uploads.sample_count` и `deleted_samples`, миграция 1 → 2 в одной транзакции в `openDatabase` (data-model.md «uploads».sample_count, «deleted_samples».upload_id/row/mark/deleted_at; «Миграция 1 → 2»)
- [X] T003 В app/lib/db.js: `sampleCount` в `uploadMeta`/`META_COLUMNS`, `addUpload({ …, sampleCount })`, `setSampleCount(id, n)` (data-model.md «uploads».sample_count)
- [X] T004 [P] В app/test/db.test.js: база версии 1 (собрать старой схемой) открывается как версия 2 без потери загрузок и правок, повторное открытие не меняет данных; `sampleCount` пишется и читается

---

## Phase 3: User Story 1 - Найти прошлую загрузку и выгрузить отчёт (Priority: P1) 🎯 MVP

**Goal**: вкладка «История»: список загрузок с числом проб, панель проб выбранной загрузки.

**Independent Test**: загрузить три файла, выбрать в списке первый, открыть PDF его пробы.

- [X] T005 [US1] В app/server.js: `POST /api/uploads` передаёт `sampleCount` в `addUpload`; `GET …/samples` записывает `sample_count` по собственным настройкам загрузки (research R1) и отдаёт обновлённую `upload`
- [X] T006 [P] [US1] В app/test/server.test.js: `sampleCount` у загрузки в `POST /api/uploads` и `GET /api/uploads`
- [X] T007 [US1] Разметка вкладок «История» / «Новая загрузка» / «Элементы и пороги» в app/views/index.html: список загрузок (кнопки с `aria-current`), панель загрузки (заголовок, удаление архивной, общие поля текущей или снимок архивной, выгрузки, таблица проб); убрать выпадающий список и шаги 1–3
- [X] T008 [US1] В app/public/app.js: вкладки `history`/`upload`/`elements` с хэшами `''`/`#upload`/`#elements`, по умолчанию `upload` при пустой истории; выбор загрузки из списка; `sampleCount` в списке обновляется из ответа `…/samples`
- [X] T009 [P] [US1] Стили истории в app/public/main.css: сетка список | панель, одна колонка уже 760 px, список с прокруткой, выделение выбранной, светлая и тёмная тема

**Checkpoint**: история работает без удаления проб.

---

## Phase 4: User Story 2 - Удалить лишнюю пробу из загрузки (Priority: P1)

**Goal**: «Удалить» у пробы, «Вернуть» в подсказке и в списке удалённых; удалённые не в выгрузках.

**Independent Test**: удалить одну из проб — список, число и ZIP на одну меньше; «Вернуть» — как было.

- [X] T010 [US2] В app/lib/db.js: `deleteSample(uploadId, row, mark)` (upsert), `restoreSample(uploadId, row)`, `getDeleted(uploadId)` → Map row → mark (data-model.md «deleted_samples».row/mark)
- [X] T011 [P] [US2] В app/test/db.test.js: удаление/возврат, повторное удаление перезаписывает `mark`, не переходит в новую загрузку, каскад при удалении загрузки и автоочистке
- [X] T012 [US2] В app/lib/samples.js: `withEdits(sample, edits, deleted)` ставит `deleted`, если строка и маркировка совпали; `buildSamples` принимает `deleted`
- [X] T013 [P] [US2] В app/test/samples.test.js: `deleted` у нужной строки, дубль маркировки в другой строке не скрыт, другая маркировка в строке — не скрыта
- [X] T014 [US2] В app/server.js: `POST …/samples/:row/delete` и `…/restore` по contracts/api.md, ответ `{ sampleCount }`; `includedSamples` без удалённых; values/PDF удалённой — 404 «Проба удалена…»
- [X] T015 [P] [US2] В app/test/server.test.js: delete/restore с числом проб, 400 без `mark`, 404 на values и PDF удалённой, ZIP без удалённой
- [X] T016 [US2] В app/views/index.html и app/public/app.js: кнопка «Удалить» у пробы, подсказка с «Вернуть», «Показать удалённые (N)» со списком и «Вернуть», «Все пробы удалены»; счётчики, «Отметить все» и выгрузки — по неудалённым; фокус по research R6; объявление через `aria-live`
- [X] T017 [P] [US2] Стили удалённых проб в app/public/main.css

---

## Phase 5: User Story 3 - Новая загрузка на отдельной вкладке (Priority: P2)

**Goal**: зона загрузки и поиск проб на вкладке «Новая загрузка», после загрузки — история.

**Independent Test**: загрузить файл на «Новой загрузке» — открыта «История» с новой загрузкой.

- [X] T018 [US3] В app/views/index.html: вкладка «Новая загрузка» — зона файла, ошибка загрузки, настройки поиска проб с числом проб в текущей загрузке
- [X] T019 [US3] В app/public/app.js: после успешной загрузки — вкладка «История» и новая загрузка; ошибки остаются на вкладке «Новая загрузка»

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T020 [P] README.md: вкладки, история загрузок, удаление проб, схема 2
- [X] T021 `npm test` в app/ — все тесты зелёные
- [ ] T022 Проверка по quickstart.md локально на `app/test/fixtures/results.xlsx` (телефон 360 px, тёмная тема, клавиатура); итог и непроверенное — владельцу

---

## Dependencies & Execution Order

- Phase 1–2 → US1 и US2 (обе используют `sample_count` и схему 2).
- US1 и US2 по серверу независимы; по странице US2 (T016) встраивается в разметку US1 (T007).
- US3 (T018–T019) — после T007–T008, та же разметка и логика вкладок.
- Polish — после всех историй.

## Parallel Example

```text
T004 (db.test.js) ‖ T005 (server.js)
T011 (db.test.js) ‖ T012 (samples.js) ‖ T013 (samples.test.js)
T009 / T017 (main.css) ‖ T008 / T016 (app.js)
```

## Implementation Strategy

MVP — Phase 1–3 (история без удаления), затем US2 (удаление), затем US3 (вкладка загрузки).
Выпуск всех трёх одним `2.2.0-rc.1` на dev после проверки, прод — по слову владельца.
