# ModeSmith BB plugin

Тонкий адаптер BB ↔ ModeSmith:

- при загрузке/включении плагина настраивает MCP `modesmith` для OpenCode-тредов BB (`connect opencode --root <repo>`), с бэкапом конфига; ядро ModeSmith и адаптеры BB/OpenCode/Claude Code/Cursor/Codex/universal равноправны, а интерфейс BB показывает нейтральный статус ModeSmith MCP;
- **мастер-фичтогл `enabled`** (boolean, по умолчанию `true`) в настройках плагина и на странице ModeSmith: выключение вызывает `disconnect` и убирает MCP-запись, включение возвращает; переключение применяется сразу;
- настройка `strict` (boolean, по умолчанию true) добавляет deny-правила OpenCode для нативных `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`; при выключении strict или disconnect плагин снимает только добавленные им правила (сторонние permissions сохраняются); выключение передаёт `connect opencode --no-strict`;
- CLI `bb modesmith status|pending|approve ...|reject ...|enable|disable|connect [--strict|--no-strict]|disconnect`, RPC/UI-кнопки, страница статуса, композер-кнопка `ModeSmith ON/OFF` и скилл `modesmith-router`;
- страница ModeSmith переработана под пользовательские сценарии: компактная шапка со статус-бейджами, версией runtime и единственной кнопкой «Обновить runtime» (видна на всех вкладках), переключатели ModeSmith/строгий режим, вкладки «Проект» / «Подтверждения» / «Политика» / «Библиотека» / «Диагностика» (фиксированное окно одного размера с внутренним скроллом), выбор workspace BB, чек-лист готовности проекта (MCP, профиль проекта, скиллы, `doctor`) с действиями в один клик (`modesmith_init_profile`, `modesmith_connect`, `modesmith_sync_skills`), активная задача и сворачиваемый список последних задач, запросы на подтверждение с кнопками «Подтвердить»/«Отклонить» (список обновляется автоматически), просмотр эффективной политики и аудита, браузер встроенных режимов/методов/скиллов, путь runtime в диагностике, предупреждения и JSON только по запросу; лишние кнопки «Обновить» для ручного перечитывания данных убраны;
- `connect opencode` по умолчанию держит нативный каталог `modesmith/` минимальным: скиллы режимов загружаются по маршруту через MCP `get_skill`; `--all` / `MODESMITH_NATIVE_SKILLS=all` включает полную нативную синхронизацию
  (`~/.config/opencode/skills/modesmith/<id>/SKILL.md`); `disconnect` очищает управляемый каталог.
- `bb modesmith pending [--tasks-dir <dir>]` показывает pending-запросы approvals; `bb modesmith approve ...` подтверждает запрос от имени пользователя, `bb modesmith reject ...` отклоняет pending-запрос без создания grant (`modesmith reject --task <id> --request <req-id>`). Для подтверждения нужен пользовательский `MODESMITH_APPROVAL_SECRET`, заранее настроенный через `node src/cli.mjs approval init` в терминале пользователя; без него CLI/UI вернёт `APPROVAL_SECRET_REQUIRED`, и агент не сможет сам выдать grant. В проекте политика по умолчанию не разрешает `exec_command` (`exec.allow` пуст) — команды хоста требуют явного allow в `.agent/modes/policy.json`.
- Устойчивость к обновлениям BB: bootstrap runtime, создание RPC-контракта (`defineRpcContract`) через namespace-импорт SDK и регистрация `settings`/`rpc`/`cli`/`onDispose` изолированы — сбой bootstrap или отсутствие/изменение части API не роняет плагин, а переводит его в деградированный режим с диагностикой в `~/.modesmith/bb-plugin-health.json` и предупреждениями в `modesmith_status`. Проверяются возможности API, а не версия BB; `doctor` показывает предупреждения из `bb-plugin-health.json` с префиксом `[bb]`, а страница ModeSmith выводит bootstrapError/warnings регистрации и ошибки CLI в разделе «Диагностика». Регистрация страницы и кнопки композера проверяет наличие `app.slots.navPanel`/`app.composer.customize` и изолирована try/catch; страница и кнопка дополнительно обёрнуты в React error boundary (`UiBoundary`), чтобы ошибка рендера показывала локальное предупреждение, а не ломала UI BB; импорт `@get-bb/plugin-sdk/app` идёт через namespace, `definePluginApp`/`useRpc` проверяются на наличие, а без RPC hook интерфейс получает типизированную безопасную заглушку с ошибкой вместо падения модуля.
- Панель «Запросы на подтверждение»: ручной ввод пути не нужен; pending-запросы собираются по всем проектам и workspace/worktree BB, где есть `.agent/modes` (`bb.sdk.projects.sidebarBootstrap`, fallback `projects.list`), группируются по проекту/пути, обновляются автоматически (10 с); при отсутствии запросов показывается компактная строка, список проверенных проектов раскрывается по клику; ошибка одного пути не скрывает запросы остальных.

