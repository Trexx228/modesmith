---
name: modesmith-router
description: Use ModeSmith MCP tools for routed work in BB threads: capabilities, plan, route, approvals, gateway and evidence.
---

# ModeSmith в BB

Плагин `modesmith` настраивает MCP-сервер ModeSmith для OpenCode.

Перед рабочей задачей:

1. Проверь инструменты `modesmith`: `get_capabilities` и `get_phase`.
2. В Plan используй `plan_task` (read-only), чтобы получить режим, этап, документы, методы и `skills`.
3. В Build начни с `route_task` → `routeId`; подтверждения записывай через `approve_task`, изменения — только через `write_file`/`exec_command` шлюза, этапы закрывай `advance_task` с evidence.
4. Встроенные скиллы читай через `get_skill`, методы — через `get_method`.
5. Настройки `strict` и подключение: `bb modesmith status|connect|disconnect`; после смены настроек перезапусти плагин и начни новый тред.
