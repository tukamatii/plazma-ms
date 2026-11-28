# Data Model: Много проб из одного Excel

Хранилище — `data/plazma.db` (SQLite). Схема версии 1 (`PRAGMA user_version = 1`).
Имена полей отчёта сохранены из 2.0.0 (`zakaz4ik`, `obem`, `dateOtb`, `dataAnalize`,
`pribor`), чтобы не менять `lib/pdf.js` и данные.

## Таблицы

### settings

| Поле | Тип | Описание |
| --- | --- | --- |
| `key` | TEXT PK | `elements` или `common` |
| `value` | TEXT NOT NULL | JSON |
| `rev` | INTEGER NOT NULL | растёт на 1 при каждой записи; для проверки конфликтов (R7) |

`elements` — массив элементов в порядке отчёта (≤ 500):

| Поле | Тип в JSON | Правила |
| --- | --- | --- |
| `name` | string ≤ 500 | может содержать `<sub>`/`<sup>` |
| `page` | string | лист |
| `col`, `row` | string | ячейка; `row` = строка-шаблон → читается из строки пробы |
| `factor`, `min`, `max` | string | число или пусто; проверка — `computeDia` (статус `invalid`) |
| `unit`, `ocean` | string | |
| `margin` | string | 0…300 pt |
| `digits` | string | с 2.1.1, см. [003 data-model.md](../003-element-sig-digits/data-model.md) |

`common` — общие поля и поиск проб:

| Поле | Описание |
| --- | --- |
| `date` | дата отчёта |
| `dataAnalize` | дата анализа |
| `pribor` | прибор |
| `markPage` | лист с пробами (по умолчанию `Results`) |
| `markCol` | столбец маркировки (`A`) |
| `markRow` | строка-шаблон (`4`) |

### uploads

| Поле | Тип | Описание |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | |
| `name` | TEXT NOT NULL | имя файла, ≤ 200 символов, без управляющих символов |
| `uploaded_at` | TEXT NOT NULL | ISO 8601 UTC |
| `size` | INTEGER NOT NULL | байт |
| `xlsx` | BLOB NOT NULL | файл как загружен |
| `snapshot` | TEXT NULL | JSON `{ elements, common }` — настройки на момент, когда загрузку сменил новый файл; NULL у текущей (research R8a) |

Текущая загрузка — с наибольшим `id`. Индекс по `uploaded_at` не нужен (сотни строк).

### sample_edits

| Поле | Тип | Описание |
| --- | --- | --- |
| `upload_id` | INTEGER NOT NULL | FK → `uploads.id` ON DELETE CASCADE |
| `mark` | TEXT NOT NULL | маркировка пробы, обрезанная по краям |
| `number` | TEXT | NULL — значение по умолчанию |
| `zakaz4ik` | TEXT | NULL — из маркировки |
| `dateOtb` | TEXT | NULL — из маркировки |
| `obem` | TEXT | NULL — пусто |
| `skip` | INTEGER NOT NULL DEFAULT 0 | 1 — не включать в выгрузку |

PK `(upload_id, mark)`. Хранится только то, что отличается от значений по умолчанию; строка
без отличий удаляется. Дубли маркировки в файле делят одну строку правок (Edge Cases).

## Вычисляемые сущности (не хранятся)

### Проба

| Поле | Источник |
| --- | --- |
| `row` | номер строки на листе `markPage` |
| `mark` | ячейка `markCol` + `row`, обрезанная |
| `number`, `zakaz4ik`, `dateOtb`, `obem`, `include` | правки ∪ значения по умолчанию |
| `counts` | `{ ok, high, low, below, nodata, invalid }` по всем элементам |

Поиск (FR-001, FR-002, FR-007): строки `markRow+1 … rowCount` с непустой маркировкой, не
больше 200; если таких нет — одна проба `row = markRow`. Если листа нет — проб нет,
`warning: 'sheet-missing'`; если обрезано по лимиту — `warning: 'too-many'`.

Значения по умолчанию (FR-003): маркировка разбирается
`^(.*?)(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(.*)$` → `dateOtb = дд.мм.гггг` (с ведущими нулями),
`zakaz4ik` = хвост без пробелов по краям; `number` = маркировка до заказчика как в файле
(`1М23.11.2026`, `1М8.11.2026`); `obem = ''`. Не разобралась — `number = mark`,
`dateOtb = ''`, `zakaz4ik = ''`. `number` не уникален (у разных клиентов `1М18.11.2026`).

Имя файла в ZIP — `Отчет <mark>.pdf` (FR-016), не по `number`.

### Настройки загрузки

Для текущей загрузки — живые `settings`. Для архивной — `snapshot` при `mode = snapshot`
(по умолчанию), живые при `mode = current`; если `snapshot` NULL (не должно случаться у
архивной) — живые.

### Значение элемента пробы

`computeDia(dia, read)` из `lib/report.js`, где `read(page, col, row)` — читатель ячеек
пробы (R5): строка-шаблон на листе `markPage` заменяется строкой пробы, формулы
вычисляются заново. Результат `{ status, statusText, value, display, scale }` — один для
итога, «Значений» и PDF (FR-012).

## Переходы

- **Загрузка файла**: в одной транзакции предыдущая загрузка получает `snapshot` из живых
  `settings` (FR-035) → вставка в `uploads` → новые правки копируются из предыдущей загрузки
  для маркировок, которые есть в новом файле (FR-005); после — `prune()` (R3).
- **Удаление вручную**: только не текущей загрузки; каскадом уходят правки;
  `incremental_vacuum`.
- **Автоочистка**: см. R3; текущая загрузка не удаляется.

## Миграция из 2.0.0 (FR-026)

При старте, если `plazma.db` нет:

1. Создать базу во временном файле `plazma.db.tmp`, схему, `user_version = 1`.
2. `elements` ← `dia.json` (или `defaults/dia.json`), `common` ← `rep.json` (только поля
   `common`; при отсутствии — `defaults/rep.json`). Битый JSON — ошибка запуска, без базы.
3. Если есть `upload.xlsx` — вставить в `uploads` с `name`/`uploadedAt` из `upload.json`
   (или `upload.xlsx` и время изменения файла).
4. Закрыть базу, `rename(plazma.db.tmp → plazma.db)`.
5. Старые файлы не удаляются: они остаются как резервная копия и больше не читаются, раз
   `plazma.db` существует. Повторный запуск ничего не делает.

`session.json` (отзыв сессий) остаётся файлом — это не данные отчётов.
