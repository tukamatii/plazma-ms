# Contract: имена файлов выгрузки (изменения к 001)

Маршруты, коды ответов и тела не меняются ([001 api.md](../../001-multi-sample-reports/contracts/api.md)).
Меняются только имена в `Content-Disposition` (`filename*=UTF-8''…`) и в ZIP. `filename="…"`
(ASCII-запасное) остаётся `report.pdf` / `reports.pdf` / `reports.zip`.

`<дата>` — `ГГГГ_ММ_ДД` по Москве на момент запроса.

| Маршрут | Было | Стало |
| --- | --- | --- |
| `GET /api/uploads/:id/samples/:row/pdf` | `Отчет <маркировка>.pdf` | `<дата>_ДЗ_<маркировка>.pdf` |
| `GET /api/uploads/:id/pdf` | `Отчеты <имя файла>.pdf` | `<дата>_ДЗ_<имя файла>.pdf` |
| `GET /api/uploads/:id/zip` | `Отчеты <имя файла>.zip` | `<дата>_ДЗ_<имя файла>.zip` |
| файлы внутри ZIP | `Отчет <маркировка>.pdf`, дубли ` (2)` | `<дата>_ДЗ_<маркировка>.pdf`, дубли ` (2)`; дата одна на архив |

Пример: `inline; filename="report.pdf"; filename*=UTF-8''2026_11_28_%D0%94%D0%97_1%D0%9C18.11.2026%20%D0%A2%D0%BE%D1%87%D0%B0%D0%B5%D0%B2.pdf`
