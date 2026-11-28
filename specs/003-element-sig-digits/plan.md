# Implementation Plan: Значащие цифры в значении элемента

**Branch**: `feature/element-sig-digits` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/003-element-sig-digits/spec.md`

## Summary

У элемента появляется необязательное поле `digits` (значащих цифр, 1–15). `computeDia` при
заданном поле округляет `ячейка × множитель` до `digits` значащих цифр (половина от нуля), статус
и шкалу считает по округлённому, а `display` печатает ровно `digits` цифр без экспоненты.
Пустое поле — прежнее округление до 3 знаков после запятой. Неверное — статус `invalid`.
Поле хранится в настройках элементов, редактируется новым столбцом «Знач. цифр». Миграции нет:
отсутствующее поле — пусто. Релиз `2.1.1-rc.2` вместе с 002.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `settings.value` (JSON элементов) в `data/plazma.db`; новое поле в `ELEMENT_FIELDS`

**Testing**: `node:test` — `report.test.js` (округление, статус, ошибка), `db.test.js` (поле сохраняется)

**Target Platform**: тот же контейнер; dev-стенд для rc.2

**Project Type**: веб-приложение

**Performance Goals**: без изменений

**Constraints**: одна функция расчёта для PDF, «Значений» и итогов (принцип IV)

**Scale/Scope**: ~60 элементов, одно новое поле

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ своя функция округления на 5 строк, без пакетов | ✅ |
| II. Безопасность | ✅ поле проходит `pick()` с обрезкой до 500 символов, как остальные | ✅ |
| III. Целостность данных | ✅ формат расширяется без миграции: нет поля — прежнее поведение; неверное значение — явная ошибка, не тихий откат | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ вёрстка не меняется, меняется только число; расчёт один — `computeDia` | ✅ текст `invalid` короче прежнего, влезает в плашку |
| V. Русский интерфейс, доступность | ✅ столбец с `aria-label`, `aria-invalid` и подсказкой, как у соседних полей | ✅ |
| VI. Проверка | ✅ тесты округления и статуса; проверка на dev | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ владелец выбрал rc.2 на dev | ✅ |

Нарушений нет.

## Project Structure

### Documentation (this feature)

```text
specs/003-element-sig-digits/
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
│   ├── report.js        # roundSig(), digits в computeDia, текст invalid
│   └── db.js            # 'digits' в ELEMENT_FIELDS
├── public/app.js        # isDigits(), digits: '' у нового элемента
├── views/index.html     # столбец «Знач. цифр»
├── defaults/dia.json    # кремний: "digits": "3"
└── test/
    ├── report.test.js
    └── db.test.js
docker-compose.yml       # plazma:2.1.1-rc.2
README.md                # столбец в описании «Элементы и пороги»
```

**Structure Decision**: всё в существующих модулях; округление живёт в `report.js` рядом с
`computeDia`, потому что больше нигде не нужно.
