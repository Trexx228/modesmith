# Интеграция в рабочие проекты

ModeSmith не хранит профили реальных проектов в публичном репозитории. В библиотеке лежат только синтетические демо-профили (`catalog/projects/demo-*.json`) для примеров и тестов. Реальный проект описывает себя локально в `.agent/modes/profile.json` и при необходимости добавляет маркер `.agent/modes/project.json`.

## 1. Закрепите библиотеку в постоянном месте

Скопируйте или установите ModeSmith в постоянный каталог и задайте переменную окружения:

```powershell
$env:AGENT_MODES_HOME = '<постоянный путь к modesmith>'
```

В профиле PowerShell или конфигурации среды, откуда запускаются агенты. Без переменной CLI использует каталог, из которого запущен `src/cli.mjs`.

## 2. Опишите проект локально

В корне проекта создайте `.agent/modes/profile.json` по схеме демо-профиля (`catalog/projects/demo-web.json`):

- `id` — уникальный идентификатор проекта;
- `title`, `summary`;
- `directoryNames`, `gitRemoteNames` — для автоопределения;
- `areas` — области, пути и пакеты качества;
- `qualityPacks`;
- `approvalPolicy` — когда требуется подтверждение владельца;
- `guards` — обязательные входы и дополнительное evidence;
- `glossary`, `commands`, `criticalScenarios`, `constraints`, `requiredRules`.

Профиль можно коммитить в проект, если команда согласна с его содержимым, или держать локально в пользовательском каталоге и ссылаться на него. В публичный репозиторий ModeSmith он не попадает. При внешнем `AGENT_MODES_PROFILE` проверка принадлежности корню по умолчанию включена (`AGENT_MODES_PROFILE_SCOPE=strict`); осознанно применять профиль вне совпадения имени/remote/package.json можно через `AGENT_MODES_PROFILE_SCOPE=off`.

Чтобы проект и worktree определялись без ручного `--project`, добавьте маркер (с разрешения владельца):

```powershell
node <MODES_HOME>\src\cli.mjs init-project --project <project-id> --root <путь к репозиторию> --dry-run
node <MODES_HOME>\src\cli.mjs init-project --project <project-id> --root <путь к репозиторию>
```

Маркер `.agent/modes/project.json` ссылается на `id` из локального профиля. Если маркера нет, определение идёт по git remote `origin` и имени каталога.

## 3. Добавьте короткий блок в `AGENTS.md` проекта

```markdown
## Агентские режимы (ModeSmith)

Перед рабочей задачей прочитай `<MODES_HOME>/ROUTER.md` и действуй по нему.
Карточку слотов заполняй по `<MODES_HOME>/catalog/routing/classifier-guide.md`.
Режим определяй через `node "<MODES_HOME>\src\cli.mjs" route ...`, состояние веди
в `.agent/modes/tasks`, разрешения фиксируй через `approve`, evidence сдавай через `advance`.
Для поиска методов используй `methods search/show`, для нехватки способности — Skill Hub.
Этот протокол не отменяет правила ниже, существующий `.agent/router.mjs` и owner gate.
При расхождении приоритет у правил проекта.
```

## 4. MCP и строгий режим

Если ADE поддерживает MCP, вместо CLI-блока подключите `node <MODES_HOME>\src\cli.mjs mcp --root <проект> --project <id>` как stdio MCP-сервер или `serve` как HTTP JSON-RPC.

- Сначала выполните `capabilities --root <проект>`: если среда (BB/OpenCode) уже даёт Plan/Build, approvals или песочницу, ModeSmith использует их (`native`/`adapter`) и не требует собственного переключения фазы. Встроенный `.agent/modes/phase.json` — только fallback; при внешней фазе `phase set` возвращает `PHASE_MANAGED_EXTERNALLY`.
- В Plan доступны только read-only инструменты: `plan_task`, `get_task`, `list_tasks`, `get_phase`, `get_capabilities`, `get_audit_status`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `search_skills`, `list_skills`, `get_skill`; `ensure_skill` без `source` работает как локальный поиск.
- В Build изменяющие действия идут через `route_task` → `routeId` → `write_file` / `exec_command` / `advance_task` / `acquire_skill`.
- `exec_command` запускает только именованные команды из `project.commands`; для docker/podman используется контейнер, иначе нужен явный `exec.allowUnsandboxed` в `.agent/modes/policy.json`.
- Секреты хранятся в vault (`secrets init/set`, `MODESMITH_VAULT_PASSPHRASE`) и передаются в `exec_command` только по именам.
- В строгом режиме нативные write/shell-инструменты ADE отключаются или также проходят через шлюз, иначе гарантия «нельзя забыть» не действует.
- Для owner-gate проектов перед `write_file` нужен pending-запрос `request_approval` с `action: "write"` и `scope` пути, подтверждённый пользователем (`approve --task <id> --request <req-id> --action write --scope ...`), перед `exec_command` — с `action: "local-exec"` и `scope` команды. MCP-инструмента `approve_task` нет: агент не может сам выписать себе разрешение.
- MCP-сервер не появляется в списке плагинов/приложений BB: он подключается на уровне OpenCode (канонический V2-ключ `mcp.servers.modesmith`; legacy `mcp.modesmith` тоже читается) и виден агенту как инструменты `modesmith` (`get_capabilities`, `plan_task`, `route_task`, ...). Проверить подхват можно живым вызовом `get_capabilities` в сессии или `node src/cli.mjs capabilities --root <проект>`; после изменения кода MCP-сервер нужно перезапустить (перезапуск клиента/треда), потому что уже запущенный процесс держит старую версию модулей.
- `node src/cli.mjs mcp-status --root <проект>` показывает `strict.rulesPresent`, `strict.schemaVerified: true` и `strict.verifiedOn: "OpenCode 2.3.0"`: набор actions (`shell`, `edit`, `webfetch`, `websearch`, `browser`, `subagent`) проверен на OpenCode 2.3.0. `node src/cli.mjs connect opencode --strict ...` идемпотентно добавляет deny-правила (с бэкапом конфига, без дублей). Живая проверка 2026-12-22 на OpenCode 2.3.0 в изолированном XDG-конфиге (контрольный и strict-запуски `opencode --standalone run --format json --agent build`): в контрольном запуске был `tool_use:shell:completed` и вывод `strict-live-ok`; в strict-запуске события `tool_use` не было, модель сообщила, что shell-инструмент недоступен в сессии. Для другой версии/треда всё равно проверьте, что нативные инструменты недоступны.

Подробности — [docs/mcp-gateway-skills.md](mcp-gateway-skills.md).

## 5. Правила безопасного включения

1. Сначала подключите один проект и один режим в режиме наблюдения: агент строит маршрут, но выполняет работу по старому процессу и сравнивает решения.
2. Соберите 20–50 реальных фраз, разметьте эталонные решения и карточки слотов, добавьте в `eval/cases.json` (для реального проекта — в отдельный локальный eval-набор). Прогоните `npm run eval` и `npm run eval:classifier -- --predictions <файл>`; `unsafeAutoProceed` должен быть 0.
3. Только после этого сделайте `advance` обязательным элементом закрытия задачи.
4. При изменении профиля проекта обновляйте `.agent/modes/profile.json`, запускайте `node src/cli.mjs validate` и `node <MODES_HOME>\src\cli.mjs doctor --project <id> --root <путь>`.
5. Не копируйте проектные правила в `MODE.md` и не добавляйте реальные профили в публичный репозиторий ModeSmith.
