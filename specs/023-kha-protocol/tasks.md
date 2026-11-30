---

description: "Задачи «Протокол КХА»"
---

# Tasks

- [X] T001 Версия `plazma:2.3.0-rc.1`, после замечаний владельца — `2.3.0-rc.2`, `2.3.0-rc.3`, после проверки удобства — `2.3.0-rc.4`
- [X] T002 app/lib/web.js: вход и выход, Origin и сессия, приём xlsx, общая очередь PDF; app/server.js морской воды на нём, тесты моря без изменений поведения
- [X] T003 app/views/login.html: подпись анализа подставляется при старте
- [X] T004 host/fail2ban/filter.d/traefik-auth.conf: `/kha/api/login`; тест в app/test/repo.test.js
- [X] T005 app/lib/db.js: схема 6, таблицы `kha_uploads` и `kha_protocols`; переход 5 → 6 в app/test/db.test.js и app/test/kha.test.js
- [X] T006 app/public/kha-shared.js: печать значения, «не опр.», ПДК, деление по таблицам, проверки перед PDF, имя PDF
- [X] T007 app/lib/kha/excel.js: разбор первой вкладки
- [X] T008 app/lib/kha/store.js: справочник, счёт по годам, загрузки с автоочисткой, протоколы, выдача, удаление и возврат
- [X] T009 app/lib/kha/protocol.js: новый протокол из прошлого, приём правок, добавление проб, обновление из файла
- [X] T010 app/defaults/kha-elements.json, app/defaults/kha-protocol.json: 59 элементов и тексты образца
- [X] T011 app/lib/kha/pdf.js + app/fonts/LiberationSerif-*: вёрстка по образцу, сверка с образцом на присланном Excel
- [X] T012 app/lib/kha/router.js: API `/kha/api/…`
- [X] T013 app/views/kha.html, app/public/kha.js, app/public/kha.css: протоколы, загрузки, справочник
- [X] T014 app/lib/apps.js: «Протокол КХА» на стартовой странице и в переключателе
- [X] T015 Тесты: app/test/kha.test.js, app/test/kha-server.test.js, app/test/kha-page.test.js, фикстура app/test/fixtures/kha.xlsx
- [X] T016 README: раздел «Протокол КХА», структура, схема 6, тесты
- [X] T017 Прогнать тесты; ручная проверка API и PDF на присланном Excel
- [ ] T018 Проверка страницы в браузере владельцем на dev-стенде (выкладка — по согласию)
- [ ] T019 Коммит `(2.3.0-rc.1)` — по просьбе владельца
