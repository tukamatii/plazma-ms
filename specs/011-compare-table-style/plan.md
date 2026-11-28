# Implementation Plan: Таблица «было — стало» в стиле отчёта

**Branch**: `feature/compare-table-style` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/011-compare-table-style/spec.md`

## Summary

Меняется только `comparisonBlocks` в `app/lib/pdf.js`. Заголовок рисуется как блок раздела
(`COLOR.section` + жёлтая полоса 3 pt, жирный 11 pt), под ним строка «проба от …, отчёт № …»
приглушённым 9 pt. Шапка и строки — в рамке `COLOR.border` 1 pt с вертикальными разделителями,
высота строки 22 pt, текст 10 pt. «Ранее» и «Сейчас» — картинки `green_button.png` /
`yellow_buton.png`, те же, что у плашек основной таблицы, с белым текстом `medium`; «нет данных»
— `COLOR.muted` без плашки. Изменение — `medium` 10 pt. Блоки, порядок и правила отбора строк
прежние, `kind` блоков тоже — пагинация и тесты на неё не меняются. Релиз `2.2.0-rc.8`.

## Technical Context

**Language/Version**: Node.js 24, PDFKit (как сейчас)

**Primary Dependencies**: без изменений

**Storage**: не затрагивается

**Testing**: `node:test` — `pdf.test.js` (блоки сравнения, шапка на новой странице, число страниц совпадает с раскладкой)

**Target Platform**: тот же контейнер

**Project Type**: веб-приложение

**Performance Goals**: без изменений; картинки плашек PDFKit кэширует по пути

**Constraints**: только цвета и картинки, уже используемые в отчёте (SC-001)

**Scale/Scope**: до ~60 строк сравнения

## Constitution Check

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ правка одной функции, без новых картинок и шрифтов | ✅ |
| II. Безопасность | ✅ не затрагивается | ✅ |
| III. Целостность данных | ✅ не затрагивается | ✅ |
| IV. PDF по шаблону | ✅ изменение вёрстки — по явной просьбе владельца; основная таблица, шапка и итог не меняются | ✅ |
| V. Русский интерфейс | ✅ тексты таблицы прежние | ✅ |
| VI. Проверка | ✅ тесты раскладки; PDF до и после — владельцу на просмотр | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ на dev — по согласию владельца | ✅ |

Нарушений нет.

## Project Structure

```text
specs/011-compare-table-style/   plan.md, quickstart.md, checklists/, tasks.md
app/lib/pdf.js                   comparisonBlocks
app/test/pdf.test.js             высоты и шапка сравнения
docker-compose.yml               plazma:2.2.0-rc.8 (уже поднят удалением «Следующего № отчёта»)
```

research.md, data-model.md и contracts/ не нужны: данных и интерфейсов фича не меняет, решения
записаны в Summary.
