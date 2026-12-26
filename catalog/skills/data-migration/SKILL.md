---
name: data-migration
description: Планирование и выполнение миграции данных: оценка и mapping, dry-run и сверка, backup и cutover, пост-проверка, rollback и документация без потери данных.
---

# Миграция данных и cutover

## Когда использовать

Нужно перенести, преобразовать или переключить данные между схемами,
хранилищами или системами. Скилл дополняет режим migration и проектные
правила; для изменения конвейера без миграции используй data-pipeline.

## Порядок работы

1. **Оценка и mapping.** Зафиксируй источники, цели, объёмы, схемы, качество,
   зависимости, владельцев, PII и правила преобразования source→target.
   Отдельно отметь несопоставимые поля и потери.
2. **План и валидация.** Опиши стратегию (big-bang/этапы/dual-write), dry-run,
   правила сверки (counts, checksums, выборки, инварианты), backup, окно
   cutover и ответственных.
3. **Dry-run и сверка.** Прогони миграцию на копии/выборке, замерь время,
   сравни результаты, разбери расхождения до cutover. Не считай «почти
   совпало» успехом.
4. **Cutover.** Получи approval на production-write/deploy, проверь pre-checks
   и backup, останови запись/freeze, выполни шаги по runbook и веди журнал.
5. **Пост-проверка.** Сверь данные, проверь приложение/запросы/
   производительность и отсутствие инцидентов. Оцени необходимость отката по
   заранее заданным триггерам.
6. **Rollback.** Подтверди восстановимость backup, опиши шаги и окно потери
   данных, протестируй откат; destructive-действия — только после approval.
7. **Документация.** Обнови схему, mapping, runbook, владельцев, ограничения и
   пост-миграционные задачи; сохрани evidence и журнал.

## Антипаттерны

- Миграция без backup, dry-run, правил сверки или проверенного отката.
- Доступ к продовым данным и backfill без policy и approvals.
- Игнорирование PII/обезличивания и коммерческой тайны.
- Скрыть расхождения в counts/checksums или «дособрать» данные вручную.
- Оставить старую документацию и не назначить пост-миграционные проверки.

## Связь с evidence

Обязательный скилл режима migration: ключи этапов — migration_plan,
dry_run_report, migration_run, integrity_check, rollback_plan. В флоу
data-migration-cutover — data_assessment, mapping_spec, migration_plan,
validation_rules, dry_run_report, reconciliation_report, backup_evidence,
cutover_log, post_cutover_validation, rollback_plan, rollback_test,
migration_docs.

Дополнительно (режимы migration): `migration_plan`, `dry_run_report`, `migration_run`, `integrity_check`, `rollback_plan`.
