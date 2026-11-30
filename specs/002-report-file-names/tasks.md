---

description: "Задачи фичи «Имена файлов отчётов с датой и ДЗ»"
---

# Tasks: Имена файлов отчётов с датой и «ДЗ»

**Input**: Design documents from `/specs/002-report-file-names/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): интеграционные тесты имён в app/test/server.test.js.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1, US2)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.1.1-rc.1` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: правило имени, общее для обеих историй.

- [X] T002 В app/server.js рядом с `baseName()` добавить `today()` — московская дата `ГГГГ_ММ_ДД` (research R1, data-model.md «Имя файла выгрузки».дата) и `reportName(name, day = today())` → `<дата>_ДЗ_<основа>` (data-model.md «Имя файла выгрузки».метка, .основа); результат по-прежнему проходит через `fileName()`
- [X] T003 [P] В app/test/server.test.js завести ожидаемую дату `today` тем же способом, что в T002

**Checkpoint**: функция имени есть, маршруты ещё старые.

---

## Phase 3: User Story 1 - Файл пробы назван по дате выгрузки (Priority: P1) 🎯 MVP

**Goal**: PDF пробы и PDF внутри ZIP называются `<дата>_ДЗ_<маркировка>.pdf`.

**Independent Test**: открыть PDF пробы и скачать ZIP, сверить имена с contracts/api.md.

- [X] T004 [US1] В app/server.js, `GET /api/uploads/:id/samples/:row/pdf`: имя `fileName(reportName(sample.mark)) + '.pdf'` вместо `Отчет <маркировка>`
- [X] T005 [US1] В app/server.js, `GET /api/uploads/:id/zip`: перед циклом `const day = today()` (research R2), имена файлов внутри — `reportName(sample.mark, day)`; дубли — ` (2)` через `uniqueNames()` (data-model.md «Имя файла выгрузки».суффикс)
- [X] T006 [US1] В app/test/server.test.js точные имена: тест «PDF пробы» — `${today}_ДЗ_1М18.11.2026 Клиент 3.pdf`; тест «ZIP» — `${today}_ДЗ_1М23.11.2026 Клиент 1.pdf` и `… (2).pdf`

**Checkpoint**: US1 проверяется `npm test`.

---

## Phase 4: User Story 2 - Общий PDF и архив названы по дате и Excel (Priority: P2)

**Goal**: общий PDF и ZIP называются `<дата>_ДЗ_<имя Excel>.pdf|.zip`.

**Independent Test**: загрузить `Декабрь.xlsx` в тесте, сверить `Content-Disposition` общего PDF и ZIP.

- [X] T007 [US2] В app/server.js, `GET /api/uploads/:id/pdf`: имя файла `fileName(reportName(baseName(ctx.meta))) + '.pdf'`; `title` внутри PDF оставить `Отчеты <имя файла>` (research R3, FR-007)
- [X] T008 [US2] В app/server.js, `GET /api/uploads/:id/zip`: имя архива `fileName(reportName(baseName(ctx.meta), day)) + '.zip'` — та же дата, что у файлов внутри
- [X] T009 [US2] В app/test/server.test.js точные `Content-Disposition`: ZIP — `${today}_ДЗ_Декабрь.zip`, общий PDF — `${today}_ДЗ_Декабрь.pdf`

**Checkpoint**: все имена по contracts/api.md.

---

## Phase 5: Polish & Cross-Cutting

- [X] T010 [P] Обновить таблицу «PDF и выгрузка» в specs/001-multi-sample-reports/contracts/api.md ссылкой на specs/002-report-file-names/contracts/api.md
- [X] T011 [P] В README.md, раздел «История загрузок»: правило имени файла с примером `2026_11_28_ДЗ_1М18.11.2026 Петров.pdf`
- [X] T012 Прогнать `cd app && npm test` — все тесты зелёные
- [X] T013 Коммит на ветке `feature/report-file-names` с `(2.1.1-rc.1)` в заголовке, аннотированный тег `v2.1.1-rc.1`
- [X] T014 Выкладка на dev-стенд `./deploy.sh dev` (согласие владельца получено) и проверка по quickstart.md: `Content-Disposition` PDF пробы, общего PDF и ZIP, имена внутри ZIP, `/healthz`

---

## Dependencies & Execution Order

- Setup (T001) — независим.
- Foundational (T002–T003) блокирует обе истории.
- US1 (T004–T006) и US2 (T007–T009) правят один файл app/server.js — последовательно; T008 использует `day` из T005.
- Polish: T010, T011 параллельно; T012 после всех правок кода; T013 после T012; T014 после T013.

## Parallel Example

```text
T003 (тест) параллельно с T002 (сервер)
T010 (контракт 001) параллельно с T011 (README)
```

## Implementation Strategy

MVP — US1: имя PDF пробы, ради него фича и заказана. US2 добавляется тем же релизом, правило
одно. Релиз-кандидат `2.1.1-rc.1` на dev; после проверки владельцем — `2.1.1` и прод отдельным
согласием.
