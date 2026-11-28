---

description: "Задачи фичи «Номер отчёта NNN-ГГ»"
---

# Tasks: Номер отчёта NNN-ГГ

**Input**: Design documents from `/specs/006-report-numbers/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): `node:test` для хранилища, полей пробы и API.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1–US4)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.1.2-rc.1` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: номера и счёт хранятся, база 2.1.0 переходит на новую схему.

- [X] T002 В app/lib/db.js: таблица `sample_numbers` (data-model.md «Номер пробы».upload_id, .mark, .number) в `SCHEMA`; `SCHEMA_VERSION = 2`; переход 1 → 2 добавляет таблицу в транзакции (research R7)
- [X] T003 В app/lib/db.js: ключ `counter` в `settings` (data-model.md «Счёт номеров»), заводится при старте, если его нет, из `data/rep.json` вида `NNN-ГГ`; нет файла, другой формат или битый JSON — `{}` (research R5)
- [X] T004 В app/lib/db.js: `numberMarks(uploadId, marks, year)` — маркировкам без номера, без дублей, по порядку, номера `formatNumber(next, year)` из счёта года, счёт сдвигается в той же транзакции; `assignNumbers` — то же в своей транзакции; `getNumbers(uploadId)` → `Map` маркировка → номер (research R3)
- [X] T005 [P] В app/lib/samples.js: `reportYear(common, now)` — год из конца «Даты отчёта», иначе текущий по Москве (research R4)

**Checkpoint**: хранилище выдаёт номера, `reportYear` считает год.

---

## Phase 3: User Story 1 - Пробы получают номера по порядку (Priority: P1) 🎯 MVP

**Goal**: при загрузке Excel пробы получают `NNN-ГГ` по порядку строк, номер — в таблице и PDF.

**Independent Test**: `npm test` — первая проба загрузки `001-ГГ`, перенос данных 2.0.0 с `239-26` даёт `240-26` … `272-26`.

- [X] T006 [US1] В app/test/db.test.js: номера по порядку, дубль маркировки — один номер, повторный `assignNumbers` ничего не меняет, свой счёт у 2027 (`001-27`), каскад при удалении загрузки; переход схемы 1 → 2 с засевом `239-26` → `240-26`; битый `rep.json` → `001-26`; миграция 2.0.0 с `239-26` → `240-26`
- [X] T007 [P] [US1] В app/test/samples.test.js: `parseMark` без `number`; `reportYear` (дата, пробелы, пустая дата у границы года по Москве); `buildSamples` с `numbers` — номер из карты, без номера `''`
- [X] T008 [US1] В app/lib/samples.js: `parseMark` больше не возвращает `number`; `defaultsOf(mark, numbers)` = номер из карты или `''` плюс поля маркировки; `withEdits`, `buildSamples` принимают `numbers` (FR-001, FR-012)
- [X] T009 [US1] В app/lib/db.js `addUpload({ name, xlsx, marks, year })` в конце транзакции вызывает `numberMarks(id, marks, year)` (FR-002)
- [X] T010 [US1] В app/server.js: `POST /api/uploads` передаёт `year: reportYear(common)`; `numbersOf(ctx)` — у текущей загрузки `assignNumbers` по найденным пробам, у архивной только чтение (FR-010, FR-011); `sampleOf`, `includedSamples`, `GET …/samples` передают номера в `withEdits`/`buildSamples`
- [X] T011 [US1] В app/test/server.test.js: у первой пробы `001-ГГ`; перенос данных 2.0.0 с `number: '239-26'` — 33 пробы `240-26` … `272-26`

**Checkpoint**: номера выдаются и печатаются.

---

## Phase 4: User Story 2 - Повторная загрузка не перенумеровывает (Priority: P1)

**Goal**: маркировки из предыдущей загрузки сохраняют номера, счёт не сдвигается.

**Independent Test**: `npm test` — вторая загрузка с теми же маркировками, номера и счёт прежние.

- [X] T012 [US2] В app/lib/db.js `addUpload`: до `numberMarks` скопировать строки `sample_numbers` предыдущей загрузки для маркировок нового файла (`INSERT … SELECT … json_each`, как правки) (FR-004)
- [X] T013 [US2] В app/test/db.test.js и app/test/server.test.js: у второй загрузки `M2` сохраняет `002-26`, новая `M3` — `003-26`; в сервере у второй загрузки проба строки 9 сохраняет `003-ГГ`, дубль строки 7 — `001-ГГ`, последняя — `033-ГГ`

**Checkpoint**: US1 и US2 проходят `npm test`.

---

## Phase 5: User Story 3 - Счёт можно поправить (Priority: P2)

**Goal**: поле «Следующий № отчёта» показывает и задаёт следующий номер года.

**Independent Test**: `npm test` — `PUT /api/counter` с верными и неверными данными; `setCounter` задаёт номер следующей пробы.

