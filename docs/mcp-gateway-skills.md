# MCP, шлюз действий, песочница и Skill Hub

Слой `modesmith` можно использовать двумя способами:

- **CLI** — `node src/cli.mjs ...`;
- **MCP-сервер** — stdio (`mcp`) или HTTP JSON-RPC (`serve`). В этом режиме инструменты видны агенту, а шлюз требует Build-фазу и `routeId`.

## Привязка проекта

MCP-сервер привязывается к проекту один раз при создании контекста: `--project`, `AGENT_MODES_PROJECT` или автоматически по корню (маркер/git remote/имя). Если проект определить не удалось, MCP-инструменты возвращают `PROJECT_REQUIRED`.

Агент не может подменить проект аргументом `project` или `proposal.project`: при несовпадении возвращается `PROJECT_MISMATCH`. `write_file` и `exec_command` дополнительно проверяют, что задача принадлежит тому же проекту, к которому привязан корень. Это закрывает обход owner-gate через выбор проекта с менее строгой политикой.

## Фазы Plan и Build и проверка возможностей среды

Перед включением проверьте, что уже даёт среда (BB, OpenCode, песочница, vault):

```powershell
node src/cli.mjs capabilities --root <project>
```

Матрица показывает для каждой возможности `owner` (`bb`/`opencode`/`modesmith`) и `mode` (`native` / `adapter` / `fallback` / `unavailable`). Если фазой управляет внешняя среда, `phase show` возвращает `external: true`, а `phase set` отклоняется с `PHASE_MANAGED_EXTERNALLY`: Plan/Build переключаются средствами среды. Встроенный `.agent/modes/phase.json` (по умолчанию `plan`) — только fallback там, где среда не даёт Plan/Build; MCP-инструмента смены фазы нет, запись в `.agent/modes/**` запрещена политикой. Внешнюю фазу можно сообщить явно через `AGENT_MODES_PHASE=plan|build`; при неизвестной внешней фазе ModeSmith по умолчанию работает fail-closed и блокирует изменяющие инструменты. Если Plan/Build обеспечивает сама среда, включите опцию `"phase": { "unknownExternal": "allow" }` в `.agent/modes/policy.json` — тогда неизвестная внешняя фаза делегируется среде; явный `plan` блокируется всегда.

| Инструмент | Plan | Build |
|---|---|---|
| `plan_task`, `get_task`, `list_tasks`, `get_phase`, `get_capabilities`, `get_audit_status`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `search_skills`, `list_skills`, `get_skill` | да | да |
| `route_task`, `advance_task`, `request_approval`, `transition_task` | нет (`BUILD_PHASE_REQUIRED`) | да, с `routeId` |
| `write_file`, `exec_command`, `acquire_skill`, `ensure_skill` с `source` | нет (`BUILD_PHASE_REQUIRED`) | да, с `routeId`, правами и policy |

`ensure_skill` без `source` доступен в Plan: он только ищет локально и возвращает `skill_gap`, если скилл не найден.

`plan_task` — read-only: не пишет на диск, не создаёт задачу и не выдаёт `routeId`. `route_task` сохраняет задачу и возвращает `routeId`; `routeId` меняется при переходе в другой режим и обнуляется при уточнении/блокировке.

## MCP-инструменты

- `get_phase` — текущая фаза, её владелец (внешняя среда или локальный fallback);
- `get_capabilities` — read-only матрица возможностей среды (`native` / `adapter` / `fallback` / `unavailable`);
- `get_audit_status` — read-only сводка задач и целостность hash-chain `route-log`;
- `list_dir`, `read_file`, `search_files` — read-only доступ к проекту с учётом политики чтения, containment и лимитов;
- `plan_task` — read-only планирование; `decision.methods` содержит компактный индекс методов (полный текст — через `get_method(id)`), `decision.skills` — короткие описания;
- `route_task` — начать/продолжить маршрут в Build, получить `routeId`;
- `get_task`, `list_tasks` — чтение состояния;
- `advance_task` — сдать этап с evidence (проверяются `evidencePolicy` и проектные гаранты);
- `request_approval` — создать pending-запрос на подтверждение пользователя (сам ничего не разрешает; grant появляется только после `modesmith approve --task <id> --request <req-id> ...` от пользователя в CLI/UI);
- `transition_task` — переход между режимами (с grant при `requiresApproval`);
- `write_file` — запись файла только через шлюз;
- `exec_command` — запуск именованной команды из `project.commands[commandId]`;
- `search_skills` — поиск по локальному Skill Hub и bundled-скиллам;
- `list_skills` — read-only список установленных и встроенных скиллов (`bundled`);
- `get_skill` — read-only чтение `SKILL.md` по id (включая bundled, без доступа к каталогу библиотеки); с необязательным `file` читает файл из манифеста скилла (`references/*.md`) без закрытия skill gate;
- `list_methods`, `search_methods`, `get_method`, `methods_due` — read-only доступ к библиотеке методов и ревизиям; `get_method(id)` возвращает полный текст с шагами, антипаттернами, критериями и авторитетами;
- `ensure_skill` — найти локально или (при наличии `source` и активного `routeId` в Build) скачать и проверить с GitHub;
- `acquire_skill` — скачать конкретный скилл с GitHub (нужен активный `routeId` в Build).

