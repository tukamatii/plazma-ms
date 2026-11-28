---

description: "Задачи фичи «Надёжное сохранение и понятные ошибки»"
---

# Tasks: Надёжное сохранение и понятные ошибки

**Input**: Design documents from `/specs/014-reliable-saving/`

## Phase 1: Setup

- [X] T001 Версия `plazma:2.2.0-rc.11` в docker-compose.yml

## Phase 2: User Story 1 - Правки не теряются и не застревают (P1) 🎯 MVP

- [X] T002 [US1] app/public/app.js: `api()` — таймаут и снятие `sessionExpired` после успеха; `visibilitychange` при ошибке — `flushSave`
- [X] T003 [US1] app/public/app.js: конфликт по частям — конфликтующая часть не отправляется, правки проб и архива уходят; `reloadData()` для «Обновить данные»
- [X] T004 [US1] app/public/app.js: 400/403/413 без повторов, с текстом сервера
- [X] T005 [US1] app/views/index.html: строка конфликта с «Обновить данные»; поля карточки с пустой маркировкой выключены с пояснением

## Phase 3: User Story 2 - Выход и ошибки загрузки (P2)

- [X] T006 [US2] app/public/app.js: `logout` спрашивает при неудачном сохранении; `loadSamples` ловит ошибку в `loadError`; `retryLoad()`
- [X] T007 [US2] app/views/index.html: «Не удалось открыть загрузку: …» и «Повторить» вместо вечного «Читаю файл…»

## Phase 4: User Story 3 - Ошибки PDF и ZIP (P3)

- [X] T008 [US3] app/test/server.test.js: PDF без сессии — 401 HTML со ссылкой на /login
- [X] T009 [US3] app/server.js: 401 HTML для GET `…/pdf`; ошибка сборки PDF — текст
- [X] T010 [US3] app/public/app.js: ZIP с таймаутом 120 с, текст `message` из ответа, «нет связи с сервером»

## Phase 5: Polish

- [X] T011 Прогнать `cd app && npm test`
- [X] T012 Коммит `(2.2.0-rc.11)` поверх `dev`; выкладка на dev — по согласию владельца (спрошу вместе с rc.10)
