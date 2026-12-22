# ModeSmith

**ModeSmith** (`modesmith`) — переносимый слой агентских режимов над любой ADE: пользователь формулирует задачу обычной фразой, агент извлекает слоты намерения, а скрипт детерминированно выбирает режим, этап, область проекта, пакеты качества и нужные документы, проверяет ограничения, ведёт состояние и не даёт пропустить evidence.

Система не заменяет языковую модель и не угадывает смысл регулярками. Граница ответственности такая:

- **Агент (модель)** понимает фразу, заполняет строгую карточку маршрута, задаёт при необходимости один точный вопрос и выполняет этапы.
- **Скрипт** проверяет карточку по реестру, применяет матрицу `action + object`, учитывает уверенность и риск, проверяет проектные гаранты, выдаёт уточнение или блокировку, хранит состояние, evidence и approvals.
- **ADE** остаётся хозяином исполнения: модель, нативные инструменты, песочница, Plan/Build, секреты и глобальные политики. ModeSmith не отменяет их.
- **Проект** приносит свой профиль: области, команды, ограничения, гаранты и политику подтверждений. Один и тот же режим работает в Android-приложении, веб-портале, десктопе и конвейере данных.

## Что уже работает в 0.3.0

| Возможность | Состояние |
|---|---|
| Маршрутизация `action + object → режим` | Реализовано: 14 режимов, 5 пакетов качества, 4 профиля проектов |
| Уточнения | Один вопрос с вариантами, лимит одного раунда на попытку |
| Проектные гаранты | Реализовано: `CCA-N`, `content_validation`, `scope_check`, `release_gate_checks` |
| Evidence | Реализовано: строки и структурированные типы `command`, `file`, `url`, `text` |
| Approvals | Реализовано: журнал `approve`, одноразовый `grant` для переходов |
| Plan / Build | Реализовано: `plan`/`plan_task` — read-only, `route --save`/`route_task` выдаёт `routeId` |
| MCP | Реализовано: stdio и минимальный HTTP JSON-RPC (`POST /mcp`, `GET /health`) |
| Шлюз действий | Реализовано для `write_file`: `routeId`, право `write`, containment, approval на запись |
| Skill Hub | Реализовано: локальный поиск, GitHub-загрузка, карантин, сканер, лицензия, target-fit |
| Eval | Реализовано: 19 сценариев роутера и eval классификатора по predictions |
| Автоподхват в ADE, установщик, слоистый конфиг | **Запланировано** — см. дорожную карту |

## Быстрый старт

Требуется Node.js 20+ (проверено на 26), внешних зависимостей нет.

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

Документация:

- [ROUTER.md](ROUTER.md) — протокол для агента;
- [catalog/routing/classifier-guide.md](catalog/routing/classifier-guide.md) — как заполнять слоты;
- [docs/integration.md](docs/integration.md) — подключение к рабочим проектам;
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP, шлюз и Skill Hub;
- [docs/architecture.md](docs/architecture.md) — архитектура и решения;
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — добавление режима.

## Как пользоваться сейчас

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor --project <id> --root <path>
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs transition --task <id> --to <mode> --reason "<причина>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs skills list
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs skills ensure --query "<text>" [--target "<text>"] [--repo owner/repo --path <dir> --ref <sha>]
node src/cli.mjs skills acquire --repo owner/repo --path <dir> --ref <sha> --target "<text>"
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs serve [--host 127.0.0.1] [--port 3737] [--root <dir>]
```

`plan` — read-only режим для Plan mode: возвращает маршрут, документы и вопросы, но ничего не пишет и не выдаёт `routeId`. `route --save`/`route_task` — Build: создаёт задачу и выдаёт `routeId`, который требуется шлюзу действий.

Все команды печатают JSON. Ошибки также печатаются JSON (`{ "ok": false, "error": { "code", "message" } }`).

Пример карточки маршрута:

```json
{
  "project": "marxism-academy",
  "action": "add",
  "object": "feature",
  "confidence": 0.92,
  "scope": { "area": "app" },
  "alternatives": [],
  "assumptions": [],
  "inputs": {}
}
```

```powershell
node src/cli.mjs route --proposal proposal.json --save
```

При первом вызове с `--save` создаётся задача, её id возвращается в `decision.taskId`, а `routeId` — в `decision.routeId`. Дальнейшие уточнения, продолжение и переходы используют `--task <id>`. По умолчанию состояние лежит в `.agent/modes/tasks` текущего каталога (или в `--tasks-dir` / `AGENT_MODES_TASKS_DIR`).

### MCP

- stdio: `node src/cli.mjs mcp --root <project> --project <id>`;
- HTTP JSON-RPC: `node src/cli.mjs serve --host 127.0.0.1 --port 3737 --root <project> --project <id>`;
- `GET /health`, `POST /mcp`; не-loopback bind требует `AGENT_MODES_MCP_TOKEN`;
- инструменты: `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `approve_task`, `transition_task`, `write_file`, `search_skills`, `ensure_skill`, `acquire_skill`.

