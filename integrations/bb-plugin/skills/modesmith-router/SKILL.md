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
5. Нужные скиллы уже есть во встроенном каталоге: `search_skills` / `list_skills` помогают осмотреть каталог, загрузки с GitHub нет. Пользователь может выполнить `node src/cli.mjs skills sync opencode --all` (полная нативная выгрузка; по умолчанию каталог остаётся минимальным, скиллы читаются через `get_skill`).
6. Если требуется approval, вызови `request_approval` (создаёт только
   pending-запрос), остановись и попроси пользователя подтвердить его командой
   `bb modesmith pending` → `bb modesmith approve --task <id> --request <req-id>
   --action ... --scope ...` (или `approve ...` в CLI); только после
   подтверждения продолжай. `test`-грант (`action: "test"` или `local-exec`
   со scope `test`) переиспользуется для `commandId="test"` в пределах
   текущего routeId и этапа; после смены этапа нужно новое подтверждение.
7. Изменения — только через `write_file`/`edit_file`/`preview_changes`/`apply_changes`/`exec_command` шлюза:
   для небольших правок существующих файлов используй `edit_file`
   (`edits: [{oldText,newText,all?}]`) вместо полной перезаписи `write_file`.
   Чтобы не читать десятки файлов целиком, сначала смотри `project_map`
   (файлы, заголовки, символы), а точечный поиск делай через `search_snippets`
   (сниппет с контекстом, ближайшим заголовком/символом и диапазоном строк) или
   `search_regex` (`contextLines`/`glob`); большие файлы читай `read_range`.
   При `hint` от `read_file`/`search_files` переходи на указанный инструмент.
   Несколько файлов/правок применяй одним change set: `preview_changes`
   (dry-run diff, blockers, approvals) → `request_approval` с action="write" и
   scope-списком путей → `apply_changes` (атомарно, общий `changeSetId`,
   backup/rollback). Этапы закрывай `advance_task` с evidence; перед этим проверяй
   evidence через `verify_evidence` (`verified`/`blockers`, учитывая opt-in
   `evidencePolicy`); preflight до запуска `commandId` проверит evidence/грант.
   Публикацию/деплой запускай через `publish_command`/`deploy_command`, а не
   `exec_command`. Секреты/URL для публикации не читай из `.env` (политика
   обычно запрещает): передавай имена секретов vault через `secrets` или
   используй окружение/запроси у владельца; значения не выводи в чат/evidence.
   Методы этапа читай через `get_method(id)`;
   `list_methods`/`search_methods`/`methods_due` возвращают компактный
   индекс/отчёт.
8. Если направление вне 57 режимов и маршрут вернул `methodSuggestions`,
   примени релевантные методы из библиотеки; загрузки скиллов с GitHub больше нет.
9. Диагностика: `bb modesmith status`, `node src/cli.mjs mcp-status`,
   `node src/cli.mjs skills sync opencode --dry-run`.
