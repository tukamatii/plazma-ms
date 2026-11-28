---

description: "Задачи фичи «Единые термины и честный fail2ban»"
---

# Tasks: Единые термины и честный fail2ban

- [X] T001 Версия `plazma:2.2.0-rc.14` в docker-compose.yml
- [X] T002 [US2] app/test/repo.test.js: фильтр считает POST /api/login и /api/login?x=1 с 401, не считает POST /api/uploads/1/samples с 401, вход 204, GET с 401
- [X] T003 [US2] host/fail2ban/filter.d/traefik-auth.conf: условие пути входа
- [X] T004 [US2] app/views/login.html: текст при отсутствии связи
- [X] T005 [US1] app/views/index.html, app/public/app.js: «Прошлая загрузка», «ZIP», «как в отчётах этой загрузки», общий текст ошибки номера
- [X] T006 README.md: тексты и раздел fail2ban
- [X] T007 Прогнать `cd app && npm test`
- [X] T008 Коммит `(2.2.0-rc.14)` поверх `dev`; выкладка на dev и установка фильтра на сервер — по согласию владельца (спрошу)

## Дополнение (2.2.0-rc.20)

- [X] T009 «Выгрузка» и «загрузка» слишком похожи (замечание владельца): «загрузка» остаётся за файлом Excel в истории, «выгрузка» на странице и в ответе сервера заменена на «общий PDF и ZIP» / «скачивание» — app/views/index.html, app/public/app.js, app/server.js, app/test/server.test.js, README.md
