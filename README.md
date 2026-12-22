# agent-modes

Роутер и библиотека агентских режимов: пользователь формулирует задачу обычной фразой, агент извлекает слоты намерения, а скрипт детерминированно выбирает режим, этап, пакеты качества и документы, проверяет ограничения и ведёт состояние задачи.

Система не заменяет языковую модель и не угадывает смысл регулярками. Граница ответственности такая:

- **Агент (модель)** понимает фразу, заполняет строгую карточку маршрута и при необходимости задаёт пользователю один точный вопрос.
- **Скрипт** проверяет карточку по реестру, применяет матрицу `action + object`, учитывает уверенность и риск, выбирает область проекта и пакеты качества, проверяет проектные гаранты, выдаёт уточнение или блокировку, хранит состояние и не даёт пропустить evidence этапа.

## Быстрый старт

Требуется Node.js 20+ (проверено на 26), внешних зависимостей нет.

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

Подключение к рабочему проекту и протокол для агента: [ROUTER.md](ROUTER.md), [catalog/routing/classifier-guide.md](catalog/routing/classifier-guide.md), [docs/integration.md](docs/integration.md), [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md).

## Команды CLI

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

При первом вызове с `--save` создаётся задача, её id возвращается в `decision.taskId`. Дальнейшие уточнения, продолжение и переходы используют `--task <id>`. По умолчанию состояние лежит в `.agent/modes/tasks` текущего каталога (или в `--tasks-dir` / `AGENT_MODES_TASKS_DIR`).

## Определение проекта

`detectProject` теперь поддерживает worktree и вложенные каталоги:

1. переменная `AGENT_MODES_PROJECT` (если задана — имеет приоритет);
2. маркер `.agent/modes/project.json` вверх по дереву (файл лежит в репозитории, поэтому работает в любом worktree);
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

Гаранты задаются в `project.guards` и проверяются скриптом: входные — при маршрутизации (иначе `project_guard_input`), evidence — при `advance` (добавляются к `requiredEvidence` этапа). Профили основаны на документации и конфигурации проектов; при расхождении источников приоритет у кода, сборки и актуального task-файла.

## Состояние, evidence и подтверждения

Файл `.agent/modes/tasks/<id>.json` хранит:

- статус, режим, текущий этап, область, пакеты качества, права и approvals;
- входы, допущения, decisions (включая разрешённые уточнения и переходы), журнал `approvals`;
- evidence по этапам, историю событий;
- счётчик уточняющих раундов и ожидающий вопрос.

**Evidence.** `advance` проверяет не только наличие ключей, но и содержание:

- простая строка должна быть не короче 8 символов и не быть «ок», «готово», «сделано» и т. п.;
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }` — команда с успешным кодом и выводом;
- `{ "type": "file", "path": "..." }` — файл внутри `--root` (по умолчанию cwd), сохраняются размер и SHA-256;
- `{ "type": "url", "url": "https://..." }` и `{ "type": "text", "text": "..." }`.

**Подтверждения.** Команда `approve` записывает разрешение пользователя в журнал задачи и возвращает `approval.id`. Для перехода с `requiresApproval: true` нужны и `--approved`, и `--grant <approval.id>`; запись одноразовая и проверяется на действие и область. Для остальных approvals (`deploy`, `publish`, `production-write` и т. п.) запись в журнале служит аудируемым подтверждением.

**Переходы.** Разрешены только по `catalog/routing/transitions.json`; проверяются подтверждение и grant, обязательные входы целевого режима (`requires`, ошибка `MISSING_REQUIRED_INPUT`) и область (`AREA_REQUIRED`). Недостающие входы передаются через `--input key=value` (значение может быть JSON).

**Журнал решений.** При сохранении задач в каталог состояния пишется `route-log.jsonl`: время, taskId, проект, статус, режим, причина, вид уточнения, уверенность. Текст фразы и секреты туда не попадают.

## MCP, Plan/Build и шлюз действий

`node src/cli.mjs mcp` запускает stdio MCP-сервер, `serve` — HTTP JSON-RPC (`POST /mcp`, `GET /health`). Доступные инструменты: `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `approve_task`, `transition_task`, `write_file`, `search_skills`, `ensure_skill`, `acquire_skill`.

- **Plan:** `plan_task` не пишет на диск и не выдаёт `routeId`.
- **Build:** `route_task` сохраняет задачу и возвращает `routeId`; он меняется при переходе в другой режим.
- **Шлюз записи:** `write_file` требует активный `routeId`, разрешение `write` у режима, путь внутри корня проекта (без `..` и симлинков) и, если проект требует подтверждения на запись, запись `approve` с `action: "write"` и покрывающим `scope`. Без маршрута — `ROUTE_REQUIRED`, без права — `PERMISSION_DENIED`, без подтверждения — `APPROVAL_REQUIRED`.
- **Граница гарантии:** «агент не может забыть» работает для действий, проходящих через шлюз. Нативные write/shell-инструменты ADE должны быть отключены или также проходить через шлюз; сейчас шлюз покрывает запись файлов, а команды/сеть/деплой — следующий шаг.
- **Привязка проекта:** MCP-сервер фиксирует проект при старте; подмена `project` в аргументах или `proposal.project` отклоняется с `PROJECT_MISMATCH`, а без определённого проекта инструменты возвращают `PROJECT_REQUIRED`. `write_file` проверяет совпадение проекта задачи с привязанным корнем.

