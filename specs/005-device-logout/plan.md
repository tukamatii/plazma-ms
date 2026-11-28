# Implementation Plan: Выход только на этом устройстве

**Branch**: `feature/device-logout` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/005-device-logout/spec.md`

## Summary

`POST /api/logout` перестаёт двигать `notBefore` и вместо этого отзывает только предъявленный
токен: его подпись с моментом истечения ложится в `revoked` файла `data/session.json`, `verify`
отклоняет токены из этого списка. Просроченные записи вычищаются при каждой записи файла.
`notBefore` из файла по-прежнему читается и сохраняется, но больше не меняется. Кнопки «Выйти
везде» нет (решение владельца после rc.2). Релиз `2.2.0-rc.4` на dev поверх истории загрузок.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `data/session.json` — к `notBefore` добавляется `revoked` (research R2)

**Testing**: `node:test` — `session.test.js` (отзыв одного токена, перезапуск, очистка, старый `notBefore`), `server.test.js` (выход одной из двух сессий)

**Target Platform**: тот же контейнер; dev-стенд для 2.2.0-rc.4

**Project Type**: веб-приложение

**Performance Goals**: без изменений; проверка токена — поиск в `Map` в памяти

**Constraints**: сессия остаётся без хранилища на каждый запрос; запись в файл только при выходе

**Scale/Scope**: один пользователь, единицы входов в месяц; `revoked` — десятки записей

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ ~15 строк в `lib/session.js`, без пакетов и без таблицы в базе; маршрут и страница не прибавились | ✅ |
| II. Безопасность | ✅ cookie прежняя; отзыв одного токена закрывает и его копии; смена пароля завершает всё | ✅ [contracts/api.md](contracts/api.md) |
| III. Целостность данных | ✅ файл пишется атомарно, как сейчас; старый формат без `revoked` читается, его `notBefore` сохраняется | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ не затрагивается | ✅ |
| V. Русский интерфейс, доступность | ✅ шапка не меняется | ✅ |
| VI. Проверка | ✅ тесты сессий и сервера; проверка на dev двумя устройствами | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ выкладка на dev — по отдельному согласию владельца, из ветки `dev` | ✅ |

Нарушений нет.

## Project Structure

### Documentation (this feature)

```text
specs/005-device-logout/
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
├── lib/session.js       # revoked, revoke(req), очистка, запись файла
├── server.js            # /api/logout — один токен
└── test/
    ├── session.test.js
    └── server.test.js
docker-compose.yml       # plazma:2.2.0-rc.4
README.md                # абзац о сессиях, таблица тестов
```

**Structure Decision**: всё в существующих модулях; отзыв живёт в `lib/session.js`, файл тот же.
