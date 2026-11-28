# Implementation Plan: Выход только на этом устройстве

**Branch**: `feature/device-logout` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/005-device-logout/spec.md`

## Summary

`POST /api/logout` перестаёт двигать `notBefore` и вместо этого отзывает только предъявленный
токен: его подпись с моментом истечения ложится в `revoked` файла `data/session.json`, `verify`
отклоняет токены из этого списка. Просроченные записи вычищаются при каждой записи файла.
Прежнее «выйти везде» переезжает на новый `POST /api/logout-all` за проверкой сессии. В шапке
рядом с «Выйти» появляется «Выйти везде» с `confirm()`. Релиз `2.2.0-rc.2` на dev поверх истории загрузок (`2.2.0-rc.1`).

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `data/session.json` — к `notBefore` добавляется `revoked` (research R2)

**Testing**: `node:test` — `session.test.js` (отзыв одного токена, перезапуск, очистка), `server.test.js` (оба маршрута)

**Target Platform**: тот же контейнер; dev-стенд для 2.2.0-rc.2

**Project Type**: веб-приложение

**Performance Goals**: без изменений; проверка токена — поиск в объекте в памяти

**Constraints**: сессия остаётся без хранилища на каждый запрос; запись в файл только при выходе

**Scale/Scope**: один пользователь, единицы входов в месяц; `revoked` — десятки записей

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ ~20 строк в `lib/session.js`, без пакетов и без таблицы в базе | ✅ |
| II. Безопасность | ✅ cookie прежняя; новый маршрут — POST за проверкой сессии и `Origin`; отзыв одного токена закрывает и его копии | ✅ [contracts/api.md](contracts/api.md): 401 без сессии ловит fail2ban, как истёкшее сохранение |
| III. Целостность данных | ✅ файл пишется атомарно, как сейчас; старый формат без `revoked` читается как пустой список | ✅ [data-model.md](data-model.md) |
| IV. PDF по шаблону | ✅ не затрагивается | ✅ |
| V. Русский интерфейс, доступность | ✅ две кнопки с подписями, `confirm()` с понятным текстом; шапка проверяется на 360 px | ✅ |
| VI. Проверка | ✅ тесты сессий и сервера; проверка на dev двумя браузерами | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ владелец попросил влить в `dev` и выложить на dev | ✅ |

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
├── server.js            # /api/logout — один токен; /api/logout-all — все
├── public/app.js        # logoutAll() с confirm()
├── public/main.css      # шапка с двумя кнопками на узком экране
├── views/index.html     # кнопка «Выйти везде»
└── test/
    ├── session.test.js
    └── server.test.js
docker-compose.yml       # plazma:2.2.0-rc.2
README.md                # абзац о сессиях, session.json, таблица тестов
```

**Structure Decision**: всё в существующих модулях; отзыв живёт в `lib/session.js` рядом с
`revokeAll`, файл тот же.
