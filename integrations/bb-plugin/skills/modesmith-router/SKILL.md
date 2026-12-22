---
name: modesmith-router
description: Use ModeSmith MCP tools and context-selected skills for routed work in BB threads: capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в BB

Плагин `modesmith` настраивает MCP-сервер ModeSmith для OpenCode и добавляет
команды `bb modesmith`.

Перед рабочей задачей:

1. Проверь инструменты `modesmith`: `get_capabilities` и `get_phase`.
2. В Plan используй `plan_task` (read-only), чтобы получить режим, этап,
   документы, методы и `skills`.
3. В Build начни с `route_task` → `routeId`. Если шлюз требует approval,
   вызови `request_approval` (создаёт только pending-запрос), остановись и
   попроси пользователя подтвердить его командой `bb modesmith pending` →
   `bb modesmith approve --task <id> --request <req-id> --action ... --scope ...`
   (или `approve ...` в CLI); только после подтверждения продолжай. Изменения —
   только через `write_file`/`exec_command` шлюза, этапы закрывай `advance_task`
   с evidence.
4. Скиллы из `decision.skills` читай через `get_skill(id)`: это встроенные
   скиллы режима и локальные скиллы пользователя, подобранные под контекст
   задачи. Полный список и поиск — `list_skills` / `search_skills`.
5. Если в решении есть `skillGap`, следуй его протоколу: сначала
   `methodSuggestions`, затем поиск кандидатов на GitHub и установка через
   `ensure_skill`/`acquire_skill` (активируется только `verified`).
6. Методы читай через `get_method(id)`.
7. Настройки `strict` и подключение: `bb modesmith status|connect|disconnect`;
   мастер-тумблер — `bb modesmith enable|disable` или кнопка в композере.
