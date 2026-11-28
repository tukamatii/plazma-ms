# Implementation Plan: Стартовый номер отчёта

**Branch**: `feature/start-report-number` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/010-start-report-number/spec.md`

## Summary

Счёт номеров уже есть (`settings.counter`, `PUT /api/counter`). На вкладке «Новая загрузка»
появляется поле «Первый № отчёта» на том же `counter`, «Следующий № отчёта» у текущей загрузки
убирается (rc.8, решение владельца), а
`POST /api/uploads` принимает заголовок `X-First-Number`: `addUpload` в той же транзакции ставит
счёт года на это значение и только потом выдаёт номера новым маркировкам. Для текущей загрузки —
`POST /api/uploads/:id/renumber { first }`: в транзакции заменяются номера неудалённых проб
(подряд с `first`, одна маркировка — один номер), обнуляются ручные номера в правках и счёт
года ставится за последним. Релиз `2.2.0-rc.7` на dev вместе с `2.2.0-rc.6`.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `data/plazma.db` — `settings.counter`, `sample_numbers`, `sample_edits.number`; схема не меняется

**Testing**: `node:test` — `db.test.js` (первый номер при загрузке, перенос номеров, перенумерация, удалённые, ручные номера), `server.test.js` (заголовок, маршрут, 400/404/409), `template.test.js`

**Target Platform**: тот же контейнер; dev-стенд для 2.2.0-rc.7

**Project Type**: веб-приложение

**Performance Goals**: без изменений; перенумерация — до 200 вставок в одной транзакции

**Constraints**: архив не нумеруется (2.1.2 FR-010); одна маркировка — один номер

**Scale/Scope**: до 200 проб в файле

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ одно поле поверх существующего счёта, один маршрут, одна функция хранилища | ✅ |
| II. Безопасность | ✅ маршрут за сессией и `Origin`, JSON ≤ 10 КБ; заголовок и тело проверяются как `PUT /api/counter` (целое 1–99999) | ✅ [contracts/api.md](contracts/api.md) |
| III. Целостность данных | ✅ счёт и номера меняются в одной транзакции с загрузкой или перенумерацией; перенумерация — только текущей загрузки, с подтверждением | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ вёрстка не меняется, меняются только номера | ✅ |
| V. Русский интерфейс, доступность | ✅ поля с подписями и подсказками ошибок, `confirm()` с диапазоном номеров | ✅ |
| VI. Проверка | ✅ тесты хранилища и сервера; проверка на dev | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ владелец решил выложить rc.6 и rc.7 на dev вместе | ✅ |

Нарушений нет.

## Project Structure

### Documentation (this feature)

```text
specs/010-start-report-number/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
app/
├── lib/db.js            # addUpload({ first }), renumberUpload()
├── server.js            # X-First-Number в POST /api/uploads; POST /api/uploads/:id/renumber
├── public/app.js        # первый номер в sendExcel, renumber-состояние и метод
├── public/main.css      # поле над областью файла, строка перенумерации
├── views/index.html     # «Первый № отчёта» на «Новой загрузке», «Перенумеровать пробы с №» у текущей
└── test/
    ├── db.test.js
    └── server.test.js
docker-compose.yml       # plazma:2.2.0-rc.7
README.md                # номера отчётов: первый номер и перенумерация
```

**Structure Decision**: всё в существующих модулях; выдача номеров уже живёт в `lib/db.js`
(`numberMarks`), перенумерация — рядом с ней.
