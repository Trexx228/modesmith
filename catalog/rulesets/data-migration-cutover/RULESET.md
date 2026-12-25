# Миграция данных: backup, сверка и откат: правила флоу

Версия правил: `2026-12-25`, источник — `docs/flows.md` и проектная политика.
Проверять актуальность не позднее `2027-03-25`.

## Что проверяется

1. **Источники, качество и mapping оценены.** Зафиксированы объёмы, схемы, качество, PII, зависимости, владельцы и mapping source→target.
   Evidence: `data_assessment`, `mapping_spec`.
2. **План и правила валидации готовы.** Описаны стратегия, dry-run, правила сверки, backup, rollback, права и окно cutover.
   Evidence: `migration_plan`, `validation_rules`.
3. **Dry-run и сверка пройдены.** Dry-run выполнен, counts/checksums сверены, время замерено, расхождения разобраны.
   Evidence: `dry_run_report`, `reconciliation_report`.
4. **Cutover выполнен с backup и журналом.** Pre-checks и backup подтверждены, freeze и шаги cutover зафиксированы, production-write/deploy согласованы.
   Evidence: `backup_evidence`, `cutover_log`.
5. **Целостность после cutover подтверждена.** Данные сверены, приложение/запросы/производительность проверены, инцидентов нет или они зафиксированы.
   Evidence: `post_cutover_validation`.
6. **Откат проверен.** Восстановимость backup подтверждена, триггеры и шаги отката описаны и протестированы; destructive-действия согласованы.
   Evidence: `rollback_plan`, `rollback_test`.
7. **Документация и runbook обновлены.** Новая схема, mapping, runbook, владельцы, ограничения и пост-миграционные задачи зафиксированы.
   Evidence: `migration_docs`.

## Границы

- Запрещены миграция без backup/сверки/rollback и доступ к продовым данным без approvals.
- Расхождения и потери данных фиксируются честно и разбираются до закрытия.
