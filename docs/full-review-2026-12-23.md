# Полное ревью ModeSmith — 2026-12-23

> **Historical document (2026-12-23).** Это снимок полного ревью до релиза `0.8.5`; он не описывает текущее состояние. Актуальные состояние и задачи — `README*.md`, `CHANGELOG.md`, `docs/backlog.md`, `docs/support-matrix.md`.

Ревью выполнено для рабочего дерева перед релизом `0.8.5` (база `2ab6c7d`), с проверкой
кода `src/`, `integrations/bb-plugin/`, `integrations/opencode-plugin/`, `ci/`, тестов и
документации, а также с сверкой GUI-плагина OpenCode 2.3.0 по исходникам `app.asar`.

## Итог

Критический дефект OpenCode-плагина найден и исправлен: GUI-бандл исполняется и в
main-процессе, и в окне, но в main-процессе OpenCode экспортирует из
`@opencode/plugin/gui` только main-API (без `ComposerPill`), а `solid-js` подменяет
inert-placeholder-ом. Старая проверка `loadGuiApi()` считала это ошибкой и
экспортировала no-op `main()`, поэтому IPC-провайдер никогда не регистрировался:
окно показывало `ModeSmith !` (или бесконечное `ModeSmith …`), а новые сессии
оставались без кнопки. Исправлено: для загрузки обязательны только
`Ipc`/`Plugin`/`Schema`, оконные символы проверяются в `setup()`.

Дополнительно в ходе ревью исправлены: падение `policy.json` с внутренней
`TypeError` вместо `INVALID_POLICY`, отсутствие `--version`/`-v`/`-h` в CLI.
Остальные находки зафиксированы ниже как открытые рекомендации.

## Находки

### Критические (исправлено)

1. **OpenCode GUI-плагин: main-часть была no-op → IPC недоступен.**
   - Причина: один CJS-бандл `gui-experimental.cjs` загружается в main-процесс
     Desktop и в renderer. В main `@opencode/plugin/gui` — это `main-CLS9Ikai.js`,
     который экспортирует только `Contract`, `Ipc`, `MenubarItem`, `Plugin`,
     `Registry`, `Store`; `ComposerPill` там отсутствует, а `require('solid-js')`
     возвращает inert Proxy. Прежний `loadGuiApi()` требовал `ComposerPill` и
     `createSignal`/`onCleanup` и при их отсутствии возвращал no-op модуль.
   - Следствие: `ctx.provide` не вызывался, `ctx.main(token)` в окне отклонялся,
     старые сессии показывали `ModeSmith !`/`…`, новые — без кнопки; вкладка
     «Плагины» при этом могла выглядеть активной.
   - Исправление: `loadGuiApi()` проверяет только `Schema`, `Ipc`, `Plugin`;
     окно-онли проверки перенесены в `setup()`. Добавлен тест main-процесса без
     `ComposerPill`/`solid-js` (`tests/router.test.mjs`).
   - Файл: `integrations/opencode-plugin/gui-experimental.cjs`.

2. **OpenCode GUI-плагин: `ReferenceError: process is not defined` в renderer.**
   - Причина: `process.env` на верхнем уровне модуля (исправлено в `0.8.3`).
   - Текущее состояние: все чтения `process.env`/`process.pid` идут через
     `readProcessEnv()`/`processId()` с `typeof process`; есть тест загрузки без
     глобального `process` и тест ветки ошибки.

3. **IPC-токен должен принадлежать плагину.**
   - `Ipc.define({ id })` теперь получает id из `ctx.id` (а не литерал), что
     страхует от несовпадения id при нестандартной установке. Тест проверяет
     ownership для main и window.

### Средние (исправлено в ходе ревью)

4. **`src/policy.mjs`: некорректный `policy.json` ронял загрузку внутренней `TypeError`.**
   - Пример: `{"read":"bad"}` → `TypeError: Cannot create property 'deny' on string`
     вместо `UserError(INVALID_POLICY)`. Служебные ключи `__proto__`/`prototype`/
     `constructor` в слоях также не отвергались явно.
   - Исправление: `validatePolicyLayer()` до слияния слоёв проверяет секции,
     массивы строк, boolean/enum/числовые поля и рекурсивно запрещает служебные
     ключи. Невалидный слой даёт `INVALID_POLICY`.
   - Тест: «policy: некорректные типы слоёв и служебные ключи…».

5. **`src/cli.mjs`: `--version` не поддерживался.**
   - `node src/cli.mjs --version` падал с `BAD_ARGS: Опция --version требует значения`;
     `-h`/`-v` трактовались как неизвестные позиционные команды.
   - Исправление: добавлены `--version`/`-v` (версия из `package.json`) и `-h`
     как алиас `--help`; справка дополнена. Тест: «CLI --version/-v и --help/-h…».

### Открытые находки (рекомендации)

6. **Синхронные CLI-вызовы в BB-плагине блокируют event loop.**
   - `integrations/bb-plugin/server.ts` использует `spawnSync` в `runCli`, в том числе
     в `readStatus()`, `projectOverview()` (до 5 вызовов CLI подряд), `libraryOverview()`
     (3 вызова), `approvePending`/`rejectPending`, `bootstrapRuntime()` (`git clone`
     до 120 с). На каждый вызов таймаут до 30 с. Для UI BB это может давать
     подвисания на время вызовов.
   - Рекомендация: перевести `runCli` на асинхронный `spawn` (как уже сделано в
     OpenCode-плагине), кэшировать `status`/`library` на короткий TTL, а тяжёлые
     RPC (overview/library/runtime update) выполнять с индикатором и без удержания
     общего event loop.

