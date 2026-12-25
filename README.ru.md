# ModeSmith

[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

**ModeSmith** (`modesmith`) — переносимый слой агентских режимов над любой ADE: пользователь формулирует задачу обычной фразой, агент извлекает слоты намерения, а скрипт детерминированно выбирает режим, этап, область проекта, пакеты качества и нужные документы, проверяет ограничения, ведёт состояние и не даёт пропустить evidence.

Система не заменяет языковую модель и не угадывает смысл регулярками. Граница ответственности такая:

- **Агент (модель)** понимает фразу, заполняет строгую карточку маршрута, задаёт при необходимости один точный вопрос и выполняет этапы.
- **Скрипт** проверяет карточку по реестру, применяет матрицу `action + object`, учитывает уверенность и риск, проверяет проектные гаранты, выдаёт уточнение или блокировку, хранит состояние, evidence и approvals.
- **ADE** остаётся хозяином исполнения: модель, нативные инструменты, песочница, Plan/Build, секреты и глобальные политики. ModeSmith не отменяет их.
- **Проект** приносит свой профиль: области, команды, ограничения, гаранты и политику подтверждений. Один и тот же режим работает в Android-приложении, веб-портале, десктопе и конвейере данных.

## Что уже работает в 1.0.0

| Возможность | Состояние |
|---|---|
| Маршрутизация `action + object → режим` | Реализовано: 57 режимов, 19 пакетов качества, 12 профилей проектов; словарь 15 действий × 62 объектов |
| Уточнения | Один вопрос с вариантами, лимит одного раунда на попытку |
| Проектные гаранты | Реализовано: `DEMO-N`, `content_validation`, `scope_check`, `release_gate_checks` |
| Evidence | Реализовано: строки и структурированные типы `command`, `file`, `url`, `text` |
| Approvals | Реализовано: журнал `approve`, одноразовый `grant` для переходов |
| Plan / Build и среда | Реализовано: capability detection — проверка функций BB/OpenCode (Plan/Build, approvals, права), матрица `native`/`adapter`/`fallback`/`unavailable`; собственный `phase.json` только fallback |
| Policy engine | Реализовано: встроенная политика + `.agent/modes/policy.json` (пути, команды, секреты, exec) |
| Инструменты чтения | Реализовано: `list_dir`, `read_file`, `search_files` с учётом политики и containment |
| Шлюз действий | Реализовано: `write_file` и `exec_command` для именованных команд профиля с `routeId`, правами, policy, approvals и аудитом |
| Команды | Реализовано: `exec_command` запускает именованные команды профиля на хосте под `routeId`, правами, policy, approvals и аудитом; Docker-песочница удалена (изоляция — на стороне ADE) |
| Секреты | OS keychain (`secret-tool` Linux / `security` macOS) при наличии; иначе экспериментальный fallback: локальный AES-256-GCM vault, CLI `secrets`, инъекция в процесс по имени, редактирование вывода |
| MCP | Реализовано: только stdio (HTTP-транспорт удалён, ADR 0001) |
| Каталог скиллов | Реализовано: 114 встроенных скиллов (53 собственных и 61 внешний) с манифестами и лицензиями; маршрут выдаёт `decision.skills` (`skillRefs`/`optionalSkillRefs`); загрузки с GitHub по требованию нет |
| Библиотека методов | Реализовано: 18 доменов, 114 методов, 110 авторитетных источников, ревизионный учёт; маршрут отдаёт `methods` этапа |
| Eval | Реализовано: 310 сценариев роутера и eval классификатора по predictions |
| Плагины и обновление | Реализовано: BB-адаптер; OpenCode Psychoscript-плагин (GUI-пилюля в Desktop, server-часть в списке плагинов сервера/веб-версии, TUI `/modesmith`), approvals и «Обновить плагин из GitHub»; установщик, runtime bootstrap и обновление runtime |
| Подключение к ADE, установщик, слоистый конфиг | Частично: плагины BB/OpenCode, универсальный кросс-платформенный плагин `integrations/universal-plugin` и `connect claude\|cursor\|codex\|generic` подключают MCP и скилл `modesmith-router` к любой MCP-совместимой ADE; слоистая policy и локальные профили проектов |

## Быстрый старт

Требуется Node.js 22+ (проверено на 26; матрица CI: 22/24/26), внешних зависимостей нет.
Статус 1.0.0: CI проверяет Ubuntu и Windows × Node 22/24/26, включая job `plugin` со smoke OpenCode-плагина; релизный тег `bb-plugin/v1.0.0` ставится на `HEAD` после зелёного CI, проверка — `npm run release:guard`; чек-лист и результаты — [docs/release-1.0.md](docs/release-1.0.md), история CI — [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md).

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

Документация:

- [ROUTER.md](ROUTER.md) — протокол для агента;
- [catalog/routing/classifier-guide.md](catalog/routing/classifier-guide.md) — как заполнять слоты;
- [docs/integration.md](docs/integration.md) — подключение к рабочим проектам;
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP, шлюз и каталог скиллов;
- [docs/architecture.md](docs/architecture.md) — архитектура и решения;
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — добавление режима.

## Установка плагинов для пользователей

### OpenCode (Psychoscript-плагин ModeSmith: GUI, server и TUI)

Требования: OpenCode 2.6.5 (Psychoscript GUI contract 1.22), Node.js 22+, `git` в `PATH` и доступ к GitHub при первой установке (либо уже готовый runtime). Пилюля над композером работает в Desktop-приложениях; веб-версия сервера не запускает внешние GUI-плагины с удалённого сервера, поэтому показывает ModeSmith как серверный плагин в «Настройки → Плагины» и `/api/plugin`, а в TUI доступна команда `/modesmith` со статусом.

1. **Установка из клона репозитория:**

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

Если клона нет, скачайте один установщик — он подтянет файлы плагина и runtime из GitHub:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs
node install-modesmith.mjs
opencode reload
```

2. **Что делает установщик:** копирует `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs` и `package.json` в `~/.config/opencode/plugins/modesmith` (legacy-установка с экспортом `./gui-experimental.cjs` мигрирует: старые `gui-experimental*.cjs` удаляются); записывает `~/.modesmith/opencode-plugin.json` (`root`, `target`, `skillsDir`); ставит `modesmith-router` в `~/.config/opencode/skills/modesmith-router/SKILL.md`; по умолчанию держит нативный каталог `modesmith/` минимальным (скиллы маршрута читаются через MCP `get_skill`), `--all-skills` включает полную синхронизацию; при отсутствии runtime клонирует `~/.modesmith/runtime` из закреплённого commit-пина (тег `bb-plugin/v1.0.0` — релизная метка; нужны `node` и `git`; переопределения: `MODESMITH_NODE`, `MODESMITH_GIT`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`, `MODESMITH_REPO_COMMIT` (алиас `MODESMITH_REPO_REF`), `MODESMITH_RAW_BASE`, `MODESMITH_UPDATE_REF` (переопределения источника обновления плагина действуют только с `MODESMITH_TRUST_UPDATE_OVERRIDE=1`; по умолчанию — закреплённый релизный тег и SHA-256 из `checksums.json`), `OPENCODE_CONFIG`, `OPENCODE_SKILLS_DIR`).

