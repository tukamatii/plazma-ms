---

description: "Задачи фичи «Пороги без скрытых ошибок»"
---

# Tasks: Пороги без скрытых ошибок

## Phase 1: Setup

- [X] T001 Версия `plazma:2.2.0-rc.12` в docker-compose.yml

## Phase 2: User Story 1 - Ошибки видны (P1) 🎯 MVP

- [X] T002 [US1] app/test/report.test.js: пустой «Макс», «Мин» больше «Макс», нечисловой множитель — `invalid`; пустой «Мин» — не ошибка (уже закреплено тестами «ошибка в настройках» и «пустой минимум»)
- [X] T003 [US1] app/public/app.js: `rowProblems(item)` и `elementProblems`; app/views/index.html: `aria-invalid` у «Мин»/«Макс», список под таблицей

## Phase 3: User Story 2 - Новый элемент (P2)

- [X] T004 [US2] app/public/app.js `addRow`: пустые `col` и `max`

## Phase 4: User Story 3 - Замена и удаление (P2)

- [X] T005 [US3] app/public/app.js: `importElements` с `confirm()`; уведомления с «Вернуть» — 20 с, объявление о кнопке

## Phase 5: User Story 4 - Подсказка и легенда (P3)

- [X] T006 [US4] app/views/index.html, app/public/main.css: подсказка о влиянии на отчёты, легенда терминов

## Phase 6: Polish

- [X] T007 Прогнать `cd app && npm test`
- [X] T008 Коммит `(2.2.0-rc.12)` поверх `dev`; выкладка — по согласию владельца

## Исправления (2.2.0-rc.16)

- [X] T009 app/public/app.js, app/views/index.html: отступ проверяется в пределах 0–300, заголовок списка ошибок не обещает «ошибку в настройках» там, где её нет (пустой столбец — «нет данных», отступ — место в PDF)
