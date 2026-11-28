---

description: "Задачи фичи «Защита номеров и дат отчётов»"
---

# Tasks: Защита номеров и дат отчётов

**Input**: Design documents from `/specs/013-number-date-guards/`

**Prerequisites**: plan.md, spec.md, contracts/api.md

## Phase 1: Setup

- [X] T001 Версия `plazma:2.2.0-rc.10` в docker-compose.yml

## Phase 2: User Story 1 - Повтор номеров замечен (P1) 🎯 MVP

- [X] T002 [US1] app/test/db.test.js: `takenNumbers(year, from, to, exclude)` — номера диапазона и года, без `exclude`, разные номера считаются один раз, номер — с последней загрузкой, другие годы не попадают
- [X] T003 [US1] app/lib/db.js: `takenNumbers` по contracts/api.md; экспорт
- [X] T004 [US1] app/test/server.test.js и app/server.js: `GET /api/numbers/taken` — 200 с `count`/`taken`, 400 на неверные параметры
- [X] T005 [US1] app/public/app.js: перед `sendExcel` с изменённым номером и перед перенумерацией — запрос и `confirm()` с номерами (до трёх, общее число, загрузка)

## Phase 3: User Story 2 - Откуда год (P2)

- [X] T006 [US2] app/public/app.js и app/views/index.html: под «Первым № отчёта» источник года и предупреждение о несовпадении с годом по Москве

## Phase 4: User Story 3 - Даты новой партии (P2)

- [X] T007 [US3] app/public/app.js и app/views/index.html: `datesToCheck` после загрузки при непустой истории; подсветка дат текущей загрузки, текст и «Даты верны»; сброс при правке дат

## Phase 5: User Story 4 - Ручной номер (P3)

- [X] T008 [US4] app/public/app.js и app/views/index.html: `numberProblems` — вид `NNN-ГГ`, повтор у другой маркировки; `aria-invalid` и подсказка в карточке

## Phase 6: Polish

- [X] T009 [P] app/public/main.css: подсветка дат и предупреждения
- [X] T010 [P] README.md: предупреждения о номерах и датах
- [X] T011 Прогнать `cd app && npm test`
- [X] T012 Коммит `(2.2.0-rc.10)` поверх `dev`; выкладка на dev — по согласию владельца (спрошу вместе с группой B)

## Исправления (2.2.0-rc.16)

- [X] T013 app/public/app.js: подсветка дат снимается только правкой самих дат, а не обновлением настроек из другой вкладки (US3); «Перенумеровать» занята с первого нажатия