3. **Первый запуск и проверка:** закройте и снова откройте OpenCode Desktop (или нажмите Reload у `modesmith` в «Расширения → Плагины») и выполните `opencode reload`. При первом запуске или после обновления файлов плагина OpenCode сбрасывает доверие по SHA и показывает окно **Enable plugin "ModeSmith"?** — нажмите **Enable** (или включите ModeSmith в «Настройки → Расширения → Плагины»), иначе пилюля не появится. После включения в Desktop над композером будет пилюля `ModeSmith ON`/`OFF` с меню: переключение MCP, pending approvals, **«Обновить плагин из GitHub»**, статус; доступны команды палитры и slash `/modesmith on|off|update|status|pending`. В серверной/веб-версии кнопки-пилюли нет (OpenCode web не загружает внешние GUI-плагины), но плагин виден в «Настройки → Плагины», `opencode plugin list` и `/api/plugin` с `features: { server: true, tui: true, gui: true }`; в терминале TUI команда `/modesmith` показывает статус. Если видно `ModeSmith !`, проверьте `~/.modesmith/opencode-plugin-health.json`, `~/.local/share/opencode/log/opencode.log` и `node src/cli.mjs doctor --client opencode`.

4. **Обновление плагина из GitHub:** выберите **«Обновить плагин из GitHub»** в меню пилюли (или повторите `install.mjs` — установка идемпотентна). Helper скачивает с `raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin` файлы `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json` и `SKILL.md`, проверяет манифест, экспорты, CommonJS-синтаксис `init.js`/`helper.js` и ESM-синтаксис `server.mjs`/`tui.mjs`, атомарно заменяет установленные файлы через временные с откатом при ошибке, удаляет устаревшие `gui-experimental*.cjs` и синхронизирует скиллы. После обновления перезапустите OpenCode или выполните Reload и подтвердите плагин кнопкой **Enable**, если OpenCode снова спросит доверие (хеш файлов изменился). Установщик без сети использует уже установленную валидную версию, но не ставит несовместимый legacy-бандл. Параметры: `--dry-run`, `--root <root>`, `--target <dir>`, `--skills-dir <dir>`, `--all-skills`, `--no-bootstrap`; удаление — удалить каталог плагина и `modesmith-router`, затем `opencode reload` (и при необходимости `node src/cli.mjs disconnect opencode`).

### BB (адаптер ModeSmith)

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

или из локального чекаута: `bb plugin install path:<modesmith-root> --plugin modesmith`. После установки откройте страницу **ModeSmith** в сайдбаре BB: вкладка «Проект» — готовность MCP/профиля/скиллов, «Подтверждения» — pending approvals, «Диагностика» — версия runtime и кнопка **«Обновить runtime»** (обновляет `~/.modesmith/runtime` из закреплённых `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT` с проверкой commit и откатом при расхождении). Если runtime не найден, BB-плагин клонирует его из закреплённого тега `bb-plugin/v1.0.0` (опубликован 2026-12-24; см. [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md)).

### Любой ADE (универсальный кросс-платформенный плагин)

`integrations/universal-plugin/` (Windows, macOS, Linux; Node.js 22+) подключает ModeSmith к любой MCP-совместимой ADE:

```powershell
node integrations/universal-plugin/install.mjs                         # auto: BB/OpenCode/Claude/Cursor/Codex/Windsurf/Gemini/VS Code
node integrations/universal-plugin/install.mjs --client cursor --root <проект>
node integrations/universal-plugin/install.mjs --client generic --config <файл> --format json --top-key mcpServers
node integrations/universal-plugin/install.mjs status --root <проект>
node integrations/universal-plugin/install.mjs uninstall --root <проект>
```

Плагин идемпотентно пишет MCP-конфиг (JSON `mcpServers`/`servers` через `--top-key` или managed TOML-блок) и скилл `modesmith-router`, делает бэкапы, поддерживает `--dry-run`, `--skill <файл>`, `--no-bootstrap`; без локального runtime клонирует `~/.modesmith/runtime` из закреплённого тега `bb-plugin/v1.0.0` (опубликован 2026-12-24). Подробности — [integrations/universal-plugin/README.md](integrations/universal-plugin/README.md).

