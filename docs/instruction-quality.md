# Качество инструкций и экономия токенов

Стандарт для собственных скиллов и методов ModeSmith: как поднимать глубину
инструкций, не раздувая контекст пользователя. Внешние 61 скилл (лицензии и
(`commitSha`, лицензии) не редактируются — только проверяются по манифесту.

## Бюджеты контекста

- **Ядро `SKILL.md`** собственного скилла — не более 4200 знаков (ориентир
  1,5–3,5 тыс.); `description` — не более 240 знаков. Тяжёлые таблицы, примеры
  и редкие ветки выносятся в `references/*.md` и читаются по требованию через
  `get_skill({ id, file: "references/..." })`.
- **Решение `plan_task`/`route_task`** для статьи — не более 8000 знаков
  (≤2700 оценочных токенов): `decision.methods` содержит только индекс
  (`id`, `name`, `domain`, `summary`, `risk`, `detail: "get_method"`), полный
  метод загружается через `get_method(id)`; `decision.skills` — короткие
  описания (≤150 знаков).
- **Справочники (`references/`)** не загружаются автоматически и не закрывают
  skill gate: `get_skill({ id, file })` отдаёт только файлы из манифеста
  скилла и проверяет целостность.
- **Нативные скиллы OpenCode** по умолчанию не раздувают каталог: синхронизируется только `modesmith-router`, а ядро/`references/` скиллов читаются по маршруту через MCP `get_skill` (полная нативная синхронизация — `skills sync opencode --all` / `--all-skills` / `MODESMITH_NATIVE_SKILLS=all`). В полном режиме синхронизация копирует и `references/`.

## Стандарт скилла v2

- «Когда использовать / когда не использовать» с конкретными триггерами.
- Техники и порядок действий вместо списка запретов; 3–8 шагов.
- Примеры «было → стало», шаблоны или мини-таблицы решений.
- Красные флаги, антипаттерны, границы и этика.
- Формат результата и evidence; ссылки на `references/` для деталей.
- Короткое `description` (≤240 знаков) для каталога.

## Стандарт метода v2

- `whenToUse` / `whenNotToUse` с конкретными ситуациями.
- 5–8 шагов, 4–6 антипаттернов, 3–5 измеримых критериев качества.
- Авторитеты, риск, статус и ревизия (`addedAt`, `reviewedAt`,
  `reviewDueAt`, `reviewedBy`).
- В `decision` метод приходит индексом; полный текст — `get_method(id)`.

## Проверки

- `node src/cli.mjs validate` — реестр, манифесты и линтер собственных
  скиллов (`skillsLint`: ядро ≤4200, описание ≤240, ссылки на `references/`
  есть в манифесте).
- `node src/cli.mjs skills lint` — подробный отчёт: размеры ядра, описаний,
  число справочников, предупреждения о качествах.
- `npm test` — тест «экономия токенов» проверяет бюджет решения статьи,
  компактные методы, лимит ядра всех собственных скиллов, чтение `references/`
  и запрет выхода за манифест.
- `npm run check` — validate + тесты + eval + синтаксис плагинов.

## Зарегистрированные изменения (v0.12.0)

Пилотные скиллы v2 с ревизией `instruction-quality-v2` (`reviewDueAt`
2027-06-24): `article-craft`, `human-voice`, `editorial-critique` (разбиты на
короткое ядро и `references/`), `public-repo-workflow` (ядро +
`references/platforms-setup.md`), `business-writing`, `text-editing`,
`content-review`, `technical-documentation`.

Волна 2 (маркетинг, v0.13.0): 19 собственных MIT-скиллов переписаны по
стандарту v2 — техники, пороги, примеры, антипаттерны, согласия и границы
(`market-research`, `marketing-strategy-plan`, `pricing-packaging`,
`conversion-copywriting`, `seo-audit`, `content-marketing-strategy`,
`paid-acquisition`, `landing-cro`, `email-lifecycle-crm`,
`marketing-analytics`, `experiment-analysis`, `product-marketing-launch`,
`social-media-influencer`, `pr-reputation`, `b2b-demand-generation`,
`marketplace-optimization`, `marketing-ops-automation`,
`marketing-compliance-consent`, `retention-loyalty`). Все 45 методов паков
`business-marketing-sales` (14) и `digital-marketing` (31) заменены с
шаблонных 5 шагов на доменные 4 шага, 3 антипаттерна и 3 критерия качества;
ревизия `1.1.0`, `reviewedAt: 2026-12-24`, `reviewedBy: instruction-quality-v2`.

Базовый аудит до волн: 45 собственных скиллов (26 internal + 19 MIT
маркетинга) и 114 методов; 43 из 106 скиллов были ≤1600 знаков, медиана —
~3 тыс.; методы в среднем 5 шагов / 2 антипаттерна / 3 критерия.
После пилота и волны 2 прокачаны 27 из 45 собственных скиллов (8 пилотных +
19 маркетинговых) и 45 маркетинговых методов.

Волна 3 (процедурные, инженерные и высокорисковые, v0.14.0): оставшиеся 18
собственных скиллов переписаны по стандарту v2 — `assessment-design`,
`book-package`, `compliance-privacy-review`, `contract-risk-review`,
`course-design`, `creative-brief`, `data-pipeline`, `data-quality-review`,
`decision-matrix`, `engineering-standards-check`, `finance-review`,
`health-information-review`, `meeting-protocol`, `planning-and-okr`,
`process-quality-review`, `requirements-specification`, `security-review`,
`translation-localization`. Итого **45 собственных скиллов** (до 0.16.0) имеют
`contentVersion: "2.0.0"` (после ревью 0.14.1 — `2.0.1` у скиллов с
выровненными ключами evidence) и ревизию `instruction-quality-v2`; ядро каждого
≤4200 знаков, линтер проходит без ошибок и предупреждений. Раздел «Связь с
evidence» у 43 обязательных скиллов перечисляет точные ключи `requiredEvidence`
их режимов; `marketing-ops-automation` и `marketing-compliance-consent`
используются опционально.

Аудит оставшихся методов (16 доменов, 69 методов) показал, что они уже написаны
доменно (5 шагов, 2–3 антипаттерна, 3 критерия, авторитеты), а не шаблоном как
маркетинговые; их переписывание не требуется. В высокорисковых доменах
(право, финансы, медицина, инженерия) методы остаются ориентиром и требуют
экспертной проверки перед использованием как единственного основания.

В 0.15.0 закрыты последние замечания ревью: у всех 45 маркетинговых методов
заменены шаблонные `whenToUse`/`whenNotToUse` на доменные; нативная
синхронизация OpenCode по умолчанию минимальна (скиллы идут по маршруту через
MCP `get_skill`, полный каталог — по `--all` / `--all-skills` /
`MODESMITH_NATIVE_SKILLS=all`), чтобы 114 описаний не раздували контекст
каждой сессии.

В 0.16.0 добавлен собственный скилл `skill-authoring` — инструкция по созданию
и изменению скиллов именно по правилам ModeSmith: v2-структура, шаблон в
`references/skill-template.md`, манифест `record.json` с точными
`bytes`/`sha256`, привязка к режимам, `validate`/`skills lint`/`skills verify`
и негативные тесты. Скилл опционален в `docs-update` и
`process-quality-review`; `skill-creator` остаётся общей методикой. Итого 56
собственных скиллов (37 internal + 19 MIT-маркетинговых), 117 встроенных;
`skill-authoring` имеет `contentVersion: "2.0.1"` и проходит линтер без
предупреждений.

Волна 4 (2026-12-27): системная прокачка всего каталога — все 56 собственных
скиллов выровнены по evidence/триггерам/заголовкам, в 9 маркетинговых режимах
методы распределены по этапам, 12 marketing `MODE.md` стандартизированы,
в 45 методах убран шаблонный дубль `whenToUse`, в 2 добавлен `whenNotToUse`;
`auditCatalog` проверяет метрики качества и тесты-гарды.
