# ПЛАЗМА-МС · отчёты лаборатории

[![Тесты](https://github.com/tukamatii/plazma-ms/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/tukamatii/plazma-ms/actions/workflows/tests.yml)
[![Релиз](https://img.shields.io/github/v/release/tukamatii/plazma-ms?label=%D1%80%D0%B5%D0%BB%D0%B8%D0%B7)](https://github.com/tukamatii/plazma-ms/releases)
[![Сайт](https://img.shields.io/website?url=https%3A%2F%2Fplazma.tukamat.ru%2Fhealthz&label=%D1%81%D0%B0%D0%B9%D1%82&up_message=%D1%80%D0%B0%D0%B1%D0%BE%D1%82%D0%B0%D0%B5%D1%82&down_message=%D0%BD%D0%B5%D0%B4%D0%BE%D1%81%D1%82%D1%83%D0%BF%D0%B5%D0%BD)](https://plazma.tukamat.ru/)
[![Лицензия](https://img.shields.io/github/license/tukamatii/plazma-ms?label=%D0%BB%D0%B8%D1%86%D0%B5%D0%BD%D0%B7%D0%B8%D1%8F)](LICENSE)
[![Последний коммит](https://img.shields.io/github/last-commit/tukamatii/plazma-ms/dev?label=%D0%BA%D0%BE%D0%BC%D0%BC%D0%B8%D1%82)](https://github.com/tukamatii/plazma-ms/commits/dev)
<br>
[![Node.js 24](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express 5](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Vue 3](https://img.shields.io/badge/Vue-3_без_сборки-4FC08D?logo=vuedotjs&logoColor=white)](https://vuejs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](docker-compose.yml)
[![Traefik](https://img.shields.io/badge/Traefik-Let's_Encrypt-24A1C1?logo=traefikproxy&logoColor=white)](traefik/dynamic.yml)

Сайт химической лаборатории ПЛАЗМА-МС: специалист загружает Excel с результатами прибора и получает PDF для
клиента. Работает на [plazma.tukamat.ru](https://plazma.tukamat.ru/).

![Редактор протокола КХА](docs/img/kha-editor.png)

## Что умеет

**Морская вода** — [`/sea/`](docs/sea.md). Отчёт «Результаты анализа воды морского аквариума» по каждой пробе.
- Один Excel — много проб; отмеченные скачиваются одним PDF или ZIP.
- Пороги элементов, шкалы, «вне нормы», заключение и сравнение с прошлым анализом.
- Номера отчётов по годам, история загрузок со своими порогами, удалённые пробы.

**Протокол КХА** — [`/kha/`](docs/kha.md). Общий протокол количественного химического анализа по образцу лаборатории.
- Элементы строками, пробы столбцами, ПДК; больше 8 проб — несколько таблиц поровну.
- Протокол хранит свою копию значений: новый файл и правка справочника его не меняют.
- Ручные правки отдельно от значений файла, «Обновить из файла» с показом изменений.
- Ошибки шапки видны под полями и в плашке перед PDF; протокол закрывается для правок.

**Общее**: один вход на все анализы, автосохранение без потери правок из двух вкладок, окна подтверждения в
стиле сайта, тёмная тема, ширина телефона, управление с клавиатуры.

| Морская вода | PDF протокола КХА |
| --- | --- |
| ![Карточки проб морской воды](docs/img/sea-cards.png) | ![Страница PDF протокола КХА](docs/img/kha-pdf.png) |

## Как устроено

- **Сервер** — Node.js 24 и Express 5; Excel читает ExcelJS, PDF рисует PDFKit (Fira Sans для моря, Liberation
  Serif с метриками Times New Roman для КХА); данные — во встроенном `node:sqlite`.
- **Страница** — Vue 3 без сборки, один HTML и один JS на анализ. Шаблон компилирует сервер при старте
  (`lib/template.js`), в браузер уходит Vue без компилятора, поэтому CSP строгая: без `unsafe-eval` и `unsafe-inline`.
- **Выкладка** — Docker Compose за Traefik с сертификатом Let's Encrypt; контейнер read-only, без root,
  лимит 320 МБ. CI на GitHub Actions гоняет тесты на каждый push, а по тегу `vX.Y.Z` собирает образ
  `ghcr.io/tukamatii/plazma-ms:X.Y.Z`; прод берёт готовый образ, откат — `./deploy.sh rollback 2.3.1`.

## Быстрый старт

```bash
cd app && npm ci
DATA_DIR=$(mktemp -d) APP_USER=lab APP_PASSWORD=test \
  SESSION_SECRET=$(openssl rand -hex 32) COOKIE_SECURE=false node server.js
# http://localhost:3001/ — стартовая, /sea/ и /kha/ — анализы, вход lab / test
```

Тесты — `cd app && npm test` (`node:test`, около 40 с). Выкладка на сервер — `./deploy.sh`, сначала dev-стенд, на прод — после тега и сборки образа в CI.

## Документация

| | |
| --- | --- |
| [Морская вода](docs/sea.md) | пробы и маркировки, PDF, страница, история загрузок, удаление проб |
| [Протокол КХА](docs/kha.md) | загрузки, номера, протокол и его копия, PDF, выдача, корзина, справочник |
| [Эксплуатация](docs/operations.md) | переменные окружения, запуск на сервере, релиз и откат, dev-стенд, `host/` и его установка, мониторинг, бэкапы и восстановление |
| [Разработка](docs/development.md) | структура кода, тесты и CI, отличия от старой версии |
| [Спецификации](specs/) | spec-kit: спецификация, план и задачи каждой фичи |

## Лицензия

[GNU AGPL-3.0](LICENSE): код можно брать и менять, но сайт, работающий на изменённом коде, обязан открыть свои
изменения.