Подробности — в [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md).

**Сейчас это не автоматически подключённый плагин BB.** В BB можно использовать CLI вручную или поднять `serve` и добавить HTTP MCP-соединение через `bb mcp-gateway`; автоматическая инструкция и запрет нативных write-инструментов требуют отдельной настройки.

## Определение проекта

`detectProject` поддерживает worktree и вложенные каталоги:

1. переменная `AGENT_MODES_PROJECT`;
2. маркер `.agent/modes/project.json` вверх по дереву;
3. git remote `origin` (сравнение с `gitRemoteNames` профиля);
4. имя корня/текущего каталога как запасной вариант.

Создать маркер в проекте: `node src/cli.mjs init-project --project <id> --root <path>` (есть `--dry-run`; чужой маркер не перезаписывается).

## Решения роутера

| Статус | Когда возникает | Что делает агент |
|---|---|---|
| `ready` | Один допустимый режим, уверенность не ниже порога, обязательные входы и проектные гаранты пройдены | Читает `docs`, работает по этапам |
| `ready_with_assumption` | Режим выбран при средней уверенности или с допущениями | Работает, при существенном допущении сообщает его |
| `needs_clarification` | Неоднозначный маршрут, низкая уверенность, не хватает области, обязательного входа или проектного входа (например, `CCA-N`) | Задаёт один вопрос с вариантами и возвращает ответ в роутер |
| `blocked` | Исчерпан лимит уточнений, неподдерживаемая комбинация без альтернатив, завершённая задача | Не начинает работу, объясняет причину |

Политика по умолчанию (`catalog/routing/policy.json`):

- `autoProceedConfidence: 0.78`, `midConfidence: 0.55`;
- для «защищённых» режимов (`risk: "guarded"`) средней уверенности недостаточно — нужен высокий порог или уточнение;
- не более одного уточняющего раунда на попытку маршрута: если после ответа маршрут всё ещё неоднозначен, задача блокируется;
- в уточнении не более четырёх вариантов; если кандидатов больше, лишние отбрасываются с флагом `truncated`.

## Режимы

| Режим | Назначение | Риск | Политика области | Пакеты |
|---|---|---|---|---|
| `bug-fix` | Воспроизвести дефект, найти причину, исправить, подтвердить тестом | reversible | required | из области/проекта |
| `feature-delivery` | План, вертикальные срезы, проверка, ревью | reversible | required | из области/проекта |
| `security-review` | Аудит в режиме чтения: поверхность атаки, baseline, ручной разбор, верификация | guarded | project | все проекта |
| `security-fix` | Патч уязвимости, проверка, повторный аудит | guarded | required | из области/проекта |
| `code-review` | Ревью diff: дефекты, контракты, тесты, вердикт | reversible | optional | из области/проекта |
| `data-pipeline` | Изменение сбора/обработки данных с проверкой качества и отката | guarded | optional | `data` |
| `data-incident` | Разбор сбоя данных и восстановление | guarded | optional | `data` |
| `course-production` | От источников до учебного материала, рерайта и упаковки | guarded | project | `content` |
| `content-edit` | Точечная правка существующего учебного материала без переписывания курса | reversible | project | `content` |
| `data-quality-review` | Аудит качества, происхождения и временной корректности данных без изменения конвейера | reversible | optional | `data` |
| `ui-prototype` | От сценария до интерактивного прототипа и передачи в реализацию | reversible | required | из области/проекта |
| `research-and-verify` | Вопросы, источники, таблица доказательств, отчёт | reversible | project | все проекта |
| `docs-update` | Сверка документации с кодом и обновление | reversible | optional | из области/проекта |
| `release-gate` | Проверки релиза и вердикт go/no-go | guarded | project | все проекта |

Полные методики режимов — в `catalog/modes/<id>/MODE.md`. Они самодостаточны: скиллы окружения для работы не требуются.

## Пакеты качества

`android`, `web`, `desktop`, `data`, `content` — в `catalog/packs/<id>/PACK.md`. Пакет выбирается по области проекта (`areas[].qualityPacks`), если область не определена — по `qualityPacks` проекта; у режимов с `relevantPacks` (например, `course-production` → `content`) выбор сужается до профильных пакетов.

## Профили проектов

