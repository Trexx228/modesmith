# ModeSmith

[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

**ModeSmith** (`modesmith`) — переносимый слой агентских режимов над любой ADE: пользователь формулирует задачу обычной фразой, агент извлекает слоты намерения, а скрипт детерминированно выбирает режим, этап, область проекта, пакеты качества и нужные документы, проверяет ограничения, ведёт состояние и не даёт пропустить evidence.

Система не заменяет языковую модель и не угадывает смысл регулярками. Граница ответственности такая:

- **Агент (модель)** понимает фразу, заполняет строгую карточку маршрута, задаёт при необходимости один точный вопрос и выполняет этапы.
- **Скрипт** проверяет карточку по реестру, применяет матрицу `action + object`, учитывает уверенность и риск, проверяет проектные гаранты, выдаёт уточнение или блокировку, хранит состояние, evidence и approvals.
- **ADE** остаётся хозяином исполнения: модель, нативные инструменты, песочница, Plan/Build, секреты и глобальные политики. ModeSmith не отменяет их.
- **Проект** приносит свой профиль: области, команды, ограничения, гаранты и политику подтверждений. Один и тот же режим работает в Android-приложении, веб-портале, десктопе и конвейере данных.

## Что уже работает в 0.16.1

| Возможность | Состояние |
|---|---|
| Маршрутизация `action + object → режим` | Реализовано: 52 режима, 18 пакетов качества, 11 профилей проектов; словарь 15 действий × 56 объектов |
| Уточнения | Один вопрос с вариантами, лимит одного раунда на попытку |
| Проектные гаранты | Реализовано: `DEMO-N`, `content_validation`, `scope_check`, `release_gate_checks` |
| Evidence | Реализовано: строки и структурированные типы `command`, `file`, `url`, `text` |
| Approvals | Реализовано: журнал `approve`, одноразовый `grant` для переходов |
| Plan / Build и среда | Реализовано: capability detection — проверка функций BB/OpenCode (Plan/Build, approvals, права, песочница), матрица `native`/`adapter`/`fallback`/`unavailable`; собственный `phase.json` только fallback |
| Policy engine | Реализовано: встроенная политика + `.agent/modes/policy.json` (пути, команды, секреты, sandbox, exec) |
| Инструменты чтения | Реализовано: `list_dir`, `read_file`, `search_files` с учётом политики и containment |
| Шлюз действий | Реализовано: `write_file` и `exec_command` для именованных команд профиля с `routeId`, правами, policy, approvals и аудитом |
| Песочница | Реализовано частично: детект docker/podman, безопасные container-аргументы, host-fallback только при явном `allowUnsandboxed`; реальный запуск контейнера не проверялся в этом окружении |
| Секреты | Реализовано: локальный AES-256-GCM vault, CLI `secrets`, инъекция в процесс по имени, редактирование вывода |
| MCP | Реализовано: stdio и минимальный HTTP JSON-RPC (`POST /mcp`, `GET /health`) |
| Skill Hub | Реализовано: локальный поиск, GitHub-загрузка, карантин, сканер, лицензия, target-fit; 107 встроенных скиллов (включая 61 внешний с GitHub), маршрут выдаёт `skillGap` и протокол поиска кандидатов |
| Библиотека методов | Реализовано: 18 доменов, 114 методов, 110 авторитетных источников, ревизионный учёт; маршрут отдаёт `methods` этапа |
| Eval | Реализовано: 291 сценарий роутера и eval классификатора по predictions |
| Плагины и обновление | Реализовано: BB-адаптер, OpenCode GUI-плагин с меню ON/OFF, approvals и «Обновить плагин из GitHub»; установщик, runtime bootstrap и обновление runtime |
| Подключение к ADE, установщик, слоистый конфиг | Частично: плагины BB и OpenCode ставят MCP, тумблер и скилл, runtime подтягивается автоматически; слоистая policy и локальные профили проектов |

## Быстрый старт

Требуется Node.js 22+ (проверено на 26; CI: 22/24/26), внешних зависимостей нет.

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
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP, шлюз и Skill Hub;
- [docs/architecture.md](docs/architecture.md) — архитектура и решения;
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — добавление режима.

## Установка плагинов для пользователей

### OpenCode Desktop (GUI-плагин ModeSmith)

Требования: Node.js 22+, git в `PATH` и доступ к GitHub при первой установке (либо уже готовый runtime). Проверено на OpenCode Desktop 2.3.x.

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

2. **Что делает установщик:**
   - копирует `gui-experimental.cjs` и `package.json` в `~/.config/opencode/plugins/modesmith`;
   - записывает `~/.modesmith/opencode-plugin.json` (`root`, `target`, `skillsDir`);
   - устанавливает скилл `modesmith-router` в `~/.config/opencode/skills/modesmith-router/SKILL.md`;
   - по умолчанию нативные скиллы не копирует: `modesmith-router` загружает нужные скиллы по маршруту через MCP `get_skill` (экономит токены); флаг `--all-skills` копирует проверенные скиллы ModeSmith в `~/.config/opencode/skills/modesmith/<id>/SKILL.md` для нативного авто-обнаружения;
   - при отсутствии runtime клонирует `~/.modesmith/runtime` из закреплённого тега `bb-plugin/v0.1.22` (нужны `node` и `git`; при необходимости задайте `MODESMITH_NODE`, `MODESMITH_GIT`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`, `MODESMITH_REPO_REF`, `OPENCODE_CONFIG`, `OPENCODE_SKILLS_DIR`).

3. **Первый запуск:** полностью закройте и снова откройте OpenCode Desktop (или в «Расширения → Плагины» нажмите Reload у `modesmith`) и выполните `opencode reload`. Над композером появится кнопка `ModeSmith ON`/`OFF`. Клик открывает меню: включить/выключить MCP-сервер `modesmith`, подтвердить ожидающие approvals и **«Обновить плагин из GitHub»**. Также доступны команды палитры «ModeSmith: переключить ON/OFF», «ModeSmith: проверить статус», «ModeSmith: обновить плагин из GitHub» и slash-команда `/modesmith on|off|update|status|pending`. Если видно `ModeSmith !` — наведите курсор на кнопку и пришлите текст ошибки; проверьте `~/.local/share/opencode/log/opencode.log` и лог окна OpenCode.

4. **Обновление плагина из GitHub:** выберите **«Обновить плагин из GitHub»** в меню кнопки. Плагин сам скачает с `raw.githubusercontent.com/Trexx228/modesmith/main` файлы `gui-experimental.cjs`, `package.json` и `SKILL.md`, проверит синтаксис и манифест, атомарно заменит установленные файлы (с откатом при сбое) и синхронизирует скиллы. После обновления перезапустите OpenCode или выполните Reload. Альтернатива — повторно запустить `install.mjs`: установка идемпотентна. Управление установкой: `--dry-run`, `--root <root>`, `--target <dir>`, `--skills-dir <dir>`, `--all-skills`, `--no-bootstrap`; удаление — удалить каталог плагина и `modesmith-router`, затем `opencode reload` (и при необходимости `node src/cli.mjs disconnect opencode`).

### BB (адаптер ModeSmith)

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

или из локального чекаута: `bb plugin install path:<modesmith-root> --plugin modesmith`. После установки откройте страницу **ModeSmith** в сайдбаре BB: вкладка «Проект» — готовность MCP/профиля/скиллов, «Подтверждения» — pending approvals, «Диагностика» — версия runtime и кнопка **«Обновить runtime»** (обновляет `~/.modesmith/runtime` из `origin/main`). Если runtime не найден, BB-плагин клонирует его из тега `bb-plugin/v0.1.22`.

## Как пользоваться сейчас

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor --project <id> --root <path>
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs capabilities [--root <dir>]
node src/cli.mjs phase show [--root <dir>]
node src/cli.mjs phase set <plan|build> [--root <dir>]
node src/cli.mjs status [--root <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs transition --task <id> --to <mode> --reason "<причина>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs secrets init|set <name>|list|remove <name> [--vault <file>]
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs task pending
node src/cli.mjs task prune --older-than-days 30 [--apply]
node src/cli.mjs preferences show
node src/cli.mjs setup plan --root <path>
node src/cli.mjs setup apply --root <path> [--apply] [--connect]
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode [--root <dir>] [--dry-run] [--all]
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs skills ensure --query "<text>" [--target "<text>"] [--repo owner/repo --path <dir> --ref <sha>]
node src/cli.mjs skills acquire --repo owner/repo --path <dir> --ref <sha> --target "<text>"
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs serve [--host 127.0.0.1] [--port 3737] [--root <dir>]
```

`plan` — read-only режим для Plan mode: возвращает маршрут, документы и вопросы, но ничего не пишет и не выдаёт `routeId`. `route --save`/`route_task` — Build: создаёт задачу и выдаёт `routeId`, который требуется шлюзу действий.

Все команды печатают JSON. Ошибки также печатаются JSON (`{ "ok": false, "error": { "code", "message" } }`).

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
- HTTP JSON-RPC: `node src/cli.mjs serve --host 127.0.0.1 --port 3737 --root <project> --project <id>`;
- `GET /health`, `POST /mcp`; не-loopback bind требует `AGENT_MODES_MCP_TOKEN`;
- инструменты: `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`, `search_skills`, `ensure_skill`, `acquire_skill`.

Подробности — в [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md).

**Плагины для BB и OpenCode.** Для BB: `bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith` (или `bb plugin install path:<repo> --plugin modesmith`) — плагин настраивает MCP, добавляет тумблер ModeSmith и скилл `modesmith-router`; если чекаута нет, runtime клонируется в `~/.modesmith/runtime`. Для OpenCode Desktop: `node integrations/opencode-plugin/install.mjs` — устанавливает GUI-тумблер и скилл `modesmith-router`, при необходимости сам подтягивает runtime; по умолчанию нативный каталог `modesmith` остаётся минимальным (скиллы загружаются по маршруту через MCP `get_skill`), а `--all-skills` или `skills sync opencode --all` включают полную нативную синхронизацию; `disconnect opencode` удаляет управляемый каталог. `plan_task`/`route_task` возвращают `decision.skills`: встроенные скиллы режима и локальные скиллы пользователя (`~/.modesmith/skills`), подобранные под контекст задачи; каждый агент должен загрузить их через `get_skill({ id, routeId })` до изменений: шлюз `write_file`/`exec_command` возвращает `SKILL_NOT_LOADED`, пока скиллы маршрута не загружены; при нехватке — `skillGap`. Подробности — в [integrations/bb-plugin/README.md](integrations/bb-plugin/README.md) и [integrations/opencode-plugin/README.md](integrations/opencode-plugin/README.md).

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

`android`, `web`, `desktop`, `data`, `content`, `digital-marketing`, `ecommerce`, `editorial`, `node-cli`, `office`, `publishing`, `engineering`, `finance`, `legal`, `health`, `marketing`, `management`, `creative` — в `catalog/packs/<id>/PACK.md`. Пакет выбирается по области проекта (`areas[].qualityPacks`), если область не определена — по `qualityPacks` проекта; у режимов с `relevantPacks` (например, `course-production` → `content`) выбор сужается до профильных пакетов.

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

## Автономный runtime: фазы, политика, песочница, секреты

Эти возможности позволяют использовать ModeSmith в ADE без собственных Plan/Build, песочницы, секретов и политик. Гарантии действуют для действий, проходящих через MCP-инструменты ModeSmith.

### Фазы Plan / Build и проверка среды

- Сначала запустите `node src/cli.mjs capabilities --root <проект>`: проверяются BB (thread, permissionMode, interactions, provider capabilities), OpenCode, песочница и vault. Результат — матрица `owner` + `mode` (`native` / `adapter` / `fallback` / `unavailable`).
- Если фазой управляет BB/OpenCode, `phase show` возвращает `external: true` и владельца, `phase set` отклоняется с `PHASE_MANAGED_EXTERNALLY`; Plan/Build переключаются средствами среды. Внешнюю фазу можно сообщить через `AGENT_MODES_PHASE=plan|build`; при неизвестной фазе ModeSmith по умолчанию работает fail-closed. Если среда сама гарантирует Plan/Build и нужно делегирование, задайте `"phase": { "unknownExternal": "allow" }` в `.agent/modes/policy.json` (по умолчанию `block`; явный внешний `plan` блокируется всегда).
- Встроенный fallback: фаза хранится в `.agent/modes/phase.json`, по умолчанию `plan`; переключает пользователь командой `phase set build` / `phase set plan`. MCP-инструмента смены фазы нет, запись в `.agent/modes/**` запрещена политикой.
- В **Plan** разрешены read-only инструменты: `plan_task`, `get_task`, `list_tasks`, `search_skills`, `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`.
- В **Build** дополнительно доступны `route_task`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`, `acquire_skill`, `ensure_skill` с источником. Каждый изменяющий вызов всё равно требует валидный `routeId` и права режима.
- Ограничение: если среда не сообщает текущую фазу (например, OpenCode без наблюдаемого сигнала), задайте `AGENT_MODES_PHASE=build` для Build-сессии; без явного build изменяющие MCP-инструменты заблокированы, даже если среда уже разрешила изменения.

### Политика проекта

Встроенная политика дополняется файлом `.agent/modes/policy.json`:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "allowUnsandboxed": false,
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": []
  },
  "sandbox": { "backend": "auto", "image": "node:20-bookworm-slim", "network": "none", "workspaceWritable": false },
  "secrets": { "allow": ["*"] }
}
```

- Политика проверяет чтение и запись по путям, команды `exec`, имена секретов и параметры sandbox.
- `list_dir` и `search_files` не показывают и не индексируют файлы, чтение которых запрещено.
- По умолчанию запрещено читать `.env`, ключи и `.ssh`, писать в `.git/**` и `.agent/modes/**`.

### Шлюз инструментов и `exec_command`

- `write_file` требует Build, `routeId`, право `write`, policy allow, путь внутри корня и approval на запись, если его требует проект.
- `exec_command` запускает **только именованную команду из `project.commands[commandId]`** — произвольную shell-строку агент передать не может.
- Требования: Build, `routeId`, право `local-exec`, policy allow. В проектах с owner gate или approval на `local-exec`/`test`/`build` нужен `approve` с `action: "local-exec"` и `scope: "<commandId>"` или `"*"`.
- Секреты передаются в `secrets: ["NAME"]`, берутся из vault и подставляются в окружение процесса; в выводе и истории задачи значения заменяются на `***`.
- Возвращаются `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated`, `sandbox`, `isolation`; событие `gateway_exec` пишется в историю задачи (имена секретов, но не значения).

### Песочница

- `detectSandboxBackend` проверяет `docker`/`podman` (`info --format`).
- Для контейнера формируются флаги `--rm`, `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, tmpfs `/tmp`, монтирование только корня проекта в `/workspace` в режиме `:ro` по умолчанию (`:rw` только при `sandbox.workspaceWritable: true`), `--network none` (или `bridge`, если политика разрешает), секреты передаются по именам через `-e NAME`.
- Если контейнерный backend недоступен, запуск отклоняется с `SANDBOX_UNAVAILABLE`, пока в политике явно не включено `exec.allowUnsandboxed: true`. Host-режим помечается `isolation: "none"` и `sandbox: "host"`.
- Реальный запуск контейнера в текущем окружении не проверялся; тестами покрыты детект, сборка аргументов, host-runner с редактированием секретов и отказ без разрешения.

### Секреты

- Vault по умолчанию: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), шифрование AES-256-GCM, ключ через scrypt из `MODESMITH_VAULT_PASSPHRASE`.
- CLI: `node src/cli.mjs secrets init`, `secrets set NAME` (значение читается из stdin и не печатается), `secrets list` (только имена), `secrets remove NAME`.
- MCP-инструмента чтения значения секрета нет: агент оперирует только именами, значение инжектируется в дочерний процесс.
- Ограничение: без ОС-keychain мастер-фраза хранится в окружении процесса; строгая защита требует запуска MCP без нативного shell у агента и отдельного keychain-адаптера в будущем.

## MCP, Plan/Build и шлюз действий

- **Фаза и Build:** `plan_task` не пишет на диск, не создаёт задачу и не выдаёт `routeId`; `route_task` и остальные изменяющие инструменты доступны только в фазе `build` (иначе `BUILD_PHASE_REQUIRED`). `routeId` меняется при переходе в другой режим и обнуляется при уточнении/блокировке.
- **Шлюз записи:** `write_file` требует Build, активный `routeId`, право `write` у режима, policy allow, путь внутри корня проекта (без `..` и симлинков) и approval на запись, если его требует проект. Ошибки: `BUILD_PHASE_REQUIRED`, `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `PATH_OUTSIDE_ROOT`.
- **Шлюз команд:** `exec_command` запускает только `project.commands[commandId]` в контейнере (docker/podman) либо в host-режиме с `isolation: "none"` при явном `exec.allowUnsandboxed: true`; требует Build, `routeId`, право `local-exec`, policy allow и approval `local-exec` при owner gate. Секреты vault инжектируются по именам и редактируются в выводе.
- **Привязка проекта:** MCP-контекст фиксирует проект при создании; `project`/`proposal.project` с другим значением отклоняются с `PROJECT_MISMATCH`, без привязки — `PROJECT_REQUIRED`. `write_file` дополнительно проверяет, что задача принадлежит привязанному проекту.
- **Граница гарантии:** «агент не может забыть» работает для действий, проходящих через шлюз. Нативные write/shell-инструменты ADE должны быть отключены или также проходить через шлюз. Сейчас шлюз покрывает файлы, чтение и именованные команды; сеть, деплой и произвольный shell — в дорожной карте.

## Skill Hub

`skills search/list` ищут по локальному store (`AGENT_MODES_SKILLS_DIR` или `~/.modesmith/skills`). `skills ensure/acquire` и MCP-инструменты `ensure_skill/acquire_skill` умеют скачать скилл с GitHub:

1. фиксируют commit SHA для `ref`;
2. берут только blob-файлы внутри указанного пути (лимиты: 40 файлов, 200 КБ/файл, 1.5 МБ всего);
3. пишут в карантин и **не исполняют** содержимое;
4. проверяют безопасность статическим сканером (pipe-to-shell, креды, destructive-команды, prompt injection, бинарники, установка пакетов, динамическое исполнение);
5. определяют лицензию (авто allowlist: MIT, Apache-2.0, BSD-2/3, ISC);
6. проверяют целевое соответствие `target` по `SKILL.md` (лексический baseline);
7. `verified` — устанавливают в активный store; `needs_approval` — оставляют в карантине; `rejected` — не активируют.

Без сети работают только уже установленные/закэшированные скиллы; новый скилл с GitHub скачать нельзя. В MCP `acquire_skill` и `ensure_skill` с `source` требуют Build-фазу и активный `routeId`.

`plan_task` и `route_task` возвращают в `decision.skills` встроенные скиллы режима и локальные скиллы пользователя из store (`skillsDir` / `~/.modesmith/skills`), которые лексически подходят под контекст задачи (`contextMatch: true`); если подходящего локального скилла нет, срабатывает `skillGap` с протоколом поиска.

Проверенные скиллы синхронизируются в нативный каталог OpenCode только по флагу `--all` (`skills sync opencode --all`, а также `connect opencode` с `nativeSkills: "all"` или `MODESMITH_NATIVE_SKILLS=all`): `<opencodeSkillsDir>/modesmith/<id>/SKILL.md`; по умолчанию каталог остаётся минимальным, чтобы не раздувать контекст, а скиллы загружаются по маршруту через MCP `get_skill`. `disconnect opencode` удаляет только управляемый каталог `modesmith/`. Для документации в `docs-update` добавлен встроенный скилл `technical-documentation` (структура README, синхронизация переводов, проверка ссылок и команд). Для создания собственных скиллов по правилам ModeSmith добавлен скилл `skill-authoring` (v2-стандарт, `record.json`, references, линтер), опциональный в `docs-update` и `process-quality-review`. Шлюз fail-closed: `route_task` сохраняет `requiredSkills`, а `write_file`/`exec_command` отказывают с `SKILL_NOT_LOADED`, пока все они не загружены через `get_skill({ id, routeId })`; `transition_task` сбрасывает загрузку. В `catalog/skills/` также входят 61 проверенный внешний скилл, подтянутый с GitHub по закреплённым commit SHA (Anthropic, obra/superpowers, Matt Pocock, github/awesome-copilot, wshobson/agents), и 46 собственных скиллов ModeSmith (27 internal и 19 MIT-скиллов интернет-маркетинга); флоу статьи добавляет `article-craft`, `human-voice` и `editorial-critique` с проверкой формата, угла, досье, человеческого голоса и ревью по рубрике; источники и лицензии — в `catalog/skills/README.md`.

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

Статусы: `active`, `stale`, `deprecated`, `draft`. Начальная курация помечена `reviewedBy: "baseline-curation-v0.5"`; для высокорисковых доменов (безопасность, право, медицина, финансы, инженерия) требуется дополнительная экспертная проверка перед использованием как единственного основания решений.

## Eval классификатора

- `eval/cases.json` — 291 размеченная фраза (включая мультиязычные en/hi/zh; часть сгенерирована по матрице, нужно расширять живыми запросами).
- `npm run eval` — проверяет решения роутера на эталонных карточках, включая последующие ответы на уточнения.
- `npm run eval:classifier -- --predictions predictions.json` — оценивает карточки, которые модель построила по фразам: точность `action`/`object`/`area`, решений, `unsafeAutoProceed`, `overClarification`, пропущенные прогнозы.
- Формат файла: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` или массив `[{ "id": "...", "proposal": {...} }]`.
- `catalog/routing/classifier-guide.md` — примеры, антипримеры и калибровка уверенности.

## Переменные окружения

- `AGENT_MODES_HOME` — корень библиотеки;
- `AGENT_MODES_PROJECT` — id проекта;
- `AGENT_MODES_TASKS_DIR` — каталог состояния;
- `AGENT_MODES_SKILLS_DIR` — каталог Skill Hub;
- `AGENT_MODES_MCP_TOKEN` — bearer-токен для HTTP MCP;
- `GITHUB_TOKEN` — опциональный токен GitHub API;
- `MODESMITH_VAULT_FILE` — путь к зашифрованному vault (по умолчанию `~/.modesmith/vault.json`);
- `MODESMITH_VAULT_PASSPHRASE` — мастер-фраза vault (минимум 8 символов);
- `MODESMITH_SANDBOX_BACKEND` — `auto|docker|podman|none` для выбора/отключения sandbox backend.

## Структура репозитория

```text
ROUTER.md                     протокол для агента
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
src/
  cli.mjs                     CLI
  registry.mjs                валидация реестра, detectProject, doctor, init-project
  router.mjs                  чистая логика маршрутизации
  evidence.mjs                проверка и нормализация evidence
  gateway.mjs                 routeId, requireActiveRoute, шлюз write_file + policy check
  capabilities.mjs            проверка возможностей среды (BB/OpenCode) и матрица native/adapter/fallback
  phase.mjs                   Plan/Build: внешний владелец или fallback phase.json
  policy.mjs                  политика путей, команд, секретов и sandbox
  sandbox.mjs                 детект docker/podman, container args, host runner, redaction
  secrets.mjs                 AES-256-GCM vault секретов
  skills.mjs                  Skill Hub: поиск, GitHub-загрузка, сканер, лицензия, карантин
  mcp.mjs                     MCP JSON-RPC (stdio/HTTP) и инструменты: plan/route/tools/exec/secrets
  tasks.mjs                   состояние, planTask, этапы, переходы, approvals, route-log
  methods.mjs                 библиотека методов, поиск, ревизионный отчёт, review
  util.mjs                    ошибки и утилиты
catalog/
  methods/taxonomy.json       карта из 18 доменов
  methods/<domain>/pack.json  методы домена (всего 114)
  authorities/sources.json    реестр 110 авторитетных источников и школ
  modes/<id>/                 mode.json + MODE.md (52 режима)
  packs/<id>/                 pack.json + PACK.md (18 пакетов)
  projects/demo-*.json        синтетические демо-профили для примеров и тестов
tests/router.test.mjs         модульные и CLI-тесты
eval/cases.json               размеченные фразы и эталонные решения
eval/run.mjs                  eval решений роутера
eval/classifier.mjs           eval классификатора по predictions
docs/                         архитектура, добавление режима, интеграция, MCP/шлюз/Skill Hub
```

## Проверки

- `npm test` — 112 тестов: матрица, уверенность и риск, уточнения и лимит раундов, области, обязательные входы, проектные гаранты, состояние, структурированное evidence, переходы и grant-журнал, detectProject/init-project, doctor, eval классификатора, CLI, Plan/routeId, шлюз записи и policy, привязка проекта и AGENT_MODES_PROFILE, MCP JSON-RPC/HTTP и stdio, Skill Hub (fake GitHub fetch), фазы/policy и внешняя фаза, capability detection и BB-адаптер, fuzz маршрута, vault секретов, sandbox-аргументы и host-runner, MCP `exec_command`, библиотека методов и ревизия.
- `npm run eval` — 291 сценарий (295 проверок); `unsafeAutoProceed` и `overClarification` должны быть 0.
- `node src/cli.mjs validate` — целостность реестра.
- `node src/cli.mjs doctor --project <id> --root <path>` — существование путей областей в реальном репозитории.
- `npm run check` — validate + test + eval + `check:cjs`.
- `npm run typecheck` — TypeScript-проверка BB-плагина (после `npm --prefix integrations/bb-plugin ci --ignore-scripts`); `npm run release:check` — zero-deps корня, синхронность workflow, runtime pin, манифест BB-плагина и (при наличии `bb`) build/publish-check.

## Целевая архитектура и дорожная карта

Статус на 2026-12-23 и подробный разбор пробелов — в [docs/release-review.md](docs/release-review.md). Часть направлений ниже уже реализована (плагины BB/OpenCode, установщик и bootstrap runtime, контекстные скиллы), часть ограничений устарела; актуальный список P0/P1/P2 — в отчёте. Остальное ниже — **обсуждённые направления, которые ещё не реализованы** и не входят в текущее поведение 0.16.1.

### 1. Переносимый софт и автопоиск

Цель: софт может лежать где угодно, а агент находит его через один тонкий якорь.

- **Bootstrap-установщик/лаунчер**: тонкая постоянная команда `modesmith` в PATH или MCP-подключение; сама библиотека — в любом каталоге.
- **Реестр установок** (`~/.modesmith/...`): лаунчер знает, где лежит активная версия, и умеет переключать/закреплять версию.
- **Поиск по проекту**: маркер `.agent/modes/project.json` хранит алиас/версию, а не абсолютный путь; проект остаётся переносимым.
- **Команды `locate`/`status`**: показать, какая установка, библиотека, проект, профиль и конфигурация реально используются.
- **Проверка доверия**: найденный по пути софт проверяется по манифесту/версии/источнику до запуска.

### 2. Агентская первичная настройка и донастройка

Цель: пользователь не редактирует конфиги руками; агент ведёт настройку через диалог, но изменения применяет детерминированный движок.

- **Setup plan**: агент собирает намерение, предлагает структурированный план (путь библиотеки, профиль проекта, каталог состояния, Skill Hub, MCP-подключение), показывает его и применяет после подтверждения.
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
| Пользователь | личные предпочтения | язык, подробность статуса, каталог Skill Hub, автоустановка |
| Сервер | общие политики и каталог | разрешённые источники скиллов, лицензии, аудит, retention |

Правило: **предпочтения** переопределяются более близким уровнем, **политики и запреты** — более строгим/высоким; пользователь и сессия не могут ослабить запрет сервера или проекта. `status` показывает эффективное значение и источник каждого параметра.

### 4. Удобный интерфейс для пользователя

- Чат вместо CLI: агент сам вызывает инструменты, пользователь пишет задачи обычными словами.
- Короткая строка статуса: проект, режим, этап, проверки.
- Уточнения — один вопрос с 2–4 понятными вариантами без внутренних названий.
- Подтверждения — карточки с понятным описанием последствий; журнал approvals ведётся автоматически.
- Понятные ошибки с следующим действием вместо JSON-кодов для пользователя.

### 5. Сервер, офлайн и синхронизация

- Локальный режим — основной: stdio MCP/CLI, файлы/SQLite, локальный Skill Hub.
- Сервер — необязательный: общий каталог проверенных скиллов, командные политики, аудит, синхронизация approvals, централизованный MCP.
- Офлайн: работают установленные скиллы и кэш политик; новый скилл с GitHub без сети недоступен, запрос ставится в очередь или отклоняется с понятным сообщением.

### 6. Расширение шлюза и композиции

- Шлюз уже покрывает `write_file` и `exec_command` для именованных команд профиля; осталось распространить единый принцип `routeId + permission + approval` на сеть, деплой, публикацию и продовые данные.
- Строгий режим в ADE: нативные изменяющие инструменты отключены или проксируются через шлюз.
- Рецепты полного цикла: композиция режимов (`webapp-fullcycle`: discovery → feature-delivery → security-review → release-gate; `content-from-books`; `security-audit-and-fix`).
- Новые атомарные режимы по мере повторяющихся запросов: например, `refactor`, `dependency-upgrade`.
- Расширение eval: 50–100+ реальных фраз из истории проектов, теневой прогон, метрики по `route-log`.

### 7. Надёжность состояния и Skill Hub

- Блокировки при параллельных вызовах, миграции версий состояния, архивация и retention завершённых задач.
- Секреты уже редактируются в выводе `exec_command` и не попадают в историю; осталось добавить ОС-keychain адаптер и проверку секретов в evidence/задачах.
- Skill Hub: ручной smoke на живом GitHub, проверка rate limit и токена; расширение trust-модели (подписи, разрешённые издатели, локальные зеркала); семантическая проверка целевого соответствия вместо лексического baseline; workflow одобрения для `needs_approval`.
- Sandbox: live-проверка запуска контейнера docker/podman, проброс секретов без попадания в argv, ограничение ресурсов и корректное убийство дочерних процессов по таймауту.

## Текущие ограничения

- **Библиотека методов — стартовая курация**, а не экспертная сертификация: 18 доменов, 114 методов, 110 источников; высокорисковым доменам нужно дополнительное подтверждение специалиста, ревизии ведутся вручную (`methods review`/`due`).
- **В публичном репозитории только demo-профили**: реальные проекты хранят профиль локально (`.agent/modes/profile.json`); запись в чужие репозитории требует разрешения владельца.
- **Approvals без UI-карточек**: MCP-инструмент `approve_task` удалён; агент создаёт pending через `request_approval`, а пользователь подтверждает командой `modesmith approve --task <id> --request <req-id> --action ... --scope ...` в CLI. Пока нет кнопок подтверждения в BB/OpenCode; при доступе агента к нативному shell без strict-режима гарантия approvals не действует.
- **Шлюз** покрывает `write_file`, read-only файловые инструменты и `exec_command` только для именованных команд профиля; сеть, деплой, публикация, прод-данные и нативные инструменты ADE в обход шлюза не контролируются.
- **Песочница**: контейнеры docker/podman с cleanup по таймауту и kill дерева процессов; live-проверка Docker timeout не входит в CI. Без контейнера host-режим только при явном `exec.allowUnsandboxed: true`. Секреты vault длиной ≥4 проверяются в evidence, note, approvals и `write_file`, но OS-keychain адаптера пока нет.
- **Skill Hub**: живой GitHub-импорт проверялся вручную (`npm run test:live`), в CI только fake-fetch; `targetFit` — лексический baseline, не семантическое доказательство; нет подписей/разрешённых издателей/зеркал и workflow `needs_approval`.
- **Eval**: 291 сценарий (295 проверок), часть шаблонная; нужны реальные фразы пользователей, калибровка порогов и запрет пробелов вроде отсутствовавшего `security-fix`.
- **Плагины**: BB ставится из git/path (`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`), OpenCode — `integrations/opencode-plugin/install.mjs`; bootstrap runtime закреплён на теге `bb-plugin/v0.1.22`, которому нужен git/сеть при первом запуске. GUI API OpenCode экспериментальный (проверено на Desktop 2.3.0; при отсутствии API плагин загружается в no-op, CLI/настройки работают); BB marketplace: topic `bb-plugin` и тег `bb-plugin/v0.1.22` опубликованы (листинг `0.1.0` был в `report.json` `2026-12-22T20:48:48Z`; `0.1.1`–`0.1.12` появляются после индексации витрины).
- **Остаются**: автоматическая retention-политика route-log (есть `audit archive` и `task prune`), плагинные e2e в CI (live scheduled), `autoInstallSkills` декларативен. Реализованы: авто-bootstrap профиля (`AGENT_MODES_AUTO_PROFILE` / `autoProfile`), слоистые предпочтения (`preferences show`), `setup plan/apply`, `audit archive`, approval UI в OpenCode/BB (BB-панель сама находит все проекты/workspace/worktree с `.agent/modes` и группирует pending по проектам и путям). Полный отчёт — [docs/release-review.md](docs/release-review.md).
