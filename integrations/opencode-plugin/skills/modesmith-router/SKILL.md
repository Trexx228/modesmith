---
name: modesmith-router
description: Use ModeSmith tools and context-selected skills for planned, routed work in OpenCode: capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в OpenCode

Плагин `modesmith` настраивает MCP-сервер ModeSmith для OpenCode. Кнопка
`ModeSmith ON` / `OFF` в пилюле над композером управляет включением MCP-сервера.

Перед работой:

1. Проверь подключение: `get_capabilities` и `get_phase`.
2. В Plan используй `plan_task` (read-only): он выбирает режим, этап и
   возвращает `decision.skills` и компактный индекс `decision.methods`.
   Полный метод этапа читай через `get_method(id)` (`steps`, `antiPatterns`,
   `qualityCriteria`, авторитеты), когда начинаешь этап.
3. В Build начни с `route_task` → `routeId`. **Не редактируй файлы и не запускай
   команды до получения маршрута и загрузки выбранных скиллов.**
4. Для каждого обязательного элемента `decision.skills` загрузи ядро через
   `get_skill({ id, routeId })` — это фиксирует загрузку в задаче и открывает шлюз.
   Тяжёлые подробности скилла лежат в `references/` и читаются по мере
   необходимости через `get_skill({ id, file: "references/..." })` — без
   загрузки всего справочника в контекст.
   Нативный скилл `modesmith/<id>` (`~/.config/opencode/skills/modesmith/<id>/SKILL.md`)
   можно читать дополнительно, но без `get_skill` с `routeId` инструменты
   `write_file`/`exec_command` вернут `SKILL_NOT_LOADED`.
5. Если скилл не найден или не загружен, исправь это до продолжения:
   `search_skills` / `ensure_skill` (устанавливай только `verified`), либо
   `modesmith skills sync opencode --all` (полная нативная выгрузка; по умолчанию
   каталог минимален, скиллы читаются через `get_skill`). Наличие `modesmith-router` в `skill.list`
   не заменяет загрузку скиллов из `decision.skills`.
6. Если требуется approval, вызови `request_approval` (создаёт только
   pending-запрос), остановись и попроси пользователя подтвердить его в меню
   пилюли ModeSmith над композером или командой
   `approve --task <id> --request <req-id> --action ... --scope ...` в CLI;
   только после подтверждения продолжай.
7. Изменения — только через `write_file`/`exec_command` шлюза, этапы закрывай
   `advance_task` с evidence. Методы этапа читай через `get_method(id)`.
8. Если скиллов не хватает (`skillGap`), следуй протоколу: `methodSuggestions`,
   затем поиск кандидатов на GitHub и установка через `ensure_skill`/`acquire_skill`
   (только `verified`).
9. Если MCP недоступен, проверь `bb modesmith status` или
   `node src/cli.mjs mcp-status`; для CLI — `node src/cli.mjs connect opencode`.
   Для диагностики нативных скиллов — `modesmith skills sync opencode --dry-run [--all]`.
