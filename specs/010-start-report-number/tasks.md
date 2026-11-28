---

description: "Задачи фичи «Стартовый номер отчёта»"
---

# Tasks: Стартовый номер отчёта

**Input**: Design documents from `/specs/010-start-report-number/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: нужны по конституции (принцип VI): `node:test` для хранилища и сервера.

**Organization**: по пользовательским историям; пути от корня репозитория.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: можно делать параллельно (другой файл, нет зависимости от незавершённых задач)
- **[Story]**: история из spec.md (US1, US2)

---

## Phase 1: Setup

- [X] T001 Поднять версию образа до `plazma:2.2.0-rc.7` в docker-compose.yml

---

## Phase 2: Foundational

Общей подготовки нет: истории трогают разные функции хранилища и разные маршруты.

---

## Phase 3: User Story 1 - Задать первый номер перед загрузкой (Priority: P1) 🎯 MVP

**Goal**: новые пробы загружаемого файла нумеруются с указанного номера.

**Independent Test**: `npm test` — загрузка с `X-First-Number: 250` даёт `250-ГГ`…, счёт за последним.

- [X] T002 [US1] В app/test/db.test.js: `addUpload({ first: 250 })` — новые маркировки с `250-ГГ` по порядку, одной маркировке — один номер, `getCounter()[year]` — следующий за последним (data-model.md «Счёт».<год>); маркировки из прошлой загрузки сохраняют номер; без `first` — как раньше; файл без проб — счёт ставится на `first`
- [X] T003 [US1] В app/lib/db.js: `addUpload({ …, first })` — если `first` задан, в той же транзакции `writeCounter({ ...counter, [year]: first })` до `numberMarks` (research R1)
- [X] T004 [US1] В app/test/server.test.js: загрузка с `X-First-Number` — первая новая проба с этим номером, `/api/counter` за последним; `X-First-Number: abc`/`0`/`100000` → 400 с текстом из contracts/api.md, число загрузок не выросло
- [X] T005 [US1] В app/server.js `POST /api/uploads`: читать `X-First-Number`, проверять до сохранения файла (целое 1–99999, текст как у `PUT /api/counter`), передавать `first` в `addUpload` (contracts/api.md)
- [X] T006 [P] [US1] В app/views/index.html на вкладке «Новая загрузка» над областью файла поле «Первый № отчёта» (`#up-first`, `v-model="counter.input"`, `@change="saveCounter"`, суффикс `-ГГ`, подсказка и ошибка как у `#rep-next`) (research R2)
- [X] T007 [US1] В app/public/app.js `sendExcel`: проверить `counter.input` (целое 1–99999), при ошибке — `upload.error` и `counter.error`, файл не отправлять; иначе заголовок `X-First-Number`
- [X] T008 [P] [US1] В app/public/main.css: поле первого номера на вкладке загрузки, узкое, на ширине телефона без прокрутки

**Checkpoint**: файл загружается с нужного номера.

---

## Phase 4: User Story 2 - Перенумеровать текущую загрузку (Priority: P2)

**Goal**: одним действием с подтверждением номера всей текущей загрузки идут подряд с указанного.

**Independent Test**: `npm test` — перенумерация с 240 даёт `240-ГГ`…, счёт за последним; архив — 409.

- [X] T009 [US2] В app/test/db.test.js: `renumberUpload(id, marks, year, 240)` — маркировкам подряд `240-ГГ`…, номера других маркировок загрузки (удалённых) не меняются, `number` в правках обнулён, счёт = `240 + marks.length` (data-model.md «Номер пробы».number, «Правка пробы».number, «Счёт».<год>)
- [X] T010 [US2] В app/lib/db.js `renumberUpload(uploadId, marks, year, first)` в транзакции по research R3; возвращает `{ first, last, next }`; экспорт
- [X] T011 [US2] В app/test/server.test.js: ручной номер у пробы и удалённая проба; `POST /api/uploads/<текущая>/renumber { first: 240 }` → 200 `{ first, last, next }`; пробы подряд с `240-ГГ`, ручной номер заменён, удалённая проба номер не заняла, `/api/counter` = `next`; архив → 409, несуществующая → 404, `{ first: 0 }`, `{ first: 'x' }`, `[]` → 400
- [X] T012 [US2] В app/server.js `POST /api/uploads/:id/renumber` (JSON до 10 КБ): проверка, 404/409, маркировки неудалённых проб по живым настройкам, год `reportYear(common)`, `store.renumberUpload` (contracts/api.md)
- [X] T013 [P] [US2] В app/views/index.html у текущей загрузки после общих полей строка «Перенумеровать пробы с №» (`#renumber-from`, суффикс `-ГГ`, кнопка «Перенумеровать», ошибка под полем)
- [X] T014 [US2] В app/public/app.js: `renumber: { input: '', error: '', busy: false }`; `renumberSamples()` — проверка, диапазон по уникальным маркировкам `samples`, `confirm()` с диапазоном и предупреждением о ручных номерах, `saveNow()`, запрос, `loadSamples()`, объявление (research R4)
- [X] T015 [P] [US2] В app/public/main.css: строка перенумерации, на ширине телефона без прокрутки

**Checkpoint**: обе истории проходят `npm test`.

---

## Phase 5: Polish & Cross-Cutting

- [X] T016 [P] README.md: в описании номеров отчётов — «Первый № отчёта» при загрузке и перенумерация текущей загрузки
- [X] T017 [P] specs/001-multi-sample-reports/contracts/api.md: ссылка на specs/010-start-report-number/contracts/api.md
- [X] T018 Прогнать `cd app && npm test` — все тесты зелёные
- [X] T019 Пройти «Локально» из quickstart.md через HTTP (что можно без браузера) (шаги 1, 2, 4 пройдены через HTTP; поля и подтверждение в браузере не проверены — браузера нет)
- [X] T021 Убрать «Следующий № отчёта» у текущей загрузки в app/views/index.html и README.md — счёт только в «Первом № отчёта» (решение владельца после проверки rc.7); версия `plazma:2.2.0-rc.8` в docker-compose.yml
- [X] T022 Исправления по проверке удобства (2.2.0-rc.8), чтобы номера не повторялись: «Первый № отчёта» не сохраняет счёт при уходе с поля, номер уходит с файлом только если поле меняли (устаревшее окно не выдаёт номера повторно), после загрузки поле сбрасывается на новый счёт; возвращённая после перенумерации проба, чей номер занят, получает следующий номер счёта (`releaseTakenNumber`, тест в app/test/server.test.js); подпись поля вынесена из подсказки, формат номера в описании — app/public/app.js, app/views/index.html, app/lib/db.js, app/server.js
- [X] T020 Коммит с `(2.2.0-rc.7)` поверх `dev`, `dev` перемотать, выкладка `./deploy.sh dev` из чистой `dev` вместе с rc.6 (согласие владельца получено)

---

## Dependencies & Execution Order

- T001 независим.
- US1: T002 → T003; T004 → T005; T006 ‖ T008; T007 после T006.
- US2: T009 → T010; T011 → T012 (после T010); T013 ‖ T015; T014 после T013.
- US1 и US2 правят одни файлы (db.js, server.js, app.js, index.html) — последовательно.
- Polish: T016 ‖ T017; T018 → T019 → T020.

## Implementation Strategy

MVP — US1: это и есть запрос. US2 тем же релизом по решению владельца. Выпуск — `2.2.0-rc.7`
на dev вместе с `2.2.0-rc.6`.
