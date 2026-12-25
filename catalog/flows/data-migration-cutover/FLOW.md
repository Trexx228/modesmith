# Миграция данных: подготовка, cutover и откат

Безопасная миграция данных: оценка и mapping, план и валидация, dry-run и сверка, cutover с backup, пост-проверка, откат и документация.

Флоу опирается на режимы: `data-quality-review`, `migration`, `data-pipeline`, `data-incident`, `release-gate`, `docs-update`.
Правила: `catalog/rulesets/data-migration-cutover` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **assess.** Оценить источники, качество и риски. Зафиксировать объёмы, схемы, качество, PII, зависимости, владельцев и mapping source→target.
   Режим: `data-quality-review`. Evidence: `data_assessment`, `mapping_spec`.
2. **design.** Спроектировать миграцию и валидацию. Описать стратегию, dry-run, правила сверки, backup, rollback, права и окно cutover.
   Режим: `migration`. Evidence: `migration_plan`, `validation_rules`.
3. **rehearse.** Прогнать dry-run и сверить данные. Проверить миграцию на копии/выборке, сверить counts/checksums, замерить время и разобрать расхождения.
   Режим: `data-pipeline`. Evidence: `dry_run_report`, `reconciliation_report`.
4. **cutover.** Выполнить cutover. Провести pre-checks, backup, freeze, шаги cutover и зафиксировать журнал; действовать только после approval.
   Режим: `migration`. Evidence: `backup_evidence`, `cutover_log`. Approval: `production-write`, `deploy`.
5. **verify.** Подтвердить целостность после cutover. Сверить данные, проверить приложение/запросы/производительность и отсутствие инцидентов.
   Режим: `release-gate`. Evidence: `post_cutover_validation`.
6. **rollback.** Проверить план отката. Подтвердить восстановимость backup, описать триггеры и шаги отката, при необходимости выполнить откат.
   Режим: `data-incident`. Evidence: `rollback_plan`, `rollback_test`. Approval: `destructive`.
7. **docs.** Обновить документацию и runbook. Зафиксировать новую схему, mapping, runbook, владельцев, ограничения и пост-миграционные задачи.
   Режим: `docs-update`. Evidence: `migration_docs`.

## Границы

- Персональные данные минимизируются и обезличиваются; доступ к продовым данным только по policy и approvals.
- Миграция без backup, dry-run, правил сверки и проверенного плана отката не выполняется.
- Production-write/backfill/deploy/destructive действия требуют approval владельца.

## Шаблоны

- `templates/migration-plan.md`
- `templates/cutover-runbook.md`
- `templates/rollback-plan.md`
