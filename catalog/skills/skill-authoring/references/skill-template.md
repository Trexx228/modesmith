# Шаблон скилла ModeSmith v2

## `SKILL.md`

```markdown
---
name: <kebab-case-id>
description: <суть и триггеры, не более 240 знаков>
---

# <Название>

## Когда использовать

<Конкретные ситуации и триггеры. Что использовать вместо этого скилла.>

## Порядок работы

1. **<Шаг 1>.** <Что сделать, какой критерий результата.>
2. **<Шаг 2>.** <...>
3. **<Шаг 3>.** <...>

## Антипаттерны

- <Типичная ошибка и чем она вредна.>
- <Ещё одна ошибка.>

## Связь с evidence

<Для обязательного скилла: точные ключи requiredEvidence режимов, где он
обязателен. Для опционального: где используется и что обязательных ключей нет.>
```

## `record.json` (собственный встроенный скилл)

```json
{
  "id": "<id>",
  "name": "<id>",
  "description": "<описание, совпадает с frontmatter>",
  "status": "verified",
  "license": "internal",
  "source": {
    "provider": "bundled",
    "repo": null,
    "path": "catalog/skills/<id>",
    "ref": "builtin"
  },
  "triggers": ["<english trigger>", "<русский триггер>"],
  "files": [
    {
      "path": "SKILL.md",
      "bytes": 0,
      "sha256": "<sha256 содержимого файла>"
    }
  ],
  "installedAt": "2026-12-24T00:00:00.000Z",
  "contentVersion": "2.0.1",
  "reviewedAt": "2026-12-24",
  "reviewDueAt": "2027-06-24",
  "reviewedBy": "instruction-quality-v2"
}
```

`bytes` и `sha256` пересчитываются после финальной правки `SKILL.md` и
`references/*.md`. Все файлы скилла должны быть перечислены в `files`; файлы вне
манифеста `get_skill` не отдаёт.

## Чек-лист перед коммитом

- [ ] `id` уникален, `name` в frontmatter совпадает с `id`.
- [ ] `description` ≤240 знаков, ядро ≤4200 знаков.
- [ ] Есть разделы «Когда использовать», «Порядок работы», «Антипаттерны»,
      «Связь с evidence».
- [ ] Каждый `references/*.md` упомянут в ядре и перечислен в `record.json`.
- [ ] `record.json` содержит актуальные `bytes`/`sha256`, `contentVersion`,
      `reviewedAt`, `reviewDueAt`, `reviewedBy`.
- [ ] Скилл привязан к режиму через `skillRefs` или `optionalSkillRefs`.
- [ ] `node src/cli.mjs validate` и `skills lint` без `issues`/`warnings`.
- [ ] `skills verify` и `npm test` зелёные; при изменении счётчиков обновлены
      README (4 языка), `catalog/skills/README.md`, docs и CHANGELOG.
