# Универсальный кросс-платформенный плагин ModeSmith

Один entrypoint для подключения ModeSmith к любой MCP-совместимой ADE на
Windows, macOS и Linux. Плагин не добавляет внешних зависимостей: это Node.js
22+ скрипт + MCP stdio сервер `modesmith` и скилл `modesmith-router`.

- `plugin.json` — переносимый манифест (протокол `mcp-stdio`, платформы
  `win32/darwin/linux`, список адаптеров, путь к скиллу).
- `install.mjs` — установщик/коннектор: `install` (по умолчанию), `status`,
  `uninstall`.

## Быстрый старт

Из клона репозитория (или укажите `--library <путь к ModeSmith>`):

```powershell
# Определить ADE по маркерам проекта/окружения и подключить все найденные
node integrations/universal-plugin/install.mjs

# Явный клиент
node integrations/universal-plugin/install.mjs --client bb
node integrations/universal-plugin/install.mjs --client opencode
node integrations/universal-plugin/install.mjs --client claude
node integrations/universal-plugin/install.mjs --client cursor
node integrations/universal-plugin/install.mjs --client codex

# Любая другая MCP-совместимая ADE: путь к её MCP-конфигу
node integrations/universal-plugin/install.mjs --client generic --config <файл> --format json --top-key mcpServers
node integrations/universal-plugin/install.mjs --client generic --config <файл.toml> --format toml

# Проверка и удаление только записей modesmith
node integrations/universal-plugin/install.mjs status --client generic --config <файл>
node integrations/universal-plugin/install.mjs uninstall --client generic --config <файл>
```

Флаги: `--root <проект>`, `--library <ModeSmith>`, `--project <id>`,
`--profile <файл>`, `--config <файл>`, `--format json|toml`,
`--top-key <ключ>` (по умолчанию `mcpServers`), `--type <stdio>`,
`--skill <файл>`, `--strict`, `--dry-run`, `--json`, `--no-bootstrap`.
Команда печатает JSON; коды выхода: `0` — успех, `1` — не настроено/ошибка,
`2` — неверные аргументы.

## Поддерживаемые ADE

| ADE | Как подключается | Что пишется |
|---|---|---|
| BB | `--client bb` или маркер окружения `BB_*` | `mcp.servers.modesmith` в конфиге OpenCode + скилл `modesmith-router` |
| OpenCode | `--client opencode` или `OPENCODE*` | то же, что для BB (общий конфиг OpenCode) |
| Claude Code | `--client claude`, `.claude/` или `.mcp.json` | `.mcp.json` (`mcpServers.modesmith`) + `.claude/skills/modesmith-router/SKILL.md` |
| Cursor | `--client cursor`, `.cursor/` или `CURSOR_TRACE_ID` | `.cursor/mcp.json` + `.cursor/rules/modesmith-router.mdc` |
| Codex CLI | `--client codex`, `.codex/` или `CODEX_HOME` | managed-блок `[mcp_servers.modesmith]` в `.codex/config.toml` + скилл |
| Windsurf | auto при `.windsurf/mcp.json` | `mcpServers.modesmith` в `.windsurf/mcp.json` |
| Gemini CLI | auto при `.gemini/settings.json` | `mcpServers.modesmith` в `.gemini/settings.json` |
| VS Code | auto при `.vscode/mcp.json` | `servers.modesmith` с `"type": "stdio"` в `.vscode/mcp.json` |
| Любая другая | `--client generic --config <файл>` | JSON (`mcpServers`/свой `--top-key`) или managed TOML-блок |

Авто-режим (`--client auto`, по умолчанию) не угадывает чужие форматы: если
маркеров нет, команда возвращает `NO_ADE_DETECTED` и просит явный
`--client ... --config <файл>`. Явный `--config` без `--client` трактуется как
`generic`.

Для generic JSON по умолчанию используется верхний ключ `mcpServers`
(подходит большинству клиентов). Для клиентов с ключом `servers` (VS Code)
укажите `--top-key servers --type stdio`. Для TOML формат определяется по
расширению `.toml` или флагом `--format toml`; запись идёт в managed-блок
`# >>> modesmith` / `# <<< modesmith`, ручная секция
`[mcp_servers.modesmith]` вне блока считается конфликтом
(`CLIENT_CONFIG_CONFLICT`).

Скилл по умолчанию для generic пишется в
`.modesmith/skills/modesmith-router/SKILL.md`; флаг `--skill <файл>` задаёт
путь, который читает конкретная ADE. При удалении чужой файл в этом пути не
удаляется (`skillKept: true`).

## Гарантии и ограничения

- Идемпотентность: повторный запуск с теми же параметрами возвращает
  `changed: false` и не создаёт бэкапов.
- Изоляция целей: при `--client auto` ошибка одного ADE (например, битый JSON-конфиг)
  фиксируется в его результате (`ok: false`), но не отменяет установку остальных; битый файл не перезаписывается, снимки конфига/скилла восстанавливаются при сбое цели.
- Безопасность чужих данных: JSON-конфиги сохраняют остальные ключи и серверы,
  TOML — остальные строки; перед изменением существующего конфига/скилла
  создаётся бэкап (последние 10).
- `--dry-run` показывает результат без записи на диск.
- `uninstall`/`disconnect` удаляют только запись `modesmith` и установленный
  скилл `modesmith-router`.
- Runtime: если рядом нет библиотеки ModeSmith, установщик клонирует
  `~/.modesmith/runtime` из закреплённого commit-пина (`bb-plugin/v0.1.25` —
  релизная метка), как OpenCode/BB-адаптеры; `--no-bootstrap` отключает
  клонирование, `--library` задаёт существующий каталог. Переменные
  `MODESMITH_REPO_URL`, `MODESMITH_REPO_COMMIT` (алиас `MODESMITH_REPO_REF`),
  `MODESMITH_RUNTIME_DIR`, `MODESMITH_GIT` переопределяют bootstrap.
- Плагин не заменяет нативные UI-адаптеры BB/OpenCode: он настраивает MCP и
  скилл для любой ADE, а фазу/approvals/шлюз по-прежнему берёт из среды
  (см. `docs/integration.md`, `docs/support-matrix.md`).
- JSON-конфиги должны быть валидным JSON (комментарии JSONC и висячие запятые не
  разбираются и отклоняются `INVALID_CONFIG`); при необходимости отредактируйте
  конфиг вручную или подайте его как обычный JSON.
- Секреты в конфиги не записываются: только `AGENT_MODES_HOME`,
  `AGENT_MODES_AUTO_PROFILE`, опциональные `AGENT_MODES_PROJECT` и
  `AGENT_MODES_PROFILE`.
