---

description: "Задачи фичи «Карточки проб»"
---

# Tasks: Карточки проб

**Input**: Design documents from `/specs/012-sample-cards/`

**Prerequisites**: plan.md, spec.md

**Tests**: `node:test` для расчёта перечня и шаблона страницы.

## Phase 1: Setup

- [X] T001 Версия `plazma:2.2.0-rc.9` в docker-compose.yml

## Phase 2: Foundational

- [X] T002 В app/test/samples.test.js: `buildSamples` — у пробы `outside` с показателями вне нормы (название, значение как в PDF, единицы, `high`/`low`), без разделов, без скрытых пустых; у пробы в норме — `[]`
- [X] T003 В app/lib/samples.js: `countStatuses` → считает и `outside` тем же `computeDia`; `buildSamples` отдаёт его у пробы

## Phase 3: User Story 1 - Сразу видно, что у пробы не так (P1) 🎯 MVP

- [X] T004 [US1] В app/views/index.html вместо таблицы проб — список карточек `article.sample-card`: шапка (галочка, маркировка, стр., кнопки), поля пробы, итог словами с перечнем вне нормы; «Отметить все» над списком
- [X] T005 [P] [US1] В app/public/main.css: карточки, одна колонка на ≤ 520 px, приглушённая снятая с выгрузки карточка без прозрачности текста ниже AA

## Phase 4: User Story 2 - Все значения в карточке (P2)

- [X] T006 [US2] В app/public/app.js: `openRows` (Set), `cardValues` по строке; `toggleValues(s)`, `loadCardValues(s)`, `expandAll()` (по 3 запроса), `collapseAll()`; в шаблоне таблица значений в карточке со столбцом «Ранее»

## Phase 5: User Story 3 - Заключение и сравнение в карточке (P2)

- [X] T007 [US3] В app/public/app.js и app/views/index.html: строка «Заключение» (текст или «Добавить заключение», поле в карточке); строка «Сравнение с прошлым анализом» (выбрано/не выбрано, «Выбрать»/«Изменить»/«Убрать», выбор загрузки и пробы в карточке через `editing` и `compare`); окно «Проба» и его методы убрать

## Phase 6: Polish

- [X] T008 [P] app/test/server.test.js: у пробы в ответе есть `outside`
- [X] T009 [P] README.md: работа с пробами карточками
- [X] T010 Прогнать `cd app && npm test`, шаблон компилируется
- [X] T011 Коммит `(2.2.0-rc.9)`, `dev` перемотать, выкладка `./deploy.sh dev` вместе с rc.8 (решение владельца)
