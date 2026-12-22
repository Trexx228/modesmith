# ModeSmith BB plugin

Тонкий адаптер BB ↔ ModeSmith:

- при загрузке плагина настраивает MCP `modesmith` в OpenCode (`connect opencode --root <repo>`), с бэкапом конфига;
- при выгрузке/отключении удаляет запись ModeSmith из конфига OpenCode (`disconnect opencode`), не трогая остальные ключи;
- настройка `strict` (boolean, по умолчанию false) добавляет deny-правила OpenCode для нативных `shell/edit/webfetch/websearch/browser/subagent`; при выключении strict или disconnect плагин снимает только добавленные им правила (сторонние permissions сохраняются); меняется через настройки плагина, после изменения — reload плагина и новый тред;
- CLI `bb modesmith status|connect [--strict]|disconnect`, RPC/UI статус, скилл `modesmith-router`.

Ограничения прототипа:
- проект без `.agent/modes/profile.json` (или `AGENT_MODES_PROFILE`) получит `PROJECT_REQUIRED` — auto-bootstrap профиля проекта пока не реализован автоматически; создайте локальный профиль командой `node <repo>/src/cli.mjs init-profile --root <проект>` (генерирует `.agent/modes/profile.json` по package.json/git remote/имени каталога, supports `--dry-run`);
- настройка `strict` читается при загрузке плагина; после изменения нужен reload плагина и новый тред.

Ядро ModeSmith остаётся в основном репозитории; плагин не дублирует маршрутизацию, политику или шлюз.
