# ModeSmith — плагин для OpenCode Desktop

Тонкий GUI-плагин для OpenCode Desktop 2.3.0: добавляет в строку над композером кнопку-пилюлю
`ModeSmith ON` / `ModeSmith OFF`. Клик открывает меню: включить/выключить MCP-сервер `modesmith` в
`~/.config/opencode/opencode.json` (через `modesmith connect opencode` / `disconnect opencode`),
подтвердить ожидающие approvals и обновить плагин из GitHub.

## Что делает

- `show()` в `ComposerPill` показывает состояние `ModeSmith ON` (зелёная иконка) или `ModeSmith OFF`;
  ошибка показывается как `ModeSmith !` с текстом в tooltip.
- Если в проекте есть pending-запросы approvals, пилюля показывает `· N`; в меню появляются
  строки «Подтвердить: action scope» (и переключатель ModeSmith). Клик по строке вызывает IPC
  `approve`, который записывает grant через `modesmith approve ...`; запросы читаются из
  `<project>/.agent/modes/tasks/*.json`.
- Пункт меню «Включить/Выключить ModeSmith» вызывает IPC-метод `setEnabled`, который в main-процессе Electron асинхронно запускает
  `node <root>/src/cli.mjs connect opencode --root <root>` или `disconnect opencode`.
- Пункт меню «Обновить плагин из GitHub» вызывает IPC-метод `update`: скачивает актуальные
  `gui-experimental.cjs`, `package.json` и `skills/modesmith-router/SKILL.md` из ветки `main`
  (raw.githubusercontent.com/Trexx228/modesmith), проверяет синтаксис и manifest, атомарно
  заменяет установленные файлы с откатом при сбое и синхронизирует скиллы, если найден runtime.
  После обновления нужно перезапустить OpenCode или нажать Reload.
- Меню пилюли всегда доступно: переключатель MCP, pending-подтверждения, «Обновить плагин из
  GitHub» и «Проверить состояние»; в состояниях загрузки/ошибки остаются «Проверить состояние»
  и «Обновить плагин из GitHub».
- Команды палитры команд OpenCode (`Command`): «ModeSmith: переключить ON/OFF», «ModeSmith:
  проверить статус», «ModeSmith: обновить плагин из GitHub»; slash-команда
  `/modesmith on|off|update|status|pending`.
- Подтверждение pending-запросов через меню пилюли вызывает CLI `modesmith approve`, поэтому в
  окружении хостового процесса OpenCode должен быть задан пользовательский
  `MODESMITH_APPROVAL_SECRET` (настраивается `node src/cli.mjs approval init` в терминале
  пользователя; секрет не хранится в репозитории/политике). Без него подтверждение вернёт
  `APPROVAL_SECRET_REQUIRED`.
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
  OpenCode видит его в `skill.list` и подсказывает агенту использовать MCP ModeSmith и читать
  `decision.skills` (встроенные и локальные скиллы под контекст задачи).
- По умолчанию держит нативный каталог `modesmith/` минимальным: скиллы режимов
  загружаются по маршруту через MCP `get_skill` (экономия токенов). Флаг `--all`
  (`skills sync opencode --all`, `connect opencode` с `nativeSkills: "all"` или
  `MODESMITH_NATIVE_SKILLS=all`) синхронизирует проверенные скиллы ModeSmith в
  `~/.config/opencode/skills/modesmith/<id>/SKILL.md`, чтобы они были видны OpenCode
  нативно; stale-скиллы из управляемого каталога удаляются, `disconnect opencode`
  очищает только его.

Плагин не требует BB и не требует заранее подготовленного чекаута: если рядом нет ModeSmith,
он клонирует runtime в `~/.modesmith/runtime` из закреплённого тега `bb-plugin/v0.1.22`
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
по умолчанию не копирует скиллы режимов в нативный каталог (они читаются через MCP `get_skill`;
флаг `--all-skills` включает полную синхронизацию в `~/.config/opencode/skills/modesmith/<id>/SKILL.md`),
а корень/runtime записывает в `~/.modesmith/opencode-plugin.json`. После перезапуска OpenCode
Desktop (или кнопки Reload в «Расширения → Плагины») пилюля появится над композером активной сессии.