## Как пользоваться сейчас

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor [--root <dir>] [--project <id>] [--client <claude|cursor|codex|opencode>]
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs capabilities [--root <dir>]
node src/cli.mjs phase show [--root <dir>]
node src/cli.mjs phase set <plan|build> [--root <dir>]
node src/cli.mjs status [--root <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs approval init|status [--file <path>]
node src/cli.mjs transition --task <id> --to <mode> --reason "<причина>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs secrets init|set <name>|list|remove <name> [--vault <file>]   # OS keychain или experimental fallback, ADR 0001
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs task pending
node src/cli.mjs task prune --older-than-days 30 [--apply]
node src/cli.mjs task cancel --task <id> [--reason "<причина>"]
node src/cli.mjs rollback --task <id> [--write-id <id>] [--root <dir>]
node src/cli.mjs preferences show
node src/cli.mjs setup plan --root <path>
node src/cli.mjs setup apply --root <path> [--apply] [--connect]
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode [--root <dir>] [--dry-run] [--all]
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs mcp-config --client <claude|cursor|codex|generic> [--root <dir>] [--library <dir>]
node src/cli.mjs connect <claude|cursor|codex|generic> [--root <dir>] [--library <dir>] [--dry-run]
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node integrations/universal-plugin/install.mjs [--client auto|bb|opencode|claude|cursor|codex|generic] [--root <проект>] [--dry-run]
```

`plan` — read-only режим для Plan mode: возвращает маршрут, документы и вопросы, но ничего не пишет и не выдаёт `routeId`. `route --save`/`route_task` — Build: создаёт задачу и выдаёт `routeId`, который требуется шлюзу действий.

Все команды печатают JSON. Ошибки также печатаются JSON (`{ "ok": false, "error": { "code", "message" } }`).

Язык интерфейса: `--lang en` или `MODESMITH_LANG=en` — справка, ошибки и сообщения CLI/MCP на английском. Каталог режимов/методов/скиллов остаётся на русском; при английском UI каждый ответ помечается блоком `language` (`ui`, `catalog`, `mixed`, `note`). Подробности — [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md#язык-интерфейса-и-каталога-i18n).

Пример карточки маршрута:

```json
{
  "project": "demo-android",
  "action": "add",
  "object": "feature",
  "confidence": 0.92,
  "scope": { "area": "app" },
  "alternatives": [],
  "assumptions": [],
  "inputs": {}
}
```

```powershell
node src/cli.mjs route --proposal proposal.json --save
```

При первом вызове с `--save` создаётся задача, её id возвращается в `decision.taskId`, а `routeId` — в `decision.routeId`. Дальнейшие уточнения, продолжение и переходы используют `--task <id>`. По умолчанию состояние лежит в `.agent/modes/tasks` текущего каталога (или в `--tasks-dir` / `AGENT_MODES_TASKS_DIR`).

### MCP

- stdio: `node src/cli.mjs mcp --root <project> --project <id>`;
- инструменты: `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`, `search_skills`, `list_skills`, `get_skill`, `get_stage_briefing`.

Подробности — в [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md).

**Плагины для BB и OpenCode.** Для BB: `bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith` (или `bb plugin install path:<repo> --plugin modesmith`) — плагин настраивает MCP, добавляет тумблер ModeSmith и скилл `modesmith-router`; если чекаута нет, runtime клонируется в `~/.modesmith/runtime`. Для OpenCode: `node integrations/opencode-plugin/install.mjs` — устанавливает Psychoscript-плагин (`plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json`): GUI-пилюля в Desktop, серверная часть для списка плагинов сервера/веб-версии и TUI-команда `/modesmith`; скилл `modesmith-router` ставится рядом, runtime при необходимости подтягивается сам; по умолчанию нативный каталог `modesmith` остаётся минимальным (скиллы загружаются по маршруту через MCP `get_skill`), а `--all-skills` или `skills sync opencode --all` включают полную нативную синхронизацию; `disconnect opencode` удаляет управляемый каталог. `plan_task`/`route_task` возвращают `decision.skills`: встроенные скиллы режима и локальные скиллы пользователя (`~/.modesmith/skills`), подобранные под контекст задачи; каждый агент должен загрузить обязательные через `get_skill({ id, routeId })` до изменений: шлюз `write_file`/`exec_command` возвращает `SKILL_NOT_LOADED`, пока скиллы маршрута не загружены. Загрузки с GitHub по требованию нет; если направление вне 57 режимов, маршрут возвращает `methodSuggestions` из библиотеки методов. Подробности — в [integrations/bb-plugin/README.md](integrations/bb-plugin/README.md) и [integrations/opencode-plugin/README.md](integrations/opencode-plugin/README.md).

**Другие MCP-клиенты.** Для Claude Code, Codex и Cursor есть генератор `connect claude|cursor|codex` (или `mcp-config --client ...` без записи): он создаёт проектный MCP-конфиг (`.mcp.json`, `.cursor/mcp.json`, managed-блок `.codex/config.toml`) и скилл `modesmith-router` с бэкапами и без потери чужих ключей; `disconnect` удаляет только своё. Любая другая MCP-совместимая ADE подключается через `connect generic --config <файл>` (`--format json|toml`, `--top-key`, `--type stdio`, `--skill`) или универсальный плагин `integrations/universal-plugin/install.mjs --client auto` (Windsurf, Gemini, VS Code, BB/OpenCode и др.). `doctor [--client <id>]` проверяет ОС/Node, проект, фазу, возможности среды и каждый MCP-клиент, а предупреждения содержат точную команду исправления. Матрица поддержки ОС/ADE — в [docs/support-matrix.md](docs/support-matrix.md).

## Определение проекта

`detectProject` поддерживает worktree и вложенные каталоги:

1. переменная `AGENT_MODES_PROJECT`;
2. маркер `.agent/modes/project.json` вверх по дереву;
3. git remote `origin` (сравнение с `gitRemoteNames` профиля);
4. имя корня/текущего каталога как запасной вариант.

Создать маркер в проекте: `node src/cli.mjs init-project --project <id> --root <path>` (есть `--dry-run`; чужой маркер не перезаписывается).

## Решения роутера

| Статус | Когда возникает | Что делает агент |
|---|---|---|
| `ready` | Один допустимый режим, уверенность не ниже порога, обязательные входы и проектные гаранты пройдены | Читает `docs`, работает по этапам |
| `ready_with_assumption` | Режим выбран при средней уверенности или с допущениями | Работает, при существенном допущении сообщает его |
| `needs_clarification` | Неоднозначный маршрут, низкая уверенность, не хватает области, обязательного входа или проектного входа (например, `DEMO-N`) | Задаёт один вопрос с вариантами и возвращает ответ в роутер |
| `blocked` | Исчерпан лимит уточнений, неподдерживаемая комбинация без альтернатив, завершённая задача | Не начинает работу, объясняет причину |

Политика по умолчанию (`catalog/routing/policy.json`):

- `autoProceedConfidence: 0.78`, `midConfidence: 0.55`;
- для «защищённых» режимов (`risk: "guarded"`) средней уверенности недостаточно — нужен высокий порог или уточнение;
- не более одного уточняющего раунда на попытку маршрута: если после ответа маршрут всё ещё неоднозначен, задача блокируется;
- в уточнении не более четырёх вариантов; если кандидатов больше, лишние отбрасываются с флагом `truncated`.

## Режимы

| Режим | Назначение | Риск | Политика области | Пакеты |
|---|---|---|---|---|
| `bug-fix` | Воспроизвести дефект, найти причину, исправить, подтвердить тестом | reversible | required | из области/проекта |
| `feature-delivery` | План, вертикальные срезы, проверка, ревью | reversible | required | из области/проекта |
| `security-review` | Аудит в режиме чтения: поверхность атаки, baseline, ручной разбор, верификация | guarded | project | все проекта |
| `security-fix` | Патч уязвимости, проверка, повторный аудит | guarded | required | из области/проекта |
| `code-review` | Ревью diff: дефекты, контракты, тесты, вердикт | reversible | optional | из области/проекта |
| `data-pipeline` | Изменение сбора/обработки данных с проверкой качества и отката | guarded | optional | `data` |
| `data-incident` | Разбор сбоя данных и восстановление | guarded | optional | `data` |
| `course-production` | От источников до учебного материала, рерайта и упаковки | guarded | project | `content` |
| `content-edit` | Точечная правка существующего учебного материала без переписывания курса | reversible | project | `content` |
| `data-quality-review` | Аудит качества, происхождения и временной корректности данных без изменения конвейера | reversible | optional | `data` |
| `ui-prototype` | От сценария до интерактивного прототипа и передачи в реализацию | reversible | required | из области/проекта |
| `research-and-verify` | Вопросы, источники, таблица доказательств, отчёт | reversible | project | все проекта |
| `docs-update` | Сверка документации с кодом и обновление | reversible | optional | из области/проекта |
| `release-gate` | Проверки релиза и вердикт go/no-go | guarded | project | все проекта |
| `communication-materials` | Деловые тексты и коммуникации: письма, статьи, презентации, отчёты, выжимки | reversible | optional | `office` |
| `text-editing` | Редактура, вычитка и сокращение существующего текста | reversible | optional | `office` |
| `translation-localization` | Перевод и локализация с глоссарием и QA | reversible | optional | `office` |
| `meeting-and-protocol` | Встречи, повестки, протоколы, решения и follow-up | reversible | optional | `office` |
| `planning-and-okr` | План, OKR, расписание, дорожная карта и контрольные точки | reversible | optional | `office` |
| `comparison-and-decision` | Сравнение вариантов по критериям и обоснованная рекомендация | reversible | optional | `office` |
| `book-package` | Книжный пакет: импорт, оглавление, сноски, целостность, упаковка | guarded | optional | `publishing` |
| `content-review` | Ревью контента, фактчек, логика и список правок с приоритетами | reversible | project | `content` |
| `assessment-design` | Тесты, задания, экзамены, ключи и рубрики оценивания | reversible | optional | `content` |
| `engineering-standards-check` | Проверка номенклатуры и обозначений по ГОСТ/ЕСКД/ЕСТД/DIN | guarded | optional | `engineering` |
| `finance-review` | Бюджет, смета, юнит-экономика, план-факт и чувствительность | guarded | project | `finance` |
| `refactor` | Рефакторинг без изменения поведения: baseline, шаги, проверка | reversible | optional | из области/проекта |
| `dependency-upgrade` | Обновление зависимостей: changelog, совместимость, lock-файл, откат | guarded | optional | из области/проекта |
| `performance-improvement` | Улучшение производительности: baseline, узкое место, метрики до/после | reversible | optional | из области/проекта |
| `migration` | Миграция данных или платформы: план, dry-run, целостность, откат | guarded | optional | из области/проекта |
| `config-and-ci` | Конфигурация, CI и инфраструктура: дифф, проверка, откат, секреты | guarded | optional | из области/проекта |
| `test-authoring` | Проектирование и добавление тестов: риски, данные, проверка падением | reversible | optional | из области/проекта |
| `root-cause-analysis` | Разбор инцидента: таймлайн, корневая причина, действия, проверка | guarded | optional | из области/проекта |
| `contract-risk-review` | Проверка договора на риски: пункты, пробелы, вопросы юристу | guarded | project | `legal` |
| `compliance-and-privacy-review` | Комплаенс и приватность: карта данных, требования, пробелы, план | guarded | project | `legal` |
| `requirements-and-specification` | Требования и ТЗ: границы, сценарии, критерии приёмки, трассируемость | guarded | optional | `engineering` |
| `process-quality-review` | Аудит процесса и качества: карта, риски, находки, корректирующие действия | guarded | project | `management` |
| `marketing-and-brand` | Маркетинг и бренд: аудитория, позиционирование, оффер, нейминг | reversible | optional | `marketing` |
| `health-information-review` | Справочная медицинская информация: доказательства, ясность, безопасность | guarded | project | `health` |
| `creative-brief` | Креативный бриф и медиа: идея, структура, сценарий, права и доступность | reversible | optional | `creative` |
| `article-writing` | Статьи: угол и ставка, досье, структура, черновик, ревью, голос, рубрика, фактчек, упаковка | reversible | optional | `editorial` |
| `academic-research` | Академическое исследование: НИР, курсовая, ВКР — требования, источники, метод, черновик, проверка, оформление, защита | guarded | optional | `academic` |
| `academic-practice` | Практика и отчёт по практике: задание, дневник, отчёт, приложения, проверка, защита | guarded | optional | `academic` |
| `academic-written-work` | Учебная письменная работа: реферат, эссе, доклад — источники, план, авторский текст, проверка, сдача | reversible | optional | `academic` |
| `academic-session` | Сессия: карта экзамена, план подготовки, материалы, самопроверка, готовность и честность | reversible | optional | `academic` |
| `academic-defense` | Защита работы: доклад, слайды, речь, ответы на вопросы, репетиция и комплект | reversible | optional | `academic` |
| `b2b-demand-gen` | B2B demand generation: ICP и аккаунты, ABM, MQL/SQL, lead scoring, outbound, вебинары, партнёры | reversible | optional | `digital-marketing` |
| `content-marketing` | Контент-маркетинг: воронка, редакционный план, брифы, производство, дистрибуция, репрапосинг | reversible | optional | `digital-marketing` |
| `email-lifecycle` | Email и жизненный цикл: сегменты, триггерные цепочки, onboarding, win-back, доставляемость, согласия | reversible | optional | `digital-marketing` |
| `landing-cro` | Конверсия лендинга и CRO: аудит, оффер, доказательства, формы, скорость, гипотезы, A/B-тест | reversible | optional | `digital-marketing` |
| `marketing-analytics` | Маркетинговая аналитика: KPI-дерево, UTM/события, атрибуция, качество данных, отчёты, дашборды | reversible | optional | `digital-marketing` |
| `marketing-strategy` | Маркетинговая стратегия: рынок и ICP, оффер, каналы, медиаплан, воронка, KPI | reversible | project | `digital-marketing` |
| `marketplace-growth` | Маркетплейсы и e-commerce: карточки, ключевые слова, цены и акции, реклама, отзывы, продажи | reversible | optional | `digital-marketing`, `ecommerce` |
| `paid-acquisition` | Платный трафик: юнит-экономика, структура кампаний, аудитории, креативы, бюджет, трекинг | guarded | optional | `digital-marketing` |
| `product-marketing` | Product marketing и запуск: позиционирование, messaging map, battlecards, launch-план, sales enablement | reversible | optional | `digital-marketing` |
| `retention-loyalty` | Удержание и лояльность: когорты и churn, onboarding, win-back, лояльность, рефералы, NPS | reversible | optional | `digital-marketing`, `ecommerce` |
| `seo-growth` | SEO и органический рост: технический SEO, семантика и интенты, контент-план, миграции, измерение | reversible | optional | `digital-marketing` |
| `social-media-pr` | Соцсети, PR и репутация: стратегия, контент, комьюнити, инфлюенсеры, PR, мониторинг, кризис | reversible | optional | `digital-marketing` |

Полные методики режимов — в `catalog/modes/<id>/MODE.md`; встроенные скиллы дополняют их исполнительными чек-листами, и шлюз требует загрузить скиллы маршрута до изменений.

## Пакеты качества

`academic`, `android`, `web`, `desktop`, `data`, `content`, `digital-marketing`, `ecommerce`, `editorial`, `node-cli`, `office`, `publishing`, `engineering`, `finance`, `legal`, `health`, `marketing`, `management`, `creative` — в `catalog/packs/<id>/PACK.md`. Пакет выбирается по области проекта (`areas[].qualityPacks`), если область не определена — по `qualityPacks` проекта; у режимов с `relevantPacks` (например, `course-production` → `content`) выбор сужается до профильных пакетов.

## Профили проектов и приватность

Публичный репозиторий содержит только синтетические демо-профили `catalog/projects/demo-*.json`. Реальный проект хранит профиль в `<project>/.agent/modes/profile.json`; он подмешивается к библиотеке и автоматически привязывает свой корень (и вложенные каталоги) при запуске CLI/MCP в этом проекте. Маркер `.agent/modes/project.json` содержит `{"project":"<id>"}` и нужен для явного выбора проекта, например при работе с внешним `AGENT_MODES_PROFILE`. Так публичный репозиторий не зависит от конкретных рабочих проектов.

| Демо-профиль | Области | Пакеты качества | Owner gate | Проектные гаранты |
|---|---|---|---|---|
| `demo-android` | `app` (Android), `content` (контент и книжный конвейер) | `android`, `content`, `data` | да | `release-gate/checks` дополнительно требует `release_gate_checks` |
| `demo-web` | `web`, `content`, `data` | `web`, `content`, `data` | да | `course-production/package` дополнительно требует `content_validation` |
| `demo-desktop` | `app`, `content`, `harness` | `desktop`, `content` | да | `scope_check` на финальных этапах изменения кода; `scope_check`, `port_check`, `verify` на `release-gate/checks` |
| `demo-data` | `data`, `web` | `data`, `web` | нет; подтверждения для продовых данных, backfill, деплоя, ручной верификации | любой маршрут требует `inputs.ticket` формата `DEMO-N` |
| `demo-office` | `documents`, `books`, `learning` | `office`, `publishing`, `content` | да | — |
| `demo-publishing` | `books`, `courses` | `publishing`, `content` | да | — |
| `demo-engineering` | `standards`, `docs` | `engineering`, `office` | да | — |
| `demo-finance` | `finance`, `reports` | `finance`, `office` | да | — |
| `demo-editorial` | `articles` | `editorial`, `office` | да | — |
| `demo-marketing` | `strategy`, `seo`, `ads`, `email`, `analytics`, `social` | `digital-marketing`, `marketing`, `web`, `content`, `data` | да | — |
| `demo-ecommerce` | `storefront`, `marketplace`, `promo`, `retention`, `analytics` | `ecommerce`, `digital-marketing`, `marketing`, `web`, `data` | да | — |
| `demo-university` | `assignments`, `research`, `practice`, `session`, `defense` | `academic`, `content`, `office` | да | — |

Гаранты задаются в `project.guards` и проверяются скриптом: входные — при маршрутизации (иначе `project_guard_input`), evidence — при `advance` (добавляются к `requiredEvidence` этапа). Подключение реального проекта описано в [docs/integration.md](docs/integration.md).

## Состояние, evidence и подтверждения

Файл `.agent/modes/tasks/<id>.json` хранит статус, режим, этап, область, пакеты, права, approvals, входы, допущения, decisions, evidence, историю, `routeId` и счётчик уточнений.

**Evidence.** `advance` проверяет не только наличие ключей, но и содержание:

- строка — не короче 8 символов и не «ок/готово/сделано»;
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }`;
- `{ "type": "file", "path": "..." }` — файл внутри `--root`, сохраняются размер и SHA-256;
- `{ "type": "url", "url": "https://..." }`, `{ "type": "text", "text": "..." }`.

**Подтверждения.** `approve` пишет разрешение в журнал задачи. Для перехода с `requiresApproval: true` нужны `--approved` и одноразовый `--grant <approval.id>`. Для `write_file` в проектах с owner gate или approval на `write` нужен `approve` с `action: "write"` и покрывающим `scope`.

**Переходы.** Разрешены только по `catalog/routing/transitions.json`; проверяются подтверждение и grant, обязательные входы целевого режима (`MISSING_REQUIRED_INPUT`), область (`AREA_REQUIRED`) и проектные гаранты. Недостающие входы передаются через `--input key=value`.

**Журнал решений.** При сохранении задач пишется `route-log.jsonl`: время, taskId, проект, статус, режим, причина, вид уточнения, уверенность. Текст фразы и секреты туда не попадают.

## Автономный runtime: фазы, политика и секреты

Эти возможности позволяют использовать ModeSmith в ADE без собственных Plan/Build, секретов и политик. Гарантии действуют для действий, проходящих через MCP-инструменты ModeSmith.

### Фазы Plan / Build и проверка среды

- Сначала запустите `node src/cli.mjs capabilities --root <проект>`: проверяются BB (thread, permissionMode, interactions, provider capabilities), OpenCode и vault. Результат — матрица `owner` + `mode` (`native` / `adapter` / `fallback` / `unavailable`).
- Если фазой управляет BB/OpenCode, `phase show` возвращает `external: true` и владельца, `phase set` отклоняется с `PHASE_MANAGED_EXTERNALLY`; Plan/Build переключаются средствами среды. Внешнюю фазу можно сообщить через `AGENT_MODES_PHASE=plan|build`; при неизвестной фазе ModeSmith по умолчанию работает fail-closed. Если среда сама гарантирует Plan/Build и нужно делегирование, задайте `"phase": { "unknownExternal": "allow" }` в `.agent/modes/policy.json` (по умолчанию `block`; явный внешний `plan` блокируется всегда).
- Встроенный fallback: фаза хранится в `.agent/modes/phase.json`, по умолчанию `plan`; переключает пользователь командой `phase set build` / `phase set plan`. MCP-инструмента смены фазы нет, запись в `.agent/modes/**` запрещена политикой.
- В **Plan** разрешены read-only инструменты: `plan_task`, `get_task`, `list_tasks`, `search_skills`, `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`.
- В **Build** дополнительно доступны `route_task`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`. Каждый изменяющий вызов всё равно требует валидный `routeId` и права режима.
- Ограничение: если среда не сообщает текущую фазу (например, OpenCode без наблюдаемого сигнала), задайте `AGENT_MODES_PHASE=build` для Build-сессии; без явного build изменяющие MCP-инструменты заблокированы, даже если среда уже разрешила изменения.

### Политика проекта

Встроенная политика дополняется файлом `.agent/modes/policy.json`:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": []
  },
  "secrets": { "allow": ["*"] }
}
```

- Политика проверяет чтение и запись по путям, команды `exec` и имена секретов.
- `list_dir` и `search_files` не показывают и не индексируют файлы, чтение которых запрещено.
- По умолчанию запрещено читать `.env`, ключи и `.ssh`, писать в `.git/**` и `.agent/modes/**`.

### Шлюз инструментов и `exec_command`

- `write_file` требует Build, `routeId`, право `write`, policy allow, путь внутри корня и approval на запись, если его требует проект.
- `exec_command` запускает **только именованную команду из `project.commands[commandId]`** — произвольную shell-строку агент передать не может.
- Требования: Build, `routeId`, право `local-exec`, policy allow. В проектах с owner gate или approval на `local-exec`/`test`/`build` нужен `approve` с `action: "local-exec"` и `scope: "<commandId>"` или `"*"`.
- Секреты передаются в `secrets: ["NAME"]`, берутся из vault и подставляются в окружение процесса; в выводе и истории задачи значения заменяются на `***`.
- `exec_command` запускает команду на хосте; изоляция исполнения (контейнеры/sandbox) остаётся ответственностью ADE.
- Возвращаются `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated`; событие `gateway_exec` пишется в историю задачи (имена секретов, но не значения).

### Секреты

- При наличии OS keychain (`secret-tool` в Linux/libsecret или `security` в macOS) секреты хранятся в нём; backend можно зафиксировать через `MODESMITH_SECRETS_BACKEND=keychain|vault`, отключить keychain — `MODESMITH_KEYCHAIN_BACKEND=none`. Fallback vault: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), шифрование AES-256-GCM, ключ через scrypt из `MODESMITH_VAULT_PASSPHRASE`.
- CLI: `node src/cli.mjs secrets init`, `secrets set NAME` (значение читается из stdin и не печатается), `secrets list` (только имена), `secrets remove NAME`.
- MCP-инструмента чтения значения секрета нет: агент оперирует только именами, значение инжектируется в дочерний процесс.
- Ограничение: fallback vault без OS keychain хранит мастер-фразу в окружении процесса; на Windows используется только fallback vault; строгая защита требует запуска MCP без нативного shell у агента.

