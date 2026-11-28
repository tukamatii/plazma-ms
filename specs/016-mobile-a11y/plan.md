# Implementation Plan: Телефон и доступность

**Branch**: `feature/mobile-a11y` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/016-mobile-a11y/spec.md`

## Summary

Только страница. CSS: на ≤ 520 px `font-size: 16px` у `.input` и полей карточек; сообщение —
`left/right: 16px`, `width: fit-content`, `margin-inline: auto`; вкладки — `flex-wrap`;
`html { scroll-padding-top }` под высоту шапки; `.toast :focus-visible` — светлый контур.
Шаблон: Home/End на списке вкладок; `#upload-title` с `tabindex="-1"`; PDF, ZIP и
«Перенумеровать» — `aria-disabled` вместо `disabled`, повторное нажатие гасится в методе;
подсказки ошибок перенумерации и номера пробы — `role="alert"`. Скрипт: фокус после удаления и
возврата пробы ищется в `visibleSamples`; после загрузки файла и удаления загрузки — на
`#upload-title`; после «показать все» — на `#sample-search`; на узком экране `selectUpload`
прокручивает к заголовку; удаление пробы объявляется один раз (через уведомление с «Вернуть»).
Релиз `2.2.0-rc.13`.

## Technical Context

**Language/Version**: Vue 3.5 без сборки; CSS

**Testing**: `template.test.js` (шаблон, id), проверка в браузере на dev

**Constraints**: широкий экран выглядит как сейчас

## Constitution Check

| Принцип | Итог |
| --- | --- |
| I. Простота | ✅ стили и пара строк в методах |
| II–IV | ✅ не затрагиваются |
| V. Интерфейс, доступность | ✅ это и есть цель |
| VI. Проверка | ✅ тест шаблона; поведение — на dev |
| Выкладка | ✅ по согласию владельца |

## Project Structure

```text
specs/016-mobile-a11y/   plan.md, checklists/, tasks.md
app/public/main.css, app/views/index.html, app/public/app.js
docker-compose.yml       plazma:2.2.0-rc.13
```
