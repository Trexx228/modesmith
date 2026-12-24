# Встроенные скиллы ModeSmith

Каталог содержит 46 собственных скиллов ModeSmith (27 `license: internal` и 19 `license: MIT` для интернет-маркетинга) и 61 проверенный внешний скилл, подтянутых через Skill Hub с GitHub по закреплённому commit SHA. Внешние скиллы распространяются на условиях их лицензий; файлы лицензий лежат рядом с соответствующим `SKILL.md`. Оригинальные файлы не изменялись; для MIT-скиллов добавлен файл `LICENSE` с текстом лицензии репозитория-источника.

Политика Skill Hub: доверенные репозитории (`anthropics/skills`, `obra/superpowers`, `mattpocock/skills`, `github/awesome-copilot`, `wshobson/agents`, `openai/skills`, `microsoft/skills`, `vercel-labs/skills`) получают расширенные лимиты (300 файлов, 2 МБ/файл, 16 МБ всего) и могут включать инертные бинарные ассеты (PDF, шрифты, изображения); высокорисковые находки сканера по-прежнему отклоняются, среднерисковые для доверенных источников фиксируются как `warnings`. Лицензия не блокирует установку: неизвестная лицензия сохраняется как `NOASSERTION` с `licenseStatus: "unverified"` и предупреждением. Незнакомые репозитории остаются на строгих лимитах 40 файлов / 200 КБ / 1.5 МБ.

Скиллы интернет-маркетинга (19, собственные, MIT): `market-research`, `marketing-strategy-plan`, `pricing-packaging`, `conversion-copywriting`, `seo-audit`, `content-marketing-strategy`, `paid-acquisition`, `landing-cro`, `email-lifecycle-crm`, `marketing-analytics`, `experiment-analysis`, `product-marketing-launch`, `social-media-influencer`, `pr-reputation`, `b2b-demand-generation`, `marketplace-optimization`, `marketing-ops-automation`, `marketing-compliance-consent`, `retention-loyalty`. Их манифесты проверяются `skills verify`; по умолчанию скиллы читаются через MCP `get_skill`, а в нативный каталог OpenCode попадают только при полной синхронизации (`--all`). Тексты не копируют внешние курсы и требуют проверять источники, согласия, права и рекламные ограничения.

## Внешние источники

