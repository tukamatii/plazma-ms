---

description: "Задачи фичи «Значащие цифры в значении элемента»"
---

# Tasks: Значащие цифры в значении элемента

**Input**: Design documents from `/specs/003-element-sig-digits/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): `node:test` для расчёта и хранилища.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1, US2)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.1.1-rc.2` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: поле хранится и доходит до расчёта.

- [X] T002 Добавить `'digits'` в `ELEMENT_FIELDS` в app/lib/db.js (data-model.md «Элемент».digits; при записи `pick()` превращает отсутствующее поле в `''`)
- [X] T003 [P] В app/test/db.test.js: `digits` элемента сохраняется `saveSettings` и читается `getSettings`

---

## Phase 3: User Story 1 - Кремний с 3 значащими цифрами (Priority: P1) 🎯 MVP

**Goal**: при заданном `digits` значение округляется и печатается с этим числом значащих цифр.

**Independent Test**: `npm test` — таблица из spec.md в report.test.js.

- [X] T004 [US1] В app/test/report.test.js тесты по spec.md: 222.56 → `223`, 147.66 → `148`, 1234.567 → `1230`, 99.96 → `100`, 2.001 → `2.00`, 0.012345 → `0.0123`, 2.675 → `2.68`, 0 → `0`, −222.56 → `-223`; 1004.8 при макс 1000 → `ok` и `value` 1000; пустое `digits` → как раньше (`1234.567`); «< 0.15» → текст ячейки
- [X] T005 [US1] В app/lib/report.js: `roundSig(x, digits)` (research R1) и `formatSig(v, digits)` (research R2); в `computeDia` при заданном `digits` — `val = roundSig(cell.value * factor, digits)` без округления до 3 знаков (R3), `display = formatSig(val, digits)`; статус и шкала — по `val` (R4)
- [X] T006 [P] [US1] В app/views/index.html столбец «Знач. цифр» после «Множитель»: `<th class="num" title="Значащих цифр в значении; пусто — до 3 знаков после запятой">`, ячейка `input.cell.mono.w-gap#digits-<id>` с `aria-label="'Значащих цифр, ' + plain(item.name)"`, `inputmode="numeric"`; `colspan` в `tfoot` 10 → 11
- [X] T007 [P] [US1] В app/public/app.js у нового элемента в `addRow()` — `digits: ''`
- [X] T008 [P] [US1] В app/defaults/dia.json кремнию `"digits": "3"`; у остальных поля нет — это пусто (data-model.md «Элемент».digits)

**Checkpoint**: кремний с «3» печатается по таблице spec.md.

---

## Phase 4: User Story 2 - Неверное число цифр видно сразу (Priority: P2)

**Goal**: неверное `digits` подсвечено на странице и даёт `invalid` в отчёте.

**Independent Test**: `npm test` — `invalid` для `0`, `16`, `3.5`, `abc`, ` 3`.

- [X] T009 [US2] В app/test/report.test.js: `digits` из `['0', '16', '3.5', 'abc', '-3', ' 3']` → `status: 'invalid'`; в существующем тесте «ошибка в настройках» ожидать `statusText` «Проверьте настройки элемента»
- [X] T010 [US2] В app/lib/report.js: `digits` не пусто и не `/^(?:[1-9]|1[0-5])$/` → `invalid` (data-model.md «Элемент».digits); `STATUS_TEXT.invalid` = «Проверьте настройки элемента» (research R5)
- [X] T011 [US2] В app/public/app.js `isDigits(v)` с тем же правилом; в app/views/index.html у поля `:aria-invalid` и `:title="… 'Целое от 1 до 15 или пусто'"`, как у соседних полей

**Checkpoint**: обе истории проходят `npm test`.

---

## Phase 5: Polish & Cross-Cutting

- [X] T012 [P] README.md: в описании вкладки «Элементы и пороги» — столбец «Знач. цифр» с примером кремния
- [X] T013 [P] specs/001-multi-sample-reports/data-model.md: ссылка на поле `digits` из specs/003-element-sig-digits/data-model.md
- [X] T014 Прогнать `cd app && npm test` — все тесты зелёные
- [X] T015 Коммит на ветке `feature/element-sig-digits` с `(2.1.1-rc.2)` в заголовке, аннотированный тег `v2.1.1-rc.2`
- [X] T016 Выкладка `./deploy.sh dev` (согласие владельца получено), у кремния на dev поставить `3` и пройти quickstart.md

---

## Dependencies & Execution Order

- T001 независим; T002 блокирует истории (поле не доходит до расчёта без него).
- US1: T004 (тесты) → T005; T006–T008 параллельно с T005.
- US2 после T005 (тот же `computeDia`); T011 правит те же файлы, что T006/T007 — после них.
- Polish: T012, T013 параллельно; T014 → T015 → T016.

## Parallel Example

```text
T006 (index.html) ‖ T007 (app.js) ‖ T008 (dia.json) — разные файлы
T012 (README) ‖ T013 (data-model 001)
```

## Implementation Strategy

MVP — US1: без него кремний не исправить. US2 тем же релизом: настройка без проверки нарушает
принцип III. Выпуск — `2.1.1-rc.2` на dev вместе с 002.
