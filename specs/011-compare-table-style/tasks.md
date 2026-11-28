---

description: "Задачи фичи «Таблица „было — стало“ в стиле отчёта»"
---

# Tasks: Таблица «было — стало» в стиле отчёта

**Input**: Design documents from `/specs/011-compare-table-style/`

**Prerequisites**: plan.md, spec.md, quickstart.md

**Tests**: раскладка PDF уже покрыта `pdf.test.js`; дополняется высотами новых блоков.

## Phase 1: Setup

- [X] T001 Версия `plazma:2.2.0-rc.8` в docker-compose.yml (уже поднята в этой выкладке)

## Phase 2: User Story 1 - Сравнение читается так же легко, как основной отчёт (Priority: P1) 🎯 MVP

**Goal**: таблица сравнения в стиле основной таблицы.

**Independent Test**: `npm test` и PDF до/после из quickstart.md.

- [X] T002 [US1] В app/test/pdf.test.js: заголовок сравнения — блок `compare-title` выше прежнего (полоса + строка с датой), строки `compare-row` по 22 pt, шапка `compare-head` повторяется на новой странице
- [X] T003 [US1] В app/lib/pdf.js `comparisonBlocks`: заголовок как раздел + строка «проба от …, отчёт № …»; рамка и вертикальные разделители; значения на `IMG.greenButton`/`IMG.yellowButton` с белым текстом; «нет данных» — `COLOR.muted` без плашки; изменение `medium` 10 pt; столбцы и отбор строк прежние

## Phase 3: Polish

- [X] T004 Прогнать `cd app && npm test`
- [X] T005 Собрать PDF до и после (quickstart.md), положить в scratchpad для владельца
- [X] T006 Коммит `(2.2.0-rc.8)` вместе с удалением «Следующего № отчёта»; выкладка на dev — вместе со следующей спекой (решение владельца)