- [X] T014 [US3] В app/lib/db.js: `getCounter()`, `setCounter(year, next)` в транзакции (data-model.md «Счёт номеров»; FR-008 — выданные номера не трогает)
- [X] T015 [US3] В app/server.js: `GET /api/counter` и `PUT /api/counter` по contracts/api.md; `year` 2000–2099, `next` 1–99999, иначе 400 с текстом из контракта (FR-007)
- [X] T016 [P] [US3] В app/views/index.html в общих данных поле «Следующий № отчёта»: `input#rep-next.input.mono` с `v-model="counter.input"`, `@change="saveCounter"`, `inputmode="numeric"`, `:aria-invalid`, `:aria-describedby` на подсказку; суффикс `-ГГ`; подсказка `.field-hint` при ошибке
- [X] T017 [P] [US3] В app/public/main.css: `.field > .number-input` (поле и суффикс в строку); общие поля — 4 столбца (убрать `.common-grid` на 3)
- [X] T018 [US3] В app/public/app.js: `counter: { year, next, input, error }`; `loadSamples` = `fetchSamples` + `loadCounter` (счёт меняют загрузка и год даты отчёта — research R6); `loadCounter` не затирает поле, которое правят; `saveCounter` проверяет целое 1–99999, сохраняет, объявляет «Следующий номер отчёта NNN-ГГ» через `say`
- [X] T019 [US3] В app/test/db.test.js и app/test/server.test.js: `setCounter(2026, 3)` → следующая новая проба `003-26`; `GET /api/counter` после первой загрузки — `next: 34`; `PUT` с `next: 0`, `1.5`, `year: 1999`, без `year`, массивом — 400

**Checkpoint**: счёт правится с клавиатуры, неверный ввод не сохраняется.

---

## Phase 6: User Story 4 - Номер у пробы правится вручную (Priority: P3)

**Goal**: ручная правка номера работает как в 2.1.0, отличием считается отличие от выданного номера.

**Independent Test**: `npm test` — `toEdit` хранит `null` для выданного номера и значение для другого.

- [X] T020 [US4] В app/lib/samples.js `toEdit(input, numbers)` сравнивает с `defaultsOf(mark, numbers)`; в app/server.js `PATCH …/samples` передаёт `store.getNumbers(id)` (FR-009)
- [X] T021 [US4] В app/test/samples.test.js: `toEdit` с номером, равным выданному, → `number: null`; с другим (`239-26`) → `'239-26'`

**Checkpoint**: все истории проходят `npm test`.

---

## Phase 7: Polish & Cross-Cutting

- [X] T022 [P] README.md: «Отчет №» — `NNN-ГГ`, выдача при загрузке, год из даты отчёта, продолжение `239-26`; поле «Следующий № отчёта»; из маркировки — только дата отбора и заказчик
- [X] T023 [P] specs/001-multi-sample-reports/spec.md: у FR-003 пометка, что номер отчёта с 2.1.2 — по specs/006-report-numbers/spec.md
- [X] T024 Прогнать `cd app && npm test` — все тесты зелёные
- [X] T025 Проверка на копии боевой базы по quickstart.md (схема 2, счёт 240, 34 пробы → `240-26` … `273-26`), копию удалить
- [X] T026 Коммит на ветке `bugfix/report-number-format` с `(2.1.2-rc.1)` в заголовке, без пометок об ИИ
- [ ] T027 Слить в `dev` (схема 3 по research R8, версия `2.2.0-rc.3`), выкладка `./deploy.sh dev` из ветки `dev` по согласию владельца, пройти quickstart.md на dev
  (слито и выложено как `2.2.0-rc.3`; проход quickstart.md на dev в браузере — за владельцем)

---

## Dependencies & Execution Order

- T001 независим; T002–T004 блокируют истории; T005 параллельно с ними (другой файл).
- US1: T008 → T009 → T010; тесты T006, T007, T011 — после соответствующих задач.
- US2 после T009 (тот же `addUpload`).
- US3: T014 → T015 → T018; T016 и T017 параллельно с T015.
- US4 после T008 (`defaultsOf`).
- Polish: T022, T023 параллельно; T024 → T025 → T026 → T027.

## Parallel Example

```text
T005 (samples.js) ‖ T002–T004 (db.js)
T016 (index.html) ‖ T017 (main.css) ‖ T015 (server.js)
T022 (README) ‖ T023 (spec 001)
```

## Implementation Strategy

MVP — US1 и US2 вместе: номер без закрепления за пробой перенумеровывался бы при каждой
загрузке. US3 тем же релизом: без поля ошибочная загрузка сдвигает счёт навсегда. US4 — уже
работающее поведение 2.1.0, меняется только то, что считается отличием. Выпуск — `2.1.2-rc.1`
на ветке фикса, на dev — в составе `2.2.0-rc.3`.
