# MCP, шлюз действий, каталог скиллов и методы

Слой `modesmith` можно использовать двумя способами:

- **CLI** — `node src/cli.mjs ...`;
- **MCP-сервер** — только stdio (`mcp`), который запускает ADE. Сетевой/удалённый транспорт — ответственность ADE/прокси. В этом режиме инструменты видны агенту, а шлюз требует Build-фазу и `routeId`.

## Привязка проекта

MCP-сервер привязывается к проекту один раз при создании контекста: `--project`, `AGENT_MODES_PROJECT` или автоматически по корню (маркер/git remote/имя). Если проект определить не удалось, MCP-инструменты возвращают `PROJECT_REQUIRED`.

Агент не может подменить проект аргументом `project` или `proposal.project`: при несовпадении возвращается `PROJECT_MISMATCH`. `write_file`, `exec_command`, `deploy_command`, `publish_command` и `network_request` дополнительно проверяют, что задача принадлежит тому же проекту, к которому привязан корень. Это закрывает обход owner-gate через выбор проекта с менее строгой политикой.

## Фазы Plan и Build и проверка возможностей среды

Перед включением проверьте, что уже даёт среда (BB, OpenCode, vault):

```powershell
node src/cli.mjs capabilities --root <project>
```

Матрица показывает для каждой возможности `owner` (`bb`/`opencode`/`env`/`modesmith`) и `mode` (`native` / `adapter` / `fallback` / `unavailable`). Если фазой управляет внешняя среда, `phase show` возвращает `external: true`, а `phase set` отклоняется с `PHASE_MANAGED_EXTERNALLY`: Plan/Build переключаются средствами среды. Встроенный `.agent/modes/phase.json` (по умолчанию `plan`) — только fallback там, где среда не даёт Plan/Build; MCP-инструмента смены фазы нет, запись в `.agent/modes/**` запрещена политикой. Внешнюю фазу можно сообщить явно через `AGENT_MODES_PHASE=plan|build`; она учитывается даже без detection клиента (`owner: "env"`), а при неизвестной внешней фазе ModeSmith по умолчанию работает fail-closed и блокирует изменяющие инструменты. Для OpenCode (где фаза не наблюдаема) `connect opencode` и установщик плагина добавляют `AGENT_MODES_PHASE=build` и `OPENCODE=1` в окружение MCP, а также strict deny-правила для нативных `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`; `--no-strict` отключает deny-правила. `execute` (Code Mode) остаётся транспортом MCP, вложенные read/grep/glob/shell блокируются deny-правилами. Блокировка возвращает `BUILD_PHASE_REQUIRED` с `error.details` (`blocked`, `retryable:false`, `operatorCommand`/`operatorAction`) — не повторяйте вызов в цикле. `get_capabilities` дополнительно показывает `capabilities.policy` (наличие `.agent/modes/policy.json` и `exec.allow`) и `capabilities.approvals.secret` (настроен ли approval-секрет). Если Plan/Build обеспечивает сама среда, включите опцию `"phase": { "unknownExternal": "allow" }` в `.agent/modes/policy.json` — тогда неизвестная внешняя фаза делегируется среде; явный `plan` блокируется всегда.

| Инструмент | Plan | Build |
|---|---|---|
| `plan_task`, `get_task`, `list_tasks`, `get_phase`, `get_capabilities`, `get_audit_status`, `list_dir`, `read_file`, `read_range`, `search_files`, `search_regex`, `project_map`, `search_snippets`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `search_skills`, `list_skills`, `get_skill` | да | да |
| `route_task`, `advance_task`, `request_approval`, `transition_task`, `get_stage_briefing`, `preview_changes`, `verify_evidence` | нет (`BUILD_PHASE_REQUIRED`) | да, с `routeId` |
| `write_file`, `edit_file`, `apply_changes`, `exec_command`, `deploy_command`, `publish_command`, `network_request` | нет (`BUILD_PHASE_REQUIRED`) | да, с `routeId`, правами и policy |

`plan_task` — read-only: не пишет на диск, не создаёт задачу и не выдаёт `routeId`. С `explain: true` возвращает `decision.explanation`: сработавшее правило, пороги уверенности, строку/кандидатов матрицы, источник пакетов, итог и метаданные уточнения. При явной `capability`/`skillQuery` или `no_supported_route` он возвращает `methodSuggestions` — до 3 релевантных методов из 18 доменов (method-first fallback). `route_task` сохраняет задачу и возвращает `routeId`; `routeId` меняется при переходе в другой режим и обнуляется при уточнении/блокировке.

## MCP-инструменты