| Проект | Области | Пакеты качества | Owner gate | Проектные гаранты |
|---|---|---|---|---|
| `marxism-academy` | `app` (Android), `content` (контент и книжный конвейер) | `android`, `content`, `data` | да | `release-gate/checks` дополнительно требует `release_gate_checks` |
| `devops-academy` | `web`, `content`, `data` | `web`, `content`, `data` | да | `course-production/package` дополнительно требует `content_validation` |
| `artel` | `app`, `content`, `harness` | `desktop`, `content` | да | `scope_check` на финальных этапах изменения кода; `scope_check`, `port_check`, `verify` на `release-gate/checks` |
| `causal-crisis-analysis` | `data`, `web` | `data`, `web` | нет; подтверждения для продовых данных, backfill, деплоя, ручной верификации | любой маршрут требует `inputs.ticket` формата `CCA-N` |

Гаранты задаются в `project.guards` и проверяются скриптом: входные — при маршрутизации (иначе `project_guard_input`), evidence — при `advance` (добавляются к `requiredEvidence` этапа).

## Состояние, evidence и подтверждения

Файл `.agent/modes/tasks/<id>.json` хранит статус, режим, этап, область, пакеты, права, approvals, входы, допущения, decisions, evidence, историю, `routeId` и счётчик уточнений.

**Evidence.** `advance` проверяет не только наличие ключей, но и содержание:

- строка — не короче 8 символов и не «ок/готово/сделано»;
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }`;
- `{ "type": "file", "path": "..." }` — файл внутри `--root`, сохраняются размер и SHA-256;
- `{ "type": "url", "url": "https://..." }`, `{ "type": "text", "text": "..." }`.

**Подтверждения.** `approve` пишет разрешение в журнал задачи. Для перехода с `requiresApproval: true` нужны `--approved` и одноразовый `--grant <approval.id>`. Для `write_file` в проектах с owner gate или approval на `write` нужен `approve` с `action: "write"` и покрывающим `scope`.

**Переходы.** Разрешены только по `catalog/routing/transitions.json`; проверяются подтверждение и grant, обязательные входы целевого режима (`MISSING_REQUIRED_INPUT`), область (`AREA_REQUIRED`) и проектные гаранты. Недостающие входы передаются через `--input key=value`.

**Журнал решений.** При сохранении задач пишется `route-log.jsonl`: время, taskId, проект, статус, режим, причина, вид уточнения, уверенность. Текст фразы и секреты туда не попадают.

## MCP, Plan/Build и шлюз действий

- **Plan:** `plan_task` не пишет на диск, не создаёт задачу и не выдаёт `routeId`.
- **Build:** `route_task` сохраняет задачу и возвращает `routeId`; при переходе в другой режим `routeId` меняется, при уточнении/блокировке обнуляется.
- **Шлюз записи:** `write_file` требует активный `routeId`, право `write` у режима, путь внутри корня проекта (без `..` и симлинков) и approval на запись, если его требует проект. Ошибки: `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `APPROVAL_REQUIRED`, `PATH_OUTSIDE_ROOT`.
- **Привязка проекта:** MCP-контекст фиксирует проект при создании; `project`/`proposal.project` с другим значением отклоняются с `PROJECT_MISMATCH`, без привязки — `PROJECT_REQUIRED`. `write_file` дополнительно проверяет, что задача принадлежит привязанному проекту.
- **Граница гарантии:** «агент не может забыть» работает для действий, проходящих через шлюз. Нативные write/shell-инструменты ADE должны быть отключены или также проходить через шлюз. Сейчас шлюз покрывает запись файлов; команды, сеть и деплой — в дорожной карте.

## Skill Hub

`skills search/list` ищут по локальному store (`AGENT_MODES_SKILLS_DIR` или `~/.modesmith/skills`). `skills ensure/acquire` и MCP-инструменты `ensure_skill/acquire_skill` умеют скачать скилл с GitHub:

1. фиксируют commit SHA для `ref`;
2. берут только blob-файлы внутри указанного пути (лимиты: 40 файлов, 200 КБ/файл, 1.5 МБ всего);
3. пишут в карантин и **не исполняют** содержимое;
4. проверяют безопасность статическим сканером (pipe-to-shell, креды, destructive-команды, prompt injection, бинарники, установка пакетов, динамическое исполнение);
5. определяют лицензию (авто allowlist: MIT, Apache-2.0, BSD-2/3, ISC);
6. проверяют целевое соответствие `target` по `SKILL.md` (лексический baseline);
7. `verified` — устанавливают в активный store; `needs_approval` — оставляют в карантине; `rejected` — не активируют.