Параметры:

```powershell
node integrations/opencode-plugin/install.mjs --help
node integrations/opencode-plugin/install.mjs --root <modesmith-root> --target <plugin-dir> --skills-dir <dir> --dry-run
node integrations/opencode-plugin/install.mjs --no-bootstrap
```

Переменные окружения: `MODESMITH_HOME`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`,
`MODESMITH_REPO_REF`, `MODESMITH_GIT`, `MODESMITH_NODE`, `OPENCODE_CONFIG`,
`OPENCODE_SKILLS_DIR`; для самообновления — `MODESMITH_RAW_BASE`, `MODESMITH_UPDATE_REF`.

## Обновление из GitHub

- В меню пилюли выберите **«Обновить плагин из GitHub»**. Main-процесс плагина скачивает
  `gui-experimental.cjs`, `package.json` и `skills/modesmith-router/SKILL.md` из
  `https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin`,
  проверяет, что `gui-experimental.cjs` компилируется и содержит `Plugin.define`/`ComposerPill`,
  а `package.json` — это `modesmith`. Файлы пишутся через временный файл с заменой и откатом
  к предыдущему содержимому при ошибке; неудачная загрузка не перезаписывает текущий плагин.
- Для тестов и зеркал можно задать `MODESMITH_RAW_BASE` (базовый URL raw-хоста) и
  `MODESMITH_UPDATE_REF` (ветка/тег, по умолчанию `main`). URL тега/ветки проверяется на
  допустимые символы и отсутствие `..`.
- После успешного обновления плагин синхронизирует скиллы через
  `node <root>/src/cli.mjs skills sync opencode --root <root> --opencode-skills-dir <dir> [--all]`,
  если в `~/.modesmith/opencode-plugin.json` указан существующий runtime. Результат возвращается
  в IPC-поле `update`: `{ ok, message, version, updated, unchanged, warnings, error }`.
- Обновление меняет файлы на диске, но не код уже загруженного окна: полностью закройте и
  откройте OpenCode Desktop или нажмите Reload у `modesmith`. Если обновление не удалось,
  повторите `node integrations/opencode-plugin/install.mjs` — установка идемпотентна.

## Диагностика

- `ModeSmith !` — наведите курсор на пилюлю: в tooltip будет текст ошибки IPC; проверьте
  `~/.local/share/opencode/log/opencode.log` и лог окна OpenCode (обычно
  `%APPDATA%\ai.opencode.desktop\logs\<timestamp>\renderer.log`).
- Если в меню нет «Обновить плагин из GitHub», значит окно OpenCode всё ещё держит старую
  копию renderer-плагина: полностью закройте OpenCode Desktop и откройте заново (одного
  `opencode reload` или Reload серверного плагина может не хватить), затем проверьте пункт
  в меню или команду палитры «ModeSmith: обновить плагин из GitHub».
- Плагин `Failed` в «Расширения → Плагины» — проверьте, что OpenCode 2.3.x и установлен
  актуальный файл; повторите `node integrations/opencode-plugin/install.mjs` и Reload.
- Если меню не появляется, проверьте `~/.modesmith/opencode-plugin.json` (`target`, `skillsDir`,
  `root`) и наличие `~/.config/opencode/plugins/modesmith/gui-experimental.cjs`.
- При проблемах с MCP используйте `node src/cli.mjs mcp-status --root <root>` и
  `node src/cli.mjs skills sync opencode --root <root> --dry-run [--all]`.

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
  (Windows): меню пилюли управляет MCP, показывает approvals и обновляет плагин из GitHub,
  `skill.list` показывает `modesmith-router`.
- `strict` меняется в BB (`bb plugin config modesmith`) или CLI (`connect opencode --strict`),
  а не в OpenCode-пилюле: она управляет только мастер-тумблером.
- Плагин читает и пишет глобальный `~/.config/opencode/opencode.json`; если задан
  `OPENCODE_CONFIG`, используется он.
