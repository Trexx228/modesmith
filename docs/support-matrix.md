# Матрица поддержки ОС и ADE

ModeSmith — dependency-free Node.js-утилита и MCP-сервер (stdio). Ниже —
фактическая матрица поддержки и способ проверки для каждой среды.

## Операционные системы и Node.js

| Среда | Статус | Чем подтверждено | Ограничения |
|---|---|---|---|
| Windows 10/11 (x64, PowerShell) | Поддерживается | CI `windows-latest` (Node 22/24/26; исторический прогон `51562733971` для 0.17.0), локальные прогоны `npm run check`, `typecheck`, `release:check` | В `connect` используется `process.execPath` и экранированные TOML/JSON-строки; путь с пробелами поддерживается |
| Linux (x64) | Поддерживается | CI `ubuntu-latest` (Node 22/24/26; исторический прогон `51562733971` для 0.17.0), live scheduled job (Ubuntu, Node 24; скиллы и host-exec) | Права файлов задаются обычным `fs`; OS-keychain адаптера нет |
| macOS | Не проверялось в CI | Только переносимый Node.js-код и POSIX-пути | Запускайте `npm run check` и `doctor` в своей среде; при проблемах сообщайте |
| Node.js 22, 24, 26 | Поддерживается | Матрица CI: Ubuntu и Windows 22/24/26; job `container-e2e` (Ubuntu, Docker 24+) — live-изоляция; текущий HEAD — `npm run release:guard` | Node.js ниже 22 не поддерживается (`doctor` сообщает об ошибке) |

## ADE / MCP-клиенты

| Клиент | Интеграция | Настройка | Скилл `modesmith-router` | Проверка |
|---|---|---|---|---|
| BB | Плагин `integrations/bb-plugin` (нативный тулбар, фаза, approvals, панель pending) | `bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith` | `integrations/bb-plugin/skills/modesmith-router/SKILL.md` | CI job `plugin`: `npm run typecheck` + `npm run release:check` (при наличии `bb` — build/publish-check); `plugin-e2e`: статические проверки, runtime-пин и selftest MCP-рантайма; `tests/ops.test.mjs` — bootstrap/API-сбои деградируют плагин и пишут `~/.modesmith/bb-plugin-health.json` (читается `doctor` как `[bb]`); живой BB UI/раннер в CI не запускается |
| OpenCode | Psychoscript-плагин `integrations/opencode-plugin` (`plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json`) + `connect opencode` | `node integrations/opencode-plugin/install.mjs` (сам вызывает `connect opencode --strict`) или `node src/cli.mjs connect opencode [--no-strict]` | Синхронизируется `connect opencode` / `skills sync opencode` | `mcp-status`; `opencode-state` (schemaVersion 1); strict-schema проверена на OpenCode 2.6.7; strict по умолчанию запрещает нативные `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`, `AGENT_MODES_PHASE=build` и `OPENCODE=1` прописаны в MCP env, `connect --strict` авто-инициализирует approval-секрет; серверный плагин скрывает denied native tools из контекста модели и даёт headless `question` stub; в OpenCode 2.6.5 GUI-пилюля в Desktop (после **Enable** в окне доверия при смене SHA), автообновление плагина при старте Desktop GUI из закреплённого релиза (`MODESMITH_PLUGIN_AUTO_UPDATE=0` отключает) и ручное «Обновить плагин из GitHub», серверный плагин в `/api/plugin` и «Plugins» веб-версии (без GUI-кнопки — web не запускает внешние GUI-плагины), TUI `/modesmith`; `plugin-e2e`: изолированная установка (idempotent), строгий `opencode.json`, артефакты/контракт 1.22 и MCP handshake; health — `~/.modesmith/opencode-plugin-health.json` (показывается в `mcp-status` и `doctor`) |
| Claude Code | Нативный plugin marketplace (`.claude-plugin/marketplace.json` + `.claude-plugin/plugin.json`, stdio MCP) или проектный `.mcp.json` (`mcpServers.modesmith`) | `claude plugin marketplace add Trexx228/modesmith` → `claude plugin install modesmith@modesmith`; либо `node src/cli.mjs connect claude --root <проект> --library <библиотека>` | `integrations/modesmith-router/SKILL.md` (плагин) или `.claude/skills/modesmith-router/SKILL.md` | Манифесты проверяются `release:check`, MCP handshake плагина — `tests/claude-plugin.test.mjs` и `plugin-e2e` (подстановка `${CLAUDE_PLUGIN_ROOT}`/`${CLAUDE_PROJECT_DIR}`, initialize/tools/list/get_capabilities); генерируемый `.mcp.json` проходит e2e stdio smoke (`tests/mcp-stdio.test.mjs`); живой Claude Code CLI в CI не запускается |
| Cursor | Проектный `.cursor/mcp.json` (`mcpServers.modesmith`, stdio) | `node src/cli.mjs connect cursor --root <проект> --library <библиотека>` | `.cursor/rules/modesmith-router.mdc` | Конфиг и правило проверяются в тестах; живой Cursor в CI не запускается |
| Codex CLI | Managed-блок `[mcp_servers.modesmith]` в `.codex/config.toml` | `node src/cli.mjs connect codex --root <проект> --library <библиотека>` | `.codex/skills/modesmith-router/SKILL.md` | Managed-блок, сохранение чужих ключей, конфликт с ручной секцией и диагностика проверяются в тестах; живой Codex в CI не запускается |
| Любой MCP-клиент | JSON-сниппет `mcp-config --client generic`; универсальный плагин `integrations/universal-plugin` | `node integrations/universal-plugin/install.mjs --client generic --config <файл> [--format json\|toml] [--top-key <key>] [--type <stdio>] [--skill <file>]`; `--client auto` находит BB/OpenCode/Claude/Cursor/Codex/Windsurf/Gemini/VS Code | `integrations/modesmith-router/SKILL.md` или `--skill <файл>` | `tests/universal-plugin.test.mjs`: manifest/pin guards, generic JSON/TOML, auto-detect, install/status/uninstall, изоляция ошибок между целями auto; `node src/cli.mjs mcp --root <проект>` — обычный stdio MCP |