| Скилл | Репозиторий | Путь | Commit | Лицензия | Примечание |
|---|---|---|---|---|---|
| `academy-guide` | `anthropics/skills` | `skills/academy-guide` | `719bc4d77075` | Apache-2.0 | — |
| `algorithmic-art` | `anthropics/skills` | `skills/algorithmic-art` | `719bc4d77075` | Apache-2.0 | security_medium_accepted_trusted |
| `architecture-decision-records` | `wshobson/agents` | `plugins/documentation-generation/skills/architecture-decision-records` | `1f81e6c0ec11` | MIT | security_medium_accepted_trusted |
| `brand-guidelines` | `anthropics/skills` | `skills/brand-guidelines` | `719bc4d77075` | Apache-2.0 | — |
| `canvas-design` | `anthropics/skills` | `skills/canvas-design` | `719bc4d77075` | Apache-2.0 | — |
| `code-review` | `mattpocock/skills` | `skills/engineering/code-review` | `6634aff3416b` | MIT | — |
| `convert-excel-to-md` | `github/awesome-copilot` | `skills/convert-excel-to-md` | `8bb2e0c02857` | MIT | security_medium_accepted_trusted |
| `convert-pdf-to-md` | `github/awesome-copilot` | `skills/convert-pdf-to-md` | `8bb2e0c02857` | MIT | security_medium_accepted_trusted |
| `convert-word-to-md` | `github/awesome-copilot` | `skills/convert-word-to-md` | `8bb2e0c02857` | MIT | security_medium_accepted_trusted |
| `create-architectural-decision-record` | `github/awesome-copilot` | `skills/create-architectural-decision-record` | `8bb2e0c02857` | MIT | — |
| `create-specification` | `github/awesome-copilot` | `skills/create-specification` | `8bb2e0c02857` | MIT | — |
| `create-tldr-page` | `github/awesome-copilot` | `skills/create-tldr-page` | `8bb2e0c02857` | MIT | security_medium_accepted_trusted |
| `data-quality-frameworks` | `wshobson/agents` | `plugins/data-engineering/skills/data-quality-frameworks` | `1f81e6c0ec11` | MIT | security_medium_accepted_trusted |
| `data-storytelling` | `wshobson/agents` | `plugins/business-analytics/skills/data-storytelling` | `1f81e6c0ec11` | MIT | — |
| `design-system-patterns` | `wshobson/agents` | `plugins/ui-design/skills/design-system-patterns` | `1f81e6c0ec11` | MIT | — |
| `diagnosing-bugs` | `mattpocock/skills` | `skills/engineering/diagnosing-bugs` | `6634aff3416b` | MIT | — |
| `discernment-nudge` | `anthropics/skills` | `skills/discernment-nudge` | `719bc4d77075` | Apache-2.0 | — |
| `doc-coauthoring` | `anthropics/skills` | `skills/doc-coauthoring` | `719bc4d77075` | NOASSERTION | license_not_allowed_or_unknown |
| `docs-sync-audit` | `github/awesome-copilot` | `skills/docs-sync-audit` | `8bb2e0c02857` | MIT | — |
| `documentation-writer` | `github/awesome-copilot` | `skills/documentation-writer` | `8bb2e0c02857` | MIT | — |
| `docx` | `anthropics/skills` | `skills/docx` | `719bc4d77075` | Apache-2.0 | — |
| `employment-contract-templates` | `wshobson/agents` | `plugins/hr-legal-compliance/skills/employment-contract-templates` | `1f81e6c0ec11` | MIT | — |
| `executing-plans` | `obra/superpowers` | `skills/executing-plans` | `522986dabe61` | MIT | — |
| `finishing-a-development-branch` | `obra/superpowers` | `skills/finishing-a-development-branch` | `522986dabe61` | MIT | — |
| `frontend-design` | `anthropics/skills` | `skills/frontend-design` | `719bc4d77075` | Apache-2.0 | — |
| `gdpr-data-handling` | `wshobson/agents` | `plugins/hr-legal-compliance/skills/gdpr-data-handling` | `1f81e6c0ec11` | MIT | — |
| `grilling` | `mattpocock/skills` | `skills/productivity/grilling` | `6634aff3416b` | MIT | — |
| `gtm-positioning-strategy` | `github/awesome-copilot` | `skills/gtm-positioning-strategy` | `8bb2e0c02857` | MIT | — |
| `handoff` | `mattpocock/skills` | `skills/productivity/handoff` | `6634aff3416b` | MIT | — |
| `internal-comms` | `anthropics/skills` | `skills/internal-comms` | `719bc4d77075` | Apache-2.0 | — |
| `kpi-dashboard-design` | `wshobson/agents` | `plugins/business-analytics/skills/kpi-dashboard-design` | `1f81e6c0ec11` | MIT | — |
| `markdown-to-word-mermaid` | `github/awesome-copilot` | `skills/markdown-to-word-mermaid` | `8bb2e0c02857` | MIT | security_medium_accepted_trusted |
| `md-to-docx` | `github/awesome-copilot` | `skills/md-to-docx` | `8bb2e0c02857` | MIT | — |
| `meeting-minutes` | `github/awesome-copilot` | `skills/meeting-minutes` | `8bb2e0c02857` | MIT | — |
| `pdf` | `anthropics/skills` | `skills/pdf` | `719bc4d77075` | Apache-2.0 | security_medium_accepted_trusted |
| `postmortem-writing` | `wshobson/agents` | `plugins/incident-response/skills/postmortem-writing` | `1f81e6c0ec11` | MIT | — |
| `pptx` | `anthropics/skills` | `skills/pptx` | `719bc4d77075` | Apache-2.0 | — |
| `prototype` | `mattpocock/skills` | `skills/engineering/prototype` | `6634aff3416b` | MIT | — |
| `receiving-code-review` | `obra/superpowers` | `skills/receiving-code-review` | `522986dabe61` | MIT | — |
| `requesting-code-review` | `obra/superpowers` | `skills/requesting-code-review` | `522986dabe61` | MIT | — |
| `research` | `mattpocock/skills` | `skills/engineering/research` | `6634aff3416b` | MIT | — |
| `scaffold-exercises` | `mattpocock/skills` | `skills/misc/scaffold-exercises` | `6634aff3416b` | MIT | — |
| `skill-creator` | `anthropics/skills` | `skills/skill-creator` | `719bc4d77075` | Apache-2.0 | — |
| `slack-gif-creator` | `anthropics/skills` | `skills/slack-gif-creator` | `719bc4d77075` | Apache-2.0 | security_medium_accepted_trusted |
| `social-evidence-research` | `wshobson/agents` | `plugins/content-marketing/skills/social-evidence-research` | `1f81e6c0ec11` | MIT | — |
| `startup-financial-modeling` | `wshobson/agents` | `plugins/startup-business-analyst/skills/startup-financial-modeling` | `1f81e6c0ec11` | MIT | — |
| `systematic-debugging` | `obra/superpowers` | `skills/systematic-debugging` | `522986dabe61` | MIT | — |
| `teach` | `mattpocock/skills` | `skills/productivity/teach` | `6634aff3416b` | MIT | — |
| `test-driven-development` | `obra/superpowers` | `skills/test-driven-development` | `522986dabe61` | MIT | — |
| `theme-factory` | `anthropics/skills` | `skills/theme-factory` | `719bc4d77075` | Apache-2.0 | — |
| `to-spec` | `mattpocock/skills` | `skills/engineering/to-spec` | `6634aff3416b` | MIT | — |
| `to-tickets` | `mattpocock/skills` | `skills/engineering/to-tickets` | `6634aff3416b` | MIT | — |
| `triage` | `mattpocock/skills` | `skills/engineering/triage` | `6634aff3416b` | MIT | — |
| `using-git-worktrees` | `obra/superpowers` | `skills/using-git-worktrees` | `522986dabe61` | MIT | security_medium_accepted_trusted |
| `verification-before-completion` | `obra/superpowers` | `skills/verification-before-completion` | `522986dabe61` | MIT | — |
| `wcag-audit-patterns` | `wshobson/agents` | `plugins/accessibility-compliance/skills/wcag-audit-patterns` | `1f81e6c0ec11` | MIT | — |
| `webapp-testing` | `anthropics/skills` | `skills/webapp-testing` | `719bc4d77075` | Apache-2.0 | — |
| `workshop-create` | `github/awesome-copilot` | `skills/workshop-create` | `8bb2e0c02857` | MIT | — |
| `writing-for-agents` | `mattpocock/skills` | `skills/productivity/writing-for-agents` | `6634aff3416b` | MIT | — |
| `writing-plans` | `obra/superpowers` | `skills/writing-plans` | `522986dabe61` | MIT | — |
| `xlsx` | `anthropics/skills` | `skills/xlsx` | `719bc4d77075` | Apache-2.0 | security_medium_accepted_trusted |

