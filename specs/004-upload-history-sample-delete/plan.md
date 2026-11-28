# Implementation Plan: История загрузок и удаление проб

**Branch**: `feature/upload-history-sample-delete` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/004-upload-history-sample-delete/spec.md`

## Summary

Главная делится на вкладки «История» (слева список загрузок, справа пробы выбранной), «Новая
загрузка» (зона файла и поиск проб) и «Элементы и пороги». Выпадающий список загрузок уходит.
Число проб в списке хранится у загрузки (`uploads.sample_count`) и пересчитывается сервером,
когда он и так читает книгу: при загрузке файла, открытии проб, удалении и возврате пробы.
Удалённые пробы — новая таблица `deleted_samples (upload_id, row, mark)`; проба скрыта, если
совпали и строка, и маркировка. Удалённые не попадают в число проб, «Все в один PDF» и ZIP, а
PDF и «Значения» удалённой пробы отвечают «Проба удалена». Схема базы 1 → 2, миграция при
старте в одной транзакции. Релиз `2.2.0-rc.1` (вместе с 002 и 003, ещё не выпущенными на прод).

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `data/plazma.db`, схема 2: столбец `uploads.sample_count`, таблица
`deleted_samples` ([data-model.md](data-model.md))

**Testing**: `node:test` — `db.test.js` (миграция 1 → 2, удаление/возврат, каскад, не
переходит в новую загрузку), `samples.test.js` (пометка `deleted`, дубли маркировки),
`server.test.js` (эндпоинты удаления, 404 на PDF удалённой, выгрузки без удалённых, число проб)

**Target Platform**: тот же контейнер; dev-стенд для rc.1

**Project Type**: веб-приложение

**Performance Goals**: удаление и возврат — без пересчёта формул всех проб (только поиск
маркировок, книга уже в кэше)

**Constraints**: 320 МБ на контейнер — книги для подсчёта не читаются заранее, только когда
загрузку открывают; принцип III — миграция идемпотентна

**Scale/Scope**: десятки–сотни загрузок, до 200 проб в загрузке

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ без пакетов; одна таблица и один столбец | ✅ число проб считается там, где книга уже прочитана ([research.md](research.md) R1) |
| II. Безопасность | ✅ новые изменяющие запросы — JSON со своего `Origin`, за сессией; маркировка проверяется по длине | ✅ [contracts/api.md](contracts/api.md) |
| III. Целостность данных | ✅ миграция 1 → 2 в транзакции, повторный старт ничего не меняет; удаление по строке + маркировке не скроет чужую пробу | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ вёрстка PDF не меняется; удалённая проба не попадает в выгрузку | ✅ |
| V. Русский интерфейс, доступность | ✅ вкладки с `role="tablist"` и стрелками, список загрузок — кнопки с `aria-current`, удаление объявляется через `aria-live`, фокус не теряется | ✅ вёрстка в одну колонку на телефоне (R5) |
| VI. Проверка | ✅ тесты базы, проб, сервера; запуск локально на файле лаборатории | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ тег `2.2.0-rc.1`, `deploy.sh` — только по слову владельца | ✅ |

Нарушений нет.

## Project Structure

### Documentation (this feature)

```text
specs/004-upload-history-sample-delete/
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
├── lib/
│   ├── db.js            # схема 2 и миграция, sample_count, deleteSample/restoreSample/getDeleted
│   └── samples.js       # deleted в buildSamples/withEdits, isDeleted
├── server.js            # delete/restore, число проб, 404 «Проба удалена», выгрузки без удалённых
├── public/
│   ├── app.js           # вкладки history/upload/elements, список загрузок, удаление с «Вернуть»
│   └── main.css         # раскладка истории, список загрузок, удалённые пробы
├── views/index.html     # новая разметка вкладок
└── test/
    ├── db.test.js
    ├── samples.test.js
    └── server.test.js
docker-compose.yml       # plazma:2.2.0-rc.1
README.md                # история, удаление проб, вкладки
```

**Structure Decision**: всё в существующих модулях. Логика «скрыта ли проба» — в `samples.js`
рядом с правками (`withEdits`), хранение — в `db.js`, как у правок проб.
