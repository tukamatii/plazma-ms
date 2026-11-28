---

description: "Задачи «Морская вода под /sea и переключатель анализов»"
---

# Tasks

- [X] T001 Версия `plazma:2.2.0-rc.22`
- [X] T002 [US2] app/lib/apps.js: список анализов, разметка стартовой страницы и переключателя
- [X] T003 [US1] app/server.js: роутер под `/sea`, корень — `/`, `/login`, `/sea`, `/api` 410, `/healthz`; ссылка входа на странице «Сессия закончилась»
- [X] T004 [US1] app/public/app.js, app/views/index.html, app/views/login.html: относительные адреса, PDF по абсолютному адресу
- [X] T005 [US2] app/views/start.html, переключатель в app/views/index.html, стили в app/public/main.css, Escape и щелчок мимо в app/public/app.js
- [X] T006 host/fail2ban/filter.d/traefik-auth.conf: оба пути входа; тест в app/test/repo.test.js
- [X] T007 Тесты: helpers/server.js с префиксом `/sea`, адреса в page.test.js, новые тесты корня и переключателя
- [X] T008 README
- [X] T009 Прогнать тесты; коммит `(2.2.0-rc.22)`
