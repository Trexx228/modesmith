# Инцидент безопасности: локализация, исправление, раскрытие и postmortem

Реакция на инцидент или утечку: триаж и сохранение доказательств, локализация, поиск причины, исправление, уведомления по срокам, postmortem и follow-up.

Флоу опирается на режимы: `security-review`, `root-cause-analysis`, `security-fix`, `data-incident`, `docs-update`, `communication-materials`.
Правила: `catalog/rulesets/security-incident-response` (редакция 2026-12-25, проверять не позднее 2027-03-25).

## Этапы

1. **triage.** Оценить инцидент и сохранить доказательства. Определить серьёзность, затронутые активы/данные/пользователей, зафиксировать факты и сохранить логи/артефакты без утечки секретов.
   Режим: `security-review`. Evidence: `incident_triage`, `evidence_preservation`.
2. **contain.** Локализовать распространение. Остановить распространение и ограничить доступ минимальными действиями; зафиксировать, что именно изменено.
   Режим: `security-fix`. Evidence: `containment_actions`. Approval: `deploy`.
3. **root-cause.** Найти причину и оценить последствия. Построить таймлайн, определить корневую причину и сопутствующие факторы, оценить ущерб и затронутые данные.
   Режим: `root-cause-analysis`. Evidence: `root_cause_analysis`, `impact_assessment`.
4. **fix.** Исправить и проверить регрессию. Устранить причину, добавить тест/проверку, убедиться в целостности данных и отсутствии обходов.
   Режим: `security-fix`. Evidence: `fix_verification`. Approval: `push`, `deploy`.
5. **notify.** Подготовить уведомления и раскрытие. Определить, кого и в какие сроки уведомлять; подготовить проверенные сообщения пользователям, поддержке и регулятору.
   Режим: `communication-materials`. Evidence: `notification_plan`, `disclosure_approval`. Approval: `publish`.
6. **postmortem.** Провести postmortem и закрыть инцидент. Сделать blameless postmortem, обновить runbook/документацию и назначить follow-up действия с владельцами.
   Режим: `docs-update`. Evidence: `postmortem_report`, `followup_actions`. Approval: `push`.

## Границы

- Секреты, токены и персональные данные не попадают в отчёты, тикеты и публичные сообщения; доказательства сохраняются до исправления.
- Локализация и destructive-действия выполняются только после подтверждения владельца; юридические сроки уведомления уточняются с ответственным.
- Публичное раскрытие — только после согласования и с проверенными фактами.

## Шаблоны

- `templates/incident-report.md`
- `templates/notification-draft.md`
- `templates/postmortem.md`
