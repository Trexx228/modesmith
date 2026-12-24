---
name: skill-authoring
description: Создание и изменение собственных скиллов ModeSmith: v2-структура, манифест record.json, references, привязка к режимам и проверки validate/skills lint.
---

# Создание и изменение скиллов ModeSmith

## Когда использовать

Когда нужно добавить или переписать собственный встроенный скилл в
`catalog/skills/<id>/` либо локальный скилл в `~/.modesmith/skills/<id>/` по
правилам ModeSmith: `SKILL.md`, `record.json`, `references/`, привязка через
`skillRefs`/`optionalSkillRefs`. Для общей методики создания скиллов и evals
используй `skill-creator`; для README и документации —
`technical-documentation`. Внешние 61 скилл с GitHub (`commitSha`) не
редактируются: их можно только скачивать через Skill Hub и проверять по
манифесту.

## Порядок работы

1. **Границы и id.** Сформулируй одну задачу и конкретные триггеры. `id` — в
   `kebab-case`, уникальный в `catalog/skills/`; проверь, нет ли уже похожего
   скилла. Реши, это own bundled (`license: "internal"`; MIT — только для
   маркетинговых скиллов) или внешний источник через Skill Hub.
2. **Ядро `SKILL.md` по стандарту v2.** Frontmatter: `name` совпадает с `id`,
   `description` ≤240 знаков с триггерами. Разделы: «Когда использовать» (и
   анти-триггеры), «Порядок работы» — 3–8 конкретных шагов с техниками и
   критериями, при необходимости примеры/шаблон, «Антипаттерны» и «Связь с
   evidence». Ядро ≤4200 знаков (цель 1,5–3,5 тыс.); тяжёлые таблицы, примеры
   и длинные чек-листы выноси в `references/*.md` и обязательно упоминай их
   точные пути в тексте. Шаблон — `references/skill-template.md`.
3. **Evidence и режимы.** Если скилл обязательный (`skillRefs`), перечисли
   точные ключи `requiredEvidence` всех режимов, где он обязателен. Если
   опциональный (`optionalSkillRefs`) — явно обозначь это. Привяжи скилл
   минимум к одному режиму: в `skillRefs`, если без него маршрут неполон, иначе
   в `optionalSkillRefs`; один `id` не может быть в обоих списках.
4. **Манифест `record.json`.** Поля: `id`, `name`, `description` (равно
   frontmatter), `status: "verified"`, `license`, `source:
   {provider:"bundled", repo:null, path:"catalog/skills/<id>", ref:"builtin"}`,
   `triggers`, `files` с точными `bytes` и `sha256` каждого файла (`SKILL.md` и
   все `references/`), `installedAt`, `contentVersion: "2.0.1"`, `reviewedAt`,
   `reviewDueAt` (+6 месяцев), `reviewedBy: "instruction-quality-v2"`. Хеши и
   байты считай после финальной правки файлов.
5. **Проверки.** Запусти `node src/cli.mjs validate` (блоки `skillsLint` и
   `skillRefs`), `node src/cli.mjs skills lint`, `node src/cli.mjs skills
   verify`, затем `npm test`, `npm run eval` и `npm run check`. Убедись, что
   `issues` и `warnings` пусты, скилл виден в `skills list`, читается через MCP
   `get_skill({ id })`, а справочник — через `get_skill({ id, file:
   "references/..." })`. Если менялись счётчики — обнови README на 4 языках,
   `catalog/skills/README.md`, `docs/` и `CHANGELOG.md`.
6. **Негативная проверка и ревью.** Для нового ограничения добавь тест, который
   падает при нарушении: битый манифест, неизвестный или непривязанный
   `skillRef`, превышение лимита ядра/описания. Перечитай скилл на дубли,
   устаревшие пути и непроверенные команды; обнови `reviewedAt`.

## Антипаттерны

- Редактировать внешний скилл с `commitSha` или копировать чужой текст без
  лицензии и атрибуции.
- Раздувать ядро >4200 знаков или `description` >240; прятать `references/`
  без упоминания в тексте и манифесте.
- Оставлять в `record.json` старые `bytes`/`sha256` после правки файлов.
- Забыть привязку к режиму или указать скилл в `skillRefs` без точных ключей
  `requiredEvidence`.
- Обещать проверку без запуска `validate`, `skills lint` и тестов; писать
  общие фразы вместо проверяемых шагов и критериев.

## Связь с evidence

Скилл опциональный: используется в `docs-update` (ключи этапов: `gap_list`,
`changes`, `link_check`) и `process-quality-review` (`process_map`,
`risk_register`, `findings`, `corrective_actions`, `review_report`).
Обязательных ключей `requiredEvidence` для него нет.