- `get_phase` — текущая фаза, её владелец (внешняя среда или локальный fallback);
- `get_capabilities` — read-only матрица возможностей среды (`native` / `adapter` / `fallback` / `unavailable`);
- `get_audit_status` — read-only сводка задач, целостность hash-chain `route-log` и метрики блокировок `locks` (acquisitions/waits/retries/staleReclaims/timeouts/maxWaitMs);
- `list_dir`, `read_file`, `read_range`, `search_files`, `search_regex`, `project_map`, `search_snippets` — read-only доступ к проекту с учётом политики чтения, containment и лимитов; `read_range` читает диапазон строк (без полного файла), `search_regex` ищет по регулярному выражению с контекстом и glob-фильтром, `project_map`/`search_snippets` работают по локальному in-memory индексу (заголовки, символы, сниппеты с контекстом и ближайшим символом, без секретов/бинарников/symlink); `read_file`/`search_files` возвращают аддитивный `hint` с рекомендацией более экономного инструмента при больших результатах;
- `plan_task` — read-only планирование; `decision.methods` содержит компактный индекс методов (полный текст — через `get_method(id)`), `decision.skills` — короткие описания встроенных и локальных скиллов; флаг `explain: true` добавляет `decision.explanation`;
- `route_task` — начать/продолжить маршрут в Build, получить `routeId`; тоже принимает `explain: true`;
- `get_task`, `list_tasks` — чтение состояния; `get_task` возвращает `nextStep` «что дальше»: этап, нехватку скиллов/evidence, pending approvals и следующее действие (`load_skills`/`await_approval`/`collect_evidence`/`advance`);
- `advance_task` — сдать этап с evidence (проверяются `evidencePolicy` и проектные гаранты); необязательный `commandId` (и `secrets`) выполняет именованную команду через шлюз на этом `routeId` до сдачи этапа, после чего машинное evidence (`test_result`/`check`/`verify_result`/`build_result`) подставляется автоматически; preflight до запуска команды проверяет текстовые evidence, секреты и совместимость `commandId` с evidence этапа, чтобы ошибка не сожгла команду/грант; `evidence` можно не передавать для машинных этапов. `advance_task` также переиспользует последний успешный `gateway_exec` этой routeId, если после него не было `write_file`; `get_stage_briefing` подсказывает `nextStep.advanceWith.commandId`, чтобы не запускать тест дважды;
- `request_approval` — создать pending-запрос на подтверждение пользователя (сам ничего не разрешает; grant появляется только после `modesmith approve --task <id> --request <req-id> ...` от пользователя в CLI/UI); `details: {summary, targets, diff}` добавляет карточку для человека (список файлов/целей и diff до 20000 символов). `scope` принимает одно значение или список через запятую/пробел; для нескольких файлов перечисляйте точные пути, а не `"*"`. `test`-грант (`action: "test"` или `local-exec` со scope `test`) переиспользуется для `commandId="test"` в пределах своего routeId/этапа без расхода; после смены этапа/маршрута `APPROVAL_REQUIRED` с `details.reusableGrantScope`. Ответ содержит `scopeHint`, а если approval-секрет не настроен — `approvalSetupRequired` и шаг `approval init` в `instruction`;
- `transition_task` — переход между режимами (с grant при `requiresApproval`);
- `write_file` — единственная полная запись файла через шлюз; `edit_file` — точечное редактирование существующего файла через шлюз (`edits: [{oldText,newText,all?}]`, `oldText` должен встречаться один раз или `all:true`) с теми же routeId/write-permission/policy/approval/skills-проверками, backup/rollback и событием `gateway_edit`; ошибка правки не расходует approval-грант;
- `exec_command` — запуск именованной команды из `project.commands[commandId]` на хосте или в контейнере (по умолчанию `exec.isolation: auto`); approval принимает действие `local-exec` (а также `exec`/`command`/`commandId`, например `test`) и scope `commandId`/`*`/список; `commandId=publish|deploy` при наличии такой команды маршрутизируется в `publish_command`/`deploy_command`; ошибка `APPROVAL_REQUIRED` содержит `error.details` с требуемыми `action`/`acceptedActions`/`scope`;
- `deploy_command`, `publish_command` — запуск именованных команд развёртывания/публикации через шлюз: права `deploy`/`publish`, policy allow, обязательное одноразовое approval (`action: "deploy"`/`"publish"`), экранирование `args`, редактирование секретов и события `gateway_deploy`/`gateway_publish`;
- `network_request` — HTTP-запрос (`GET|POST|PUT|DELETE`) через шлюз политик: право `network-request`/`network`, `network.allow/deny`, approval и аудит с редактированием секретов;
- `search_skills` — поиск по встроенному каталогу и локальному store (офлайн);
- `list_skills` — read-only список установленных и встроенных скиллов (`bundled`);
- `get_skill` — read-only чтение `SKILL.md` по id (включая bundled, без доступа к каталогу библиотеки); с необязательным `file` читает файл из манифеста скилла (`references/*.md`) без закрытия skill gate;
- `get_stage_briefing` — один вызов на этап по активному `routeId`: проверяет целостность и фиксирует загрузку обязательных скиллов (`skill_loaded`), возвращает их ядро `SKILL.md` (уже загруженные скиллы повторно не пересылаются: `contentOmitted: true`, полный текст — через `get_skill`), `references`-список, компактные карточки методов этапа (`detail: "get_method"`), обязательные evidence, следующий этап, опциональные скиллы и `checklist` (`missingSkills`, `canWrite`). После него не нужна цепочка `get_skill` × N + `get_method` для старта этапа;
- `list_methods`, `search_methods`, `get_method`, `methods_due` — read-only доступ к библиотеке методов и ревизиям; `list_methods`/`search_methods`/`methods_due` отдают компактный индекс/отчёт (методы с `detail: "get_method"`, без полного текста и лишних полей), `get_method(id)` возвращает полный текст с шагами, антипаттернами, критериями и авторитетами.

