# Коммерческое предложение и тендер

Подготовка предложения или тендерной заявки: требования заказчика, сравнение вариантов, оценка стоимости, проверка договора, сборка КП и согласованная отправка.

Флоу опирается на режимы: `requirements-and-specification`, `comparison-and-decision`, `finance-review`, `contract-risk-review`, `communication-materials`, `planning-and-okr`.
Правила: `catalog/rulesets/client-proposal-tender` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **discovery.** Разобрать запрос и требования. Выписать потребности, объём, ограничения, критерии оценки, дедлайн и обязательные требования заказчика/тендера.
   Режим: `requirements-and-specification`. Evidence: `client_brief`, `requirements_matrix`.
2. **options.** Сравнить варианты и оценить риски. Сформулировать варианты решения, допущения, trade-offs и риски с владельцами.
   Режим: `comparison-and-decision`. Evidence: `options_matrix`, `risk_register`.
3. **estimate.** Рассчитать стоимость и ресурсы. Оценить работы, затраты, маржу, график платежей, допущения и срок действия предложения.
   Режим: `finance-review`. Evidence: `estimate`, `finance_check`.
4. **contract.** Проверить договор и ограничения. Проверить ответственность, IP, конфиденциальность, штрафы, оплату и red flags; зафиксировать вопросы юристу.
   Режим: `contract-risk-review`. Evidence: `contract_review`.
5. **draft.** Собрать коммерческое предложение. Подготовить резюме, решение, объём, график, команду, цену, допущения и приложения в формате заказчика.
   Режим: `communication-materials`. Evidence: `proposal_draft`, `proposal_review`.
6. **submit.** Согласовать, отправить и запланировать follow-up. Проверить комплект, получить approval, отправить заявку и зафиксировать сроки ответа/follow-up.
   Режим: `planning-and-okr`. Evidence: `submission_package`, `approval_log`. Approval: `publish`.

## Границы

- Цены, скидки, сроки и обещания отправляются только после approval владельца; нельзя занижать оценку или скрывать допущения.
- Конфиденциальность заказчика и тендерные правила соблюдаются; конфликт интересов и недобросовестные практики недопустимы.
- Юридические риски фиксируются для юриста/владельца; КП не заменяет договор и юридическую консультацию.

## Шаблоны

- `templates/client-brief.md`
- `templates/proposal-outline.md`
- `templates/estimate-checklist.md`
