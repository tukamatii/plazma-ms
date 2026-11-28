# Implementation Plan: Карточки проб

**Branch**: `feature/sample-cards` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/012-sample-cards/spec.md`

## Summary

Сервер: `buildSamples` к `counts` добавляет `outside` — показатели вне нормы пробы
(`{ name, display, unit, status }`, `status` — `high`/`low`), посчитанные тем же `computeDia`, что
и PDF (принцип IV). Страница: таблица проб и окно «Проба» заменяются списком карточек
(`<article>` на пробу). Значения раскрытой карточки берутся прежним
`GET /api/uploads/:id/samples/:row/values` и хранятся по строке (`cardValues[row]`); раскрытые —
множество строк `openRows`. Заключение и выбор сравнения правятся в карточке; выбор сравнения —
одна активная карточка (`editing`), прежнее состояние `compare` переиспользуется. Релиз
`2.2.0-rc.9` на dev вместе с `2.2.0-rc.8`.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений

**Storage**: не меняется

**Testing**: `node:test` — `samples.test.js` (`outside` в `buildSamples`), `server.test.js` (поле в ответе проб), `template.test.js` (шаблон и имена)

**Target Platform**: тот же контейнер; dev-стенд

**Project Type**: веб-приложение

**Performance Goals**: список проб без лишних запросов; значения — только у раскрытых карточек, «Раскрыть все» — не больше 3 запросов одновременно

**Constraints**: до 200 проб; ширина 360 px без прокрутки вбок

**Scale/Scope**: шаблон проб, логика окна «Проба» в `app.js`, стили таблицы проб

## Constitution Check

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ без новых маршрутов и пакетов; одно поле в ответе | ✅ |
| II. Безопасность | ✅ не затрагивается | ✅ |
| III. Целостность данных | ✅ правки идут прежним автосохранением | ✅ |
| IV. PDF и расчёт | ✅ `outside` считает тот же `computeDia`, что PDF и «Значения» | ✅ |
| V. Интерфейс, доступность | ✅ карточки — `article` с заголовком-маркировкой, кнопки с `aria-label` и `aria-expanded`, одна колонка на телефоне, статусы словами, не только цветом | ✅ |
| VI. Проверка | ✅ тесты расчёта и шаблона; проверка на dev | ✅ |
| Выкладка по согласию | ✅ владелец: rc.8 и rc.9 вместе на dev | ✅ |

## Project Structure

```text
specs/012-sample-cards/          plan.md, checklists/, tasks.md
app/lib/samples.js               outside в buildSamples
app/views/index.html             карточки вместо таблицы и окна «Проба»
app/public/app.js                openRows, cardValues, editing; без values/valuesDialog
app/public/main.css              карточки; стили таблицы проб и окна убираются
app/test/samples.test.js, server.test.js
docker-compose.yml               plazma:2.2.0-rc.9
README.md                        описание работы с пробами
```

research.md, data-model.md и contracts/ отдельно не нужны: новых данных нет, единственное
изменение ответа — `outside` у пробы (`[{ name, display, unit, status }]`), решения — в Summary.
