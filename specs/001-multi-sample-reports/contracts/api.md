# HTTP API

Все `/api/*`, кроме `POST /api/login`, требуют сессию (иначе 401 `{message}`). Изменяющие
запросы — только JSON или xlsx и только со своего `Origin` (как в 2.0.0). Ошибки — JSON
`{ message }` на русском; ответы PDF/ZIP при ошибке — `text/plain; charset=utf-8`.

`/api/login`, `/api/logout`, `/healthz` — без изменений по форме; `/healthz` проверяет
`SELECT 1` в базе и запись в `data/`.

С 2.2.0-rc.4 `/api/logout` выходит только на этом устройстве:
[005 api.md](../../005-device-logout/contracts/api.md).

С 2.2.0-rc.6 общие поля архива правятся через `PUT /api/uploads/:id/common`:
[009 api.md](../../009-archive-common-fields/contracts/api.md).

С 2.2.0-rc.7 первый номер отчёта — заголовок `X-First-Number` у `POST /api/uploads`,
перенумерация — `POST /api/uploads/:id/renumber`: [010 api.md](../../010-start-report-number/contracts/api.md).

Удаляются: `GET /api/state`, `PUT /api/settings` (старая форма), `PUT /api/excel`,
`GET /api/pdf`.

## Настройки

### `GET /api/settings`

```json
{
  "common": { "date": "", "dataAnalize": "", "pribor": "", "markPage": "Results", "markCol": "A", "markRow": "4" },
  "commonRev": 3,
  "elements": [{ "name": "Натрий", "page": "Results", "col": "E", "row": "4", "factor": "0.001", "unit": "г/л", "min": "10", "max": "12", "ocean": "10.5", "margin": "0" }],
  "elementsRev": 17
}
```

### `PUT /api/settings`

Тело — только изменённые части, каждая со своим `rev`:

```json
{ "common": { … }, "commonRev": 3, "elements": [ … ], "elementsRev": 17 }
```

- 200 `{ "commonRev": 4, "elementsRev": 18 }` — записано в одной транзакции.
- 409 `{ "message": "Элементы изменили в другой вкладке…", "conflict": "elements" }` — ничего
  не записано.
- 400 — не объект, `elements` не массив или длиннее 500, `rev` не число.

## Загрузки

### `GET /api/uploads`

```json
{ "uploads": [{ "id": 12, "name": "Results_1128.xlsx", "uploadedAt": "2026-11-28T10:35:00.000Z", "size": 170541, "current": true, "hasSnapshot": false }],
  "keepDays": 365, "keepMb": 50 }
```

От новых к старым.

## Режим настроек архивной загрузки

Все запросы проб, значений, PDF и ZIP принимают `?settings=snapshot|current` (по умолчанию
`snapshot`). Для текущей загрузки параметр ничего не меняет. Ответ `GET …/samples` содержит
`"settingsMode": "snapshot" | "current" | "live"` и, при снимке, `"snapshotCommon"` — общие
поля снимка, чтобы страница показала, с какими датами и прибором выйдет отчёт.

### `POST /api/uploads`

Тело — xlsx (`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`),
имя — заголовок `X-File-Name` (URI-encoded). Проверки 2.0.0: ≤ 5 МБ, сигнатура `PK`, размеры
после распаковки, книга читается целиком.

- 201 `{ "upload": { "id": 13, … , "current": true }, "removed": 2 }` — `removed`: сколько
  старых загрузок удалила автоочистка.
- 400 / 413 — как `PUT /api/excel` в 2.0.0.

### `DELETE /api/uploads/:id`

- 204 — удалено с правками.
- 409 `{ message }` — это текущая загрузка.
- 404 — нет такой.

## Пробы

`:id` — id загрузки; 404 `{ message: "Загрузка удалена…" }`, если её нет.

### `GET /api/uploads/:id/samples`

```json
{
  "upload": { "id": 12, "name": "…", "uploadedAt": "…", "current": true },
  "samples": [{
    "row": 7, "mark": "1М23.11.2026 Семенов 9981",
    "number": "1М23.11.2026 Семенов 9981", "zakaz4ik": "Семенов 9981", "dateOtb": "23.11.2026", "obem": "",
    "include": true,
    "counts": { "ok": 50, "high": 4, "low": 2, "below": 3, "nodata": 1, "invalid": 0 }
  }],
  "warning": null
}
```

`warning`: `null` | `"sheet-missing"` | `"too-many"`.

### `PATCH /api/uploads/:id/samples`

```json
{ "edits": [{ "mark": "1М23.11.2026 Семенов 9981", "number": "…", "zakaz4ik": "…", "dateOtb": "…", "obem": "120", "include": true }] }
```

Upsert по `(id, mark)`; поля, равные значениям по умолчанию, не хранятся. ≤ 1000 правок,
строки ≤ 500 символов. 204.

### `GET /api/uploads/:id/samples/:row/values`

```json
{ "row": 7, "mark": "…", "values": [{ "name": "Натрий", "unit": "г/л", "status": "ok", "statusText": "Норма", "display": "10.5" }] }
```

Порядок — порядок элементов. 404, если строки нет среди проб.

## PDF и выгрузка

Перед вызовом страница сохраняет правки (FR-017). Все ответы `Cache-Control: no-store`.
Параметр `v` в адресе страница добавляет, чтобы браузер не взял старый ответ из кэша;
сервер его игнорирует.

| Запрос | Ответ |
| --- | --- |
| `GET /api/uploads/:id/samples/:row/pdf` | `application/pdf`, `inline`, имя `Отчет <маркировка>.pdf` |
| `GET /api/uploads/:id/pdf` | все пробы с `include`, один PDF, `inline`, имя `Отчеты <имя файла>.pdf` |
| `GET /api/uploads/:id/zip` | `application/zip`, `attachment`, имя `Отчеты <имя файла>.zip`; внутри `Отчет <маркировка>.pdf`, дубли — ` (2)`, ` (3)` |

С 2.1.1 имена файлов — `<дата>_ДЗ_…` вместо `Отчет`/`Отчеты`, см.
[002 api.md](../../002-report-file-names/contracts/api.md).

Ошибки: 404 — нет загрузки или пробы; 409 — ни одна проба не отмечена; 503 — очередь сборки
занята («Сейчас собираются другие отчёты…»).