## Собственные скиллы

- `article-craft` — Флоу статьи: угол и ставка, формат и бриф, репортажное досье, стресс-тест структуры, заголовок и лид, черновик, упаковка под площадку.
- `assessment-design` — Проектирование заданий и оценивания: результаты обучения, спецификация, задания, ключи, рубрики и проверка качества.
- `book-package` — Книжный пакет: права, импорт, OCR, оглавление, сноски, целостность переноса, метаданные и манифест.
- `business-writing` — Деловые тексты и коммуникации: бриф аудитории, пирамидальная структура, письма, отчёты, презентации, выжимки и проверка перед отправкой.
- `compliance-privacy-review` — Проверка комплаенса и приватности: карта данных, применимые требования, матрица пробелов и план исправлений.
- `content-review` — Ревью контента и фактчек: критерии, таблица фактов, структура, приоритеты правок и отчёт без молчаливого переписывания.
- `contract-risk-review` — Проверка договора на риски: юрисдикция и редакция, таблица рисков по пунктам, пробелы, вопросы юристу и границы ответственности.
- `course-design` — Проектирование учебного курса: результаты обучения, обратный дизайн, нагрузка, задания, рерайт источников и упаковка.
- `creative-brief` — Креативный бриф и медиа: аудитория и цель, идея и драматургия, сценарий, права, доступность и критерии приёмки.
- `editorial-critique` — Состязательное редакционное ревью тремя ролями, рубрика качества 6 критериев по 1–5, порог приёмки, слепое A/B-сравнение версий и выбор заголовка по критериям.
- `data-pipeline` — Изменение конвейера данных: контракт данных, качество, идемпотентность, проверки и откат.
- `data-quality-review` — Аудит качества и происхождения данных: полнота, дубли, временная корректность, аномалии и отчёт без изменения конвейера.
- `decision-matrix` — Сравнение вариантов и выбор: критерии, веса, матрица, чувствительность, рекомендация и условия пересмотра.
- `engineering-standards-check` — Проверка по стандартам и номенклатуре: ГОСТ/ЕСКД/ЕСТД/DIN, таблица проверок, «было → стало», исключения и подтверждение записи.
- `finance-review` — Финансовый расчёт и проверка: допущения, формулы, юнит-экономика, план-факт, чувствительность и человеческая проверка.
- `health-information-review` — Проверка справочной медицинской информации: границы «не диагностика», доказательные источники, понятность, безопасность и отсутствие персональных данных.
- `human-voice` — Человеческий голос текста: техники сцены и детали, ритм, позиция автора, маркеры LLM-стиля и канцелярита, реальные замены «было → стало» и этические границы.
- `meeting-protocol` — Встречи и протоколы: цель, повестка, роли, решения, задачи с владельцами и сроками, follow-up.
- `planning-and-okr` — Планирование, OKR и дорожные карты: измеримые результаты, зависимости, риски, контрольные точки, буферы.
- `process-quality-review` — Аудит процесса и качества: карта шагов, оценка рисков и FMEA, находки с доказательствами, корректирующие действия и проверка результата.
- `public-repo-workflow` — Public repository delivery workflow for GitHub, GitLab, Gitea/Forgejo/Codeberg, Bitbucket, Azure DevOps and other git hosts: audit, setup, issue, branch, atomic commits, PR/MR, green CI, release, report and safeguards.
- `requirements-specification` — Требования и ТЗ: цель и границы, сценарии, проверяемые требования, критерии приёмки и трассируемость.
- `security-review` — Аудит безопасности: поверхность атаки, границы доверия, секреты, права, проверка находок и вердикт.
- `skill-authoring` — Создание и изменение собственных скиллов ModeSmith: v2-структура, манифест `record.json`, `references/`, привязка к режимам и проверки `validate`/`skills lint`; шаблон — в `references/skill-template.md`.
- `technical-documentation` — Technical documentation and README workflow: audience-first product explanation, quick start, how-to, reference split, translation sync, executable commands and link checks.
- `text-editing` — Редактура и вычитка: слои правки, сохранение смысла и фактов, единая терминология, журнал «было → стало».
- `translation-localization` — Перевод и локализация: глоссарий, сегментация, плейсхолдеры, QA и обратный перевод.

## Целостность

Манифест каждого скилла хранится в `catalog/skills/<id>/record.json`; проверка: `node src/cli.mjs skills verify` и `npm test`.
