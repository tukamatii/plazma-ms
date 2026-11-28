# Implementation Plan: Надёжное сохранение и понятные ошибки

**Branch**: `feature/reliable-saving` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/014-reliable-saving/spec.md`

## Summary

Страница: `api()` получает таймаут (`AbortController`, 30 с; загрузка Excel — 120 с) и после
каждого успешного ответа снимает `sessionExpired`; `visibilitychange` при ошибке сохранения
вызывает `flushSave`. `save.conflict` хранит часть (`common`/`elements`/`archiveCommon`): эта часть
не отправляется, остальное — да; кнопка «Обновить данные» перечитывает настройки и пробы и снимает
конфликт. Ответы 400/403/413 не повторяются. Карточка с пустой маркировкой — поля выключены.
`logout` спрашивает при неудачном сохранении. `loadSamples` ловит ошибку и ставит `loadError` с
«Повторить». ZIP — `fetch` с таймаутом 120 с и разбором `message`. Сервер: GET `…/pdf` без
сессии — HTML со ссылкой на вход; ошибка при сборке PDF — текст, не JSON. Релиз `2.2.0-rc.11`.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений

**Storage**: не меняется

**Testing**: `node:test` — `server.test.js` (PDF без сессии — HTML), `template.test.js`; поведение страницы — проверка на dev

**Target Platform**: тот же контейнер; dev

**Project Type**: веб-приложение

**Performance Goals**: без изменений

**Constraints**: правки проб не блокируются конфликтом настроек (принцип III: не затирать молча и не терять)

**Scale/Scope**: `app.js` (api, flushSave, loadSamples, logout, downloadZip), `index.html`, `server.js`

## Constitution Check

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ без пакетов: `AbortController`, существующие флаги | ✅ |
| II. Безопасность | ✅ HTML-страница 401 без данных, только ссылка на вход | ✅ |
| III. Целостность данных | ✅ конфликт по-прежнему не затирает чужое; несвязанные правки не теряются | ✅ |
| IV. PDF | ✅ вёрстка не меняется | ✅ |
| V. Интерфейс | ✅ тексты ошибок по-русски, `role="alert"`, кнопки «Повторить» и «Обновить данные» | ✅ |
| VI. Проверка | ✅ тесты сервера и шаблона; сценарии страницы — на dev | ✅ |
| Выкладка по согласию | ✅ на dev — по согласию владельца | ✅ |

## Project Structure

```text
specs/014-reliable-saving/   plan.md, checklists/, tasks.md
app/public/app.js            api с таймаутом, конфликт по частям, loadError, logout, ZIP
app/views/index.html         «Обновить данные», «Повторить», карточка без маркировки
app/server.js                401 HTML для PDF, текстовая ошибка PDF
app/test/server.test.js
docker-compose.yml           plazma:2.2.0-rc.11
```
