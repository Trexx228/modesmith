# ModeSmith — плагин для OpenCode Desktop

Тонкий GUI-плагин для OpenCode Desktop 2.3.0: добавляет в строку над композером кнопку-пилюлю
`ModeSmith ON` / `ModeSmith OFF`. Клик включает или выключает MCP-сервер `modesmith` в
`~/.config/opencode/opencode.json` (через `modesmith connect opencode` / `disconnect opencode`).

## Что делает

- `show()` в `ComposerPill` показывает состояние `ModeSmith ON` (зелёная иконка) или `ModeSmith OFF`;
  ошибка показывается как `ModeSmith !` с текстом в tooltip.
- Клик вызывает IPC-метод `setEnabled`, который в main-процессе Electron запускает
  `node <root>/src/cli.mjs connect opencode --root <root>` или `disconnect opencode`.
- Состояние обновляется раз в 4 секунды и после каждого клика; изменения из BB или CLI
  подхватываются автоматически.
- `strict`-предпочтение запоминается в `~/.modesmith/opencode-plugin.json`: если strict был
  включён, после выключения и повторного включения тумблера deny-правила возвращаются.

Плагин не требует BB: он работает с любым ModeSmith-чекаутом и вызывает его CLI напрямую.
Нужен `node` в `PATH` (или переменная `MODESMITH_NODE`).

## Установка

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

Установщик копирует `gui-experimental.cjs` и `package.json` в
`~/.config/opencode/plugins/modesmith`, а корень ModeSmith записывает в
`~/.modesmith/opencode-plugin.json`. После перезапуска OpenCode Desktop (или перезагрузки
окна) пилюля появится над композером активной сессии.

Параметры:

```powershell
node integrations/opencode-plugin/install.mjs --help
node integrations/opencode-plugin/install.mjs --root <modesmith-root> --target <plugin-dir> --dry-run
```

## Удаление

Удалите папку `~/.config/opencode/plugins/modesmith` и выполните `opencode reload`.
Файл `~/.modesmith/opencode-plugin.json` можно удалить; запись `mcp.servers.modesmith`
из `opencode.json` убирается командой `node src/cli.mjs disconnect opencode` (или тумблером OFF).

## Ограничения

- GUI-плагины OpenCode Desktop — экспериментальный API. Плагин проверен на OpenCode 2.3.0
  (Windows) через реальный клиент: пилюля появляется в композере, клик меняет `opencode.json`
  и состояние `ModeSmith !`/`ON`/`OFF` обновляется без перезапуска.
- `strict` меняется в BB (`bb plugin config modesmith`) или CLI (`connect opencode --strict`),
  а не в OpenCode-пилюле: она управляет только мастер-тумблером.
- Плагин читает и пишет глобальный `~/.config/opencode/opencode.json`; если задан
  `OPENCODE_CONFIG`, используется он.
