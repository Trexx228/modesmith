# ModeSmith — плагин для OpenCode (Psychoscript GUI + server + TUI)

Гибридный плагин для OpenCode 2.6.5: GUI-часть добавляет кнопку-пилюлю над композером
`ModeSmith ON` / `ModeSmith OFF`, серверная часть показывает ModeSmith в активном списке
плагинов сервера (включая веб-версию), TUI-часть даёт команду `/modesmith` для проверки статуса.

## Состав

| Файл | Назначение |
|---|---|
| `plugin.toml` | Psychoscript-манифест GUI-части: `id = "modesmith"`, `contract = "1.22"`, `entry = "init.js"`, capability `process` |
| `init.js` | Окно GUI-плагина: пилюля композера, меню ON/OFF, approvals, статус и обновление; команды палитры и `/modesmith` через `@opencode/plugin.defineWindow` |
| `helper.js` | Node-помощник, который окно запускает через хост-сервис `Process.RunAsync`; читает состояние через `opencode-state`, откатывается на `mcp-status` старого runtime, переключает MCP и обновляет плагин |
| `server.mjs` | Серверная часть `@opencode/plugin`: `Plugin.define({ id: "modesmith", setup })`; держит плагин в `/api/plugin` и «Plugins» веб-версии сервера |
| `tui.mjs` | TUI-часть `@opencode/plugin/tui`: id `modesmith.cli`, команда палитры и slash `/modesmith` со статусом плагина на сервере |
| `package.json` | Экспорты `"."` → `./server.mjs`, `"./tui"` → `./tui.mjs`, `"./gui-experimental"` → `./plugin.toml` |

GUI-пилюля работает в Desktop-приложениях OpenCode. Веб-версия сервера не запускает
внешние GUI-плагины с удалённого сервера (`GUI plugins on remote servers are not supported`),
поэтому кнопки-пилюли в веб-интерфейсе нет: плагин виден как серверный в «Настройки → Плагины»
и в `/api/plugin` (`features: { server: true, tui: true, gui: true }`), а в терминале — как
TUI-плагин с `/modesmith`.

После обновления файлов плагина OpenCode сбрасывает доверие (хеш папки изменился) и при
запуске Desktop показывает **Enable plugin "ModeSmith"?**; до нажатия **Enable** в
«Настройки → Расширения → Плагины» пилюля не отображается (`--plugin-index` показывает
`Installed, Waiting for your OK`).

## Что делает

- `addComposerPill` показывает `ModeSmith ON` (зелёная иконка) или `ModeSmith OFF`; ошибка —
  `ModeSmith !` с текстом причины в подсказке. Пилюля регистрируется до первого запроса к
  helper, поэтому сбой helper/runtime не оставляет сессию без кнопки.
- Меню: переключатель MCP `modesmith` (CLI `connect opencode` / `disconnect opencode`),
  подтверждение pending-approvals из `<project>/.agent/modes/tasks/*.json`, «Обновить плагин
  из GitHub» и «Проверить состояние». Команды палитры и slash: `/modesmith on|off|update|status|pending`.
- Состояние приходит из версионированного JSON-контракта
  `node <root>/src/cli.mjs opencode-state --root <root> --config <opencode.json>`
  (`schemaVersion: 1`: `configured`, `strict`, `preferStrict`, `configValid`, `health`,
  `warnings`). На старом runtime без `opencode-state` helper переходит на `mcp-status`.
  Плагин не разбирает `opencode.json` и не хранит strict-предпочтение сам: это делает ядро
  (`~/.modesmith/opencode-strict.json`, служебное поле `__preferences`).
- Таймауты helper-вызовов: статус 30 с, переключение 60 с, обновление 90 с; в
  `Process.RunAsync` они передаются в секундах. Если `node` не запускается, окно пробует
  `/usr/bin/node`.
- Health-файл `~/.modesmith/opencode-plugin-health.json` обновляется helper-ом при
  `status`: `status: "ok"` при нормальной работе, `status: "degraded"`, `stage: "status"` и
  причина при сбое CLI; `mcp-status` и `doctor` показывают его как предупреждение.
- TUI-команда `/modesmith` (и пункт палитры «ModeSmith: статус») запрашивает
  `context.client.plugin.list`, показывает toast с состоянием `active`/`failed`/`unknown`.

## Установка

Требования: Node.js 22+, `git` в `PATH` и доступ к GitHub при первой установке без
чекаута (либо уже установленный runtime в `~/.modesmith/runtime`). Эталон — OpenCode 2.6.5.

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