7. **Ограничение Origin в HTTP MCP (`src/mcp.mjs`).**
   - `isAllowedOrigin()` разрешает `file:`/`oc:` и любой `http(s)://localhost:*`/`127.0.0.1:*`.
     При запуске `serve` без `AGENT_MODES_MCP_TOKEN` локальная веб-страница на
     localhost теоретически может инициировать POST `/mcp` (CSRF); запись/exec всё
     равно требуют routeId, Build-фазу, policy и approvals, но защита от
     межсайтовых запросов могла бы быть жёстче.
   - Рекомендация: для не-loopback и по возможности для loopback требовать токен
     или валидировать конкретный Origin приложения; не принимать `file:`/`oc:` без
     явной необходимости.

8. **Ложные stale-heartbeat из-за переиспользования PID (`src/ops.mjs`).**
   - `listHeartbeats()` считает живым любой процесс с тем же PID; после
     переиспользования PID старый `mcp-<pid>.json` вечно даёт предупреждение
     (в сессии найден `mcp-816.json` от сборки 0.6.0, PID 816 занят `LsaIso`).
     Файл очищен вручную; код по-прежнему уязвим к этому эффекту.
   - Рекомендация: хранить и сверять время старта процесса/имя образа или
     обновляемый heartbeat с TTL.

9. **`startStdioServer` не восстанавливается после неожиданного reject.**
   - `chain = chain.then(async () => { ... })` без `catch`: если `handleJsonRpc`
     выбросит вне ожидаемого `try` (например, ошибка сериализации ответа), цепочка
     останется rejected и stdio-сервер перестанет отвечать. `handleJsonRpc` ловит
     ошибки инструментов, поэтому это защитная находка.
   - Рекомендация: добавить `.catch(...)` на каждое звено цепочки с JSON-RPC
     ответом `-32603` и продолжением обработки следующих строк.

10. **Мелкое: `task pending` в CLI формирует `approveCommand` без экранирования scope.**
    - `src/cli.mjs` подставляет `request.scope` в двойные кавычки; scope может
      содержать кавычки/`$`, и скопированная команда может вести себя не так, как
      задумано. Рекомендация: не генерировать готовую shell-строку либо
      экранировать по правилам платформы.

11. **Мелкое: `get_audit_status` использует обычный объект для счётчиков.**
    - `countBy` в `src/mcp.mjs` пишет в `{}` по ключам из данных задач; ключ
      `__proto__`/`constructor` может исказить прототип/подсчёт. Рекомендация:
      `Object.create(null)`.

12. **Наблюдение по процессам OpenCode:** MCP `modesmith` запускается OpenCode для
    каждого рабочего каталога/worktree (в сессии наблюдалось до 91 процесса
    `cli.mjs mcp`). После перезапуска их число снизилось до 3–8; это поведение
    OpenCode, а не ModeSmith, но стоит ограничивать число открытых worktree/следить
    за памятью. После переименования/смены сборки старые heartbeat-файлы могут
    требовать перезапуска сервиса.

## Проверки

- `npm run check` (validate + все тесты + eval + check:cjs): 104/104 тестов,
  eval 256/256 сценариев (260/260 проверок), `unsafeAutoProceed=0`,
  `overClarification=0`.
- `npm run typecheck` (BB-плагин, TypeScript `--noEmit`): без ошибок.
- `node ci/release-check.mjs`: `ok: true` (`root-package`, `workflow-sync`,
  `runtime-pin`, `bb-plugin-manifest`).
- `node --test --experimental-test-coverage`: суммарное покрытие по собственному
  коду (без временных копий) — `src/tasks.mjs` 89.6%, `src/mcp.mjs` 86.2%,
  `src/policy.mjs` 91.9%, `src/router.mjs` 94.2%, `src/registry.mjs` 82.3%,
  `src/cli.mjs` 53.9%, интеграции — 80–99%.
- Сверка с `app.asar` OpenCode Desktop 2.3.0: подтверждены карты require для
  main/window, отсутствие `ComposerPill` в main-сборке `@opencode/plugin/gui`,
  ownership-проверка `ctx.provide`/`ctx.main` и id плагина `modesmith`.
- Живая визуальная проверка кнопки в OpenCode Desktop агентом не выполнялась:
  требуется Reload плагина/перезапуск окна на стороне пользователя; в логах
  сервера плагин загружается без ошибок, MCP отдаёт 24 инструмента.

## Рекомендации по приоритету

1. Перезагрузить/перезапустить OpenCode Desktop после установки `0.8.5` и
   проверить кнопку на старой и новой сессии; при ошибке — снять tooltip/строки
   `renderer.log`.
2. Перевести BB-плагин `runCli` на асинхронный запуск и убрать десятки
   синхронных spawn'ов из горячих RPC.
3. Закрепить Origin/token-политику HTTP MCP и защиту heartbeat от PID reuse.
4. Добавить в CI smoke-проверку GUI-плагина на реальном OpenCode Desktop
   (или headless-эквиваленте), чтобы такие несовместимости ловились до релиза.
