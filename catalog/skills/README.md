# Встроенные скиллы ModeSmith

Каталог содержит собственные скиллы ModeSmith (`license: internal`) и проверенные внешние скиллы, подтянутые через Skill Hub с GitHub по закреплённому commit SHA. Внешние скиллы распространяются на условиях их лицензий; файлы лицензий лежат рядом с соответствующим `SKILL.md`. Оригинальные файлы не изменялись; для MIT-скиллов добавлен файл `LICENSE` с текстом лицензии репозитория-источника.

## Внешние источники

| Скилл | Репозиторий | Путь | Commit | Лицензия |
|---|---|---|---|---|
| `internal-comms` | `anthropics/skills` | `skills/internal-comms` | `719bc4d77075` | Apache-2.0 |
| `brand-guidelines` | `anthropics/skills` | `skills/brand-guidelines` | `719bc4d77075` | Apache-2.0 |
| `frontend-design` | `anthropics/skills` | `skills/frontend-design` | `719bc4d77075` | Apache-2.0 |
| `webapp-testing` | `anthropics/skills` | `skills/webapp-testing` | `719bc4d77075` | Apache-2.0 |
| `writing-plans` | `obra/superpowers` | `skills/writing-plans` | `522986dabe61` | MIT |
| `verification-before-completion` | `obra/superpowers` | `skills/verification-before-completion` | `522986dabe61` | MIT |
| `systematic-debugging` | `obra/superpowers` | `skills/systematic-debugging` | `522986dabe61` | MIT |
| `test-driven-development` | `obra/superpowers` | `skills/test-driven-development` | `522986dabe61` | MIT |
| `requesting-code-review` | `obra/superpowers` | `skills/requesting-code-review` | `522986dabe61` | MIT |
| `executing-plans` | `obra/superpowers` | `skills/executing-plans` | `522986dabe61` | MIT |
| `research` | `mattpocock/skills` | `skills/engineering/research` | `6634aff3416b` | MIT |
| `code-review` | `mattpocock/skills` | `skills/engineering/code-review` | `6634aff3416b` | MIT |
| `prototype` | `mattpocock/skills` | `skills/engineering/prototype` | `6634aff3416b` | MIT |
| `writing-for-agents` | `mattpocock/skills` | `skills/productivity/writing-for-agents` | `6634aff3416b` | MIT |
| `grilling` | `mattpocock/skills` | `skills/productivity/grilling` | `6634aff3416b` | MIT |
| `scaffold-exercises` | `mattpocock/skills` | `skills/misc/scaffold-exercises` | `6634aff3416b` | MIT |

Проверка при подтягивании: статический сканер безопасности Skill Hub — `risk: low`; целевое соответствие — `match`; лицензия — в allowlist (MIT, Apache-2.0). Скиллы не исполняются при загрузке.

## Собственные скиллы

- `public-repo-workflow` — Публичный цикл репозитория для GitHub, GitLab, Gitea/Forgejo/Codeberg, Bitbucket, Azure DevOps: аудит, issue, ветка, атомарные коммиты, PR/MR с зелёным CI, релиз и safeguards.
- `technical-documentation` — Техническая документация и README: аудитория, структура «что это / как работать», вынос справочника в docs, синхронизация переводов, проверка команд и ссылок.
- `business-writing` — Деловые тексты и коммуникации: бриф аудитории, пирамидальная структура, письма, отчёты, презентации, выжимки и проверка перед отправкой.
- `text-editing` — Редактура и вычитка: слои правки, сохранение смысла и фактов, единая терминология, журнал «было → стало».
- `translation-localization` — Перевод и локализация: глоссарий, сегментация, плейсхолдеры, QA и обратный перевод.
- `meeting-protocol` — Встречи и протоколы: цель, повестка, роли, решения, задачи с владельцами и сроками, follow-up.
- `planning-and-okr` — Планирование, OKR и дорожные карты: измеримые результаты, зависимости, риски, контрольные точки, буферы.
- `decision-matrix` — Сравнение вариантов и выбор: критерии, веса, матрица, чувствительность, рекомендация и условия пересмотра.
- `book-package` — Книжный пакет: права, импорт, OCR, оглавление, сноски, целостность переноса, метаданные и манифест.
- `content-review` — Ревью контента и фактчек: критерии, таблица фактов, структура, приоритеты правок и отчёт без молчаливого переписывания.
- `assessment-design` — Проектирование заданий и оценивания: результаты обучения, спецификация, задания, ключи, рубрики и проверка качества.
- `engineering-standards-check` — Проверка по стандартам и номенклатуре: ГОСТ/ЕСКД/ЕСТД/DIN, таблица проверок, «было → стало», исключения и подтверждение записи.
- `finance-review` — Финансовый расчёт и проверка: допущения, формулы, юнит-экономика, план-факт, чувствительность и человеческая проверка.
- `data-pipeline` — Изменение конвейера данных: контракт данных, качество, идемпотентность, проверки и откат.
- `data-quality-review` — Аудит качества и происхождения данных: полнота, дубли, временная корректность, аномалии и отчёт без изменения конвейера.
- `security-review` — Аудит безопасности: поверхность атаки, границы доверия, секреты, права, проверка находок и вердикт.
- `course-design` — Проектирование учебного курса: результаты обучения, обратный дизайн, нагрузка, задания, рерайт источников и упаковка.
- `contract-risk-review` — Проверка договора на риски: юрисдикция и редакция, таблица рисков по пунктам, пробелы, вопросы юристу и границы ответственности.
- `compliance-privacy-review` — Проверка комплаенса и приватности: карта данных, применимые требования, матрица пробелов и план исправлений.
- `requirements-specification` — Требования и ТЗ: цель и границы, сценарии, проверяемые требования, критерии приёмки и трассируемость.
- `process-quality-review` — Аудит процесса и качества: карта шагов, оценка рисков и FMEA, находки с доказательствами, корректирующие действия и проверка результата.
- `health-information-review` — Проверка справочной медицинской информации: границы «не диагностика», доказательные источники, понятность, безопасность и отсутствие персональных данных.
- `creative-brief` — Креативный бриф и медиа: аудитория и цель, идея и драматургия, сценарий, права, доступность и критерии приёмки.

## Целостность

Манифест каждого скилла хранится в `catalog/skills/<id>/record.json`; проверка: `node src/cli.mjs skills verify` и `npm test`.
