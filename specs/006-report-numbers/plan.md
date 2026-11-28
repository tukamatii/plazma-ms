# Implementation Plan: Номер отчёта NNN-ГГ

**Branch**: `bugfix/report-number-format` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/006-report-numbers/spec.md`

## Summary

Номер отчёта перестаёт браться из маркировки. Новая таблица `sample_numbers` хранит выданный номер
по паре «загрузка, маркировка», счётчик по годам лежит в `settings` под ключом `counter`
(`{"2026": 240}`). `addUpload` переносит номера маркировок из предыдущей загрузки и выдаёт
следующие новым — в той же транзакции. Текущая загрузка без номеров (база из 2.1.0, сменилась
строка-шаблон) добирает их при открытии; архивные — никогда. Номер из `sample_numbers` становится
значением по умолчанию поля `number`, поэтому ручная правка хранится в `sample_edits`, как
раньше. Счётчик засевается один раз из `rep.json` 2.0.0. Поле «Следующий № отчёта» работает
через отдельный `GET/PUT /api/counter`, вне автосохранения общих полей. Схема `1 → 2`, релиз
`2.1.2-rc.1`.

## Technical Context

**Language/Version**: Node.js 24, CommonJS; Vue 3.5 без сборки

**Primary Dependencies**: без изменений, новых пакетов нет

**Storage**: `data/plazma.db` — новая таблица `sample_numbers`, ключ `counter` в `settings`,
`PRAGMA user_version` 1 → 2

**Testing**: `node:test` — `db.test.js` (выдача, перенос, счёт по годам, миграция, засев),
`samples.test.js` (умолчания и правки, год), `server.test.js` (API, номера в пробах, перенос в
новую загрузку, перенос данных 2.0.0)

**Target Platform**: тот же контейнер; dev-стенд, затем прод по согласию владельца

**Project Type**: веб-приложение

**Performance Goals**: без изменений; выдача номеров — один `INSERT` на новую маркировку (до 200)

**Constraints**: номер выдаётся один раз и не меняется сам; повторная загрузка не двигает счёт;
переход с 2.1.0 без потерь (принцип III)

**Scale/Scope**: ~300 отчётов в год, до 200 проб в загрузке

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | До исследования | После дизайна |
| --- | --- | --- |
| I. Простота | ✅ таблица и ключ в `settings`, без пакетов и новых модулей | ✅ счётчик — JSON в существующей таблице, без отдельной |
| II. Безопасность | ✅ новый API под той же сессией и проверкой `Origin`; ввод — целые в границах | ✅ [contracts/api.md](contracts/api.md) |
| III. Целостность данных | ✅ миграция в транзакции, идемпотентна; выдача номеров в транзакции загрузки | ✅ битый `rep.json` не блокирует старт, но и не придумывает номер — счёт с 001 ([research.md](research.md) R5) |
| III. Правки из вкладок | ✅ счётчик вне `rev` общих полей: загрузка двигает счёт, общий `rev` давал бы ложный конфликт | ✅ последняя запись счёта выигрывает — осознанно, R6 |
| IV. PDF по шаблону | ✅ вёрстка не меняется, в «Отчет №» другое значение | ✅ |
| V. Русский интерфейс, доступность | ✅ поле с подписью, `aria-invalid`, подсказкой и объявлением через `aria-live` | ✅ |
| VI. Проверка | ✅ тесты; проверка на копии боевой базы и на dev | ✅ [quickstart.md](quickstart.md) |
| Выкладка по согласию | ✅ dev — по просьбе владельца, прод — отдельно | ✅ |

Нарушений нет.

## Project Structure

### Documentation (this feature)

```text
specs/006-report-numbers/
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
├── lib/
│   ├── db.js            # sample_numbers, counter, numberMarks/assignNumbers/getNumbers, get/setCounter, миграция 1 → 2, засев из rep.json
│   └── samples.js       # parseMark без номера, defaultsOf(), reportYear(), numbers в withEdits/buildSamples/toEdit
├── server.js            # год при загрузке, numbersOf() для текущей загрузки, GET/PUT /api/counter
├── public/
│   ├── app.js           # counter, loadCounter(), saveCounter(), loadSamples → fetchSamples + loadCounter
│   └── main.css         # .number-input, общие поля в 4 столбца
├── views/index.html     # поле «Следующий № отчёта»
└── test/
    ├── db.test.js
    ├── samples.test.js
    └── server.test.js
docker-compose.yml       # plazma:2.1.2-rc.1
README.md                # номер отчёта и поле счёта
```

**Structure Decision**: всё в существующих модулях. Хранение номеров — в `db.js` рядом с
правками проб, потому что живёт и переносится между загрузками так же; год и умолчания — в
`samples.js`, где уже собираются поля пробы.