## Skill Hub

`skills search/list` ищут по локальному store (`AGENT_MODES_SKILLS_DIR` или `~/.agent-modes/skills`). `skills ensure/acquire` и MCP-инструменты `ensure_skill/acquire_skill` умеют скачать скилл с GitHub:

1. фиксируют commit SHA для `ref`;
2. берут только blob-файлы внутри указанного пути (лимиты: 40 файлов, 200 КБ/файл, 1.5 МБ всего);
3. пишут в карантин и **не исполняют** содержимое;
4. проверяют безопасность статическим сканером (pipe-to-shell, креды, destructive-команды, prompt injection, бинарники, установка пакетов, динамическое исполнение);
5. определяют лицензию (авто allowlist: MIT, Apache-2.0, BSD-2/3, ISC);
6. проверяют целевое соответствие `target` по `SKILL.md` (лексический baseline);
7. `verified` — устанавливают в активный store; `needs_approval` — оставляют в карантине; `rejected` — не активируют.

Без сети работают только уже установленные/закэшированные скиллы; новый скилл с GitHub скачать нельзя. В MCP `acquire_skill` и `ensure_skill` с `source` требуют активный `routeId` (в Plan mode недоступны). Подробнее — [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md).

## Eval классификатора

- `eval/cases.json` — 19 размеченных фраз (стартовый набор; его нужно расширять реальными запросами), для каждой есть эталонная карточка слотов и ожидаемое решение.
- `npm run eval` — проверяет решения роутера на эталонных карточках (включая последующие ответы на уточнения).
- `npm run eval:classifier -- --predictions predictions.json` — оценивает **классификатор**: карточки, которые модель построила по фразам. Метрики: точность `action`/`object`/`area`, точность решения, `unsafeAutoProceed`, `overClarification`, пропущенные прогнозы. Формат файла: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` или массив `[{ "id": "...", "proposal": {...} }]`.
- `catalog/routing/classifier-guide.md` — примеры, антипримеры и калибровка уверенности для агента.

Eval классификатора помогает измерить обещание «одна фраза» на реальных запросах; текущий набор синтетический и требует пополнения из истории проектов.

## Структура репозитория

```text
ROUTER.md                     протокол для агента
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
src/
  cli.mjs                     CLI
  registry.mjs                загрузка, валидация реестра, detectProject, doctor, init-project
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

- `npm test` — 34 теста: матрица, уверенность и риск, уточнения и лимит раундов, области, обязательные входы, проектные гаранты, состояние, структурированное evidence, переходы и grant-журнал, detectProject/init-project, doctor, eval классификатора, CLI, Plan/routeId, шлюз записи, MCP JSON-RPC/HTTP, Skill Hub (fake GitHub fetch).
- `npm run eval` — 19 сценариев (23 проверки); `unsafeAutoProceed` и `overClarification` должны быть 0.
- `node src/cli.mjs validate` — целостность реестра.
- `node src/cli.mjs doctor --project <id> --root <path>` — существование путей областей в реальном репозитории.
- `npm run check` — validate + test + eval.

## Текущие ограничения и следующие шаги

- Внешние проекты не изменены: библиотека готова к подключению через `AGENT_MODES_HOME`, маркер `init-project` и блок в `AGENTS.md` (см. [docs/integration.md](docs/integration.md)). Запись в них требует разрешения владельца.
- Скрипт не вызывает модель сам: карточку готовит агент. Для автоматического pre-router нужен отдельный вызов дешёвой модели с валидацией этим же скриптом.
- В `eval/cases.json` пока 19 синтетических фраз; для реальной калибровки нужно 50–100+ размеченных обращений и теневой прогон на истории проектов.
- Рецепты полного цикла (композиция нескольких режимов в один сценарий) и блокировки состояния при параллельных вызовах пока не реализованы.
- `doctor` проверяет пути областей, но не проверяет, что команды из профиля всё ещё выполняются; проверка секретов в evidence остаётся обязанностью агента.
- Шлюз MCP сейчас покрывает только запись файлов; для полной гарантии «не забыть» нативные изменяющие инструменты ADE должны быть отключены или также проходить через шлюз.
- Загрузка с реального GitHub в тестах не выполнялась (использован fake fetch); перед продакшен-использованием нужен ручной smoke на публичном репозитории и проверка rate limit/токена. Метаданные skills и HTTP MCP — минимальные, без SSE/resumable Streamable HTTP.
- Целевое соответствие скилла (`targetFit`) — лексический baseline, а не семантическое доказательство; спорные случаи должны оставаться в `needs_approval`.