`approve`/`reject` — команды пользователя (CLI/UI), не MCP-инструменты. Чтобы агент с доступным shell не мог сам выдать grant через CLI, они требуют пользовательский секрет:

```powershell
# один раз в терминале пользователя; секрет не хранится в файлах проекта
$env:MODESMITH_APPROVAL_SECRET = '<длинный случайный секрет>'
node src/cli.mjs approval init
node src/cli.mjs approval status
```

- Секрет (`MODESMITH_APPROVAL_SECRET`, минимум 8 символов) сверяется со scrypt-хешем в `~/.modesmith/approval.json` (`MODESMITH_APPROVAL_FILE`/`--approval-file`); повторный `approval init` с другим секретом отклоняется как `APPROVAL_SECRET_MISMATCH`.
- `connect opencode --strict` сам инициализирует approval: если `MODESMITH_APPROVAL_SECRET` задан, берёт его; иначе генерирует случайный секрет и сохраняет в `approval.secret` рядом с `approval.json` (`MODESMITH_APPROVAL_SECRET_FILE`, права 0600 вне проекта). CLI/UI `approve`/`reject` читают `MODESMITH_APPROVAL_SECRET`, а при его отсутствии — этот файл; `--dry-run` ничего не пишет, а существующий `approval.json` не перезаписывается. `--no-strict` авто-инициализацию пропускает.
- Без секрета (ни env, ни файла) CLI `approve`/`reject` возвращают `APPROVAL_SECRET_REQUIRED`, с неверным — `APPROVAL_SECRET_INVALID`; grant не создаётся. MCP-инструмент `request_approval` лишь создаёт pending-запрос и не может сам подтвердить его.
- BB/OpenCode панели вызывают тот же CLI, поэтому секрет берётся из окружения хостового процесса ADE или из сгенерированного файла `approval.secret` (не из `.agent/modes/policy.json` и не из репозитория).
- Если у агента есть неограниченный shell под тем же пользователем ОС, approvals — не жёсткая граница ОС: дополнительно включайте strict-режим/изоляцию. `connect opencode` и установщик OpenCode-плагина по умолчанию включают strict deny-правила для нативных `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`; серверный плагин дополнительно скрывает инструменты с эффективным `deny` из контекста модели и подменяет `question` на текстовую подсказку в headless-режиме. Это отражено в `SECURITY.md`. Авто-профиль создаёт стартовый `policy.json` с `exec.allow` из команд профиля.

## Политика проекта

Встроенная политика дополняется файлом `.agent/modes/policy.json`:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": [],
    "isolation": "auto",
    "containerImage": "node:22-bookworm-slim",
    "containerNetwork": "none"
  },
  "secrets": { "allow": ["*"] },
  "network": {
    "allow": ["api.example.com"],
    "deny": [],
    "timeoutMs": 15000,
    "maxRequestBytes": 1048576,
    "maxResponseBytes": 1048576,
    "allowPrivateNetworks": false
  }
}
```

- Политика проверяет чтение и запись по путям, команды `exec`, имена секретов и сетевые запросы `network`. По умолчанию `exec.allow` и `network.allow` пусты: `exec_command` и `network_request` разрешены только после явного allow в политике проекта/слоя (пример выше показывает явное `["*"]` для exec, для реального проекта лучше перечислять конкретные `commandId`/домены). `network.allow`/`deny` принимают домены (`api.example.com`, `*.example.com`) или шаблоны URL (`https://api.example.com/*`); `deny` сильнее `allow`; `allowPrivateNetworks: false` по умолчанию блокирует localhost/приватные диапазоны (SSRF guard). Перед запросом hostname разрешается через DNS (`all`), все полученные IPv4/IPv6-адреса проверяются на loopback/private/link-local/multicast, IPv4-mapped IPv6 (`::ffff:127.0.0.1`, hex-форма), transition-префиксы со встроенным IPv4 (6to4 `2002::/16`, NAT64 `64:ff9b::/96`, Teredo `2001::/32`) и local-use NAT64 `64:ff9b:1::/48` (RFC 8215 блокируется целиком); соединение пиннится на проверенный IP через `lookup`, чтобы исключить DNS rebinding. Редиректы `network_request` не следуются (нативный HTTP-запрос без follow), тело ответа ограничено `maxResponseBytes`, а значения секретов vault редактируются в URL, заголовках, теле и истории.
- Слои политики (низший → высший приоритет): `default → server (MODESMITH_POLICY_SERVER) → user (~/.modesmith/policy.json или MODESMITH_POLICY_USER) → project (.agent/modes/policy.json) → environment (MODESMITH_POLICY_ENV) → session (MODESMITH_POLICY_SESSION)`. Запреты (`deny`) объединяются из всех слоёв и не снимаются верхним слоем; `allow` должен пройти все слои, где он задан.
- `list_dir` и `search_files` фильтруют файлы, чтение которых запрещено; `read_file` возвращает `POLICY_DENIED`.
- По умолчанию запрещено читать `.env`, ключи и `.ssh`, писать в `.git/**` и `.agent/modes/**`.
- `exec.isolation` по умолчанию `auto`: при доступном Docker/Podman (проверяются CLI `--version` и рабочий демон `info`) команда идёт в контейнер, иначе — на хост с предупреждением. Явный `docker` — fail-closed: без доступного Docker команда не запускается (`CONTAINER_REQUIRED`), Podman не подменяет docker; невалидный режим — `BAD_POLICY`. Для существующих проектов `node src/cli.mjs migrate-isolation [--root <dir>] [--mode auto|docker|none]` (dry-run по умолчанию, запись только с `--apply`) добавляет `exec.isolation` в `.agent/modes/policy.json`, не перезаписывая уже выбранный режим; `init-project`/`setup apply` в интерактивном терминале предлагают выбрать режим.

