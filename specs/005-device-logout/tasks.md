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
- **[Story]**: история из spec.md (US1)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.2.0-rc.4` в docker-compose.yml

---

## Phase 2: Foundational

**Purpose**: файл сессий хранит отозванные токены.

- [X] T002 В app/lib/session.js: при старте читать `revoked` из файла (data-model.md `session.json`.revoked; нет поля или файл не читается — `{}`); `save()` пишет `{ notBefore, revoked }` атомарно, перед записью удаляя записи с `exp ≤ Date.now()` (data-model.md `session.json`.notBefore — сохраняется как прочитан)
- [X] T003 [P] В app/test/session.test.js: файл без `revoked` читается, его `notBefore` действует и сохраняется после записи отзыва

---

## Phase 3: User Story 1 - «Выйти» не задевает другие устройства (Priority: P1) 🎯 MVP

**Goal**: `POST /api/logout` отзывает только предъявленный токен.

**Independent Test**: `npm test` — две сессии, после выхода одной другая работает.

- [X] T004 [US1] В app/test/session.test.js: `revoke(req)` отклоняет свой токен и не трогает выданный раньше; отзыв переживает пересоздание `createSessions` с тем же файлом; запись с истёкшим `exp` удаляется при следующей записи; `revoke` с недействительным токеном ничего не пишет
- [X] T005 [US1] В app/lib/session.js: `verify` отклоняет подпись из `revoked` (research R1); `revoke(req)` — если токен из cookie действителен, `revoked[подпись] = exp` и `save()`; `revokeAll` убрать (research R4)
- [X] T006 [US1] В app/server.js `POST /api/logout`: `sessions.revoke(req)` вместо `revokeAll()`, cookie стирается, 204 всегда (contracts/api.md)
- [X] T007 [US1] В app/test/server.test.js: после выхода первой сессии вторая работает, первая получает 401, повторный выход без cookie — 204

**Checkpoint**: «Выйти» в одном браузере не выкидывает другой.

---

## Phase 4: Polish & Cross-Cutting

- [X] T008 [P] README.md: абзац о сессиях (выход на одном устройстве, все — сменой пароля), строки `session.js` и `session.test.js`
- [X] T009 [P] specs/001-multi-sample-reports/contracts/api.md: ссылка на specs/005-device-logout/contracts/api.md
- [X] T010 Прогнать `cd app && npm test` — все тесты зелёные
- [X] T011 Коммит с `(2.2.0-rc.4)` поверх `dev`, `dev` перемотать на него, выкладка `./deploy.sh dev` из чистой `dev` — по согласию владельца

---

## Dependencies & Execution Order

- T001 независим; T002 блокирует US1 (общая запись файла).
- US1: T004 (тесты) → T005 → T006 → T007.
- Polish: T008 ‖ T009; T010 → T011.

## Implementation Strategy

Одна история — она и MVP. Кнопка «Выйти везде» была в 2.2.0-rc.2 и убрана по решению владельца
(research R4). Выпуск — `2.2.0-rc.4` на dev поверх истории загрузок.
