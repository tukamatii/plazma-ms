---

description: "Задачи фичи «Телефон и доступность»"
---

# Tasks: Телефон и доступность

## Phase 1: Setup

- [X] T001 Версия `plazma:2.2.0-rc.13` в docker-compose.yml

## Phase 2: User Story 1 - Телефон (P1) 🎯 MVP

- [X] T002 [US1] app/public/main.css: 16 px у полей на ≤ 520 px, сообщение во всю ширину, перенос вкладок
- [X] T003 [US1] app/public/app.js: на узком экране `selectUpload` прокручивает к `#upload-title`

## Phase 3: User Story 2 - Клавиатура и читалка (P2)

- [X] T004 [US2] app/public/app.js: фокус после удаления/возврата пробы по `visibleSamples`, после загрузки файла и удаления загрузки — `#upload-title`, после «показать все» — `#sample-search`; удаление пробы объявляется один раз
- [X] T005 [US2] app/views/index.html: Home/End у вкладок, `tabindex="-1"` у заголовка загрузки, `aria-disabled` у PDF, ZIP, «Перенумеровать», `role="alert"` у ошибок перенумерации и номера пробы
- [X] T006 [US2] app/public/app.js: повторное нажатие занятых кнопок гасится в `openPdf`, `downloadZip`, `renumberSamples`
- [X] T007 [US2] app/public/main.css: `scroll-padding-top`, контур фокуса в сообщении

## Phase 4: Polish

- [X] T008 Прогнать `cd app && npm test`
- [X] T009 Коммит `(2.2.0-rc.13)` поверх `dev`; выкладка — по согласию владельца (спрошу вместе с rc.10–rc.12)
