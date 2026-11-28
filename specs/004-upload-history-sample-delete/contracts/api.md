# Contract: история и удаление проб (изменения к 001)

Всё под сессией; изменяющие запросы — JSON со своего `Origin`, как прочие `/api`.

## `GET /api/uploads`

У каждой загрузки новое поле `sampleCount` — число неудалённых проб или `null`, если ещё не
посчитано:

```json
{ "uploads": [{ "id": 12, "name": "Results_1128.xlsx", "uploadedAt": "2026-11-28T10:35:00.000Z", "size": 170541,
  "current": true, "hasSnapshot": false, "sampleCount": 32 }], "keepDays": 365, "keepMb": 50 }
```

`POST /api/uploads` → `upload` в ответе тоже с `sampleCount`.

## `GET /api/uploads/:id/samples`

Возвращает все пробы, включая удалённые; у каждой новое поле `deleted`:

```json
{ "upload": { "id": 12, "sampleCount": 32, "…": "…" },
  "samples": [{ "row": 7, "mark": "1М23.11.2026 Семенов 9981", "deleted": false, "include": true, "counts": { "…": 0 }, "…": "…" }],
  "warning": null, "settingsMode": "live", "snapshotCommon": null }
```

Побочный эффект: записывает `sample_count` загрузки (по её собственным настройкам).

## `POST /api/uploads/:id/samples/:row/delete`

Тело `{ "mark": "1М23.11.2026 Семенов 9981" }` — маркировка, которую видел специалист (строка
≤ 500 символов, может быть пустой).

- 200 `{ "sampleCount": 32 }` — проба скрыта; повторное удаление — тоже 200.
- 400 `{ "message": "Неверный формат" }` — нет `mark` или не строка.
- 404 `{ "message": "Загрузка удалена или не найдена…" }` — нет загрузки; `row` не число.

## `POST /api/uploads/:id/samples/:row/restore`

Тело и ответы те же; возврат неудалённой пробы — 200 без изменений.

## Удалённая проба в выгрузках

- `GET /api/uploads/:id/samples/:row/values` — 404 `{ "message": "Проба удалена. Верните её в списке удалённых" }`.
- `GET /api/uploads/:id/samples/:row/pdf` — 404 `text/plain`, тот же текст.
- `GET /api/uploads/:id/pdf` и `…/zip` — удалённые пробы пропускаются; если неудалённых
  отмеченных нет — 409 «Ни одна проба не отмечена для выгрузки.», как сейчас.