## Политика проекта

Встроенная политика дополняется файлом `.agent/modes/policy.json`:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "allowUnsandboxed": false,
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": []
  },
  "sandbox": { "backend": "auto", "image": "node:20-bookworm-slim", "network": "none", "workspaceWritable": false },
  "secrets": { "allow": ["*"] }
}
```

- Политика проверяет чтение и запись по путям, команды `exec`, имена секретов и параметры sandbox.
- Слои политики (низший → высший приоритет): `default → server (MODESMITH_POLICY_SERVER) → user (~/.modesmith/policy.json или MODESMITH_POLICY_USER) → project (.agent/modes/policy.json) → environment (MODESMITH_POLICY_ENV) → session (MODESMITH_POLICY_SESSION)`. Запреты (`deny`) объединяются из всех слоёв и не снимаются верхним слоем; `allow` должен пройти все слои, где он задан; `sandbox.network=none`, `sandbox.workspaceWritable=false` и `exec.allowUnsandboxed=false` в любом слое не ослабляются.
- `list_dir` и `search_files` фильтруют файлы, чтение которых запрещено; `read_file` возвращает `POLICY_DENIED`.
- По умолчанию запрещено читать `.env`, ключи и `.ssh`, писать в `.git/**` и `.agent/modes/**`.

## Hash-chain аудит

`route-log.jsonl` пишется с цепочкой `prevHash`/`hash` (SHA-256 по каноническому JSON) под lock-файлом `route-log.lock`; внешний якорь `route-log.head` хранит последние `count`/`hash`. `node src/cli.mjs audit verify [--tasks-dir <dir>]` проверяет целостность, усечение хвоста, пустой журнал (`EMPTY_ROUTE_LOG`) и legacy-журналы (`LEGACY_ROUTE_LOG`); при следующей записи старый журнал без hash автоматически мигрирует в цепочку, а `verify` возвращает exit 1 при подмене или разрыве. `node src/cli.mjs audit report [--tasks-dir <dir>]` даёт сводку по задачам (`byStatus`, `byMode`, `byProject`) вместе со статусом аудита.

## Шлюз записи

`write_file`:

1. требует Build-фазу (`BUILD_PHASE_REQUIRED`);
2. требует `routeId` активной задачи (`ROUTE_REQUIRED` / `ROUTE_INVALID` / `ROUTE_INACTIVE`);
3. проверяет, что режим разрешает `write` (`PERMISSION_DENIED`, например у `security-review`);
4. проверяет путь: только относительный, внутри корня проекта, без выхода через `..` и символические ссылки;
5. проверяет policy allow/deny по каноническому пути (`POLICY_DENIED`);
6. если проект требует подтверждения на запись (`ownerGate` или `write` в `requiresApprovalFor`), требует запись `approve` с `action: "write"` и покрывающим путь `scope` (`"*"`, `"src/"` или точный путь) — иначе `APPROVAL_REQUIRED`;
7. пишет файл и добавляет событие `gateway_write` в историю задачи (с `grantId`, если он есть, размером и SHA-256 содержимого).

Этапы `verify`/`release`/`check` принимают `test_result`/`check`/`build_result`/`verify_result` только как машинное evidence из успешного `gateway_exec` текущего `routeId` с подходящим `commandId` (`test`, `check|validate`, `build`, `verify|test|check`) после входа в этап; любое клиентское значение (текст или объект) отклоняется с `GATEWAY_EVIDENCE_REQUIRED`. `exec_command` пишет в историю `gateway_exec` с `exitCode`, `timedOut`, `sha256` вывода, превью вывода и `grantId`; это evidence нельзя подделать текстом.

## `exec_command` и песочница

`exec_command` запускает **только именованную команду из `project.commands[commandId]`** — произвольную shell-строку агент передать не может.

Требования:

- Build-фаза и активный `routeId`;
- право `local-exec` у режима;
- policy allow для команды;
- в проектах с owner gate или approval на `local-exec`/`test`/`build` — запись `approve` с `action: "local-exec"` и `scope: "<commandId>"` или `"*"`.

Песочница:

- `detectSandboxBackend` проверяет `docker`/`podman` (`info --format`).
- Контейнерный запуск формирует `--rm --read-only --cap-drop ALL --security-opt no-new-privileges`, tmpfs `/tmp`, монтирует только корень проекта в `/workspace` в режиме `:ro` по умолчанию (`:rw` только при `sandbox.workspaceWritable: true`), сеть `--network none` (или `bridge` по политике), секреты передаются по именам через `-e NAME` (значения не попадают в argv).
- Если контейнерный backend недоступен, возвращается `SANDBOX_UNAVAILABLE`, пока в политике явно не включено `exec.allowUnsandboxed: true`. Host-режим помечается `isolation: "none"` и `sandbox: "host"` и получает только минимальный набор переменных окружения.
- Возвращаются `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated`, `sandbox`, `isolation`; событие `gateway_exec` пишется в историю задачи (имена секретов, но не значения).
- Реальный запуск контейнера в текущем окружении не проверялся; тестами покрыты детект, сборка аргументов и host-runner с редактированием секретов.

## Секреты

- Vault по умолчанию: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), шифрование AES-256-GCM, ключ через scrypt из `MODESMITH_VAULT_PASSPHRASE` или `MODESMITH_VAULT_PASSPHRASE_FILE` (минимум 8 символов).
- CLI: `secrets init`, `secrets set NAME` (значение читается из stdin и не печатается), `secrets list` (только имена), `secrets remove NAME`.
- MCP-инструмента чтения значения секрета нет: агент оперирует только именами; значения инжектируются в окружение процесса `exec_command` и заменяются на `***` в stdout/stderr.
- Ограничение: ОС-keychain адаптера и защищённой карточки ввода пока нет; мастер-фраза передаётся через окружение процесса MCP.

## Skill Hub

Локальный store: `AGENT_MODES_SKILLS_DIR` или `~/.modesmith/skills`. Активные проверенные скиллы лежат в `<store>/<id>/`, карантин — в `<store>/.quarantine/<id>/`.

### Как искать и добирать

```powershell
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode --dry-run [--all]
node src/cli.mjs skills search --query "pdf text extraction"
node src/cli.mjs skills ensure --query "pdf text extraction" --target "pdf text extraction" --repo owner/repo --path skills/pdf --ref <commit-sha>
node src/cli.mjs skills acquire --repo owner/repo --path skills/pdf --ref <commit-sha> --target "pdf text extraction"
```

В MCP: `search_skills`, `ensure_skill`, `acquire_skill`. `ensure_skill` сначала ищет локально; если скилла нет и передан `source`, требует Build-фазу и активный `routeId` и запускает загрузку.
В `skillGap` маршрут возвращает `methodSuggestions` — до 3 релевантных методов из 18 доменов (method-first fallback), а затем протокол поиска скилла на GitHub.

### Что происходит при загрузке с GitHub

1. `GET /repos/{repo}/commits/{ref}` — ref фиксируется до конкретного 40-символьного commit SHA.
2. `GET /repos/{repo}/git/trees/{sha}?recursive=1` — берутся только `blob` внутри указанного пути; символические ссылки и submodule запрещены; усечённое дерево (`truncated: true`) отклоняется с `SKILL_FETCH_FAILED`, чтобы не принять неполный скилл за целый.
3. Файлы скачиваются через `raw.githubusercontent.com` в карантин. Лимиты: для доверенных репозиториев (`anthropics/skills`, `obra/superpowers`, `mattpocock/skills`, `github/awesome-copilot`, `wshobson/agents`, `openai/skills`, `microsoft/skills`, `vercel-labs/skills`) — до 300 файлов, 2 МБ на файл, 16 МБ суммарно; для остальных — до 40 файлов, 200 КБ на файл, 1.5 МБ суммарно.
4. `SKILL.md` обязателен; из frontmatter извлекаются `name` и `description`.
5. **Сканирование безопасности:** статические правила ищут pipe-to-shell, encoded PowerShell, prompt injection, доступ к ключам/`.env`, разрушительные команды, динамическое исполнение, установку пакетов, base64-декодирование, destructive git, бинарные файлы. Для доверенных репозиториев разрешены инертные бинарные ассеты (`.pdf`, шрифты, изображения); архивы и исполняемые файлы отклоняются по расширению (находка `archive-or-executable`) независимо от содержимого.
6. **Лицензия:** определяется по файлам `LICENSE`/`COPYING` в скилле и в корне репозитория, но не блокирует установку. Автоматически допустимы `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`; неизвестная лицензия сохраняется как `NOASSERTION` с `licenseStatus: "unverified"` и предупреждением `license_not_allowed_or_unknown`.
7. **Целевое соответствие:** лексическое сопоставление `target` с `SKILL.md` (стемминг по префиксу, порог 0.34). Это базовая проверка, а не доказательство смысла.
8. **Решение:**
   - `verified` — высокий риск не найден, цель совпадает → при `autoInstall` копируется в активный store; для доверенных репозиториев medium-находки сканера записываются в `warnings` (`security_medium_accepted_trusted`) и не блокируют установку;
   - `needs_approval` — medium-находки в незнакомом репозитории → остаётся в карантине, не ищется локально;
   - `rejected` — high-риск или несовпадение цели → не активируется.

Содержимое скилла при загрузке **не исполняется**. Переменная `GITHUB_TOKEN` используется для API-запросов и не логируется.

### Без сервера и без сети

- Без центрального сервера: локальный store + stdio MCP/CLI; поиск и установка работают без внешнего сервиса.
- Маршрут возвращает `skillGap` при `no_supported_route` или явном `capability`/`skillQuery` без локального verified-скилла: в ответе есть `capability`, `reason`, `message` и `protocol` (поиск кандидатов агентом на GitHub, pinned `ref`, проверка, повторный расчёт маршрута).
- `skills verify` проверяет установленные скиллы по манифесту `record.files` (размер и SHA-256), сообщает `FILE_MODIFIED`/`FILE_MISSING`/`UNEXPECTED_FILE`.
- `skills export --file <bundle.json>` / `skills import --file <bundle.json>` переносят verified-скиллы офлайн/через сервер; при импорте проверяются id, статус verified, пути и манифест (подмена → `MANIFEST_MISMATCH`, существующий id → `ALREADY_INSTALLED`, дубль id в bundle → `DUPLICATE_ID`; отклонённые не устанавливаются), а файлы повторно сканируются как недоверенные (`allowBinaryAssets: false`, `record.source` из bundle не считается доверием): high-risk и архивы/бинарники → `SECURITY_HIGH`, medium → `SECURITY_MEDIUM`; действуют лимиты импорта 300 файлов / 2 МБ на файл / 16 МБ суммарно (`SKILL_TOO_LARGE`).
- **Встроенные (bundled) скиллы:** `catalog/skills/<id>/` с `SKILL.md` и `record.json` видны `listLocalSkills`/`searchLocalSkills`/`ensure_skill` офлайн из любого проекта, помечаются `bundled: true`, read-only и не экспортируются в пользовательский store; локальная запись с тем же `id` не подменяет встроенный скилл. Всего 107 встроенных скиллов: 46 собственных (27 internal и 19 MIT-маркетинговых) и 61 внешний, подтянутых через Skill Hub с GitHub по закреплённым commit SHA (Anthropic, obra/superpowers, Matt Pocock, github/awesome-copilot, wshobson/agents; лицензии MIT, Apache-2.0 и NOASSERTION для `doc-coauthoring`); атрибуция и лицензии — в `catalog/skills/README.md`. Примеры: `public-repo-workflow` — мультиплатформенный публичный цикл репозитория (GitHub, GitLab, Gitea/Forgejo/Codeberg, Bitbucket, Azure DevOps и иные git-хостинги через эквиваленты/API): аудит → настройка → issue → ветка → атомарные Conventional Commits с `Co-Authored-By` → PR/MR с зелёным CI → merge → релиз, weekly-отчёт и жёсткие запреты; `skill-authoring` — создание и изменение собственных скиллов ModeSmith по v2-стандарту (ядро, `references/`, `record.json`, привязка к режимам, проверки) с шаблоном `references/skill-template.md`; `technical-documentation` — работа с README и технической документацией (аудитория, структура «что это / как работать», вынос справочника в `docs/`, синхронизация 4 языков, проверка команд и ссылок); `internal-comms`, `writing-plans`, `research`, `code-review`, `systematic-debugging` и другие закрывают универсальные и инженерные процедуры.
- **Привязка скиллов к режимам:** `mode.json` может содержать `skillRefs` (обязательные скиллы, например `public-repo-workflow` у `feature-delivery`) и `optionalSkillRefs` (дополнительные скиллы, которые попадают в `skills` с `optional: true`, но не входят в `requiredSkills` gate); `skillRefs` обязателен и должен быть непустым; `plan`/`route`/`advance`/`transition` возвращают `skills` текущего режима с путём к `catalog/skills/<id>/SKILL.md`; `validate` проверяет, что `skillRefs`/`optionalSkillRefs` ссылаются на существующие bundled-скиллы и что каждый bundled-скилл привязан хотя бы к одному режиму.
- **Нативная синхронизация:** по умолчанию минимальная — `connect opencode`, `install.mjs` и `skills sync opencode [--root <dir>] [--opencode-skills-dir <dir>] [--dry-run]` не копируют встроенные скиллы в `~/.config/opencode/skills/modesmith/` (скиллы загружаются по маршруту через MCP `get_skill`, чтобы не раздувать контекст), а устаревшие каталоги управляемого `modesmith/` удаляются. Флаг `--all` (или `--all-skills` в установщике, `nativeSkills: "all"` в `connectOpencode`, `MODESMITH_NATIVE_SKILLS=all`) включает полную нативную синхронизацию проверенных bundled + локальных скиллов по манифесту (SKILL.md, `references/`, лицензии и вспомогательные файлы); повторная синхронизация идемпотентна, stale-скиллы удаляются, чужие каталоги не трогаются. `disconnect opencode` удаляет управляемый каталог; `mcp-status`/`doctor` при `MODESMITH_NATIVE_SKILLS=all` показывают `skills.missing` и предупреждают о рассинхроне.
- **Fail-closed загрузка скиллов:** `route_task` сохраняет `requiredSkills` из `decision.skills`; `get_skill({ id, routeId })` проверяет целостность и фиксирует `loadedSkills` (событие `skill_loaded` в истории); `write_file`/`exec_command` возвращают `SKILL_NOT_LOADED`, пока загружены не все required-скиллы. `get_skill` без `routeId` остаётся read-only для осмотра, `transition_task` сбрасывает загрузку для нового режима.
- HTTP-синхронизация: `GET /skills/bundle` и `POST /skills/import` на `serve` (с тем же bearer-токеном `AGENT_MODES_MCP_TOKEN`), CLI `skills pull --url .../skills/bundle` и `skills push --url .../skills/import` (токен из `--token` или env). Повторная синхронизация идемпотентна: уже установленные скиллы попадают в `alreadyInstalled` и не дают exit 1; реальные ошибки (например `MANIFEST_MISMATCH`) — в `errors`.
- `skills list`, `skills search`, `skills verify` работают без сети и сервера.
- Без сети: уже установленные и закэшированные скиллы доступны; новый скилл с GitHub скачать нельзя. `ensure_skill` вернёт `skill_gap` или ошибку загрузки.
- С сервером: HTTP MCP может работать как общий сервис с общим `--tasks-dir`/`--skills-dir`; аутентификация — bearer-токен.

## Транспорты

### stdio

```powershell
node src/cli.mjs mcp --root <проект> --tasks-dir <каталог задач> --skills-dir <каталог скиллов> --project <id>
```

Обмен — по одному JSON-RPC сообщению на строку (`initialize`, `tools/list`, `tools/call`, уведомления). В stdout идёт только протокол.

### HTTP JSON-RPC

```powershell
node src/cli.mjs serve --host 127.0.0.1 --port 3737 --root <проект> --project <id>
```

- `GET /health` — проверка доступности;
- `POST /mcp` — JSON-RPC запросы;
- если задан `AGENT_MODES_MCP_TOKEN`, требуется `Authorization: Bearer <token>`;
- bind на не-loopback адрес без токена запрещён;
- это минимальный HTTP JSON-RPC транспорт, а не полная реализация Streamable HTTP/SSE.

## Переменные окружения

- `AGENT_MODES_HOME` — корень библиотеки;
- `AGENT_MODES_PROJECT` — id проекта;
- `AGENT_MODES_TASKS_DIR` — каталог состояния;
- `AGENT_MODES_SKILLS_DIR` — каталог Skill Hub;
- `AGENT_MODES_MCP_TOKEN` — bearer-токен для HTTP MCP;
- `GITHUB_TOKEN` — опциональный токен GitHub API;
- `MODESMITH_VAULT_FILE` — файл зашифрованного vault;
- `MODESMITH_VAULT_PASSPHRASE` — мастер-фраза vault;
- `MODESMITH_SANDBOX_BACKEND` — `auto|docker|podman|none`.
