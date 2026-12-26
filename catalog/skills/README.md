# Встроенные скиллы ModeSmith

Каталог содержит 56 собственных скиллов ModeSmith (37 `license: internal` и 19 `license: MIT` для интернет-маркетинга) и 61 внешний скилл, изначально полученный с GitHub по закреплённому commit SHA и сохранённый в репозитории. Внешние скиллы распространяются на условиях их лицензий; файлы лицензий лежат рядом с соответствующим `SKILL.md`. Оригинальные файлы не изменялись; для MIT-скиллов добавлен файл `LICENSE` с текстом лицензии репозитория-источника.

Загрузки с GitHub по требованию и Skill Hub больше нет. Все 117 скиллов доступны офлайн из любого проекта через маршрутную выдачу и `search_skills`/`list_skills`/`get_skill`; локальный store и импорт bundle проверяют манифест и повторно сканируют файлы как недоверенные (архивы, исполняемые и high-risk отклоняются).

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
- `contract-negotiation` — Согласование договора: версии и полномочия, позиция и redlines, fallback, финансовые условия, sign-off, подписание и реестр обязательств.
- `course-design` — Проектирование учебного курса: результаты обучения, обратный дизайн, нагрузка, вовлечение, задания, рерайт источников и упаковка.
- `course-engagement` — Вовлечение и удержание в курсе: внимание и любопытство, мотивация, релевантность, драматургия урока, практика и обратная связь, этика.
- `course-quality-rubric` — Оценка качества курса: рубрика 1–5 по вовлечению, пользе, практике, точности и доступности, порог приёмки, ревью ролями и пилотные метрики.
- `creative-brief` — Креативный бриф и медиа: аудитория и цель, идея и драматургия, сценарий, права, доступность и критерии приёмки.
- `editorial-critique` — Состязательное редакционное ревью тремя ролями, рубрика качества 6 критериев по 1–5, порог приёмки, слепое A/B-сравнение версий и выбор заголовка по критериям.
- `data-pipeline` — Изменение конвейера данных: контракт данных, качество, идемпотентность, проверки и откат.
- `data-quality-review` — Аудит качества и происхождения данных: полнота, дубли, временная корректность, аномалии и отчёт без изменения конвейера.
- `data-migration` — Миграция данных и cutover: оценка и mapping, dry-run и сверка, backup и переключение, пост-проверка, откат и документация.
- `decision-matrix` — Сравнение вариантов и выбор: критерии, веса, матрица, чувствительность, рекомендация и условия пересмотра.
- `engineering-standards-check` — Проверка по стандартам и номенклатуре: ГОСТ/ЕСКД/ЕСТД/DIN, таблица проверок, «было → стало», исключения и подтверждение записи.
- `finance-review` — Финансовый расчёт и проверка: допущения, формулы, юнит-экономика, план-факт, чувствительность и человеческая проверка.
- `grant-application` — Грантовая заявка: требования фонда и eligibility, концепция и доказательства, план и команда, бюджет и обоснование, этика/COI и согласованная отправка.
- `health-information-review` — Проверка справочной медицинской информации: границы «не диагностика», доказательные источники, понятность, безопасность и отсутствие персональных данных.
- `human-voice` — Человеческий голос текста: техники сцены и детали, ритм, позиция автора, маркеры LLM-стиля и канцелярита, реальные замены «было → стало» и этические границы.
- `incident-response` — Реакция на инцидент безопасности: триаж и сохранение доказательств, локализация, причина, исправление, уведомления, postmortem и follow-up.
- `lesson-design` — Учебный текст и урок: хук, активация опыта, один концепт на блок, примеры и кейсы, визуалы, практика, обратная связь, перенос и типичные заблуждения.
- `meeting-protocol` — Встречи и протоколы: цель, повестка, роли, решения, задачи с владельцами и сроками, follow-up.
- `planning-and-okr` — Планирование, OKR и дорожные карты: измеримые результаты, зависимости, риски, контрольные точки, буферы.
- `process-quality-review` — Аудит процесса и качества: карта шагов, оценка рисков и FMEA, находки с доказательствами, корректирующие действия и проверка результата.
- `proposal-tender` — Коммерческое предложение и тендер: требования заказчика, варианты и риски, оценка и маржа, договорные ограничения, сборка КП и согласованная отправка.
- `public-repo-workflow` — Public repository delivery workflow for GitHub, GitLab, Gitea/Forgejo/Codeberg, Bitbucket, Azure DevOps and other git hosts: audit, setup, issue, branch, atomic commits, PR/MR, green CI, release, report and safeguards.
- `release-publishing` — Публикация релиза и артефактов: версия и changelog, CI и checksums, тег на HEAD, публикация в npm/маркетплейс/плагин, smoke-проверка, release notes и откат.
- `requirements-specification` — Требования и ТЗ: цель и границы, сценарии, проверяемые требования, критерии приёмки и трассируемость.
- `scientific-publication` — Научная публикация: требования площадки, авторство и COI, этика и AI disclosure, рукопись и ссылки, внутреннее ревью, submission и ответ рецензентам.
- `security-review` — Аудит безопасности: поверхность атаки, границы доверия, секреты, права, проверка находок и вердикт.
- `skill-authoring` — Создание и изменение собственных скиллов ModeSmith: v2-структура, манифест `record.json`, `references/`, привязка к режимам и проверки `validate`/`skills lint`; шаблон — в `references/skill-template.md`.
- `technical-documentation` — Technical documentation and README workflow: audience-first product explanation, quick start, how-to, reference split, translation sync, executable commands and link checks.
- `text-editing` — Редактура и вычитка: слои правки, сохранение смысла и фактов, единая терминология, журнал «было → стало».
- `translation-localization` — Перевод и локализация: глоссарий, сегментация, плейсхолдеры, QA и обратный перевод.

