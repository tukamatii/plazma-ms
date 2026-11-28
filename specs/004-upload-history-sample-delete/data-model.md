# Data Model: История загрузок и удаление проб

Изменения к [001 data-model.md](../001-multi-sample-reports/data-model.md). Схема версии 2
(`PRAGMA user_version = 2`).

## uploads — новый столбец

| Поле | Тип | Описание |
| --- | --- | --- |
| `sample_count` | INTEGER NULL | число неудалённых проб по собственным настройкам загрузки; NULL — ещё не посчитано (research R1) |

## deleted_samples — новая таблица

| Поле | Тип | Описание |
| --- | --- | --- |
| `upload_id` | INTEGER NOT NULL | FK → `uploads.id` ON DELETE CASCADE |
| `row` | INTEGER NOT NULL | строка пробы в Excel |
| `mark` | TEXT NOT NULL | маркировка пробы на момент удаления, ≤ 500 символов, может быть пустой |
| `deleted_at` | TEXT NOT NULL | ISO 8601 UTC |

Ключ `(upload_id, row)`. Повторное удаление той же строки перезаписывает `mark` и
`deleted_at`. Проба скрыта, если есть запись с её `row` и тем же `mark`.

Возврат пробы удаляет запись. Правки пробы (`sample_edits`) при удалении и возврате не
меняются (FR-010).

## Миграция 1 → 2

При открытии базы с `user_version = 1` в одной транзакции:

1. `ALTER TABLE uploads ADD COLUMN sample_count INTEGER`;
2. `CREATE TABLE deleted_samples …`;
3. `PRAGMA user_version = 2`.

Сбой откатывает всё, база остаётся версии 1. Повторный старт на версии 2 миграцию не
запускает. Новая база создаётся сразу в схеме 2. Версия выше 2 — ошибка старта, как сейчас.

## Новая загрузка

`addUpload` записывает `sample_count` (пробы файла по живым настройкам) и копирует правки
проб из предыдущей загрузки, как раньше. Записи `deleted_samples` не копируются (R3).
