# Implementation Plan: Общие поля архивной загрузки

**Branch**: `feature/archive-common-fields` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/009-archive-common-fields/spec.md`

## Summary

У архивной загрузки «Дата отчёта», «Дата анализа» и «Прибор» хранятся в `uploads.snapshot.common`
и уже идут в её PDF и ZIP в режиме «на момент загрузки». Новый `PUT /api/uploads/:id/common`
правит эти три поля в снимке с проверкой ревизии `commonRev`, которая живёт в том же JSON
(нет — 0, миграции нет). На странице блок архива получает три поля: в «на момент загрузки» они
связаны с копией снимка и сохраняются общим механизмом автосохранения, в «текущие» показывают
живые общие поля и выключены. Релиз `2.2.0-rc.6` на dev.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `uploads.snapshot` (JSON) в `data/plazma.db`: правятся `common.date|dataAnalize|pribor`, добавляется `commonRev`

**Testing**: `node:test` — `db.test.js` (правка снимка, ревизия, конфликт, текущие не меняются), `server.test.js` (маршрут, PDF с новым прибором, 404/409/400), `template.test.js` (имена шаблона)

**Target Platform**: тот же контейнер; dev-стенд для 2.2.0-rc.6

**Project Type**: веб-приложение

**Performance Goals**: без изменений; правка — одна запись строки `uploads`

**Constraints**: снимок порогов и настроек маркировки не трогается; схема базы остаётся 3

**Scale/Scope**: три поля, десятки архивных загрузок

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ один маршрут, одна функция хранилища; ревизия внутри JSON снимка вместо новой колонки | ✅ |
| II. Безопасность | ✅ маршрут за сессией и `Origin`, JSON ≤ 10 КБ, поля обрезаются до 500 символов, как остальные | ✅ [contracts/api.md](contracts/api.md) |
| III. Целостность данных | ✅ запись в транзакции; конфликт ревизий → 409, не тихая перезапись; снимок без `commonRev` читается как 0 | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ вёрстка не меняется, меняются только значения полей | ✅ |
| V. Русский интерфейс, доступность | ✅ поля с подписями, как у текущей загрузки; выключенные в «текущие» с пояснением | ✅ |
| VI. Проверка | ✅ тесты хранилища и сервера; проверка на dev | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ выкладка на dev — по отдельному согласию владельца, из ветки `dev` | ✅ |

Нарушений нет.

## Project Structure

### Documentation (this feature)

```text
specs/009-archive-common-fields/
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
├── lib/db.js            # ARCHIVE_COMMON_FIELDS, saveSnapshotCommon(), commonRev в settingsFor
├── server.js            # PUT /api/uploads/:id/common; snapshotRev в ответе проб
├── public/app.js        # archive: копия полей снимка, сохранение во flushSave
├── public/main.css      # поля в блоке архива
├── views/index.html     # три поля в блоке архива вместо строки-подсказки
└── test/
    ├── db.test.js
    └── server.test.js
docker-compose.yml       # plazma:2.2.0-rc.6
README.md                # абзац в «История загрузок»
```

**Structure Decision**: всё в существующих модулях; правка снимка — в `lib/db.js` рядом с
`settingsFor`, сохранение на странице — в общем `flushSave`, чтобы работали статус «Сохраняю…»,
повтор при обрыве и сохранение перед переключением загрузки.
