# Implementation Plan: Защита номеров и дат отчётов

**Branch**: `feature/number-date-guards` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/013-number-date-guards/spec.md`

## Summary

Сервер: `GET /api/numbers/taken?year&from&to&exclude` — выданные номера года в диапазоне
(`sample_numbers`, суффикс `-ГГ`, число до дефиса), без загрузки `exclude`; ответ — общее число и
до трёх номеров с загрузкой. Страница: перед `sendExcel` с изменённым первым номером — запрос
`from = first, to = 99999`; перед перенумерацией — `from = first, to = last, exclude = текущая`;
найдено — `confirm()` с номерами. Под «Первым № отчёта» — источник года и предупреждение о
несовпадении с текущим годом по Москве. После загрузки при непустой истории — флаг `datesToCheck`:
подсветка дат текущей загрузки до правки или «Даты верны». Ручной номер в карточке — вычисляемые
`numberProblems` (вид `NNN-ГГ`, повтор у другой маркировки). Релиз `2.2.0-rc.10`.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений

**Storage**: только чтение `sample_numbers` и `uploads`

**Testing**: `node:test` — `db.test.js` (`takenNumbers`), `server.test.js` (маршрут и проверка параметров), `template.test.js`

**Target Platform**: тот же контейнер; dev

**Project Type**: веб-приложение

**Performance Goals**: одна выборка по `sample_numbers` перед загрузкой или перенумерацией

**Constraints**: подтверждение — `confirm()`, как у удаления загрузки

**Scale/Scope**: тысячи номеров в год

## Constitution Check

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ один маршрут на чтение, остальное — вычисления на странице | ✅ |
| II. Безопасность | ✅ GET за сессией, параметры — целые в пределах, без записи | ✅ [contracts/api.md](contracts/api.md) |
| III. Целостность данных | ✅ ничего не пишется; предупреждения до действий, меняющих номера | ✅ |
| IV. PDF | ✅ не затрагивается | ✅ |
| V. Интерфейс, доступность | ✅ тексты у полей через `aria-describedby`, `aria-invalid` | ✅ |
| VI. Проверка | ✅ тесты хранилища, сервера, шаблона | ✅ |
| Выкладка по согласию | ✅ выкладка на dev — по согласию владельца | ✅ |

## Project Structure

```text
specs/013-number-date-guards/    plan.md, contracts/api.md, checklists/, tasks.md
app/lib/db.js                    takenNumbers()
app/server.js                    GET /api/numbers/taken
app/public/app.js                проверки перед загрузкой и перенумерацией, yearSource, datesToCheck, numberProblems
app/views/index.html             тексты у полей, подсветка дат, подсказки номера в карточке
app/test/db.test.js, server.test.js
docker-compose.yml               plazma:2.2.0-rc.10
README.md                        номера отчётов
```
