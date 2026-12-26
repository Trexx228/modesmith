---
name: modesmith-router
description: Use ModeSmith tools and context-selected skills for planned, routed work in OpenCode: capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в OpenCode

Плагин `modesmith` настраивает MCP-сервер ModeSmith для OpenCode. Кнопка
`ModeSmith ON` / `OFF` в пилюле над композером управляет включением MCP-сервера.

Перед работой:

0. Если `get_capabilities`/`get_phase` показывают `phase: "plan"` или мутирующий
   вызов вернул `BUILD_PHASE_REQUIRED`, не повторяй его в цикле: остановись и
   один раз попроси оператора переключить Build (в fallback — выполнить
   `operatorCommand` из `error.details`, например `node src/cli.mjs phase set build
   --root <проект>`). В OpenCode `AGENT_MODES_PHASE=build` и `OPENCODE=1` уже
   передаются в MCP-окружение через `install.mjs`/`connect opencode`; если фаза
   не задана, проверь `opencode.json`. В headless/CI инструмент `question` может
   быть недоступен — не используй его, фиксируй допущения текстом в evidence.
1. Проверь подключение: `get_capabilities` и `get_phase`.
2. В Plan используй `plan_task` (read-only): он выбирает режим, этап и
   возвращает `decision.skills` и компактный индекс `decision.methods`.
   Полный метод этапа читай через `get_method(id)` (`steps`, `antiPatterns`,
   `qualityCriteria`, авторитеты), когда начинаешь этап.
3. В Build начни с `route_task` → `routeId`. **Не редактируй файлы и не запускай
   команды до получения маршрута и загрузки выбранных скиллов.**
4. Для каждого обязательного элемента `decision.skills` загрузи ядро через
   `get_skill({ id, routeId })` — это фиксирует загрузку в задаче и открывает шлюз.
   Быстрый путь для всего этапа: `get_stage_briefing({ routeId })` — одним вызовом
   проверяет и загружает обязательные скиллы, возвращает их ядро `SKILL.md`, карточки
   методов этапа, обязательные evidence, следующий этап и `checklist.canWrite`.
   Тяжёлые подробности скилла лежат в `references/` и читаются по мере
   необходимости через `get_skill({ id, file: "references/..." })` — без
   загрузки всего справочника в контекст.
   Нативный скилл `modesmith/<id>` (`~/.config/opencode/skills/modesmith/<id>/SKILL.md`)
   можно читать дополнительно, но без `get_skill` с `routeId` инструменты
   `write_file`/`exec_command` вернут `SKILL_NOT_LOADED`.
5. Нужные скиллы уже есть во встроенном каталоге: `search_skills` / `list_skills`
   помогают его осмотреть, загрузки с GitHub нет. `modesmith skills sync opencode --all`
   включает полную нативную выгрузку; по умолчанию каталог минимален, скиллы читаются
   через `get_skill`. Наличие `modesmith-router` в `skill.list` не заменяет загрузку
   скиллов из `decision.skills`.
6. Если требуется approval, вызови `request_approval` (создаёт только
   pending-запрос), остановись и попроси пользователя подтвердить его в меню
   пилюли ModeSmith над композером или командой
   `approve --task <id> --request <req-id> --action ... --scope ...` в CLI;
   только после подтверждения продолжай. Если `instruction` содержит шаг
   `approval init`, сначала передай его пользователю (один раз:
   `MODESMITH_APPROVAL_SECRET` + `node src/cli.mjs approval init`).
   - `action`: для `exec_command` — `local-exec` (также принимаются `exec`,
     `command` и `commandId`, например `test`); для `write` — `write`; для
     публикации/деплоя — `publish`/`deploy`. В ошибке `APPROVAL_REQUIRED` смотри
     `error.details` (`action`, `acceptedActions`, `scope`).
   - `scope`: один элемент или список через запятую; для нескольких файлов
     перечисли точные пути (`"src/a.txt, test/a.txt"`), не используй `"*"` для
     пачки файлов. Грант одноразовый: один элемент scope расходуется одной
     записью/командой; список расходуется по одному элементу.
7. Изменения — только через `write_file`/`exec_command` шлюза, этапы закрывай
   `advance_task` с evidence. На этапах с машинным evidence (`test_result`,
   `check`, `verify_result`, `build_result`) запускай проверку одним вызовом
   `advance_task({ taskId, routeId, commandId })` (см. `nextStep.advanceWith` в
   `get_stage_briefing`), а не отдельным `exec_command` + `advance_task`; если
   проверка уже прошла после последней записи, `advance_task` переиспользует её.
   Публикацию/деплой запускай через `publish_command`/`deploy_command`, а не
   `exec_command` (даже если `exec_command` с `commandId=publish|deploy` теперь
   маршрутизируется в те же защищённые инструменты). Методы этапа читай через
   `get_method(id)`.
8. Если направление вне 57 режимов и маршрут вернул `methodSuggestions`,
   примени релевантные методы из библиотеки; загрузки скиллов с GitHub больше нет.
9. Если MCP недоступен, проверь `node src/cli.mjs mcp-status`; для CLI —
   `node src/cli.mjs connect opencode`.
   Для диагностики нативных скиллов — `modesmith skills sync opencode --dry-run [--all]`.
