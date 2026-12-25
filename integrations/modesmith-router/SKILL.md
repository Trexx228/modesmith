---
name: modesmith-router
description: Use ModeSmith tools for planned, routed work in MCP-capable ADEs (Claude Code, Codex, Cursor): capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в MCP-клиенте

MCP-сервер `modesmith` даёт инструменты для планирования, маршрутизации,
подтверждений и шлюза записи. Точка входа — `get_capabilities` и `get_phase`.

В Claude Code инструменты этого MCP-сервера называются
`mcp__plugin_modesmith_modesmith__<tool>` (например,
`mcp__plugin_modesmith_modesmith__get_capabilities`,
`mcp__plugin_modesmith_modesmith__route_task`,
`mcp__plugin_modesmith_modesmith__write_file`,
`mcp__plugin_modesmith_modesmith__advance_task`). Ниже для краткости используются
bare-имена — вызывай соответствующий инструмент с этим префиксом.

Перед работой:

1. Проверь подключение: `get_capabilities` и `get_phase`.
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
   `SKILL.md`, карточки методов этапа, обязательные evidence, следующий этап и
   `checklist.canWrite`. Тяжёлые подробности скилла лежат в `references/` и
   читаются через `get_skill({ id, file: "references/..." })`.
   Без `get_skill` с `routeId` шлюзовые `write_file`/`exec_command` вернут
   `SKILL_NOT_LOADED`.
5. Нужные скиллы уже есть во встроенном каталоге: `search_skills` / `list_skills`
   помогают его осмотреть, загрузки с GitHub нет. Наличие `modesmith-router` в
   списке скиллов не заменяет загрузку скиллов из `decision.skills`.
6. Если требуется approval, вызови `request_approval` (создаёт только
   pending-запрос), остановись и попроси пользователя подтвердить его командой
   `approve --task <id> --request <req-id> --action ... --scope ...` в CLI;
   только после подтверждения продолжай.
7. Изменения — только через `write_file`/`exec_command` шлюза, этапы закрывай
   `advance_task` с evidence. Методы этапа читай через `get_method(id)`.
8. Если направление вне 57 режимов и маршрут вернул `methodSuggestions`,
   примени релевантные методы из библиотеки.
9. Если MCP недоступен, проверь `node src/cli.mjs mcp-status --client <claude|cursor|codex|opencode>`
   и `node src/cli.mjs doctor --root <проект>`; для настройки клиента —
   `node src/cli.mjs connect <claude|cursor|codex|opencode> --root <проект>`.
