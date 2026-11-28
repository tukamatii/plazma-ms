# Contract: поле `digits` элемента (изменения к 001)

`GET /api/settings` и `PUT /api/settings`: у каждого элемента `elements[]` появляется строковое
поле `digits` ([data-model.md](../data-model.md)). Сервер сохраняет его как прочие поля. У элементов,
сохранённых до 2.1.1, поля в ответе нет — это то же, что пусто.

```json
{ "name": "Кремний (SiO<sub>2</sub>)", "col": "H", "factor": "2.14", "unit": "мкг/л", "digits": "3", "…": "…" }
```

`GET /api/uploads/:id/samples/:row/values` и PDF: `display` элемента с `digits` — число с этим
количеством значащих цифр (`223`, `1230`, `2.00`); при неверном `digits` — `status: "invalid"`,
`statusText: "Проверьте настройки элемента"`.