- Нативный Claude Code плагин (`.claude-plugin/`) требует сборку Claude Code с plugin marketplace и подстановкой `${CLAUDE_PROJECT_DIR}` в MCP-конфиге плагина (линия 2.1.x после исправления anthropics/claude-code#42687; в очень старых сборках переменная может не резолвиться — проверьте `claude --version`). Для старых версий используйте `connect claude` с проектным `.mcp.json`.

## Контракты 1.0

- MCP-инструменты и их JSON-схемы (23 исходных + 11 additive = 34; исходные 23 схемы не изменены), верхнеуровневые ключи JSON CLI, `opencode-state` (`schemaVersion: 1`), `plugin.toml` (contract 1.22 для OpenCode 2.6.5) и состояние задач v2 заморожены и проверяются `tests/contracts.test.mjs`; решения — [ADR 0003](adr/0003-1.0-contracts-and-scope.md).
- Поддерживаемая версия OpenCode — 2.6.5; на других версиях установщик предупреждает, а GUI-плагин проверяет возможности API. В веб-версии OpenCode нет GUI-кнопки (внешние GUI-плагины не загружаются): доступны серверный плагин, `/api/plugin` и TUI `/modesmith`.
- Локальный `secrets` vault остаётся экспериментальным (без OS-keychain), при первом использовании CLI предупреждает и требует подтверждения в TTY (`VAULT_DECLINED` при отказе; `MODESMITH_VAULT_ACCEPT=1` подавляет); `autoInstallSkills` удалён из предпочтений.

## Команды онбординга

```powershell
# 1. Сгенерировать конфиг без записи (посмотреть, что будет записано)
node src/cli.mjs mcp-config --client claude --root <проект> --library <библиотека>

# 2. Подключить клиента (с бэкапом существующего конфига и без потери чужих ключей)
node src/cli.mjs connect claude --root <проект> --library <библиотека>
node src/cli.mjs connect cursor --root <проект> --library <библиотека>
node src/cli.mjs connect codex  --root <проект> --library <библиотека>
node src/cli.mjs connect generic --config <файл> --root <проект> --library <библиотека>
node src/cli.mjs mcp-status --client generic --config <файл> --root <проект> --library <библиотека>

# Универсальный плагин: auto-детект ADE, install/status/uninstall
node integrations/universal-plugin/install.mjs --client auto --root <проект> --library <библиотека>
node integrations/universal-plugin/install.mjs status --root <проект> --library <библиотека>

# 3. Проверить конкретную среду и клиента
node src/cli.mjs doctor --root <проект> --library <библиотека> --client claude
node src/cli.mjs mcp-status --client claude --root <проект> --library <библиотека>

# 4. Отключить (удаляет только запись modesmith и установленный скилл)
node src/cli.mjs disconnect claude --root <проект>
node src/cli.mjs disconnect generic --config <файл> --root <проект>
```

- Конфиг клиента хранится в проекте (`.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml`);
  `--config <file>` переопределяет путь (для `generic` обязателен), `--dry-run` показывает результат без записи.
- `generic` принимает JSON (`--top-key`, по умолчанию `mcpServers`, плюс `--type stdio`) или managed TOML-блок (`--format toml`); `--skill <file>` задаёт путь скилла, по умолчанию `.modesmith/skills/modesmith-router/SKILL.md`.
- `connect` сохраняет бэкапы (последние 10) и идемпотентен: повторный запуск с теми же
  параметрами ничего не меняет (`changed: false`).
- Примечание: для `opencode` параметр `--root` исторически означает корень библиотеки
  (`AGENT_MODES_HOME`); для `claude`/`cursor`/`codex` `--root` — корень проекта, а
  библиотека задаётся `--library`.
- `disconnect` отключает только свои ключи/блок и скилл; остальные ключи конфига и
  правила проекта сохраняются.
- Секреты в конфиг не записываются: только `AGENT_MODES_HOME`, `AGENT_MODES_AUTO_PROFILE`,
  опциональные `AGENT_MODES_PROJECT`/`AGENT_MODES_PROFILE`.
- Для Codex ручная секция `[mcp_servers.modesmith]` вне managed-блока считается
  конфликтом (`CLIENT_CONFIG_CONFLICT`): удалите её вручную и повторите `connect`.

## Что проверяет `doctor`

`node src/cli.mjs doctor [--root <dir>] [--project <id>] [--client <id>] [--library <dir>]`
возвращает JSON:

- `platform` — ОС, архитектура, версия Node.js и `supported`;
- `library` — версия и build библиотеки ModeSmith;
- `project` — id проекта и проверка путей/команд/policy (`checkProjectPaths`), либо
  предупреждение «Проект не определён» с командой `init-profile`;
- `phase` — эффективная фаза (внешняя от BB/OpenCode или локальный fallback);
- `capabilities.summary` — кто владеет фазой, approvals и permissions;
- `clients` — статус OpenCode, Claude Code, Cursor, Codex (или выбранного `--client`):
  найден ли конфиг, валидна ли команда запуска, установлен ли скилл `modesmith-router`;
- `warnings` — что именно не настроено, с префиксом `[клиент]`;
- `actions` — готовые команды исправления для каждой проблемы.

`mcp-status --client <id>` проверяет только выбранного клиента (для OpenCode — также
живые heartbeat-процессы и strict-правила) и возвращает ненулевой код, если клиент
не настроен полностью; heartbeat-процессы старой сборки остаются предупреждением в
диагностике и не переводят статус в ошибку.
