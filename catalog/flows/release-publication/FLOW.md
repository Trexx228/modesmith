# Выпуск релиза и публикация артефактов

Сквозной выпуск версии: scope и changelog, проверки и артефакты, тег на HEAD, публикация в npm/маркетплейс/плагин, объявление, smoke-проверка и план отката.

Флоу опирается на режимы: `release-gate`, `config-and-ci`, `docs-update`, `bug-fix`, `security-fix`.
Правила: `catalog/rulesets/release-publication` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **prepare.** Определить scope релиза. Зафиксировать версию, изменения, breaking changes, риски, критерии go/no-go и ответственного за выпуск.
   Режим: `release-gate`. Evidence: `release_scope`, `version_changelog`.
2. **verify.** Проверить CI и артефакты. Прогнать validate/lint/format/test/eval/build, проверить workflow permissions/SHA-пиннинг, checksums и чистоту дерева.
   Режим: `config-and-ci`. Evidence: `ci_checks`, `artifact_checksums`.
3. **tag.** Поставить тег и проверить remote. Убедиться, что версия, CHANGELOG, тег и HEAD совпадают, а release:guard и CI зелёные.
   Режим: `release-gate`. Evidence: `release_tag_truth`. Approval: `tag`.
4. **publish.** Опубликовать артефакты и объявить. Опубликовать пакет/плагин/релиз, проверить установку или скачивание, обновить release notes и каналы объявления.
   Режим: `release-gate`. Evidence: `publication_smoke`, `release_notes`. Approval: `publish`.
5. **rollback.** Подготовить откат и мониторинг. Зафиксировать триггеры отката, предыдущую версию, шаги восстановления и пост-релизную проверку.
   Режим: `release-gate`. Evidence: `rollback_plan`, `post_release_check`.

## Границы

- Релиз считается выпущенным только после зелёного CI на HEAD, совпадения версии/тега, проверки checksums и подтверждённой публикации артефакта.
- Публикация, тег и деплой выполняются только после явного approval владельца; статус в README/доках не опережает remote.
- Перед публикацией должен быть план отката и способ проверить установку/обновление у пользователя.

## Шаблоны

- `templates/release-checklist.md`
- `templates/rollback-plan.md`
- `templates/release-notes.md`