Без сети работают только уже установленные/закэшированные скиллы; новый скилл с GitHub скачать нельзя. В MCP `acquire_skill` и `ensure_skill` с `source` требуют активный `routeId` (в Plan mode недоступны).

## Eval классификатора

- `eval/cases.json` — 19 размеченных фраз (стартовый синтетический набор; нужно расширять реальными запросами).
- `npm run eval` — проверяет решения роутера на эталонных карточках, включая последующие ответы на уточнения.
- `npm run eval:classifier -- --predictions predictions.json` — оценивает карточки, которые модель построила по фразам: точность `action`/`object`/`area`, решений, `unsafeAutoProceed`, `overClarification`, пропущенные прогнозы.
- Формат файла: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` или массив `[{ "id": "...", "proposal": {...} }]`.
- `catalog/routing/classifier-guide.md` — примеры, антипримеры и калибровка уверенности.

## Переменные окружения

- `AGENT_MODES_HOME` — корень библиотеки;
- `AGENT_MODES_PROJECT` — id проекта;
- `AGENT_MODES_TASKS_DIR` — каталог состояния;
- `AGENT_MODES_SKILLS_DIR` — каталог Skill Hub;
- `AGENT_MODES_MCP_TOKEN` — bearer-токен для HTTP MCP;
- `GITHUB_TOKEN` — опциональный токен GitHub API.

## Структура репозитория

```text
ROUTER.md                     протокол для агента
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
src/
  cli.mjs                     CLI
  registry.mjs                валидация реестра, detectProject, doctor, init-project
  router.mjs                  чистая логика маршрутизации
  evidence.mjs                проверка и нормализация evidence
  gateway.mjs                 routeId, requireActiveRoute, шлюз записи write_file
  skills.mjs                  Skill Hub: поиск, GitHub-загрузка, сканер, лицензия, карантин
  mcp.mjs                     MCP JSON-RPC (stdio/HTTP) и инструменты
  tasks.mjs                   состояние, planTask, этапы, переходы, approvals, route-log
  util.mjs                    ошибки и утилиты
catalog/
  modes/<id>/                 mode.json + MODE.md (14 режимов)
  packs/<id>/                 pack.json + PACK.md (5 пакетов)
  projects/<id>.json          профили четырёх проектов
