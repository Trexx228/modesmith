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
Для поиска методов используй `methods search/show`; нужные скиллы подбираются по маршруту из встроенного каталога.
Этот протокол не отменяет правила ниже, существующий `.agent/router.mjs` и owner gate.
При расхождении приоритет у правил проекта.
```

## 4. MCP и строгий режим

Универсальный кросс-платформенный плагин для любой MCP-совместимой ADE —
`integrations/universal-plugin/`: `node integrations/universal-plugin/install.mjs [--client auto|bb|opencode|claude|cursor|codex|generic] [--config <file>] [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>] [--root <проект>] [--library <modesmith>] [--dry-run]` плюс `status`/`uninstall`. Подробности и матрица адаптеров —
[integrations/universal-plugin/README.md](../integrations/universal-plugin/README.md).

Если ADE поддерживает MCP, вместо CLI-блока подключите `node <MODES_HOME>\src\cli.mjs mcp --root <проект> --project <id>` как stdio MCP-сервер. Сетевой транспорт — ответственность ADE/прокси (HTTP MCP удалён, ADR 0001).

- Сначала выполните `capabilities --root <проект>`: если среда (BB/OpenCode) уже даёт Plan/Build или approvals, ModeSmith использует их (`native`/`adapter`) и не требует собственного переключения фазы. Встроенный `.agent/modes/phase.json` — только fallback; при внешней фазе `phase set` возвращает `PHASE_MANAGED_EXTERNALLY`.
- В Plan доступны только read-only инструменты: `plan_task`, `get_task`, `list_tasks`, `get_phase`, `get_capabilities`, `get_audit_status`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `search_skills`, `list_skills`, `get_skill`.
- В Build изменяющие действия идут через `route_task` → `routeId` → `write_file` / `exec_command` / `advance_task`.
- `exec_command` запускает только именованные команды из `project.commands` на хосте; изоляция исполнения — ответственность ADE.
- Экспериментальный локальный vault (`secrets init/set`, `MODESMITH_VAULT_PASSPHRASE`, ADR 0001) — только fallback; секреты передаются в `exec_command` по именам, редактируются в выводе; предпочтительны секреты ADE/окружения.
- В строгом режиме нативные write/shell-инструменты ADE отключаются или также проходят через шлюз, иначе гарантия «нельзя забыть» не действует.
- Для owner-gate проектов перед `write_file` нужен pending-запрос `request_approval` с `action: "write"` и `scope` пути, подтверждённый пользователем (`approve --task <id> --request <req-id> --action write --scope ...`), перед `exec_command` — с `action: "local-exec"` и `scope` команды. MCP-инструмента `approve_task` нет: агент не может сам выписать себе разрешение.
- MCP-сервер не появляется в списке плагинов/приложений BB: он подключается на уровне OpenCode (канонический V2-ключ `mcp.servers.modesmith`; legacy `mcp.modesmith` тоже читается) и виден агенту как инструменты `modesmith` (`get_capabilities`, `plan_task`, `route_task`, ...). Проверить подхват можно живым вызовом `get_capabilities` в сессии или `node src/cli.mjs capabilities --root <проект>`; после изменения кода MCP-сервер нужно перезапустить (перезапуск клиента/треда), потому что уже запущенный процесс держит старую версию модулей.
- `node src/cli.mjs opencode-state --root <root> --config <opencode.json>` возвращает стабильное состояние для GUI-плагина (`schemaVersion: 1`, `configured`, `strict`, `preferStrict`, `configValid`, `health`, `warnings`), не записывая конфиг: плагин не разбирает `opencode.json` сам.
- `node src/cli.mjs mcp-status --root <библиотека>` показывает `strict.rulesPresent`, `strict.schemaVerified: true` и `strict.verifiedOn: "OpenCode 2.6.7"`: набор actions (`shell`, `edit`, `webfetch`, `websearch`, `browser`, `subagent`, `read`, `glob`, `grep`, `external_directory`) проверен через `opencode debug agents` на OpenCode 2.6.7. `node src/cli.mjs connect opencode` по умолчанию strict и идемпотентно добавляет deny-правила (с бэкапом конфига, без дублей), а также `AGENT_MODES_PHASE=build` и `OPENCODE=1` в окружение MCP: OpenCode 2.6.x может не передавать `OPENCODE_SESSION_ID` MCP-процессу, поэтому явный `AGENT_MODES_PHASE` учитывается даже без detection, а `OPENCODE=1` фиксирует владельца. `execute` (Code Mode) не является отдельным permission action и остаётся транспортом для MCP-инструментов; вложенные read/grep/glob/shell блокируются deny-правилами. `--no-strict` отключает deny-правила (не рекомендуется: нативные инструменты обойдут шлюз); `read`/`glob`/`grep` запрещены в strict, чтобы файлы и поиск шли только через MCP (включая `.env`). Живая проверка 2026-12-22 на OpenCode 2.3.0 в изолированном XDG-конфиге (контрольный и strict-запуски `opencode run --format json --agent build`): в контрольном запуске был `tool_use:shell:completed` и вывод `strict-live-ok`; в strict-запуске события `tool_use` не было, модель сообщила, что shell-инструмент недоступен в сессии. Для другой версии/треда всё равно проверьте, что нативные инструменты недоступны.

### Универсальный онбординг: Claude Code, Codex, Cursor и другие MCP-клиенты

ModeSmith — обычный stdio MCP-сервер, поэтому подключается к любому MCP-совместимому ADE:

```powershell
node <MODES_HOME>\src\cli.mjs mcp-config --client claude --root <проект> --library <MODES_HOME>
node <MODES_HOME>\src\cli.mjs connect claude --root <проект> --library <MODES_HOME>
node <MODES_HOME>\src\cli.mjs connect cursor --root <проект> --library <MODES_HOME>
node <MODES_HOME>\src\cli.mjs connect codex  --root <проект> --library <MODES_HOME>
node <MODES_HOME>\src\cli.mjs connect generic --config <файл> [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>]
node <MODES_HOME>\src\cli.mjs doctor --root <проект> --library <MODES_HOME> --client claude
node <MODES_HOME>\integrations\universal-plugin\install.mjs --client auto --root <проект> --library <MODES_HOME>
```

- Claude Code поддерживает нативный plugin marketplace: `claude plugin marketplace add Trexx228/modesmith` и `claude plugin install modesmith@modesmith` (манифесты `.claude-plugin/marketplace.json` и `.claude-plugin/plugin.json`, stdio MCP-сервер и скилл `modesmith-router`).
- `connect <claude|cursor|codex>` пишет проектный конфиг (`.mcp.json`, `.cursor/mcp.json` или managed-блок в `.codex/config.toml`) и скилл `modesmith-router` (`.claude/skills/...`, `.cursor/rules/modesmith-router.mdc`, `.codex/skills/...`), делает бэкап и не теряет чужие ключи; `--dry-run` только показывает результат.
- `connect generic --config <файл>` подключает любую другую MCP-совместимую ADE: JSON с верхним ключом `--top-key` (по умолчанию `mcpServers`, для VS Code `servers` + `--type stdio`) или managed TOML-блок; скилл по умолчанию `.modesmith/skills/modesmith-router/SKILL.md` или `--skill <файл>`. `disconnect generic` удаляет только запись `modesmith` и свой скилл (чужой файл в `--skill` не трогает).
- `integrations/universal-plugin/install.mjs` — единый кросс-платформенный плагин: `install`/`status`/`uninstall`, `--client auto` (BB/OpenCode по env, Claude/Cursor/Codex по маркерам проекта, а также `.windsurf/mcp.json`, `.gemini/settings.json`, `.vscode/mcp.json`), `--dry-run`, идемпотентность, бэкапы, bootstrap runtime из закреплённого commit-пина (`bb-plugin/v1.3.0` — релизная метка) при отсутствии библиотеки (`--no-bootstrap` отключает).
- `mcp-config --client <claude|cursor|codex|generic>` печатает готовый конфиг без записи на диск; `--client generic` даёт JSON-сниппет для любого другого MCP-клиента.
- `disconnect <client>` удаляет только запись `modesmith` и установленный скилл (для `generic` — ещё и только свой файл скилла).
- `doctor [--client <id>]` проверяет ОС/Node, библиотеку, проект, фазу, возможности среды и каждого MCP-клиента; предупреждения содержат точную команду исправления (например, «Скилл modesmith-router не установлен» или «В .mcp.json нет mcpServers.modesmith»). Для `--client generic` нужен `--config <file>`.
- Матрица поддержки ОС/ADE и ограничения — в [support-matrix.md](support-matrix.md). Живой end-to-end smoke в тестах проходит для сгенерированного `.mcp.json` Claude Code: реальный процесс `mcp` отвечает на `initialize`, `tools/list` и `get_capabilities`; универсальный плагин и generic-адаптер проверяются `tests/universal-plugin.test.mjs`.

Подробности — [docs/mcp-gateway-skills.md](mcp-gateway-skills.md).

## 5. Правила безопасного включения

1. Сначала подключите один проект и один режим в режиме наблюдения: агент строит маршрут, но выполняет работу по старому процессу и сравнивает решения.
2. Соберите 20–50 реальных фраз, разметьте эталонные решения и карточки слотов, добавьте в `eval/cases.json` (для реального проекта — в отдельный локальный eval-набор). Прогоните `npm run eval` и `npm run eval:classifier -- --predictions <файл>`; `unsafeAutoProceed` должен быть 0.
3. Только после этого сделайте `advance` обязательным элементом закрытия задачи.
4. При изменении профиля проекта обновляйте `.agent/modes/profile.json`, запускайте `node src/cli.mjs validate` и `node <MODES_HOME>\src\cli.mjs doctor --project <id> --root <путь>`.
5. Не копируйте проектные правила в `MODE.md` и не добавляйте реальные профили в публичный репозиторий ModeSmith.