## Целостность

Манифест каждого скилла хранится в `catalog/skills/<id>/record.json`; проверка: `node src/cli.mjs skills verify` и `npm test`.

## Политика лицензий

Единый источник правды — `record.json` каждого скилла (`license`, `licenseStatus`, `warnings`,
`licenseNote`) и проверка `lintBundledSkills` в `node src/cli.mjs validate`.

| Лицензия | Статус (`licenseStatus`) | Правило |
|---|---|---|
| `internal` (34 собственных) | `allowed` | Собственные скиллы ModeSmith, распространяются с репозиторием |
| `MIT` (19 собственных + 45 внешних) | `allowed` | Разрешено; файл `LICENSE`/`LICENSE.txt` сохранён рядом со `SKILL.md` |
| `Apache-2.0` (15 внешних) | `allowed` | Разрешено; файл `LICENSE`/`LICENSE.txt` сохранён рядом со `SKILL.md` |
| `NOASSERTION` (1 внешний: `doc-coauthoring`) | `unverified` | Явный неизвестный статус: GitHub API не определил лицензию, в импортированной папке нет `LICENSE`/`LICENSE.txt`, `licenseNote` фиксирует риск. Не считать очищенной лицензию; заменить или удалить при следующей ревизии до внешнего распространения |

Правила и гейты:

- любой скилл без `licenseStatus` (`allowed`/`unverified`) или с `allowed` для лицензии вне
  `MIT`/`Apache-2.0`/`internal` — ошибка `validate` (линтер каталога);
- `unverified` допустим только с предупреждением `license_not_allowed_or_unknown`;
  `NOASSERTION` дополнительно требует непустой `licenseNote`;
- внешний скилл обязан иметь provenance: `source.provider: "github"`, `repo`, `path`, `ref`,
  `commitSha` (40 hex) и `files`-манифест с `bytes`/`sha256`;
- собственный скилл обязан иметь `source.provider: "bundled"` и `source.commitSha: null/undefined`;
- `id` в `record.json` должен совпадать с именем каталога.

## Provenance и заморозка внешних скиллов

