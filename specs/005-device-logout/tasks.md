---

description: "Задачи фичи «Выход только на этом устройстве»"
---

# Tasks: Выход только на этом устройстве

**Input**: Design documents from `/specs/005-device-logout/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): `node:test` для сессий и сервера.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1, US2)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.2.0-rc.2` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: файл сессий хранит отозванные токены (нужно обеим историям).

- [X] T002 В app/lib/session.js: при старте читать `revoked` из файла (data-model.md `session.json`.revoked; нет поля или файл не читается — `{}`); общая `save()` пишет `{ notBefore, revoked }` атомарно, перед записью удаляя записи с `exp ≤ Date.now()`; `revokeAll` пишет через `save()`
- [X] T003 [P] В app/test/session.test.js: файл в формате 2.0.0 (`{ notBefore }` без `revoked`) читается, ранее отозванные по `notBefore` токены по-прежнему отклоняются

---

## Phase 3: User Story 1 - «Выйти» не задевает другие устройства (Priority: P1) 🎯 MVP

**Goal**: `POST /api/logout` отзывает только предъявленный токен.

**Independent Test**: `npm test` — две сессии, после выхода одной другая работает.

- [X] T004 [US1] В app/test/session.test.js: `revoke(req)` отклоняет свой токен и не трогает второй; отзыв переживает пересоздание `createSessions` с тем же файлом; запись с истёкшим `exp` удаляется из файла при следующей записи; `revoke` с недействительным токеном ничего не пишет
- [X] T005 [US1] В app/lib/session.js: `verify` отклоняет подпись из `revoked` (research R1); `revoke(req)` — если токен из cookie действителен, `revoked[подпись] = exp` и `save()`; обновить комментарий в начале файла
- [X] T006 [US1] В app/server.js `POST /api/logout`: `sessions.revoke(req)` вместо `revokeAll()`, cookie стирается, 204 всегда (contracts/api.md); обновить комментарий над маршрутом
- [X] T007 [US1] В app/test/server.test.js: тест «выход завершает сессию» — вторая сессия входа работает после выхода первой, первая получает 401, повторный выход без cookie — 204

**Checkpoint**: «Выйти» в одном браузере не выкидывает другой.

---

## Phase 4: User Story 2 - «Выйти везде» по явному действию (Priority: P2)

**Goal**: отдельная кнопка с подтверждением завершает все сессии.

**Independent Test**: `npm test` — `/api/logout-all` без сессии 401, с сессией — обе сессии 401.

- [X] T008 [US2] В app/server.js `POST /api/logout-all` после проверки сессии: `revokeAll()`, стереть cookie, 204 (contracts/api.md, research R3)
- [X] T009 [US2] В app/test/server.test.js: `/api/logout-all` без cookie — 401; с cookie — 204, обе сессии получают 401, новый вход работает
- [X] T010 [P] [US2] В app/views/index.html кнопка `#logout-all` «Выйти везде» (`btn btn-ghost`) после «Выйти», `@click="logoutAll"`
- [X] T011 [P] [US2] В app/public/app.js `logoutAll()`: `confirm()` с текстом из research R4 → `saveNow()` → `POST /api/logout-all` → `/login`; ошибка запроса не мешает уйти на `/login`
- [X] T012 [US2] В app/public/main.css шапка на 360 px без горизонтальной прокрутки (research R4); проверить в браузере в светлой и тёмной теме

**Checkpoint**: обе истории проходят `npm test` и quickstart.md локально.

---

## Phase 5: Polish & Cross-Cutting

- [X] T013 [P] README.md: абзац о сессиях («Выйти» и «Выйти везде»), строка `session.json` в описании `data/`, строка `session.test.js` в таблице тестов
- [X] T014 [P] specs/001-multi-sample-reports/contracts/api.md: ссылка на изменения выхода в specs/005-device-logout/contracts/api.md
- [X] T015 Прогнать `cd app && npm test` — все тесты зелёные
- [ ] T016 Пройти «Локально» из quickstart.md двумя окнами браузера (шаги 1–4 пройдены через HTTP двумя сессиями; диалог подтверждения и шапка на 360 px в браузере не проверены — нет браузера на машине)
- [X] T017 Коммит с `(2.2.0-rc.2)` в заголовке поверх `dev`, `dev` перемотать на него, выкладка `./deploy.sh dev` из чистой `dev` (согласие владельца получено)

---

## Dependencies & Execution Order

- T001 независим; T002 блокирует обе истории (общая запись файла).
- US1: T004 (тесты) → T005 → T006 → T007.
- US2: T008 → T009; T010 ‖ T011 после T008; T012 после T010.
- Polish: T013 ‖ T014; T015 → T016 → T017.

## Parallel Example

```text
T010 (index.html) ‖ T011 (app.js) — разные файлы
T013 (README) ‖ T014 (contract 001)
```

## Implementation Strategy

MVP — US1: это и есть жалоба. US2 тем же релизом: без неё пропадает возможность выйти везде,
которая была с 2.0.0. Выпуск — `2.2.0-rc.2` на dev поверх истории загрузок.