## Установка

Требуется Node.js 22+ (корень проекта dependency-free; BB-плагин ставит только `zod` в runtime и
`@get-bb/plugin-sdk`/TypeScript-типы в devDependencies).

Из BB (GitHub, без клонирования репозитория):

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

Из локального чекаута:

```powershell
bb plugin install path:<modesmith-root> --plugin modesmith
```

Плагин сам находит ModeSmith: переменные `MODESMITH_HOME` / `AGENT_MODES_HOME`, чекаут рядом
(`integrations/bb-plugin` → корень репозитория) или runtime в `~/.modesmith/runtime`. Если
чекаута нет, runtime клонируется из GitHub по закреплённому commit-пину (метка `bb-plugin/v1.4.1`)
(`MODESMITH_REPO_COMMIT` (алиас `MODESMITH_REPO_REF`) переопределяет commit, `MODESMITH_REPO_URL`, `MODESMITH_RUNTIME_DIR`,
`MODESMITH_GIT` — остальные параметры). Поэтому плагин работает и после установки из
git/маркетплейса без ручной настройки путей.

## Обновление

- Версия runtime-пина и установка — в разделе [«Installing plugins (user guide)»](../../docs/reference.md#installing-plugins-user-guide) справочника.
- В шапке страницы ModeSmith (перед глазами на любой вкладке) показаны версия/коммит runtime и кнопка **«Обновить runtime»** (обновляет `~/.modesmith/runtime` из закреплённого commit-пина `RUNTIME_UPDATE_COMMIT`, тег остаётся меткой). Оставшийся `runtime.previous` от прерванного обновления больше не требует ручного восстановления: здоровый runtime очищает устаревшую копию, сломанный автоматически восстанавливается из неё, а повторное нажатие кнопки повторяет восстановление, если первая попытка не удалась. Бейдж статуса показывает «Требует внимания» вместо `Degraded`, а «Строгий режим» — только при реально подключённых strict-правилах.
- Самообновление OpenCode GUI-плагина выполняется при запуске Desktop-клиента (фоновая проверка закреплённого релиза; `MODESMITH_PLUGIN_AUTO_UPDATE=0` отключает) и вручную из меню кнопки `ModeSmith ON/OFF` («Обновить плагин из GitHub»).

## Ограничения

- Проект без `.agent/modes/profile.json` (или `AGENT_MODES_PROFILE`) вернёт `PROJECT_REQUIRED`:
  авто-bootstrap профиля проекта пока не реализован. Профиль создаётся командой
  `node <root>/src/cli.mjs init-profile --root <проект>` (создаёт `.agent/modes/profile.json` по
  package.json/git remote/эвристикам, поддерживает `--dry-run`).
- `strict` меняется через настройки плагина или `bb plugin config modesmith set strict true`; после
  смены настроек BB перезагружает плагин, новые треды подхватывают MCP-конфигурацию.
- Плагин не дублирует Plan/Build BB: фаза и approvals берутся у среды, ModeSmith — слой режимов,
  методов, политики, шлюза и evidence.
- `modesmith` — публичный репозиторий; профили реальных проектов и секреты в него не коммитятся.
