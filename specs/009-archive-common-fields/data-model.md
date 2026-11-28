# Data Model: Общие поля архивной загрузки

Дополнение к [001 data-model.md](../001-multi-sample-reports/data-model.md), `uploads.snapshot`.

## Снимок архива (`uploads.snapshot`, JSON)

| Поле | Тип | Правило |
| --- | --- | --- |
| `elements` | array | как было; не правится |
| `common.date`, `common.dataAnalize`, `common.pribor` | string | правятся у архива; строка до 500 символов (обрезка `text()` в `lib/db.js`); пусто допустимо |
| `common.markPage`, `common.markCol`, `common.markRow` | string | как было; не правятся (FR-006) |
| `commonRev` | integer ≥ 0 | новое: ревизия общих полей снимка; нет поля — 0; +1 при каждой правке (research R2) |

- Снимок пишет `addUpload`, когда приходит следующий файл; `commonRev` в нём не ставится (0).
- `snapshot = NULL` — текущая загрузка; её общие поля — в `settings.common`.
- Правка — в транзакции: прочитать снимок, сверить `commonRev`, записать снимок целиком.
