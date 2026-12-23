# ModeSmith — плагин для OpenCode Desktop

Тонкий GUI-плагин для OpenCode Desktop 2.3.0: добавляет в строку над композером кнопку-пилюлю
`ModeSmith ON` / `ModeSmith OFF`. Клик включает или выключает MCP-сервер `modesmith` в
`~/.config/opencode/opencode.json` (через `modesmith connect opencode` / `disconnect opencode`).

## Что делает

- `show()` в `ComposerPill` показывает состояние `ModeSmith ON` (зелёная иконка) или `ModeSmith OFF`;
  ошибка показывается как `ModeSmith !` с текстом в tooltip.
- Если в проекте есть pending-запросы approvals, пилюля показывает `· N`; в меню появляются
  строки «Подтвердить: action scope» (и переключатель ModeSmith). Клик по строке вызывает IPC
  `approve`, который записывает grant через `modesmith approve ...`; запросы читаются из
  `<project>/.agent/modes/tasks/*.json`.
- Клик вызывает IPC-метод `setEnabled`, который в main-процессе Electron асинхронно запускает
  `node <root>/src/cli.mjs connect opencode --root <root>` или `disconnect opencode`.
- Состояние читается напрямую из `opencode.json` (без запуска CLI и без блокировки
  event loop), поэтому опрос раз в 4 секунды дешёвый; изменения из BB или CLI
  подхватываются автоматически. Ответ IPC ограничен таймаутом: при ошибке или
  зависании пилюля показывает `ModeSmith !` и повторяет проверку по клику/таймеру.
- `ctx.add(ComposerPill, ...)` регистрируется до первого IPC-запроса, чтобы медленный
  или упавший `main` не оставлял сессию без кнопки.
- Модуль безопасен для GUI-окна без Node-глобала `process`: `process.env`/`process.pid`
  читаются через helper с проверкой `typeof process` (иначе OpenCode показывает плагин
  как `Failed` с `ReferenceError: process is not defined`).
- IPC-токен объявляется с id из `ctx.id`: OpenCode разрешает `main()`/`setup()`
  работать только со своим Ipc.
- Один и тот же бандл выполняется и в main-процессе, и в окне. В main процессе
  OpenCode экспортирует из `@opencode/plugin/gui` только main-API (без
  `ComposerPill`), а `solid-js` подменяет placeholder-ом; поэтому модуль требует
  для загрузки только `Ipc`/`Plugin`/`Schema`, а окно-онли символы проверяются
  в `setup()`. Иначе main-часть молча становится no-op, и пилюля показывает
  `ModeSmith !` (Ipc недоступен).
- При отсутствии/несовместимости экспериментального GUI API плагин загружается в no-op
  режиме (предупреждение в лог), а CLI и настройки ModeSmith продолжают работать.
- `strict`-предпочтение запоминается в `~/.modesmith/opencode-plugin.json`: если strict был
  включён, после выключения и повторного включения тумблера deny-правила возвращаются.
- Устанавливает скилл `modesmith-router` в `~/.config/opencode/skills/modesmith-router/SKILL.md`:
  OpenCode видит его в `skill.list` и подсказывает агенту использовать MCP ModeSmith, читать
  `decision.skills` (встроенные и локальные скиллы под контекст задачи) и следовать `skillGap`.
- Синхронизирует проверенные скиллы ModeSmith в `~/.config/opencode/skills/modesmith/<id>/SKILL.md`
  (при установке и через `connect opencode` / `skills sync opencode`), чтобы они были видны
  OpenCode нативно; stale-скиллы из управляемого каталога удаляются, `disconnect opencode`
  очищает только его.

Плагин не требует BB и не требует заранее подготовленного чекаута: если рядом нет ModeSmith,
он клонирует runtime в `~/.modesmith/runtime` из закреплённого тега `bb-plugin/v0.1.10`
при установке или при первом использовании. Нужен `node` и `git` в `PATH`
(или `MODESMITH_NODE` / `MODESMITH_GIT`).

## Установка

Из клона репозитория:

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

Без клона — можно скачать один установщик, он сам подтянет runtime и файлы плагина из GitHub:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs
node install-modesmith.mjs
opencode reload
```

Установщик копирует `gui-experimental.cjs` и `package.json` в
`~/.config/opencode/plugins/modesmith`, скилл — в `~/.config/opencode/skills/modesmith-router`,
а корень/runtime записывает в `~/.modesmith/opencode-plugin.json`. После перезапуска OpenCode
Desktop (или перезагрузки окна) пилюля появится над композером активной сессии.

Параметры:

```powershell
node integrations/opencode-plugin/install.mjs --help
node integrations/opencode-plugin/install.mjs --root <modesmith-root> --target <plugin-dir> --skills-dir <dir> --dry-run
node integrations/opencode-plugin/install.mjs --no-bootstrap
```

Переменные окружения: `MODESMITH_HOME`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`,
`MODESMITH_REPO_REF`, `MODESMITH_GIT`, `MODESMITH_NODE`, `OPENCODE_CONFIG`,
`OPENCODE_SKILLS_DIR`.

## Удаление

Удалите папки `~/.config/opencode/plugins/modesmith` и
`~/.config/opencode/skills/modesmith-router`, затем выполните `opencode reload`.
Файл `~/.modesmith/opencode-plugin.json` можно удалить; запись `mcp.servers.modesmith`
из `opencode.json` убирается командой `node src/cli.mjs disconnect opencode` (или тумблером OFF).

## Совместимость

| OpenCode Desktop | Статус |
|---|---|
| 2.3.0 (Windows) | проверено вживую: пилюля в композере, toggle `opencode.json`, скилл `modesmith-router` |
| другие версии / ОС | не проверялись; GUI API OpenCode экспериментальный |

Установщик предупреждает, если `opencode --version` не `2.3.x`. В npm-пакете
`@opencode/plugin@2.6.7` уже другой авторский API (`gui-experimental` Psychoscript),
поэтому перед обновлением OpenCode повторите smoke-проверку плагина.

## Ограничения

- GUI-плагины OpenCode Desktop — экспериментальный API. Плагин проверен на OpenCode 2.3.0
  (Windows): пилюля появляется в композере, клик меняет `opencode.json` и состояние
  `ON`/`OFF` обновляется без перезапуска, `skill.list` показывает `modesmith-router`.
- `strict` меняется в BB (`bb plugin config modesmith`) или CLI (`connect opencode --strict`),
  а не в OpenCode-пилюле: она управляет только мастер-тумблером.
- Плагин читает и пишет глобальный `~/.config/opencode/opencode.json`; если задан
  `OPENCODE_CONFIG`, используется он.