61 внешний скилл — **замороженные снимки** конкретных папок из публичных репозиториев,
полученные по закреплённому commit SHA и сохранённые в репозитории для офлайн-работы:

| Репозиторий | Закреплённый commit | Скиллов | Лицензии |
|---|---|---|---|
| `anthropics/skills` | `719bc4d770751e89b8937629f83a2f87bcdef070` | 16 | Apache-2.0 (11+4), NOASSERTION (1, `doc-coauthoring`) |
| `github/awesome-copilot` | `8bb2e0c02857…` (полный SHA — в `record.json`) | 13 | MIT |
| `mattpocock/skills` | `6634aff3416b…` | 12 | MIT |
| `obra/superpowers` | `522986dabe61…` | 9 | MIT |
| `wshobson/agents` | `1f81e6c0ec11…` | 11 | MIT |

Полные 40-символьные SHA, пути и исходные URL — в `record.json` и таблице выше.
Оригинальные файлы не редактируются; добавлены только `LICENSE`/`LICENSE.txt` для MIT-скиллов
и `record.json` с манифестом.

### Правило обновления (frozen-by-default)

1. **Автоматического обновления нет.** Внешние скиллы не тянутся из GitHub при работе,
   установке или синхронизации; `npm run check` проверяет закреплённый снимок и манифест.
2. Обновление — только ручным изменением с ревью: взять точную папку из upstream по новому
   commit SHA, проверить лицензию и отсутствие запрещённых файлов, обновить `SKILL.md`,
   `record.json` (`source.ref`/`commitSha`, `files` с `bytes`/`sha256`, `licenseStatus`) и
   таблицу внешних источников в этом README.
3. После обновления обязательно: `node src/cli.mjs validate` (целостность + лицензии + бюджет),
   `npm test`, `npm run eval`.
4. Новые внешние скиллы добавляются только с `licenseStatus`, provenance и манифестом; без
   `LICENSE`/`LICENSE.txt` и известной лицензии — только `unverified` с `licenseNote`,
   либо не добавляются вовсе.
5. Собственные скиллы (`internal`/`MIT`) версионируются в этом репозитории; их `reviewedBy`
   не является юридической сертификацией.

## Размер каталога и тяжёлые ассеты

Бюджет каталога: **12 МиБ** (12 582 912 байт), проверяется `lintBundledSkills`/`validate`
(`skillsLint.catalogBytes`/`catalogBudgetBytes`). Текущий размер: **10 727 629 байт (~10,2 МиБ)**,
117 скиллов, 548 файлов в манифестах (394 уникальных SHA-256).

| Тяжёлый ассет | Байт | Решение и обоснование |
|---|---|---|
| `canvas-design/canvas-fonts` (25 TTF + OFL-тексты) | 5 530 719 | **Оставить.** Скилл генерирует постеры/PDF офлайн и ссылается на шрифты; OFL-лицензии лежат рядом |
| `docx`/`pptx`/`xlsx` → `scripts/office` (XSD, validators, helpers) | 3 530 440 (≈1,18 МБ × 3) | **Оставить как независимые снимки.** Каждый скилл самодостаточен и проверяется по своему upstream-манифесту; дедупликация сломала бы снимок |
| `theme-factory/theme-showcase.pdf` | ~121 КБ | **Оставить** как пример темы из upstream |
| `docx`/`pdf`/`pptx`/`xlsx` × `LICENSE.txt` (Apache-2.0) и 10 копий лицензии Anthropic | 11–11 КБ каждая | **Оставить.** Лицензия должна лежать рядом с каждым скиллом |

Пересечения и дубликаты помечены, а не удалены: `docx`/`pptx`/`xlsx` содержат идентичные
копии `scripts/office` (намеренно, self-contained upstream); `architecture-decision-records`
(`wshobson/agents`) и `create-architectural-decision-record` (`github/awesome-copilot`) —
пересекающиеся по теме ADR скиллы из разных источников; оба оставлены как разные методики.
Новых тяжёлых ассетов без отдельного решения и обновления бюджета не добавлять.
