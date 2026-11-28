# Implementation Plan: Свёрнутые карточки, выгрузка по выбору, календарь

**Branch**: `feature/owner-feedback-cards` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

**Хранилище**: схема 5 — `sample_edits.selected INTEGER NOT NULL DEFAULT 0`, добавляется
`upgradeSql` («только то, чего нет»). `include` пробы = `selected = 1`; `skip` больше не читается
и не пишется (остаётся в старых базах, данных не теряет). `addUpload` не переносит `selected`.
`toEdit` — `selected: input.include === true`; строка правки без значений и без отметки удаляется,
как раньше. **Страница**: `cardOpen` (Set строк) — развёрнутые карточки, `outsideOpen` — открытый
перечень вне нормы; свёрнутая строка — отметка, маркировка, № отчёта, кнопка «Вне нормы: N»,
«PDF», «Развернуть»; перечень — внизу карточки. «Раскрыть все значения» разворачивает и карточки.
Даты — `<input type="date">` с переводом `дд.мм.гггг` ⇄ `гггг-мм-дд` (`toIsoDate`, `fromIsoDate`),
в данных и отчёте прежний формат. Статус `below` на странице — «< предела» с `title`. Столбец
порогов — «Печатать без данных», `:checked="item.optional !== '1'"`. Релиз `2.2.0-rc.15`.

## Constitution Check

| Принцип | Итог |
| --- | --- |
| I. Простота | ✅ одна колонка, встроенный выбор даты браузера |
| III. Целостность | ✅ миграция добавляет колонку, другие правки проб не трогает; снятие всех отметок — требование владельца |
| IV. PDF | ✅ не меняется: тексты статусов и формат дат прежние |
| V. Интерфейс | ✅ кнопки с `aria-expanded`, подписи с маркировкой |
| VI. Проверка | ✅ тесты db/samples/server, шаблон; dev |
| Выкладка | ✅ владелец попросил выкатить на dev |

## Project Structure

```text
specs/018-owner-feedback-cards/    plan.md, checklists/, tasks.md
app/lib/db.js                      схема 5, selected
app/lib/samples.js                 include = selected, toEdit
app/public/app.js, app/views/index.html, app/public/main.css
app/test/db.test.js, samples.test.js, server.test.js
docker-compose.yml                 plazma:2.2.0-rc.15
README.md
```
