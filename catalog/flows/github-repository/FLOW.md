# GitHub: репозиторий, разработка, релиз и безопасность

Флоу для публичного GitHub-репозитория. Он не заменяет `AGENTS.md` проекта и
правила GitHub, а собирает существующие режимы ModeSmith в проверяемый цикл с
обязательным evidence. Источник правил — `catalog/rulesets/github-repository`.

## Этапы

1. **bootstrap — подготовить репозиторий.** Режим `config-and-ci`.
   Проверить `README`, `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, шаблоны
   issue/PR, темы и описание. CI должен иметь `permissions: contents: read`,
   внешние actions — pin на commit SHA, а обязательные команды проверок —
   реально запускаться.
   Evidence: `repository_files`, `readme_quality`, `workflow_security`.
2. **development — изменение через PR.** Режим `feature-delivery` (ревью —
   `code-review`). Связать изменение с задачей, описать цель/риски/проверки,
   пройти ревью и дождаться зелёных checks на актуальном HEAD. Не смешивать
   локальные и чужие изменения; push — после подтверждения.
   Evidence: `pr_review`.
3. **release — релиз.** Режим `release-gate`. Поднять версию, обновить
   `CHANGELOG.md`, убедиться в зелёном CI, поставить тег на `HEAD`, выполнить
   `npm run release:guard`, затем опубликовать GitHub Release и проверить
   remote-статус. Не писать «релиз готов» до публикации тега и зелёного CI.
   Evidence: `release_truth`. Approval: `publish`.
4. **security — уязвимость или секрет.** Режим `security-review`. Секреты и
   уязвимости не попадают в публичные issue/PR; используется приватный канал
   из `SECURITY.md` или GitHub Security Advisory. После исправления — тест на
   регрессию.
   Evidence: `security_disclosure`.
5. **docs-sync — документация.** Режим `docs-update`. Обновить README
   (включая переводы и language switcher), `docs/`, таблицы реестра и
   исторические пометки; прогнать проверки документации.
   Evidence: `docs_sync`.

## Когда применять

- Публичный репозиторий с README, CI, релизами и внешними контрибьюторами.
- Подготовка репозитория к публикации или аудит его гигиены.
- Релизный или security-инцидент, затрагивающий публичный репозиторий.

## Когда не применять

- Локальный эксперимент без публикации и CI — достаточно `feature-delivery`
  или `bug-fix` без GitHub-обвязки.
- Проект без GitHub-релиза — используйте только нужные этапы (`docs-update`,
  `security-review`), не имитируя остальные.

## Границы и подтверждения

- `push`, `publish` и изменение внешнего состояния — только после approval
  владельца.
- Правила GitHub и проекта могут меняться; перед релизом сверьте
  `reviewDueAt` у `ruleset` и актуальный remote (`git ls-remote`, CI run).
- Шаблоны: `templates/readme-outline.md`, `templates/pr-description.md`.

## Связь с evidence

Этапы требуют: `repository_files`, `readme_quality`, `workflow_security`,
`pr_review`, `release_truth`, `security_disclosure`, `docs_sync`.
