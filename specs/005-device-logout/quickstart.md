# Quickstart: проверка выхода на одном устройстве

## Автотесты

```bash
cd app && npm test
```

`session.test.js`: `revoke` отклоняет только свой токен, переживает перезапуск, просроченные
записи вычищаются, файл без `revoked` читается и его `notBefore` сохраняется.
`server.test.js`: после `/api/logout` вторая сессия работает, первая — 401.

## Локально

```bash
cd app && DATA_DIR=$(mktemp -d) APP_USER=lab APP_PASSWORD=test \
  SESSION_SECRET=$(openssl rand -hex 32) COOKIE_SECURE=false node server.js
```

1. Войти в обычном окне (А) и в приватном (Б) на http://localhost:3001.
2. В А нажать «Выйти» → страница входа. В Б поменять порог → «Сохранено».
3. В шапке одна кнопка «Выйти», как в 2.2.0-rc.1.

## Dev-стенд

Из чистой ветки `dev`:

```bash
./deploy.sh dev
```

Шаги 1–3 на https://plazma-dev.tukamat.ru: компьютер и телефон вместо двух окон.