tests/router.test.mjs         модульные и CLI-тесты
eval/cases.json               размеченные фразы и эталонные решения
eval/run.mjs                  eval решений роутера
eval/classifier.mjs           eval классификатора по predictions
docs/                         архитектура, добавление режима, интеграция, MCP/шлюз/Skill Hub
```

## Проверки

- `npm test` — 34 теста: матрица, уверенность и риск, уточнения и лимит раундов, области, обязательные входы, проектные гаранты, состояние, структурированное evidence, переходы и grant-журнал, detectProject/init-project, doctor, eval классификатора, CLI, Plan/routeId, шлюз записи, привязка проекта, MCP JSON-RPC/HTTP, Skill Hub (fake GitHub fetch).
- `npm run eval` — 19 сценариев (23 проверки); `unsafeAutoProceed` и `overClarification` должны быть 0.
- `node src/cli.mjs validate` — целостность реестра.
- `node src/cli.mjs doctor --project <id> --root <path>` — существование путей областей в реальном репозитории.
- `npm run check` — validate + test + eval.

## Целевая архитектура и дорожная карта

Всё ниже — **обсуждённые направления, которые ещё не реализованы**. Они не входят в текущее поведение 0.3.0.

### 1. Переносимый софт и автопоиск

Цель: софт может лежать где угодно, а агент находит его через один тонкий якорь.

- **Bootstrap-установщик/лаунчер**: тонкая постоянная команда `modesmith` в PATH или MCP-подключение; сама библиотека — в любом каталоге.
- **Реестр установок** (`~/.modesmith/...`): лаунчер знает, где лежит активная версия, и умеет переключать/закреплять версию.
- **Поиск по проекту**: маркер `.agent/modes/project.json` хранит алиас/версию, а не абсолютный путь; проект остаётся переносимым.
- **Команды `locate`/`status`**: показать, какая установка, библиотека, проект, профиль и конфигурация реально используются.
- **Проверка доверия**: найденный по пути софт проверяется по манифесту/версии/источнику до запуска.

### 2. Агентская первичная настройка и донастройка

Цель: пользователь не редактирует конфиги руками; агент ведёт настройку через диалог, но изменения применяет детерминированный движок.

- **Setup plan**: агент собирает намерение, предлагает структурированный план (путь библиотеки, профиль проекта, каталог состояния, Skill Hub, MCP-подключение), показывает его и применяет после подтверждения.
- **Идемпотентный apply**: `--dry-run`, резервные копии, откат, проверка после применения.
- **Постоянная донастройка**: агент замечает новые области/команды/термины, предлагает патч профиля или глоссария, показывает diff; без молчаливой самоправки.
- **Setup-проверка**: read-only smoke через `plan_task`/`list_tasks`/`get_task`; `route_task` запускается только на временном проекте и отдельном временном каталоге задач с последующей очисткой, чтобы не оставлять тестовую задачу и `route-log.jsonl` в рабочем проекте.

### 3. Слоистая конфигурация

Порядок областей: **сессия → окружение → проект → пользователь → сервер**.

| Область | Что определяет | Примеры |
|---|---|---|
| Сессия | разовые переопределения | временный проект/область, Plan/Build |
| Окружение | конкретная рабочая среда | привязанный проект, каталог состояния, offline-кэш, URL MCP |
| Проект | правила проекта | профиль, области, команды, гаранты, owner gate, версия библиотеки |
| Пользователь | личные предпочтения | язык, подробность статуса, каталог Skill Hub, автоустановка |
| Сервер | общие политики и каталог | разрешённые источники скиллов, лицензии, аудит, retention |

Правило: **предпочтения** переопределяются более близким уровнем, **политики и запреты** — более строгим/высоким; пользователь и сессия не могут ослабить запрет сервера или проекта. `status` показывает эффективное значение и источник каждого параметра.

### 4. Удобный интерфейс для пользователя

- Чат вместо CLI: агент сам вызывает инструменты, пользователь пишет задачи обычными словами.
- Короткая строка статуса: проект, режим, этап, проверки.
- Уточнения — один вопрос с 2–4 понятными вариантами без внутренних названий.
- Подтверждения — карточки с понятным описанием последствий; журнал approvals ведётся автоматически.
- Понятные ошибки с следующим действием вместо JSON-кодов для пользователя.

### 5. Сервер, офлайн и синхронизация

- Локальный режим — основной: stdio MCP/CLI, файлы/SQLite, локальный Skill Hub.
- Сервер — необязательный: общий каталог проверенных скиллов, командные политики, аудит, синхронизация approvals, централизованный MCP.
- Офлайн: работают установленные скиллы и кэш политик; новый скилл с GitHub без сети недоступен, запрос ставится в очередь или отклоняется с понятным сообщением.

### 6. Расширение шлюза и композиции

- Шлюз для команд, сети, деплоя, публикации и продовых данных: единый принцип `routeId + permission + approval`.
- Строгий режим в ADE: нативные изменяющие инструменты отключены или проксируются через шлюз.
- Рецепты полного цикла: композиция режимов (`webapp-fullcycle`: discovery → feature-delivery → security-review → release-gate; `content-from-books`; `security-audit-and-fix`).
- Новые атомарные режимы по мере повторяющихся запросов: например, `refactor`, `dependency-upgrade`.
- Расширение eval: 50–100+ реальных фраз из истории проектов, теневой прогон, метрики по `route-log`.

### 7. Надёжность состояния и Skill Hub

- Блокировки при параллельных вызовах, миграции версий состояния, архивация и retention завершённых задач.
- Редакция секретов в задачах/evidence.
- Skill Hub: ручной smoke на живом GitHub, проверка rate limit и токена; расширение trust-модели (подписи, разрешённые издатели, локальные зеркала); семантическая проверка целевого соответствия вместо лексического baseline; workflow одобрения для `needs_approval`.

## Текущие ограничения

- **BB и внешние проекты не изменены автоматически**: библиотека готова к подключению через `AGENT_MODES_HOME`, `init-project`, MCP и блок в `AGENTS.md`; запись в чужие репозитории требует разрешения владельца.
- **Нет установщика, лаунчера, реестра установок, слоистой конфигурации и агентского setup-режима** — это дорожная карта.
- **Скрипт не вызывает модель сам**: карточку готовит агент. Полностью автоматический pre-router до первого действия требует отдельного вызова классификатора в ADE.
- **Шлюз покрывает только `write_file`**; нативные инструменты ADE в обход шлюза не блокируются.
- **MCP HTTP — минимальный JSON-RPC** без SSE/resumable Streamable HTTP; live-совместимость с BB не проверялась.
- **Skill Hub с реальным GitHub не тестировался** — только fake fetch в тестах; `targetFit` — лексический baseline, не семантическое доказательство.
- **Eval классификатора** использует 19 синтетических фраз; требуется пополнение реальными запросами и калибровка порогов.
- **`doctor` проверяет только пути областей**, но не актуальность команд из профиля; проверка секретов в evidence — обязанность агента.
