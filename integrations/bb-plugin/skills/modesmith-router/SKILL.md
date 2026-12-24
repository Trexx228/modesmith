---
name: modesmith-router
description: Use ModeSmith tools and context-selected skills for planned, routed work in BB: capabilities, plan, route, approvals, gateway, evidence and skills.
---

# ModeSmith в BB

Плагин `modesmith` настраивает MCP-сервер ModeSmith для OpenCode и даёт BB-команды
`bb modesmith status|pending|approve ...`. Мастер-тумблер `enabled` и strict-режим
управляют подключением MCP; панель ModeSmith показывает pending approvals по всем
проектам/workspace с `.agent/modes`.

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
5. Если скилл не найден, используй `search_skills` / `ensure_skill` (только
   `verified`) или `node src/cli.mjs skills sync opencode --all` (полная нативная
   выгрузка; по умолчанию каталог остаётся минимальным, скиллы читаются через `get_skill`).
6. Если требуется approval, вызови `request_approval` (создаёт только
   pending-запрос), остановись и попроси пользователя подтвердить его командой
   `bb modesmith pending` → `bb modesmith approve --task <id> --request <req-id>
   --action ... --scope ...` (или `approve ...` в CLI); только после
   подтверждения продолжай.
7. Изменения — только через `write_file`/`exec_command` шлюза, этапы закрывай
   `advance_task` с evidence. Методы этапа читай через `get_method(id)`.
8. Если скиллов не хватает (`skillGap`), следуй протоколу: `methodSuggestions`,
   затем поиск кандидатов на GitHub и установка через `ensure_skill`/`acquire_skill`
   (только `verified`).
9. Диагностика: `bb modesmith status`, `node src/cli.mjs mcp-status`,
   `node src/cli.mjs skills sync opencode --dry-run`.
