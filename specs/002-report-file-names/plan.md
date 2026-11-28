# Implementation Plan: Имена файлов отчётов с датой и «ДЗ»

**Branch**: `feature/report-file-names` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/002-report-file-names/spec.md`

## Summary

Сервер называет выгружаемые файлы `ГГГГ_ММ_ДД_ДЗ_<маркировка>.pdf` вместо `Отчет <маркировка>.pdf`
и `ГГГГ_ММ_ДД_ДЗ_<имя Excel>.pdf|.zip` вместо `Отчеты <имя Excel>.pdf|.zip`. Дата — московская,
через `Intl` с `timeZone: 'Europe/Moscow'`, потому что контейнер живёт в UTC. В ZIP дата берётся
один раз на архив. Меняется только `Content-Disposition` и имена внутри ZIP; PDF, клиент и
хранилище не трогаются. Релиз: `2.1.1-rc.1` на dev-стенд, затем `2.1.1`.

## Technical Context

**Language/Version**: Node.js 24 (образ `node:24.22.3-alpine3.24`, ICU 78.3), CommonJS

**Primary Dependencies**: Express 5.3, JSZip 3.10 (уже есть). Новых зависимостей нет.

**Storage**: не затрагивается

**Testing**: `node:test`, `npm test`; интеграционные тесты `app/test/server.test.js`

**Target Platform**: Linux, Docker, контейнер read-only в UTC; dev-стенд `plazma-dev.tukamat.ru`

**Project Type**: веб-приложение (сервер + одна страница)

**Performance Goals**: без изменений; форматирование даты — микросекунды на запрос

**Constraints**: имя ≤ 150 символов до расширения (как в 2.1.0), недопустимые символы → `_`

**Scale/Scope**: 3 маршрута выгрузки, одна функция имени

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота, минимум зависимостей | ✅ встроенный `Intl`, без пакетов дат (R1) | ✅ две строки кода |
| II. Безопасность не ниже 2.0.0 | ✅ имя по-прежнему проходит `fileName()`: замена `\ / : * ? " < > \|`, управляющих символов, обрезка до 150 | ✅ |
| III. Целостность данных | ✅ хранилище не меняется | ✅ |
| IV. PDF по шаблону | ✅ заголовок документа и вёрстка не меняются (FR-007) | ✅ меняется только имя файла |
| V. Русский интерфейс | ✅ видимых текстов не добавляется; README дополняется | ✅ |
| VI. Проверка перед сдачей | ✅ тесты имён для PDF, ZIP, общего PDF; проверка на dev-стенде | ✅ [quickstart.md](quickstart.md) |
| Порядок работы: выкладка по согласию | ✅ владелец попросил dev-стенд и `2.1.1-rc.1`; прод — отдельным согласием | ✅ |

Нарушений нет, Complexity Tracking не заполняется.

## Project Structure

### Documentation (this feature)

```text
specs/002-report-file-names/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/api.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
app/
├── server.js            # today(), reportName(); три маршрута выгрузки
└── test/
    └── server.test.js   # точные имена в Content-Disposition и в ZIP
docker-compose.yml       # image plazma:2.1.1-rc.1
README.md                # правило имени файла в «Истории загрузок»
```

**Structure Decision**: правка в существующем `app/server.js` рядом с `fileName()` и
`baseName()`; отдельный модуль не нужен — функция используется только маршрутами выгрузки.
