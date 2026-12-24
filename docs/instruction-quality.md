# Качество инструкций и экономия токенов

Стандарт для собственных скиллов и методов ModeSmith: как поднимать глубину
инструкций, не раздувая контекст пользователя. Внешние 61 скилл с GitHub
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
  skill gate: `get_skill(model, file)` отдаёт только файлы из манифеста
  скилла и проверяет целостность.
- **Нативные скиллы OpenCode** синхронизируются вместе с `references/`;
  полный набор нужен для авто-обнаружения, а основной путь экономии — загрузка
  ядра и справочников по маршруту через `get_skill`.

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
2027-06-23): `article-craft`, `human-voice`, `editorial-critique` (разбиты на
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

Осталось:
1. Процедурные и инженерные скиллы: `security-review`,
   `requirements-specification`, `decision-matrix`, `course-design`,
   `assessment-design`, `planning-and-okr`, `data-pipeline`, `book-package`,
   `meeting-protocol`, `translation-localization`, `data-quality-review`,
   `data-pipeline`, `finance-review`, `contract-risk-review`,
   `compliance-privacy-review`, `engineering-standards-check`,
   `creative-brief`, `process-quality-review`, `health-information-review`.
2. Методы остальных 16 доменов (кроме маркетинга) — привести к тому же
   стандарту: 5–8 доменных шагов, 4–6 антипаттернов, измеримые критерии.
3. Высокорисковые домены (право, финансы, медицина, инженерия) — только с
   экспертной сверкой.
