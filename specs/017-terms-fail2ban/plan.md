# Implementation Plan: Единые термины и честный fail2ban

**Branch**: `feature/terms-fail2ban` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

Тексты страницы: «Прошлая загрузка», «ZIP», «как в отчётах этой загрузки», общий текст ошибки
номера (константа `NUMBER_TEXT` на странице, как на сервере). Фильтр
`host/fail2ban/filter.d/traefik-auth.conf`: к условиям `POST` и `401` добавляется
`"RequestPath":"/api/login"` с необязательной строкой запроса (Traefik пишет путь вместе с ней).
Тест в `repo.test.js` переводит `failregex` в регулярное выражение JS и прогоняет образцы строк
журнала Traefik. Страница входа: текст при отсутствии связи. README: раздел fail2ban. Релиз
`2.2.0-rc.14`; установка фильтра на сервер — отдельно, по согласию владельца.

## Constitution Check

| Принцип | Итог |
| --- | --- |
| I. Простота | ✅ тексты и одна строка фильтра |
| II. Безопасность | ✅ перебор пароля блокируется по-прежнему, включая `?…`; обход путём `/api/login/`, `/API/login` невозможен — это не вход |
| III–IV | ✅ не затрагиваются; тексты PDF не меняются |
| V. Интерфейс | ✅ одно слово — одно понятие |
| VI. Проверка | ✅ тест фильтра и шаблона |
| Выкладка | ✅ dev и установка фильтра — по согласию владельца |

## Project Structure

```text
specs/017-terms-fail2ban/          plan.md, checklists/, tasks.md
app/views/index.html, app/public/app.js, app/views/login.html
host/fail2ban/filter.d/traefik-auth.conf
app/test/repo.test.js
README.md, docker-compose.yml      plazma:2.2.0-rc.14
```
