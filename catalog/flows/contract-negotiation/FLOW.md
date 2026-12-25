# Согласование договора: риски, правки, подписание

Полный цикл договора: intake и версии, проверка рисков и комплаенса, финансовые условия, позиция и redlines, согласование финальной версии, подписание и реестр обязательств.

Флоу опирается на режимы: `contract-risk-review`, `compliance-and-privacy-review`, `communication-materials`, `comparison-and-decision`, `finance-review`, `docs-update`.
Правила: `catalog/rulesets/contract-negotiation` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **intake.** Собрать договор, стороны и контекст. Зафиксировать стороны, предмет, сумму, сроки, применимое право, приложения и список версий.
   Режим: `contract-risk-review`. Evidence: `contract_brief`, `document_versions`.
2. **review.** Проверить риски и соответствие требованиям. Проверить ответственность, IP, конфиденциальность, штрафы, расторжение, персональные данные и red flags.
   Режим: `contract-risk-review`. Evidence: `risk_register`, `compliance_check`.
3. **finance.** Проверить финансовые условия. Сверить цену, график платежей, налоги, валюту, индексацию и штрафы с согласованной экономикой.
   Режим: `finance-review`. Evidence: `payment_terms_check`.
4. **negotiate.** Сформировать позицию и правки. Определить приоритетные пункты, fallback-позиции, redlines и границы уступок; подготовить письмо контрагенту.
   Режим: `communication-materials`. Evidence: `negotiation_position`, `redline_log`. Approval: `publish`.
5. **approve.** Согласовать финальную версию. Сравнить версии, подтвердить принятые риски, получить sign-off владельца/юриста и approval подписания.
   Режим: `comparison-and-decision`. Evidence: `final_comparison`, `approval_log`. Approval: `publish`.
6. **archive.** Зафиксировать подписание и обязательства. Сохранить финальную подписанную версию, реквизиты, сроки и реестр обязательств с напоминаниями.
   Режим: `docs-update`. Evidence: `signed_package`, `obligation_register`.

## Границы

- Флоу не заменяет юридическую консультацию: спорные пункты и подписание подтверждает юрист/владелец.
- Конфиденциальность сторон соблюдается; переписка и redlines версионируются, секреты не попадают в evidence.
- Отправка правок и подписание — только после approval; устные договорённости фиксируются письменно.

## Шаблоны

- `templates/contract-brief.md`
- `templates/risk-register.md`
- `templates/negotiation-log.md`
