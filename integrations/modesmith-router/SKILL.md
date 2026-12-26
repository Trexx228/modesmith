---
name: modesmith-router
description: Use ModeSmith tools for planned, routed work in MCP-capable ADEs (Claude Code, Codex, Cursor): capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в MCP-клиенте

MCP-сервер `modesmith` даёт инструменты для планирования, маршрутизации,
подтверждений и шлюза записи. Точка входа — `get_capabilities` (и `get_phase`,
только если в `capabilities.phase` нет явного `build`).

В Claude Code инструменты этого MCP-сервера называются
`mcp__plugin_modesmith_modesmith__<tool>` (например,
`mcp__plugin_modesmith_modesmith__get_capabilities`,
`mcp__plugin_modesmith_modesmith__route_task`,
`mcp__plugin_modesmith_modesmith__write_file`,
`mcp__plugin_modesmith_modesmith__advance_task`). Ниже для краткости используются
bare-имена — вызывай соответствующий инструмент с этим префиксом.

Перед работой:

0. Если `get_capabilities`/`get_phase` показывают `phase: "plan"` или мутирующий
   вызов вернул `BUILD_PHASE_REQUIRED`, не повторяй его в цикле: остановись и
   один раз попроси оператора переключить Build (в fallback — выполнить
   `operatorCommand` из `error.details`, например `node src/cli.mjs phase set build
   --root <проект>`). В OpenCode `AGENT_MODES_PHASE=build` и `OPENCODE=1` уже
   передаются в MCP-окружение через `connect opencode`; если фаза не задана,
   проверь `opencode.json`. В headless/CI `question` возвращает stub-подсказку
   вместо ошибки — не повторяй вопрос, фиксируй допущения текстом в evidence.
1. Проверь подключение одним вызовом `get_capabilities`; если в
   `capabilities.phase` нет явного `build` (локальный fallback), дополнительно
   вызови `get_phase`.
2. В Plan используй `plan_task` (read-only): он выбирает режим, этап и
   возвращает `decision.skills` и компактный индекс `decision.methods`.
   Полный метод этапа читай через `get_method(id)` (`steps`, `antiPatterns`,
   `qualityCriteria`, авторитеты), когда начинаешь этап.
3. В Build начни с `route_task` → `routeId`. **Не редактируй файлы и не запускай
   команды до получения маршрута и загрузки выбранных скиллов.**
4. Для каждого обязательного элемента `decision.skills` загрузи ядро через
   `get_skill({ id, routeId })` — это фиксирует загрузку в задаче и открывает
   шлюз. Быстрый путь для всего этапа: `get_stage_briefing({ routeId })` —
   одним вызовом проверяет и загружает обязательные скиллы, возвращает их ядро
   `SKILL.md`, компактные карточки методов этапа (полный текст — `get_method`),
   обязательные evidence, следующий этап и `checklist.canWrite`. Тяжёлые
   подробности скилла лежат в `references/` и читаются через
   `get_skill({ id, file: "references/..." })`.
   Без `get_skill` с `routeId` шлюзовые `write_file`/`exec_command` вернут
   `SKILL_NOT_LOADED`.
5. Нужные скиллы уже есть во встроенном каталоге: `search_skills` / `list_skills`
   помогают его осмотреть, загрузки с GitHub нет. Наличие `modesmith-router` в
   списке скиллов не заменяет загрузку скиллов из `decision.skills`.
   `list_methods`/`search_methods`/`methods_due` возвращают компактный
   индекс/отчёт; полный метод читай через `get_method(id)`.
6. Если требуется approval, вызови `request_approval` (создаёт только
   pending-запрос), остановись и попроси пользователя подтвердить его командой
   `approve --task <id> --request <req-id> --action ... --scope ...` в CLI;
   только после подтверждения продолжай. `connect opencode --strict` сам
   инициализирует approval-секрет (из `MODESMITH_APPROVAL_SECRET` или
   сгенерированный файл рядом с `approval.json`); если `instruction` всё же
   содержит шаг `approval init`, передай его пользователю один раз.
   - `action`: для `exec_command` — `local-exec` (также принимаются `exec`,
     `command` и `commandId`, например `test`); для `write` — `write`; для
     публикации/деплоя — `publish`/`deploy`. В ошибке `APPROVAL_REQUIRED` смотри
     `error.details` (`action`, `acceptedActions`, `scope`).
   - `scope`: один элемент или список через запятую; для нескольких файлов
     перечисли точные пути (`"src/a.txt, test/a.txt"`), не используй `"*"` для
     пачки файлов. Грант одноразовый: один элемент scope расходуется одной
     записью/командой; список расходуется по одному элементу. Исключение —
     `test` (`action: "test"` или `local-exec` со scope `test`): он действует
     повторно для `commandId="test"` в пределах текущего routeId и этапа, после
     смены этапа нужно новое подтверждение.
7. Изменения — только через `write_file`/`edit_file`/`exec_command` шлюза:
   для небольших правок существующих файлов используй `edit_file`
   (`edits: [{oldText,newText,all?}]`) вместо полной перезаписи `write_file`.
   Большие файлы читай диапазоном `read_range`, шаблонный поиск — `search_regex`
   (`contextLines`/`glob`), а не полным `read_file`. Этапы закрывай `advance_task`
   с evidence; preflight до запуска `commandId` проверяет evidence/грант.
   На этапах с машинным evidence (`test_result`,
   `check`, `verify_result`, `build_result`) запускай проверку одним вызовом
   `advance_task({ taskId, routeId, commandId })` (см. `nextStep.advanceWith` в
   `get_stage_briefing`), а не отдельным `exec_command` + `advance_task`; если
   проверка уже прошла после последней записи, `advance_task` переиспользует её.
   Публикацию/деплой запускай через `publish_command`/`deploy_command`, а не
   `exec_command` (даже если `exec_command` с `commandId=publish|deploy` теперь
   маршрутизируется в те же защищённые инструменты). Методы этапа читай через
   `get_method(id)`.
8. Если направление вне 57 режимов и маршрут вернул `methodSuggestions`,
   примени релевантные методы из библиотеки.
9. Если MCP недоступен, проверь `node src/cli.mjs mcp-status --client <claude|cursor|codex|opencode>`
   и `node src/cli.mjs doctor --root <проект>`; для настройки клиента —
   `node src/cli.mjs connect <claude|cursor|codex|opencode> --root <проект>`.