## Hash-chain аудит

`route-log.jsonl` пишется с цепочкой `prevHash`/`hash` (SHA-256 по каноническому JSON) под lock-файлом `route-log.lock`; внешний якорь `route-log.head` хранит последние `count`/`hash`. В цепочку пишутся метаданные событий `routed`, `resumed`, `approval_requested`, `approval_granted`, `approval_rejected`, `gateway_write`, `gateway_edit`, `gateway_rollback`, `gateway_exec`, `gateway_deploy`, `gateway_publish`, `gateway_network`, `stage_advanced`, `completed`, `transitioned`, `cancelled` (taskId/project/mode/stage/action/scope/пути, ключи evidence, exitCode/status, grantId, sha256; без сырого текста evidence, note и значений секретов); полные значения остаются в `tasks/<id>.json`. `node src/cli.mjs audit verify [--tasks-dir <dir>]` проверяет целостность, усечение хвоста, пустой журнал (`EMPTY_ROUTE_LOG`) и legacy-журналы (`LEGACY_ROUTE_LOG`); при следующей записи старый журнал без hash автоматически мигрирует в цепочку, а `verify` возвращает exit 1 при подмене или разрыве. `node src/cli.mjs audit report [--tasks-dir <dir>]` даёт сводку по задачам (`byStatus`, `byMode`, `byProject`) вместе со статусом аудита и метриками блокировок `locks` (повторы с экспоненциальным backoff 5→200 мс, ожидания, stale-reclaim, таймауты, суммарное/максимальное время ожидания и разрез по label). `node src/cli.mjs audit insights [--tasks-dir <dir>]` строит офлайн-сводку только по метаданным проверенного `route-log` (`byStatus`, `byReason`, `byMode`, `byProject`, `byClarificationKind`, `byEvent`, `confidence`, `rates` для ready/clarification/blocked/noSupportedRoute), не содержит текста фраз и падает с `CORRUPT_ROUTE_LOG` на повреждённом журнале.

## Шлюз записи

`write_file`:

1. требует Build-фазу (`BUILD_PHASE_REQUIRED`);
2. требует `routeId` активной задачи (`ROUTE_REQUIRED` / `ROUTE_INVALID` / `ROUTE_INACTIVE`);
3. проверяет, что режим разрешает `write` (`PERMISSION_DENIED`, например у `security-review`);
4. проверяет путь: только относительный, внутри корня проекта, без выхода через `..` и символические ссылки;
5. проверяет policy allow/deny по каноническому пути (`POLICY_DENIED`);
6. если проект требует подтверждения на запись (`ownerGate` или `write` в `requiresApprovalFor`), требует запись `approve` с `action: "write"` и покрывающим путь `scope` (`"*"`, `"src/"`, точный путь или список точных путей через запятую; список расходуется по элементу на файл) — иначе `APPROVAL_REQUIRED` с `error.details`;
7. пишет файл и добавляет событие `gateway_write` в историю задачи (с `grantId`, если он есть, размером и SHA-256 содержимого).

Этапы `verify`/`release`/`check` принимают `test_result`/`check`/`build_result`/`verify_result` только как машинное evidence из успешного `gateway_exec` текущего `routeId` с подходящим `commandId` (`test`, `check|validate`, `build`, `verify|test|check`) после входа в этап; любое клиентское значение (текст или объект) отклоняется с `GATEWAY_EVIDENCE_REQUIRED`. `exec_command` пишет в историю `gateway_exec` с `exitCode`, `timedOut`, `sha256` вывода, превью вывода и `grantId`; это evidence нельзя подделать текстом.

## `exec_command`