## MCP, Plan/Build и шлюз действий

- **Фаза и Build:** `plan_task` не пишет на диск, не создаёт задачу и не выдаёт `routeId`; `route_task` и остальные изменяющие инструменты доступны только в фазе `build` (иначе `BUILD_PHASE_REQUIRED`). `routeId` меняется при переходе в другой режим и обнуляется при уточнении/блокировке.
- **Шлюз записи:** `write_file` требует Build, активный `routeId`, право `write` у режима, policy allow, путь внутри корня проекта (без `..` и симлинков) и approval на запись, если его требует проект. Ошибки: `BUILD_PHASE_REQUIRED`, `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `PATH_OUTSIDE_ROOT`.
- **Шлюз команд:** `exec_command` запускает только именованные команды `project.commands[commandId]` на хосте; требует Build, `routeId`, право `local-exec`, policy allow и approval `local-exec` при owner gate. Секреты vault инжектируются по именам и редактируются в выводе.
- **Привязка проекта:** MCP-контекст фиксирует проект при создании; `project`/`proposal.project` с другим значением отклоняются с `PROJECT_MISMATCH`, без привязки — `PROJECT_REQUIRED`. `write_file` дополнительно проверяет, что задача принадлежит привязанному проекту.
- **Граница гарантии:** «агент не может забыть» работает для действий, проходящих через шлюз. Нативные write/shell-инструменты ADE должны быть отключены или также проходить через шлюз. Сейчас шлюз покрывает файлы, чтение и именованные команды; сеть, деплой и произвольный shell — в дорожной карте.

## Встроенный каталог скиллов

В `catalog/skills/` лежат 114 проверенных скиллов: 53 собственных (34 `internal` и 19 MIT-маркетинговых) и 61 внешний с закреплёнными лицензиями и манифестами; атрибуция — в `catalog/skills/README.md`. Загрузки с GitHub по требованию больше нет: каталог доступен офлайн из любого проекта через `search_skills`/`list_skills`/`get_skill`.

- `plan_task` и `route_task` возвращают в `decision.skills` встроенные скиллы режима (`skillRefs`/`optionalSkillRefs`) и подходящие по контексту задачи локальные скиллы из store (`skillsDir` / `~/.modesmith/skills`, `contextMatch: true`).
- Встроенные скиллы помечаются `bundled: true`, read-only и не подменяются локальной записью с тем же `id`.
- `get_skill({ id, routeId })` проверяет целостность манифеста и фиксирует загрузку; шлюз `write_file`/`exec_command` возвращает `SKILL_NOT_LOADED`, пока обязательные скиллы маршрута не загружены; `transition_task` сбрасывает загрузку. `get_skill({ id, file })` читает файлы из манифеста (`references/*.md`) без загрузки всего справочника.
- `skills sync opencode` по умолчанию минимальная (скиллы читаются по маршруту через `get_skill`); флаг `--all` (`skills sync opencode --all`, `connect opencode` с `nativeSkills: "all"`, `install.mjs --all-skills`, `MODESMITH_NATIVE_SKILLS=all`) копирует проверенные встроенные и локальные скиллы в `~/.config/opencode/skills/modesmith/<id>/SKILL.md`; `disconnect opencode` удаляет управляемый каталог.
- Локальный store и офлайн-обмен: `skills list/search/verify` работают без сети; `skills export/import` переносят verified-скиллы файлом с проверкой манифеста и повторным сканированием; HTTP-синхронизация удалена (ADR 0001). Загрузки с GitHub по требованию и связанного карантина больше нет.

## Библиотека методов и ревизия

`catalog/methods/` содержит полную карту из **18 доменов**, **114 курируемых методов** и `catalog/authorities/sources.json` — **110 авторитетных источников и школ** (люди, организации, стандарты). Тексты методов — самостоятельный пересказ с ссылками на источники; это не копии книг и не заявление об одобрении авторами.

```powershell
node src/cli.mjs methods domains
node src/cli.mjs methods list --domain security-privacy
node src/cli.mjs methods search --query "threat model"
node src/cli.mjs methods show threat-modeling
node src/cli.mjs methods due --now 2027-07-01
node src/cli.mjs methods review threat-modeling --note "проверены источники и шаги" --interval-days 180
```

Каждый метод содержит: назначение, когда применять и когда не применять, шаги, антипаттерны, критерии качества, `authorityIds`, риск, статус и ревизионные даты (`addedAt`, `reviewedAt`, `reviewDueAt`, `reviewedBy`, история `notes`). `methods due` показывает просроченные ревизии; `methods review` обновляет дату проверки, следующую дату и статус. MCP-инструменты `list_methods`, `search_methods`, `get_method`, `methods_due` доступны в Plan и Build как read-only.

Режимы связаны с методами через `methodRefs`: `plan`, `route`, `task advance`, `transition` и продолжение задачи возвращают `decision.methods` / `methods` — компактный набор шагов, антипаттернов и критериев качества для текущего этапа. `validate` проверяет, что все ссылки режимов указывают на существующие методы. Полную карточку метода можно получить через `get_method` или `methods show`.

Статусы: `active`, `stale`, `deprecated`, `draft`. Начальная курация помечена `reviewedBy: "baseline-curation-v0.5"`. Высокорисковые методы (`risk: "high"`, включая медицину, право, финансы, инженерию, безопасность) без экспертной ревизии переводятся в `draft`: `validate` не пропускает `active` без `reviewedBy: "owner-review"`/`expert-review*`, `methods due` возвращает `policyViolations` и exit 1, а маршрут показывает `status`/`warning`. Экспертная ревизия — `methods review <id> --note "..." --status active` (см. `catalog/methods/README.md`).

## Eval классификатора

- `eval/cases.json` — 310 размеченных фраз (включая мультиязычные en/hi/zh; часть сгенерирована по матрице, нужно расширять живыми запросами).
- `npm run eval` — проверяет решения роутера на эталонных карточках, включая последующие ответы на уточнения.
- `npm run eval:value` — лабораторный микрозамер контура ModeSmith против прямого действия (время, токены, уточнения, evidence, audit); отчёт и протокол полевого замера — [docs/value-report.md](docs/value-report.md), решение о клине — [ADR 0002](docs/adr/0002-value-wedge-and-scope.md).
- `npm run eval:classifier -- --predictions predictions.json` — оценивает карточки, которые модель построила по фразам: точность `action`/`object`/`area`, решений, `unsafeAutoProceed`, `overClarification`, пропущенные прогнозы.
- Формат файла: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` или массив `[{ "id": "...", "proposal": {...} }]`.
- `catalog/routing/classifier-guide.md` — примеры, антипримеры и калибровка уверенности.

## Переменные окружения

- `AGENT_MODES_HOME` — корень библиотеки;
- `AGENT_MODES_PROJECT` — id проекта;
- `AGENT_MODES_TASKS_DIR` — каталог состояния;
- `AGENT_MODES_SKILLS_DIR` — каталог локального store скиллов;
- `MODESMITH_VAULT_FILE` — путь к зашифрованному vault (по умолчанию `~/.modesmith/vault.json`);
- `MODESMITH_VAULT_PASSPHRASE` — мастер-фраза vault (минимум 8 символов);
- `MODESMITH_SECRETS_BACKEND` — `auto` (по умолчанию, OS keychain если доступен), `keychain` или `vault`;
- `MODESMITH_KEYCHAIN_BACKEND` — `auto`/`macos`/`secret-tool`/`none` (принудительный выбор или отключение keychain).

## Структура репозитория

```text
ROUTER.md                     протокол для агента
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
catalog/flows/<id>/           flow.json + FLOW.md + templates (21 флоу)
catalog/rulesets/<id>/        ruleset.json + RULESET.md (18 версионированных наборов правил)
src/
  cli.mjs                     CLI
  registry.mjs                валидация реестра, detectProject, doctor, init-project
  router.mjs                  чистая логика маршрутизации
  evidence.mjs                проверка и нормализация evidence
  gateway.mjs                 routeId, requireActiveRoute, шлюз write_file + policy check
  capabilities.mjs            проверка возможностей среды (BB/OpenCode) и матрица native/adapter/fallback
  phase.mjs                   Plan/Build: внешний владелец или fallback phase.json
  policy.mjs                  политика путей, команд и секретов
  exec.mjs                    запуск именованных команд на хосте, redaction секретов
  secrets.mjs                 OS keychain (secret-tool/security) + экспериментальный AES-256-GCM vault (ADR 0001)
  skills.mjs                  встроенный каталог скиллов, поиск, целостность, синхронизация
  mcp.mjs                     MCP JSON-RPC (stdio) и инструменты: plan/route/tools/exec/secrets
  tasks.mjs                   состояние, planTask, этапы, переходы, approvals, route-log
  methods.mjs                 библиотека методов, поиск, ревизионный отчёт, review
  util.mjs                    ошибки и утилиты
catalog/
  methods/taxonomy.json       карта из 18 доменов
  methods/<domain>/pack.json  методы домена (всего 114)
  authorities/sources.json    реестр 110 авторитетных источников и школ
  modes/<id>/                 mode.json + MODE.md (57 режимов)
  packs/<id>/                 pack.json + PACK.md (19 пакетов)
  projects/demo-*.json        синтетические демо-профили для примеров и тестов
tests/*.test.mjs           профильные unit/CLI-тесты (routing, onboarding, ops, catalog, mcp-stdio, engineering)
eval/cases.json               размеченные фразы и эталонные решения
eval/run.mjs                  eval решений роутера
eval/classifier.mjs           eval классификатора по predictions
docs/                         архитектура, добавление режима, интеграция, MCP/шлюз/скиллы
```

## Проверки

- `npm test` — полный набор тестов: матрица, уверенность и риск, уточнения и лимит раундов, области, обязательные входы, проектные гаранты, состояние, структурированное evidence, переходы и grant-журнал, detectProject/init-project, doctor, eval классификатора, CLI, Plan/routeId, шлюз записи и policy, привязка проекта и AGENT_MODES_PROFILE, MCP JSON-RPC (stdio), миграция state v1→v2, task cancel, backup/rollback write_file, авто-ротация route-log, фазы/policy и внешняя фаза, capability detection и BB-адаптер, fuzz маршрута, vault секретов, host-runner и MCP `exec_command`, встроенный каталог скиллов, route --explain, audit insights, eval calibration, catalog audit, библиотека методов и ревизия.
- `npm run eval` — 310 сценариев (314 проверок); `unsafeAutoProceed` и `overClarification` должны быть 0.
- `node src/cli.mjs validate` — целостность реестра.
- `node src/cli.mjs doctor [--root <path>] [--project <id>] [--client <claude|cursor|codex|opencode>]` — проверка среды: ОС/Node, библиотека, проект, фаза, возможности ADE и MCP-клиенты; предупреждения объясняют, что не настроено, и дают команду исправления. Матрица поддержки — [docs/support-matrix.md](docs/support-matrix.md).
- `npm run check` — validate + test + eval + `check:cjs`.
- `npm run lint` — синтаксис JS (`node --check`), JSON, пробелы/табы/переводы строк/конфликт-маркеры; `npm run format:check` / `npm run format` — проверка/форматирование без зависимостей (`scripts/format.mjs`); `npm run coverage` — покрытие через встроенный test coverage Node.js.
- `node src/cli.mjs validate` проверяет JSON Schema (`catalog/schemas/*.schema.json`) для mode/profile/policy/proposal/flow/ruleset и печатает `schemas`.
- `npm run typecheck` — TypeScript-проверка BB-плагина (после `npm --prefix integrations/bb-plugin ci --ignore-scripts`); `npm run release:check` — zero-deps корня, синхронность workflow, runtime pin, манифест BB-плагина и (при наличии `bb`) build/publish-check.

## Целевая архитектура и дорожная карта

Обсуждение дорожной карты ниже — исторический снимок на 2026-12-23 (см. [docs/release-review.md](docs/release-review.md)); оно не описывает текущее поведение 0.17.3. Актуальное состояние — в [CHANGELOG.md](CHANGELOG.md) и [docs/support-matrix.md](docs/support-matrix.md).

### 1. Переносимый софт и автопоиск

Цель: софт может лежать где угодно, а агент находит его через один тонкий якорь.

- **Bootstrap-установщик/лаунчер**: тонкая постоянная команда `modesmith` в PATH или MCP-подключение; сама библиотека — в любом каталоге.
- **Реестр установок** (`~/.modesmith/...`): лаунчер знает, где лежит активная версия, и умеет переключать/закреплять версию.
- **Поиск по проекту**: маркер `.agent/modes/project.json` хранит алиас/версию, а не абсолютный путь; проект остаётся переносимым.
- **Команды `locate`/`status`**: показать, какая установка, библиотека, проект, профиль и конфигурация реально используются.
- **Проверка доверия**: найденный по пути софт проверяется по манифесту/версии/источнику до запуска.

### 2. Агентская первичная настройка и донастройка

Цель: пользователь не редактирует конфиги руками; агент ведёт настройку через диалог, но изменения применяет детерминированный движок.

- **Setup plan**: агент собирает намерение, предлагает структурированный план (путь библиотеки, профиль проекта, каталог состояния, каталог скиллов, MCP-подключение), показывает его и применяет после подтверждения.
- **Идемпотентный apply**: `--dry-run`, резервные копии, откат, проверка после применения.
- **Постоянная донастройка**: агент замечает новые области/команды/термины, предлагает патч профиля или глоссария, показывает diff; без молчаливой самоправки.
- **Setup-проверка**: read-only smoke через `plan_task`/`list_tasks`/`get_task`; `route_task` запускается только на временном проекте и отдельном временном каталоге задач с последующей очисткой, чтобы не оставлять тестовую задачу и `route-log.jsonl` в рабочем проекте.

### 3. Слоистая конфигурация

Порядок областей: **сессия → окружение → проект → пользователь → сервер**.

| Область | Что определяет | Примеры |
|---|---|---|
| Сессия | разовые переопределения | временный проект/область, Plan/Build |
| Окружение | конкретная рабочая среда | привязанный проект, каталог состояния, offline-кэш, URL MCP |
| Проект | правила проекта | профиль, области, команды, гаранты, owner gate, версия библиотеки |
| Пользователь | личные предпочтения | язык, подробность статуса, каталог локальных скиллов |
| Сервер | общие политики и каталог | общие правила, аудит, retention |

Правило: **предпочтения** переопределяются более близким уровнем, **политики и запреты** — более строгим/высоким; пользователь и сессия не могут ослабить запрет сервера или проекта. `status` показывает эффективное значение и источник каждого параметра.

### 4. Удобный интерфейс для пользователя

- Чат вместо CLI: агент сам вызывает инструменты, пользователь пишет задачи обычными словами.
- Короткая строка статуса: проект, режим, этап, проверки.
- Уточнения — один вопрос с 2–4 понятными вариантами без внутренних названий.
- Подтверждения — карточки с понятным описанием последствий; журнал approvals ведётся автоматически.
- Понятные ошибки с следующим действием вместо JSON-кодов для пользователя.

### 5. Сервер, офлайн и синхронизация

- Локальный режим — основной: stdio MCP/CLI, файлы/SQLite, встроенный каталог скиллов.
- Сервер — необязательный: общий каталог проверенных скиллов, командные политики, аудит, синхронизация approvals, централизованный MCP.
- Офлайн: встроенные скиллы и кэш политик работают; обмен локальными скиллами идёт через bundle (`skills export/import`).

### 6. Расширение шлюза и композиции

- Шлюз уже покрывает `write_file` и `exec_command` для именованных команд профиля; осталось распространить единый принцип `routeId + permission + approval` на сеть, деплой, публикацию и продовые данные.
- Строгий режим в ADE: нативные изменяющие инструменты отключены или проксируются через шлюз.
- Рецепты полного цикла: композиция режимов (`webapp-fullcycle`: discovery → feature-delivery → security-review → release-gate; `content-from-books`; `security-audit-and-fix`).
- Новые атомарные режимы по мере повторяющихся запросов: например, `refactor`, `dependency-upgrade`.
- Расширение eval: 50–100+ реальных фраз из истории проектов, теневой прогон, метрики по `route-log`.

### 7. Надёжность состояния и локальных скиллов

- Блокировки при параллельных вызовах, миграции версий состояния, архивация и retention завершённых задач.
- Секреты уже редактируются в выводе `exec_command` и не попадают в историю; добавлен ОС-keychain адаптер (`secret-tool`/`security`, fallback vault); остаётся проверка секретов в evidence/задачах.
- Локальные скиллы: проверка целостности манифестов, офлайн-обмен bundle и синхронизация с OpenCode.

## Текущие ограничения

- **Библиотека методов — стартовая курация**, а не экспертная сертификация: 18 доменов, 114 методов, 110 источников; высокорисковым доменам нужно дополнительное подтверждение специалиста, ревизии ведутся вручную (`methods review`/`due`).
- **В публичном репозитории только demo-профили**: реальные проекты хранят профиль локально (`.agent/modes/profile.json`); запись в чужие репозитории требует разрешения владельца.
- **Approvals**: агент создаёт pending через `request_approval`, пользователь подтверждает его командой `approve --task <id> --request <req-id> ...` в CLI или кнопками в панели BB/меню OpenCode. При доступе агента к нативному shell без strict-режима гарантия approvals не действует.
- **Шлюз** покрывает `write_file`, read-only файловые инструменты и `exec_command` только для именованных команд профиля; сеть, деплой, публикация, прод-данные и нативные инструменты ADE в обход шлюза не контролируются.
- **Команды**: `exec_command` выполняется на хосте без контейнерной изоляции; Docker-песочница удалена, изоляцию обеспечивает ADE. Секреты vault/keychain длиной ≥4 проверяются в evidence, note, approvals и `write_file`; OS keychain используется при наличии `secret-tool`/`security`, на Windows остаётся экспериментальный fallback vault.
- **Каталог скиллов** полностью встроен (114 скиллов, манифесты и лицензии); загрузки с GitHub по требованию больше нет. Внешние 61 скилл заморожены на commit SHA, автообновления нет; лицензии имеют явный `licenseStatus` (MIT/Apache-2.0/internal — `allowed`, `NOASSERTION` `doc-coauthoring` — `unverified`), provenance и бюджет каталога (12 МиБ, текущий ~10,2 МиБ; шрифты и XSD сохранены для офлайна) описаны в [catalog/skills/README.md](catalog/skills/README.md). Локальный store остаётся для ручных/офлайн-скиллов.
- **Eval**: 310 сценариев (314 проверок), часть шаблонная; нужны реальные фразы пользователей, калибровка порогов и запрет пробелов вроде отсутствовавшего `security-fix`.
- **Плагины**: BB ставится из git/path (`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`), OpenCode — `integrations/opencode-plugin/install.mjs`; bootstrap runtime закреплён на опубликованном теге `bb-plugin/v1.0.0` (2026-12-24), которому нужен git/сеть при первом запуске. CD/автопубликации нет: теги, версии и `bb plugin publish` — ручные операции владельца после зелёного CI и `npm run release:guard`. OpenCode Psychoscript-плагин проверен на 2.6.5 (GUI contract 1.22; в Desktop — пилюля, в серверной/веб-версии — серверный плагин и `/api/plugin` с `server: true`, в TUI — `/modesmith`; обновление проверяет манифест, экспорты и CommonJS/ESM-синтаксис, пишет через временные файлы с откатом; legacy `.cjs` OpenCode 2.6.5 не поддерживает); BB marketplace: topic `bb-plugin` и тег `bb-plugin/v1.0.0` опубликованы (`bb plugin publish --check` — `tagPushed: true`; листинг подхватывается crawler в течение ~30 мин; последний crawl видел `0.1.20`); статус CI/CD — [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md).
- **Контракты 1.0**: заморожены 23 MCP-инструмента и их JSON-схемы (снимок `tests/fixtures/contracts/mcp-tools.v1.json`), верхнеуровневые ключи JSON CLI, `opencode-state` (`schemaVersion: 1`), `plugin.toml` (contract 1.22 для OpenCode 2.6.5) и состояние задач v2 с миграцией 0.17.x; экспериментальными остаются fallback vault секретов (когда OS keychain недоступен), GUI-часть OpenCode и исследовательский eval — решения и последствия в [ADR 0003](docs/adr/0003-1.0-contracts-and-scope.md).
- **Остаются**: плагинные e2e в CI (live scheduled). Реализованы: автоматическая ротация route-log в `archive/` при `MODESMITH_ROUTE_LOG_MAX_BYTES`/`MODESMITH_ROUTE_LOG_MAX_ENTRIES` и retention архива при `MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS` (180) / `MODESMITH_ROUTE_LOG_ARCHIVE_KEEP` (50), отмена задач (`task cancel`) и откат `write_file` (`rollback`), авто-bootstrap профиля (`AGENT_MODES_AUTO_PROFILE` / `autoProfile`), слоистые предпочтения (`preferences show`), `setup plan/apply`, `audit archive`, approval UI в OpenCode/BB (BB-панель сама находит все проекты/workspace/worktree с `.agent/modes` и группирует pending по проектам и путям). Полный отчёт — [docs/release-review.md](docs/release-review.md).
