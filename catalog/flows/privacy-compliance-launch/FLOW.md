# Приватность и комплаенс перед запуском

Проверка продукта или функции на приватность и соответствие требованиям: scope и применимые нормы, инвентаризация данных, риски и DPIA, remediation, обновление политик и sign-off перед запуском.

Флоу опирается на режимы: `requirements-and-specification`, `compliance-and-privacy-review`, `security-review`, `docs-update`, `release-gate`.
Правила: `catalog/rulesets/privacy-compliance-launch` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **scope.** Определить продукт, данные и применимые требования. Зафиксировать категории данных и субъектов, локации, обработчиков, применимость 152-ФЗ/GDPR и необходимость DPIA.
   Режим: `requirements-and-specification`. Evidence: `compliance_scope`, `applicable_requirements`.
2. **inventory.** Провести инвентаризацию данных и потоков. Собрать цели, основания, хранение, получателей, трансграничные передачи, согласия и retention по каждому потоку.
   Режим: `compliance-and-privacy-review`. Evidence: `data_inventory`, `data_flow_map`.
3. **risks.** Оценить риски и пробелы. Проверить доступы, утечки, retention, готовность к инцидентам, DPIA и риски подрядчиков.
   Режим: `security-review`. Evidence: `privacy_risk_assessment`, `security_controls`.
4. **remediate.** Закрыть пробелы и обновить документы. Исправить политики, согласия, уведомления, retention/deletion и DPIA; зафиксировать action log и остаточные риски.
   Режим: `docs-update`. Evidence: `remediation_log`, `policy_updates`.
5. **verify.** Проверить готовность к запуску и получить sign-off. Пройти чек-лист, проверить evidence, зафиксировать принятие остаточных рисков и approval запуска.
   Режим: `release-gate`. Evidence: `compliance_signoff`, `release_gate_check`. Approval: `publish`.

## Границы

- Флоу не заменяет юридическую оценку: применимость 152-ФЗ/GDPR и спорные основания подтверждает юрист/DPO.
- Персональные данные минимизируются; согласия, цели, сроки хранения и передачи третьим лицам документируются.
- Запуск без закрытых критичных пробелов или явно принятого остаточного риска не согласуется.

## Шаблоны

- `templates/data-inventory.md`
- `templates/compliance-checklist.md`
- `templates/remediation-register.md`
