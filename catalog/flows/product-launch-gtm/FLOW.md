# Запуск продукта или функции: go-to-market

Подготовка и запуск продукта: позиционирование и ICP, оффер и лендинг, контент и email, платный трафик, чек-лист готовности и измерение результатов.

Флоу опирается на режимы: `product-marketing`, `marketing-and-brand`, `landing-cro`, `content-marketing`, `email-lifecycle`, `paid-acquisition`, `marketing-analytics`, `release-gate`.
Правила: `catalog/rulesets/product-launch-gtm` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **positioning.** Зафиксировать позиционирование и ICP. Определить проблему, ICP, ценность, отличие от альтернатив, возражения и message map.
   Режим: `product-marketing`. Evidence: `positioning_brief`, `icp_segment`.
2. **offer.** Собрать оффер и лендинг. Сформулировать оффер, доказательства, структуру лендинга, формы и события аналитики.
   Режим: `landing-cro`. Evidence: `offer_brief`, `landing_plan`.
3. **content.** Подготовить контент и email-цепочки. Собрать контент-активы, email-последовательности, тексты и материалы для каналов с проверкой claims.
   Режим: `content-marketing`. Evidence: `content_assets`, `email_sequences`.
4. **acquisition.** Настроить платные каналы и трекинг. Спланировать аудитории, креативы, бюджет, ставки, UTM/события и unit-экономику.
   Режим: `paid-acquisition`. Evidence: `campaign_plan`, `tracking_check`. Approval: `budget`, `spend`.
5. **launch.** Проверить готовность и запустить. Пройти чек-лист запуска: лендинг, аналитика, email, реклама, юридические требования, поддержка и approvals.
   Режим: `release-gate`. Evidence: `launch_checklist`, `analytics_readiness`. Approval: `publish`.
6. **measure.** Измерить результаты и зафиксировать выводы. Собрать KPI, сравнить с целями, проверить гипотезы и зафиксировать решения/исправления.
   Режим: `marketing-analytics`. Evidence: `launch_metrics`, `launch_retro`.

## Границы

- Заявления о продукте должны быть правдивыми и подтверждёнными; фейковые отзывы, накрутки и скрытые списания запрещены.
- Сбор данных, реклама и рассылки — с согласием и соблюдением политики; бюджеты и публикация требуют approval владельца.
- Метрики и unit-экономика считаются по проверяемым данным, а не по желаемым цифрам.

## Шаблоны

- `templates/gtm-brief.md`
- `templates/launch-checklist.md`
- `templates/launch-metrics.md`
