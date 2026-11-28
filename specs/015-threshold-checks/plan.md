# Implementation Plan: Пороги без скрытых ошибок

**Branch**: `feature/threshold-checks` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/015-threshold-checks/spec.md`

## Summary

Страница: метод `rowProblems(item)` повторяет условия `computeDia` для `invalid` (макс не число,
мин не пусто и не число, мин > макс, множитель, знач. цифр) плюс «нужен столбец» и отступ;
вычисляемый `elementProblems` собирает их по строкам для списка под таблицей (до 10 и «и ещё N»).
Поля «Мин»/«Макс» получают `aria-invalid` по тем же правилам. `addRow` — пустые `col` и `max`
(отчёт сам даёт `invalid` по пустому максимуму). `importElements` — `confirm()` с числами строк.
`TOAST_MS` для уведомлений с «Вернуть» — 20 с, объявление называет, где кнопка. Подсказка и
легенда — текст в шаблоне. Сервер не меняется. Релиз `2.2.0-rc.12`.

## Technical Context

**Language/Version**: Vue 3.5 без сборки

**Primary Dependencies**: без изменений

**Storage**: не меняется

**Testing**: `node:test` — `report.test.js` (пустой максимум и мин > макс — `invalid`, правила, которые повторяет страница), `template.test.js`

**Target Platform**: тот же контейнер; dev

**Project Type**: веб-приложение

**Performance Goals**: без изменений

**Constraints**: правила страницы не расходятся с `computeDia` (принцип IV)

**Scale/Scope**: до 500 строк порогов

## Constitution Check

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ только страница | ✅ |
| II. Безопасность | ✅ не затрагивается | ✅ |
| III. Целостность данных | ✅ замена порогов из файла — с подтверждением | ✅ |
| IV. Расчёт | ✅ правила `invalid` закреплены тестом `report.test.js`, страница их повторяет | ✅ |
| V. Интерфейс | ✅ ошибки видимым текстом, `aria-invalid`, объявление об отмене | ✅ |
| VI. Проверка | ✅ тесты расчёта и шаблона; dev | ✅ |
| Выкладка | ✅ по согласию владельца | ✅ |

## Project Structure

```text
specs/015-threshold-checks/   plan.md, checklists/, tasks.md
app/public/app.js             rowProblems, elementProblems, addRow, importElements, TOAST_UNDO_MS
app/views/index.html          aria-invalid мин/макс, список ошибок, подсказка, легенда
app/public/main.css           список ошибок и легенда
app/test/report.test.js
docker-compose.yml            plazma:2.2.0-rc.12
```