`exec_command` запускает **только именованную команду из `project.commands[commandId]`** — произвольную shell-строку агент передать не может. По умолчанию `exec.isolation: "auto"`: если Docker/Podman найден, используется контейнер с `--user $(id -u):$(id -g)` на POSIX (чтобы запись в корень проекта работала без `CAP_DAC_OVERRIDE`), `--network none` (или `bridge` по `exec.containerNetwork`), `--cap-drop ALL`, `no-new-privileges`, лимитами CPU/памяти/pids, единственным mount корня проекта в `/workspace` и секретами через `-e NAME` (значения передаются через окружение, не через командную строку). Если runtime недоступен в режиме `auto` (или явно выбран `isolation: "none"`), команда выполняется на хосте с предупреждением в ответе и истории (`warnings`); в режиме `docker` без доступного Docker возвращается `CONTAINER_REQUIRED` и команда не запускается (fail-closed); невалидный режим — `BAD_POLICY`; capability `container` в `get_capabilities` показывает доступность runtime. `args` (массив строк) экранируется через shell-quoting и дописывается к именованной команде; в контейнере всегда используется POSIX-экранирование (`/bin/sh -lc`), даже если ModeSmith запущен на Windows, а при Windows-хосте + контейнере в `warnings` добавляется предупреждение, что команда профиля должна быть POSIX-совместимой.

Требования:

- Build-фаза и активный `routeId`;
- право `local-exec` у режима;
- policy allow для команды;
- approval — только если проект явно включил `local-exec` в `approvalPolicy.requiresApprovalFor` (owner gate и прежние `test`/`build` сами по себе не блокируют разрешённые policy команды; deploy/publish всегда требуют отдельного approval): запись `approve` с `action: "local-exec"` (также принимаются `exec`, `command`, `commandId`) и `scope: "<commandId>"`, `"*"`, строкой команды или списком commandId через запятую. Если approval включён, для `test` грант (`action: "test"` или `local-exec` со scope `test`) действует повторно в пределах routeId/этапа; после смены этапа нужно новое подтверждение. Проект может явно включить `approvalPolicy.reusableCommands: ["lint", ...]`, тогда одноразовый approve на такие команды также действует до смены routeId/этапа.

Поведение:

- процесс получает только минимальный набор переменных окружения (PATH/HOME/TEMP и т.п.) плюс секреты по именам;
- возвращаются `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated`, `isolation` (`host`/`container`) и `containerRuntime`; событие `gateway_exec` пишется в историю задачи (имена секретов, но не значения, isolation и предупреждения);
- по таймауту дерево процессов завершается (`taskkill /T /F` на Windows, process group на POSIX), а для контейнера выполняется `docker kill` с fallback на `docker rm -f`; если обе команды не сработали, в `warnings` результата и истории указывается имя контейнера, который мог остаться;
- вывод ограничивается `exec.maxOutputBytes`, секреты редактируются на `***`.

## `deploy_command` и `publish_command`

`deploy_command` и `publish_command` запускают именованные команды из `project.commands[commandId]` через тот же шлюз, что и `exec_command`, но с отдельными правами и обязательным подтверждением:

- `exec_command` с `commandId=publish|deploy` (если такая команда есть в профиле) автоматически маршрутизируется в `publish_command`/`deploy_command` и пишет `gateway_publish`/`gateway_deploy`; `deploy_command` требует право `deploy` у режима и `approve` с `action: "deploy"` (scope — `commandId` или `"*"`); `publish_command` — право `publish` и `action: "publish"`.
- Подтверждение обязательно даже в проектах без `ownerGate`; гранты `local-exec`/`publish` не открывают `deploy` и наоборот.
- Проверяются Build-фаза, активный `routeId`, соответствие проекта, `exec.allow/deny` (учитывается и `commandId`, и строка с `args`), загруженные обязательные скиллы и `secrets.allow`; ошибки валидации не расходуют грант.
- `args` — массив строк, экранируется при сборке командной строки; секреты vault передаются по именам, редактируются в выводе и не попадают в историю.
- В историю задачи пишется событие `gateway_deploy`/`gateway_publish` (а не `gateway_exec`); в `approvals` фиксируется `consumedBy: "deploy:<commandId>"`/`"publish:<commandId>"`. Контейнерная изоляция и предупреждения работают так же, как в `exec_command`.

## `network_request`

`network_request` — HTTP-запрос через шлюз: `{ routeId, url, method: "GET"|"POST"|"PUT"|"DELETE", headers?, body? }`.

Требования:

- Build-фаза и активный `routeId`;
- право `network-request` или `network` у режима;
- `network.allow` в политике (allowlist доменов/URL), `network.deny` сильнее allow; `allowPrivateNetworks: false` по умолчанию запрещает localhost/приватные адреса, включая DNS-имена, резолвящиеся в private/loopback/link-local, и IPv6 transition-префиксы со встроенным приватным IPv4 (6to4, NAT64, Teredo) плюс local-use NAT64 `64:ff9b:1::/48` (проверка всех DNS-адресов и pin проверенного IP на соединении — защита от DNS rebinding);
- при owner gate/`requiresApprovalFor`, включающем `network-request`/`network`, — одноразовый `approve` с `action: "network-request"` и `scope`, покрывающим домен/URL (например `api.example.com` или `*`);
- загруженные обязательные скиллы (`SKILL_NOT_LOADED` до `get_skill`/`get_stage_briefing`).

Поведение:

- редиректы не следуются (`redirect: manual`), поддерживаются только `http:`/`https:`;
- лимиты `network.timeoutMs`, `network.maxRequestBytes`, `network.maxResponseBytes`; при превышении таймаута — `NETWORK_TIMEOUT`;
- заголовки валидируются (без CR/LF), тело JSON-объекта сериализуется с `content-type: application/json`;
- в историю пишется событие `gateway_network` с методом, редактированным URL, хостом, статусом, размерами, SHA-256 ответа и превью запроса/ответа; значения секретов vault в URL, заголовках, теле и ответе заменяются на `***`;
- коды ошибок: `BUILD_PHASE_REQUIRED`, `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `BAD_ARGS`, `NETWORK_TIMEOUT`, `NETWORK_REQUEST_FAILED`.

## Секреты (экспериментальный fallback)

Встроенный локальный vault — **экспериментальный fallback**, не часть гарантий безопасности (см. ADR `docs/adr/0001-secrets-and-http-transport.md`). Предпочтительно использовать секреты ADE/окружения.

- Vault по умолчанию: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), шифрование AES-256-GCM, ключ через scrypt из `MODESMITH_VAULT_PASSPHRASE` или `MODESMITH_VAULT_PASSPHRASE_FILE` (минимум 8 символов). `capabilities`/`status` помечают его `experimental: true` и выводят предупреждение.
- CLI: `secrets init`, `secrets set NAME` (значение читается из stdin и не печатается), `secrets list` (только имена), `secrets remove NAME`.
- MCP-инструмента чтения значения секрета нет: агент оперирует только именами; значения инжектируются в окружение процесса `exec_command` и заменяются на `***` в stdout/stderr.
- Ограничения: собственная криптография не аудирована внешне, ОС-keychain адаптера и защищённой карточки ввода нет; мастер-фраза передаётся через окружение процесса. Vault не защищает от процесса/агента с правами того же OS-пользователя и не заменяет approvals; при отказе от него передавайте секреты штатными средствами ADE/окружения.

## Безопасность vault

- Встроенный AES-256-GCM vault — **экспериментальный fallback** без независимого криптографического аудита; он не защищает от процесса/пользователя с теми же правами ОС и не заменяет approvals.
- При первом использовании vault CLI выводит предупреждение: в интерактивном терминале спрашивает `Continue with experimental vault? [y/N]` (отказ завершает команду с `VAULT_DECLINED`), в неинтерактивном — печатает предупреждение в stderr один раз и записывает отметку `~/.modesmith/vault-warning.json`. `MODESMITH_VAULT_ACCEPT=1` подавляет вопрос; `MODESMITH_VAULT_WARNING_ACK_FILE` переопределяет файл отметки.
- `capabilities`/`status` возвращают `secrets.experimental: true` и `secrets.warning` с рекомендацией использовать OS keychain (`secret-tool`/`security`) или секреты ADE/окружения. Для production предпочтительны ключница ОС и штатные секреты среды; vault оставляйте только как fallback.
- Строгий режим без vault/keychain: `MODESMITH_SECRETS_BACKEND=none` (также `disabled`/`off`) — любые операции с секретами падают с `SECRETS_BACKEND_DISABLED`, `vaultStatus` возвращает `mode: "disabled"`, `capabilities.secrets` недоступен с предупреждением; секреты передаются только средствами ADE/окружения.
- Подготовка к внешнему криптографическому аудиту (scrypt N=2^14/r=8/p=1, 16-байтная соль, 12-байтный IV, 16-байтный GCM tag, ограничения, тест-векторы и бенчмарк `npm run vault:benchmark`) — в [docs/security/vault-audit.md](security/vault-audit.md).

## Встроенный каталог скиллов

В `catalog/skills/` лежат 117 проверенных скиллов: 56 собственных (37 `internal` и 19 MIT-маркетинговых) и 61 внешний с закреплёнными лицензиями и манифестами; атрибуция — в `catalog/skills/README.md`. Каталог доступен офлайн из любого проекта через `listLocalSkills`/`searchLocalSkills`; встроенные записи помечаются `bundled: true`, read-only и не подменяются локальной записью с тем же `id`.

- **Маршрутная выдача:** `plan_task`/`route_task` возвращают в `decision.skills` встроенные скиллы режима (`skillRefs` — обязательные, `optionalSkillRefs` — с `optional: true`), а также подходящие по контексту задачи локальные скиллы из store (`skillsDir` / `~/.modesmith/skills`, `contextMatch: true`).
- **Привязка к режимам:** `skillRefs` обязателен и должен быть непустым; `validate` проверяет, что все ссылки существуют и каждый встроенный скилл привязан хотя бы к одному режиму.
- **Fail-closed загрузка:** `route_task` сохраняет `requiredSkills` из `decision.skills`; `get_skill({ id, routeId })` проверяет целостность манифеста и фиксирует `loadedSkills` (событие `skill_loaded`); `write_file`/`exec_command`/`network_request` возвращают `SKILL_NOT_LOADED`, пока не загружены все обязательные скиллы. `get_skill` без `routeId` остаётся read-only для осмотра, `transition_task` сбрасывает загрузку для нового режима. `get_stage_briefing({ routeId })` делает то же для всех обязательных скиллов этапа одним вызовом и сразу отдаёт ядро скиллов, карточки методов, evidence и следующий шаг.
- **Прогрессивное раскрытие:** `get_skill({ id, file })` читает только файлы из манифеста (`references/*.md`), не загружая весь справочник и не закрывая skill gate.
- **Нативная синхронизация OpenCode:** по умолчанию минимальная — встроенные скиллы не копируются в `~/.config/opencode/skills/modesmith/`, а читаются по маршруту через MCP `get_skill`; флаг `--all` (`skills sync opencode --all`, `connect opencode` с `nativeSkills: "all"`, `install.mjs --all-skills`, `MODESMITH_NATIVE_SKILLS=all`) копирует проверенные встроенные и локальные скиллы по манифесту. `disconnect opencode` удаляет управляемый каталог.
- **Локальный store и обмен без сети:** `skills list/search/verify` работают офлайн; `skills export/import` переносят verified-скиллы файлом с проверкой манифеста и повторным сканированием как недоверенных. HTTP-синхронизация (`skills pull/push`, `/skills/bundle`, `/skills/import`) удалена в ADR 0001; обмен идёт через файл. Загрузки с GitHub по требованию и связанного карантина больше нет.

### Жизненный цикл задач, retention и откат (v0.17.0)

- **Отмена:** `task cancel --task <id> [--reason <text>]` (или `cancelTask`) закрывает активную задачу/ожидающую уточнения: статус `cancelled`, `routeId=null`, pending approvals отменяются, пишутся событие `cancelled` в истории и route-log; продолжение возвращает блокировку `task_cancelled`.
- **Миграции state:** `CURRENT_TASK_VERSION = 2`; `loadTask`/`listTasks` применяют `migrateTask` к старым файлам v1/без version (добавляют `writes`, approvals, skills, history/evidence), неизвестная будущая версия отклоняется `TASK_VERSION_UNSUPPORTED`.
- **Резервные копии и откат:** `write_file` перед записью сохраняет прежнее содержимое (или факт отсутствия файла) в `tasks/backups/<taskId>/<writeId>.bak` с SHA-256; CLI `rollback --task <id> [--write-id <id>] [--root <dir>]` возвращает старый файл либо удаляет созданный, проверяя путь, policy и целостность backup; событие `gateway_rollback` пишется в историю. `task prune` переносит старые задачи (по умолчанию старше 90 дней) вместе с backups в `archive/tasks/`.
- **Блокировки:** per-task lock (`withTaskLock`/`withFileLock`) защищает read-modify-write; при конкуренции возвращается `TASK_LOCKED`, для route-log — `AUDIT_LOCK_TIMEOUT` (`MODESMITH_LOCK_TIMEOUT_MS` переопределяет таймаут для тестов/эксплуатации).
- **Автоматический retention route-log:** при достижении `MODESMITH_ROUTE_LOG_MAX_BYTES` (по умолчанию 5 МБ) или `MODESMITH_ROUTE_LOG_MAX_ENTRIES` (5000) текущий `route-log.jsonl` и якорь переносятся в `archive/route-log-*.jsonl|head.json`; активный журнал начинается заново.

## Политика высокорисковых методов

- High-risk метод (`risk: "high"`) может быть `active` только с экспертной ревизией (`reviewedBy: "owner-review"` или `expert-review*`); `methods review --status active --note "..."` проставляет её. Для плановой ревизии: `methods review --due --note "..." [--dry-run]` (или несколько id) выбирает все просроченные методы; `--fail-on-due` в `methods due` можно использовать как CI-гейт.
- Без экспертной ревизии high-risk метод обязан быть `draft`: `validate` ругается на `active` без ревью, `methods due` возвращает `policyViolations` и exit 1 (`ok:false`) без `--fail-on-due`, а маршрут (`decision.methods[].status/warning` и `decision.warnings`) и `methods show`/`get_method` показывают предупреждение.
- Текущее состояние и правило ревизии — [catalog/methods/README.md](../catalog/methods/README.md).

## Универсальный онбординг и кросс-платформенный плагин (Claude Code, Codex, Cursor, любая ADE)

- `mcp-config [--client claude|cursor|codex|generic] [--root <dir>] [--library <dir>] [--project <id>] [--profile <file>]` — генератор конфига без записи: JSON для `.mcp.json` (Claude Code), `.cursor/mcp.json` (Cursor), managed-блок TOML `[mcp_servers.modesmith]` (Codex) или общий JSON-сниппет `mcpServers.modesmith` для любого MCP-клиента.
- `connect claude|cursor|codex [--root <dir>] [--library <dir>] [--project <id>] [--profile <file>] [--config <file>] [--dry-run]` — идемпотентно пишет проектный конфиг (бэкап, последние 10 копий) и скилл `modesmith-router` из `integrations/modesmith-router/SKILL.md` в `.claude/skills/modesmith-router/SKILL.md`, `.cursor/rules/modesmith-router.mdc` или `.codex/skills/modesmith-router/SKILL.md`. Чужие ключи сохраняются; для Codex ручная секция `[mcp_servers.modesmith]` вне managed-блока отклоняется `CLIENT_CONFIG_CONFLICT`.
- `connect generic --config <file> [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>] [--root <dir>] [--dry-run]` — тот же идемпотентный контракт для любой MCP-совместимой ADE: JSON (`mcpServers.modesmith` по умолчанию, `--top-key servers --type stdio` для VS Code-формата, `--top-key` валидируется) или managed TOML-блок; скилл по умолчанию `.modesmith/skills/modesmith-router/SKILL.md` или `--skill <file>`.
- `disconnect claude|cursor|codex|generic [--root <dir>] [--config <file>] [--format json|toml] [--top-key <key>] [--skill <file>] [--dry-run]` — удаляет только запись `modesmith` (и managed-блок/скилл) и пустые каталоги; чужие ключи и конфиг проекта остаются, а для generic чужой файл в `--skill` не удаляется (`skillKept: true`).
- `mcp-status --client claude|cursor|codex|generic [--root <dir>] [--library <dir>] [--config <file>] [--format json|toml] [--top-key <key>] [--skill <file>]` — проверяет конфиг, команду запуска, `AGENT_MODES_HOME` и установленный скилл; для `opencode` поведение прежнее (heartbeat/strict/skills).
- `integrations/universal-plugin/` — единый кросс-платформенный плагин (`plugin.json` + `install.mjs`): `install` (по умолчанию), `status`, `uninstall`; `--client auto` находит BB/OpenCode по env, Claude Code/Cursor/Codex по маркерам проекта и `.windsurf/mcp.json`/`.gemini/settings.json`/`.vscode/mcp.json`; `--client generic --config <file>` подключает любую другую ADE; `--dry-run`, бэкапы, `--no-bootstrap` и bootstrap runtime из закреплённого тега — см. [integrations/universal-plugin/README.md](../integrations/universal-plugin/README.md).
- `doctor [--root <dir>] [--project <id>] [--client <id>] [--library <dir>] [--config <file>]` — проверяет ОС/Node (22+), библиотеку, проект (пути/команды/policy), фазу, возможности ADE и всех клиентов; каждое предупреждение содержит команду исправления (`actions`). Для `--client generic` нужен `--config <file>`.
- Матрица поддержки ОС/ADE — [support-matrix.md](support-matrix.md); smoke-тест `MS-10` поднимает реальный stdio MCP-процесс по сгенерированному `.mcp.json` Claude Code, а `tests/universal-plugin.test.mjs` проверяет generic JSON/TOML, манифест, auto-детект, install/status/uninstall и негативные guard-проверки.

## Язык интерфейса и каталога (i18n)

- Язык UI: `--lang ru|en`, переменные `MODESMITH_LANG`/`AGENT_MODES_LANG`, предпочтение `language` (слоистые preferences) или `--lang auto` (по `LC_ALL`/`LANG`). По умолчанию — `ru`.
- При `--lang en` переводятся: справка CLI, сообщения об ошибках по коду (`UNKNOWN_COMMAND`, `BAD_ARGS`, `ROUTE_REQUIRED`, `POLICY_DENIED`, …), описания MCP-инструментов и их схем, детали `capabilities`/`vault`, предупреждения `doctor`/`mcp-status`/`setup` и `connect`. Коды ошибок и идентификаторы полей не зависят от языка.
- Каталог (названия/описания режимов, методов, скиллов, шаблоны уточнений) остаётся на русском. Если UI не совпадает с языком каталога, каждый CLI/MCP-ответ содержит блок `language: { ui: "en", catalog: "ru", mixed: true, note: "..." }`; для русского UI блок не добавляется (смешения нет).
- Ошибка `UNSUPPORTED_LANGUAGE` возвращается для неподдерживаемого `--lang` (доступно `ru`, `en`).
- `skills`/`methods`/`modes` тексты не переводятся: это каталог; README-переводы (ru/en/hi/zh) описывают фактическую локализацию (UI: ru/en, каталог: ru).

## Транспорт

MCP-транспорт — только stdio; сетевой/удалённый доступ делегируется ADE или внешнему прокси (ADR 0001).

```powershell
node src/cli.mjs mcp --root <проект> --tasks-dir <каталог задач> --skills-dir <каталог скиллов> --project <id>
```

Обмен — по одному JSON-RPC сообщению на строку (`initialize`, `tools/list`, `tools/call`, уведомления). В stdout идёт только протокол.

## Переменные окружения

- `AGENT_MODES_HOME` — корень библиотеки;
- `AGENT_MODES_PROJECT` — id проекта;
- `AGENT_MODES_TASKS_DIR` — каталог состояния;
- `AGENT_MODES_SKILLS_DIR` — каталог локального store скиллов;
- `MODESMITH_APPROVAL_SECRET` — пользовательский секрет для CLI `approve`/`reject` (не хранить в проекте);
- `MODESMITH_APPROVAL_FILE` — путь к approval-конфигу (по умолчанию `~/.modesmith/approval.json`);
- `MODESMITH_APPROVAL_SECRET_FILE` — путь к файлу авто-сгенерированного секрета (по умолчанию рядом с `approval.json`, например `approval.secret`);
- `MODESMITH_VAULT_FILE` — файл экспериментального vault;
- `MODESMITH_VAULT_PASSPHRASE` — мастер-фраза экспериментального vault.
