---
name: modesmith-router
description: Use ModeSmith tools and context-selected skills for planned, routed work in OpenCode: capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в OpenCode

Плагин `modesmith` настраивает MCP-сервер ModeSmith для OpenCode. Пилюля
`ModeSmith ON` / `OFF` над композером включает и выключает этот MCP-сервер.

Перед рабочей задачей:

1. Проверь инструменты `modesmith`: `get_capabilities` и `get_phase`.
2. В Plan используй `plan_task` (read-only): он вернёт режим, этап, документы,
   методы и `decision.skills`.
3. В Build начни с `route_task` → `routeId`. Если шлюз требует approval,
   вызови `request_approval` (создаёт только pending-запрос), остановись и
   попроси пользователя подтвердить его в меню пилюли ModeSmith над композером
   или командой `approve --task <id> --request <req-id> --action ... --scope ...`
   в CLI; только после подтверждения продолжай. Изменения — только через
   `write_file`/`exec_command` шлюза, этапы закрывай `advance_task` с evidence.
4. Скиллы из `decision.skills` читай через `get_skill(id)`: это встроенные
   скиллы режима и локальные скиллы пользователя, подобранные под контекст
   задачи. Полный список и поиск — `list_skills` / `search_skills`.
5. Если в решении есть `skillGap`, следуй его протоколу: сначала
   `methodSuggestions`, затем поиск кандидатов на GitHub и установка через
   `ensure_skill`/`acquire_skill` (активируется только `verified`).
6. Методы читай через `get_method(id)`.
7. Если тумблер или MCP недоступны, проверь `bb modesmith status` или
   `node src/cli.mjs mcp-status`; для CLI — `node src/cli.mjs connect opencode`.