Без клона скачайте один установщик — он подтянет файлы плагина и runtime из GitHub:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs
node install-modesmith.mjs
opencode reload
```

Установщик:

- копирует `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs` и `package.json` в
  `~/.config/opencode/plugins/modesmith` через временные файлы с заменой;
- мигрирует старую legacy-установку (`package.json` экспортировал `./gui-experimental.cjs`):
  после записи новых файлов удаляет устаревшие `gui-experimental.cjs`,
  `gui-experimental.impl.cjs`, `gui-experimental.previous.cjs` (OpenCode 2.6.5 больше не
  поддерживает legacy Electron `.cjs` GUI-бандлы);
- записывает `~/.modesmith/opencode-plugin.json` (`root`, `target`, `skillsDir`) и `config.json`
  рядом с плагином;
- ставит скилл `modesmith-router` в `~/.config/opencode/skills/modesmith-router/SKILL.md`;
  по умолчанию нативный каталог `modesmith/` минимален (скиллы режимов читаются через MCP
  `get_skill`), `--all-skills` включает полную синхронизацию;
- при отсутствии runtime клонирует `~/.modesmith/runtime` из закреплённого commit-пина
  (`bb-plugin/v0.1.25` — релизная метка);
- ищет исходники плагина в чекауте/`--root`, затем в `raw.githubusercontent.com` (`MODESMITH_RAW_BASE`,
  `MODESMITH_UPDATE_REF`); при недоступности сети использует уже установленную валидную версию
  в цели, а если её нет — завершается ошибкой, не ставя несовместимый legacy-файл.

Параметры: `--help`, `--root <root>`, `--target <dir>`, `--skills-dir <dir>`, `--all-skills`,
`--no-bootstrap`, `--dry-run`. Переменные: `MODESMITH_HOME`, `MODESMITH_RUNTIME_DIR`,
`MODESMITH_REPO_URL`, `MODESMITH_REPO_COMMIT` (алиас `MODESMITH_REPO_REF`), `MODESMITH_GIT`,
`MODESMITH_NODE`, `OPENCODE_CONFIG`, `OPENCODE_SKILLS_DIR`, `MODESMITH_RAW_BASE`,
`MODESMITH_UPDATE_REF`.

## Проверка после установки

- `opencode plugin list` — строка `modesmith` с локальным путём;
- `curl -u opencode:<password> http://127.0.0.1:<port>/api/plugin` (или `opencode api`) —
  у `modesmith` `features.server: true` и `features.gui: true`; после перезапуска должен
  появиться и `features.tui: true`;
- настольное приложение: после **Enable** в окне доверия (или в «Настройки → Расширения → Плагины») — пилюля `ModeSmith ON` над композером активной сессии;
- веб-версия/сервер: «Настройки → Плагины» показывает ModeSmith как серверный плагин;
- терминал (TUI): `/modesmith` показывает toast со статусом;
- ошибки загрузки/helper: `~/.local/share/opencode/log/opencode.log`,
  `~/.modesmith/opencode-plugin-health.json`, `node src/cli.mjs doctor --client opencode`.

## Обновление из GitHub

В меню пилюли выберите **«Обновить плагин из GitHub»** (или повторите `install.mjs` —
установка идемпотентна). Helper скачивает `plugin.toml`, `init.js`, `helper.js`,
`server.mjs`, `tui.mjs`, `package.json` и `skills/modesmith-router/SKILL.md` из
`https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin`,
проверяет:

- `plugin.toml`: `id = "modesmith"`, semver-версию, `contract = "1.x"`, `entry = "init.js"`;
- `init.js`/`helper.js`: маркеры ModeSmith и синтаксис CommonJS;
- `server.mjs`/`tui.mjs`: маркеры и синтаксис ESM (`node --input-type=module --check`);
- `package.json`: `name: "modesmith"` и экспорты `"."`/`"./server"` → `server.mjs`,
  `"./tui"` → `tui.mjs`, `"./gui-experimental"` → `plugin.toml`.

Файлы пишутся через временные файлы с откатом при ошибке; устаревшие `gui-experimental.*.cjs`
удаляются; после обновления перезапустите OpenCode или выполните Reload. Ошибочное
обновление не заменяет текущие файлы.

## Удаление

Удалите каталог плагина `~/.config/opencode/plugins/modesmith` и скилл
`~/.config/opencode/skills/modesmith-router`, затем выполните `opencode reload`; при
необходимости отключите MCP командой `node src/cli.mjs disconnect opencode`.
