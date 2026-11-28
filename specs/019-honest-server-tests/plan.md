# Implementation Plan: Честные тесты сервера

**Branch**: `feature/honest-server-tests` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

Только тесты. `db.test.js`: снимок порогов, откат неудачной миграции. `report.test.js`: значение
= минимум — норма, мин = макс, точная позиция кружка. `server.test.js`: новые блоки на своих
экземплярах сервера — прошлая загрузка и сравнение с другим файлом и порогами; PDF и ZIP прошлой
загрузки читаются шпионом `test/helpers/pdf-spy.js` (подключается в дочерний сервер через
`NODE_OPTIONS=--require`, пишет печатаемые строки в `DATA_DIR`); номера (архив не нумеруется, год из
даты отчёта, возврат в архиве); боевой режим (`PUBLIC_ORIGIN`, cookie без `COOKIE_SECURE`); общий
лимит распаковки; автоочистка при старте; `/healthz` 503; 413; битое имя файла; имена в ZIP; длина
маркировки; правки возвращённой пробы; Origin у DELETE/PATCH/PUT/POST; сброс cookie при выходе.
Проверка — скрипт мутаций в scratchpad: 19 поломок из отчёта агента на копии кода.

## Constitution Check

| Принцип | Итог |
| --- | --- |
| I. Простота | ✅ без новых зависимостей: node:test, node:sqlite, JSZip уже есть |
| II–V | ✅ код приложения не меняется |
| VI. Проверка | ✅ это и есть цель; мутации подтверждают, что тесты ловят поломки |
| Выкладка | ✅ не нужна |

## Project Structure

```text
specs/019-honest-server-tests/   plan.md, checklists/, tasks.md
app/test/helpers/pdf-spy.js      новый
app/test/db.test.js, report.test.js, server.test.js, samples.test.js
README.md, docker-compose.yml    plazma:2.2.0-rc.18
```
