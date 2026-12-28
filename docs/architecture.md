# Архитектура

## Поток

```text
фраза пользователя
      │
      ▼
агент-классификатор ──► карточка: action, object, confidence, scope, inputs, alternatives
      │
      ▼
src/router.mjs (чистая логика, без сети и модели)
      │  проверка схемы → матрица action+object → политика уверенности/риска
      │  → проектные входы и requires → область проекта → пакеты качества → документы
      ▼
ready | ready_with_assumption | needs_clarification | blocked
      │
      ├─ needs_clarification → один вопрос пользователю → ответ возвращается в карточку
      │
      ▼
src/tasks.mjs: состояние, этапы, evidence.mjs, approvals, grant-переходы, route-log
      │
      ▼
агент читает MODE.md + PACK.md + профиль проекта и выполняет этап
```

## Слои

1. **Профиль проекта** (`catalog/projects/<id>.json`) — где мы работаем: области и пути, пакеты качества, глоссарий пользователя, команды, критические сценарии, ограничения, обязательные правила, политика подтверждений и проектные гаранты (`guards`). Уникальность проекта живёт здесь, а не в отдельных режимах.
2. **Режим** (`catalog/modes/<id>/`) — что и как делаем: этапы, цель каждого этапа, обязательные evidence, права, approvals, политика области. `MODE.md` — самодостаточная методика и планка качества.
3. **Пакет качества** (`catalog/packs/<id>/`) — проверяемая планка для платформы или типа данных/контента.
4. **Правила маршрутизации** (`catalog/routing/`) — словарь слотов, матрица, пороги, шаблоны уточнений, разрешённые переходы, guide классификатора.
5. **Флоу и правила площадок** (`catalog/flows/<id>/`, `catalog/rulesets/<id>/`) — 21 проработанный многоэтапный сценарий (GitHub, документация, Хабр, академические работы и сессия, релиз, инциденты, контент, запуск продукта, КП/тендеры, миграции данных, договоры, приватность, научные публикации, курсы, книги, гранты, health-контент) с версионируемыми правилами площадок/проектов, `evidenceKeys` и шаблонами; подробности — [docs/flows.md](flows.md).
6. **Состояние и аудит** (`.agent/modes/tasks/*.json`, `route-log.jsonl`) — задача, этап, evidence, решения, журнал approvals, история; hash-chain `route-log.jsonl` покрывает не только маршрутизацию, но и approvals, gateway-события и сдачу этапов (метаданные без сырого текста/секретов).

## Принятые решения

### Режим — не скилл и не проект

- **Решение:** режим описывает тип работы (что и как делаем), проект — контекст (где), пакет качества — планку (как хорошо), состояние — прогресс.
- **Почему:** иначе получаем комбинаторный взрыв «проект × режим» и пересекающиеся триггеры. Один `feature-delivery` работает и в Android-приложении, и в веб-портале, и в десктопе; различия уходят в профиль и пакеты.
- **Отвергнуто:** отдельные режимы под каждый проект и отдельный режим на каждый скилл.

### Семантика — модели, проверка и диспетчеризация — скрипту

- **Решение:** агент заполняет строгую карточку слотов, скрипт применяет матрицу и правила.
- **Почему:** регулярки и ключевые слова хрупки на перефразировках, а свободный выбор модели среди десятков режимов плохо проверяется. Слоты уменьшают пространство выбора и позволяют задать детерминированные пороги и переходы.
- **Отвергнуто:** чисто промптовый роутер без валидации; чисто скриптовый классификатор на регулярках.

### Риск-зависимые пороги и один уточняющий раунд

- **Решение:** высокая уверенность (≥ 0.78) при единственном кандидате ведёт к `ready`; средняя (0.55–0.78) при единственном кандидате и обратимом режиме — к `ready_with_assumption`; для guarded-режимов средняя уверенность требует уточнения; при наличии конкурирующих режимов — уточнение. На попытку маршрута даётся один уточняющий раунд, затем `blocked`.
- **Почему:** нельзя одновременно требовать «одну фразу» и спрашивать при каждом сомнении. Вопрос оправдан, только когда меняет маршрут или цена ошибки высока; защита от бесконечного цикла обязательна.
- **Компромисс:** пороги — эвристика, их нужно калибровать на реальных размеченных фразах.

### Уточнение по максимальной информативности

- **Решение:** если кандидаты различаются действием — спрашиваем действие, если объектом — объект, если и тем и другим — общий вопрос о результате с вариантами, описывающими результат. Варианты — 2–4, один может быть рекомендован.
- **Почему:** вопрос должен разделять оставшиеся маршруты, а не перечислять внутренние режимы.
- **Ограничение:** скрипт формирует структуру вопроса и подписи из словаря; финальную человеческую формулировку может уточнить агент.

### Область проекта определяет пакеты качества

- **Решение:** `scope.area` или совпадение `scope.targets` с путями области выбирает пакеты; для режимов с `relevantPacks` выбор сужается до профильных пакетов; для `areaPolicy: "project"` области не сужают пакеты.
- **Почему:** у многомодульного портала нельзя применять веб-пакет к контентной задаче и наоборот. Если область обязательна и не определена, лучше один раз спросить, чем тащить все пакеты.

### Самодостаточные режимы вместо рантайм-выбора скиллов

- **Решение:** методики и чек-листы скомпилированы в `MODE.md` и `PACK.md`; агент не перебирает скиллы окружения.
- **Почему:** предсказуемость, отсутствие зависимости от установленного набора скиллов, меньше контекстного шума.
- **Ограничение:** режимы нужно периодически сверять с первоисточниками; редкие задачи вне каталога потребуют явного уточнения.

### Проектные правила и owner gate выше роутера

- **Решение:** маршрут возвращает `approvalPolicy` и `approvals`, но не отменяет проектные правила. В демо-профилях `demo-android`, `demo-web` и `demo-desktop` действует owner gate; `demo-data` требует идентификатор задачи `DEMO-N`. Реальные проекты задают свои правила в локальном `.agent/modes/profile.json`.
- **Почему:** маршрутизация не должна случайно расширять полномочия или ломать существующий процесс проекта.
- **Механизм:** проектные гаранты `guards` проверяются скриптом. Входные (например, `ticket` формата `DEMO-N`) дают `project_guard_input` до маршрута; гаранты этапа добавляют обязательные ключи evidence в `advance`.

### Переходы и композиция режимов

- **Решение:** таблица `transitions.json` разрешает только явные переходы; переход из read-only/исследовательского режима в изменяющий требует `--approved` и одноразового grant из журнала `approve`. До изменения задачи проверяются обязательные входы целевого режима (`requires`), область и подтверждение; недостающие входы передаются через `--input`. История решений и evidence сохраняются.
- **Почему:** аудит не должен самовольно превращаться в исправление, исследование — в публикацию контента, а подтверждение не должно теряться в истории чата.

### Проверяемое evidence

- **Решение:** `src/evidence.mjs` проверяет строки на минимальную содержательность и отвергает шаблонные «ок/готово/сделано»; поддерживает структурированные типы `command` (exitCode 0 + вывод), `file` (внутри корня проекта, с SHA-256), `url`, `text`. Обязательные ключи этапа объединяются с проектными гарантами.
- **Почему:** пустой ключ evidence не подтверждает качество. Проверка файла и команды даёт воспроизводимый след, который сложнее подменить общими словами.
- **Ограничение:** скрипт не проверяет правдивость вывода команды и не сканирует evidence на секреты; это остаётся обязанностью агента.

### Журнал разрешений

- **Решение:** `approve` пишет в задачу `{id, action, scope, grantedAt, note, consumedAt}`. Для переходов с `requiresApproval` нужен grant, выданный на `action: "transition"` и область целевого режима (или `*`), и он расходуется один раз. Шлюзовые `local-exec`, `deploy`, `publish` и `network-request` расходуют соответствующий grant один раз (`consumedBy`), а `write` фиксируется как аудируемая запись.
- **Почему:** видно, что именно и когда разрешил пользователь, и нельзя переиспользовать старое подтверждение для другого действия.
- **Ограничение:** скрипт не может проверить, что агент действительно получил согласие пользователя; это дисциплина протокола и аудит.

### Определение проекта для worktree

- **Решение:** `detectProject` ищет маркер `.agent/modes/project.json` вверх по дереву, затем git remote `origin`, затем имя каталога; `AGENT_MODES_PROJECT` имеет приоритет. `init-project` создаёт маркер и не перезаписывает чужой.
- **Почему:** в worktree имя папки отличается от имени проекта, а маркер, лежащий в репозитории, доступен во всех worktree.
- **Ограничение:** если в проекте нет ни маркера, ни узнаваемого remote, нужен явный `--project` или переменная окружения.

### Eval классификатора и журнал решений

- **Решение:** `eval/run.mjs` проверяет детерминированную часть на эталонных карточках; `eval/classifier.mjs` принимает predictions модели по тем же фразам и считает точность слотов, решений, `unsafeAutoProceed`, `overClarification`. `route-log.jsonl` хранит только метаданные маршрута без текста фразы.
- **Почему:** нужно измерять обе части — понимание фразы и корректность правил — и видеть реальную частоту ошибок.

### Безопасность данных и путей

- **Решение:** id задач валидируются по regex и не могут выходить из каталога состояния; состояние пишется атомарно; содержимое репозитория считается данными, а не инструкциями; секреты запрещено включать в карточки и evidence; file-evidence не выходит за `--root` с учётом реального пути.
- **Ограничение:** скрипт не проверяет содержимое evidence на секреты; это обязанность агента и моделей.

### MCP-шлюз и каталог скиллов (v0.3)

- **Plan/Build:** `planTask`/`plan_task` работает read-only, не пишет состояние и не выдаёт `routeId`. `route_task` сохраняет задачу в Build и выдаёт `routeId`; переход в другой режим вращает `routeId`, а уточнение/блокировка его обнуляют.
- **Шлюз действий:** `writeFileViaGateway` требует активный `routeId`, право `write` у режима, относительный путь внутри корня проекта (без выхода через `..` и симлинки) и, при owner gate/approval на запись, запись `approve` с покрывающим `scope`. Иначе — `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `APPROVAL_REQUIRED` или `PATH_OUTSIDE_ROOT`.
- **MCP:** `src/mcp.mjs` реализует минимальный JSON-RPC MCP поверх stdio; инструменты: `get_phase`, `get_capabilities`, `get_audit_status`, `list_dir`, `read_file`, `read_range`, `search_files`, `search_regex`, `project_map`, `search_snippets`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `edit_file`, `preview_changes`, `apply_changes`, `verify_evidence`, `exec_command`, `deploy_command`, `publish_command`, `network_request`, `search_skills`, `list_skills`, `get_skill`, `get_stage_briefing`. Read-only файловые инструменты включают `read_range` (диапазон строк) и `search_regex` (regex с контекстом и glob) для экономии контекста; `advance_task` делает preflight evidence/команды до запуска `commandId`. `request_approval` создаёт только pending-запрос; grant записывает пользовательская команда `approve` (CLI/UI, с approval-секретом), а не MCP-агент. `list_methods`/`search_methods`/`methods_due`/`get_stage_briefing` отдают компактные карточки методов (одно предупреждение на метод), полный текст — через `get_method`. HTTP-транспорт удалён (ADR 0001).
- **Каталог скиллов:** 117 проверенных скиллов лежат в `catalog/skills/` и доступны офлайн через `search_skills`/`list_skills`/`get_skill`; маршрут отдаёт нужные скиллы этапа (`skillRefs`/`optionalSkillRefs`). Загрузки с GitHub по требованию больше нет; локальный store (`~/.modesmith/skills`) и импорт bundle остаются офлайн-механикой.
- **Покрытие шлюза (2026-12-26):** через шлюз проходят `write_file` (запись), `edit_file` (точечные правки существующих файлов через те же approval/policy/backup/rollback и `gateway_edit`), `exec_command` (именованные команды профиля, опционально в контейнере), `deploy_command`/`publish_command` (именованные команды с правами `deploy`/`publish` и обязательным одноразовым approval), `network_request` (HTTP с allowlist/deny, DNS-резолв и pin проверенного IP, private-network guard, approval и redaction) и read-only файловые инструменты. Вне шлюза остаются production-data, произвольный shell и нативные инструменты ADE (их нужно отключать или проксировать через strict mode/ADE). `network_request` не следует редиректам и пишет редактированное событие `gateway_network` в историю.
- **Ограничение гарантии:** «нельзя забыть» обеспечивается только для действий, проходящих через шлюз. Нативные инструменты ADE должны быть отключены или также маршрутизироваться через шлюз.
- **Подробности:** [docs/mcp-gateway-skills.md](mcp-gateway-skills.md).

### Автономный runtime (v0.4)

- **Фазы и среда (capability detection):** `capabilities.mjs` проверяет BB (`thread show`, interactions, provider capabilities), OpenCode и наличие vault; строит матрицу `native`/`adapter`/`fallback`/`unavailable`, а также диагностику `capabilities.policy` (наличие/валидность `.agent/modes/policy.json`, `exec.allow`) и `capabilities.approvals.secret` (настроен ли approval-секрет). Если фазой владеет BB/OpenCode или явно задан `AGENT_MODES_PHASE`, `resolvePhase` использует внешнюю фазу (owner `bb`/`opencode`/`env`), `phase set` отклоняется с `PHASE_MANAGED_EXTERNALLY`, а неизвестная внешняя фаза работает fail-closed (изменения заблокированы до явного build). Явный `AGENT_MODES_PHASE` учитывается даже без detection клиента; `connect opencode` и установщик плагина записывают `AGENT_MODES_PHASE=build` и `OPENCODE=1` в окружение MCP (OpenCode 2.6.x может не передавать `OPENCODE_SESSION_ID`). Блокировка возвращает `BUILD_PHASE_REQUIRED` с `error.details` (`blocked`, `retryable:false`, `operatorCommand`/`operatorAction`). `phase.mjs` хранит `.agent/modes/phase.json` только как fallback; в fallback Plan изменяющие MCP-инструменты возвращают `BUILD_PHASE_REQUIRED`.
- **Политика:** `policy.mjs` объединяет встроенные правила с `.agent/modes/policy.json`; проверяет пути чтения/записи (glob), команды и имена секретов. Запись в `.agent/modes/**`, `.git/**`, `.env` и ключи по умолчанию запрещена. Авто-профиль (`init-profile`/`AGENT_MODES_AUTO_PROFILE`) создаёт стартовый `.agent/modes/policy.json` с `exec.allow` из ключей команд профиля (существующая политика не перезаписывается), а `publish`/`deploy`-скрипты package.json получают одноимённые алиасы команд.
- **Инструменты:** MCP получил `get_phase`, `list_dir`, `read_file`, `search_files`, `exec_command`; `write_file` дополнительно проверяет policy.
- **Команды:** `exec_command` запускает только `project.commands[commandId]`, требует Build, `routeId`, право `local-exec` и policy; approval `local-exec` нужен только при явном `requiresApprovalFor: ["local-exec"]` (owner gate и прежние `test`/`build` не блокируют разрешённые локальные команды); `test`-грант переиспользуется в пределах своего routeId/этапа без расхода и сбрасывается после смены этапа; `deploy_command`/`publish_command` требуют права `deploy`/`publish` и обязательного одноразового approval с тем же действием. `args` экранируются (в контейнере всегда POSIX-вариант, на Windows-хосте с контейнером — предупреждение о POSIX-совместимости команды); контейнерная изоляция по умолчанию `exec.isolation: auto` (`none|docker|auto`): `capabilities.container` определяет Docker/Podman, контейнер запускается с `--network none`/`bridge`, `--cap-drop ALL`, `no-new-privileges`, `--user uid:gid` на POSIX, лимитами и mount только корня проекта; при отсутствии runtime — fallback на хост с предупреждением; `migrate-isolation` добавляет настройку в существующие политики, `init-project`/`setup apply` предлагают выбор в интерактивном терминале.
- **Секреты:** `secrets.mjs` использует OS keychain (`secret-tool` Linux/libsecret, `security` macOS) при наличии; иначе — экспериментальный локальный AES-256-GCM vault (scrypt), помеченный `experimental: true` (ADR 0001); backend выбирается `MODESMITH_SECRETS_BACKEND=auto|keychain|vault`, keychain отключается `MODESMITH_KEYCHAIN_BACKEND=none`. CLI `secrets init/set/list/remove`; MCP не отдаёт значения, `exec_command` инжектирует их в окружение процесса и редактирует stdout/stderr. Предпочтительны секреты ADE/окружения.
- **Ограничения:** UI-ввод секретов не реализован; шлюз покрывает сеть через `network_request` и deploy/publish через именованные команды, но не покрывает production-data и произвольный shell; контейнерная изоляция зависит от Docker/Podman (fallback на хост с предупреждением).

### Библиотека методов и ревизия (v0.5)

- **Каталог:** `catalog/methods/taxonomy.json` — 18 доменов; `catalog/methods/<domain>/pack.json` — 114 методов; `catalog/authorities/sources.json` — 110 авторитетных источников и школ. Все методы привязаны к режимам; новые не-IT методы (`negotiation-batna`, `accounting-reconciliation`, `eskd-estd-standards-check`, `metrology-measurement-check`, `assessment-validity-review`, `clinical-communication-boundaries`) имеют статус `draft` до экспертной ревизии.
- **Метод:** назначение, когда применять, шаги, антипаттерны, критерии качества, `authorityIds`, риск, статус (`active|stale|deprecated|draft`), ревизия (`addedAt`, `reviewedAt`, `reviewDueAt`, `reviewedBy`, `notes`).
- **Ревизия:** `methods due` показывает просроченные; `methods review` обновляет даты, статус и добавляет заметку в пакет; старые заметки сохраняются. Начальная курация помечена `baseline-curation-v0.5`, не является экспертной сертификацией.
- **Приватность профилей:** в `catalog/projects` только демо-профили; реальный проект задаёт `.agent/modes/profile.json`, который подмешивается к библиотеке (`withLocalProjectProfile`).

### Интернет-маркетинг (v0.9.0)

- **12 новых режимов:** `marketing-strategy`, `seo-growth`, `paid-acquisition`, `content-marketing`, `landing-cro`, `email-lifecycle`, `marketing-analytics`, `product-marketing`, `social-media-pr`, `b2b-demand-gen`, `marketplace-growth`, `retention-loyalty`. `marketing-and-brand` остаётся зонтичным для позиционирования и бренда.
- **Методы:** добавлен 18-й домен `digital-marketing` (31 метод) и 10 методов в `business-marketing-sales`: SEO, интенты, миграции, контент, CRO, эксперименты, платный трафик, юнит-экономика, UTM/атрибуция, lifecycle/email, соцсети, инфлюенсеры, PR/репутация, B2B/ABM, маркетплейсы, удержание/лояльность, marketing ops, consent/рекламное право и безопасность источников. Все 114 методов привязаны к режимам; ревизии платформенных методов — 3 месяца, фреймворков — 6 месяцев.
- **Скиллы:** 19 собственных MIT-скиллов интернет-маркетинга (стратегия/исследования, копирайтинг, SEO/контент, реклама, CRO, email, аналитика, эксперименты, product marketing, соцсети, PR, B2B, маркетплейсы, удержание, marketing ops, комплаенс). Всего 107 встроенных скиллов (46 собственных + 61 внешний).
- **Пакеты и проекты:** добавлены пакеты `digital-marketing` и `ecommerce`, проекты `demo-marketing` и `demo-ecommerce`.
- **Маршрутизация:** 15 действий × 56 объектов, 159 пар матрицы; добавлены объекты `marketing`, `seo`, `ads`, `campaign`, `landing`, `email`, `funnel`, `analytics`, `social`, `pr`, `marketplace`, `pricing`, `customer`, `retention`, `marketing-ops`, `b2b`, `affiliate`.
- **Eval:** 291 сценарий (295 проверок), включая 30 маркетинговых маршрутов и негативные проверки (`fix bug` → `bug-fix`, перевод → `translation-localization`).
- **Безопасность и этика:** запрещены фейковые отзывы, накрутки, чужие материалы и персональные данные без согласия; внешние страницы/отзывы/письма — недоверенные данные (prompt injection guard); публикация/отправка/бюджет требуют approvals владельца; юридические чек-листы не заменяют консультацию юриста.

### Статьи и человеческий голос (v0.10.0 → v0.11.0)

- **Режим `article-writing`:** объект словаря `article` и маршруты `produce + article → article-writing`, `review + article → content-review`, `edit + article → text-editing`. Этапы v0.11.0: `angle → brief → dossier → outline → draft → critique → edit → measure → check → package`; обязательные evidence: `angle_brief`, `brief`, `dossier`, `polemic_map`, `outline`, `draft`, `critique_report`, `edited_draft`, `style_check`, `quality_score`, `comparison_report`, `fact_check`, `platform_check`, `final_material`. Публикация — только после подтверждения (`publish`).
- **Угол, досье и структура:** этап `angle` требует 3–5 разных углов со спорным тезисом, ставкой читателя, «почему сейчас» и ценой ошибки; `dossier` не пропускает дальше без первички и карты полемики (`dossier`, `polemic_map`); `outline` проверяет один тезис на раздел, точки оттока, поворот, расплату обещания и финал, рифмующийся с лидом.
- **Скиллы:** `article-craft` (угол, форматы, досье, стресс-тест структуры, заголовок/лид, датированные заметки по Habr), `human-voice` v2 (сцена и деталь, ритм, позиция, ограниченные метафоры, реальные «было → стало», запрет имитации живых авторов и обхода AI-детекторов), `editorial-critique` (три роли состязательного ревью, рубрика 6 критериев 1–5 с порогом ≥4.0 и ни одной ≤2, слепое A/B-сравнение, выбор заголовка по критериям). Все три — в `skillRefs` статьи; `content-review` получает `editorial-critique` опционально и методы `adversarial-editorial-review`, `editorial-quality-rubric`.
- **Этапы ревью и оценки:** `critique` требует `critique_report` (редактор-скептик, фактчекер, холодный читатель), `edit` — `edited_draft` + `style_check`, `measure` — `quality_score` + `comparison_report` (слепое сравнение с прошлой версией или эталоном). Негативные тесты проверяют отказ без `dossier`/`polemic_map` и без `quality_score`/`comparison_report`.
- **Пакет и профиль:** `editorial` (`catalog/packs/editorial/`) и синтетический `demo-editorial` (`catalog/projects/demo-editorial.json`) с областью `articles`; `article-writing` использует `relevantPacks: ["editorial"]`.
- **Методы:** в домене `content-media-education` — методы `article-format-playbook`, `headline-lead-craft`, `editorial-angle-brief`, `reporting-dossier`, `outline-stress-test`, `adversarial-editorial-review`, `editorial-quality-rubric`, `human-voice-editing` (v1.1.0); этапные `methodRefs` возвращают методы вместе с верхнеуровневыми. Авторитеты: `orwell`, `strunk-white` и существующие `zinsser`, `williams`, `minto`, `mckee`, `campbell`, `toulmin`. Всего 114 методов и 110 авторитетов, 107 встроенных скиллов (46 собственных + 61 внешний).
- **Проверки:** тесты маршрутов статьи, состава скиллов/методов, полного прохождения этапов с негативными проверками досье и рубрики, негативный `content-review` без `style_findings`; eval — 291 сценарий (295 проверок), включая статью для Habr, туториал, ревью и редактуру статьи.

### Качество инструкций и экономия токенов (v0.12.0)

- **Компактное решение:** `decision.methods` — индекс методов (`detail: "get_method"`), полный текст через `get_method(id)`; `decision.skills` — описания до 150 знаков. Решение статьи — ~7,6 тыс. знаков вместо ~12,1 тыс.
- **Прогрессивное раскрытие:** `get_skill({ id, file })` читает файлы из манифеста скилла (`references/*.md`) без загрузки всего справочника и без закрытия skill gate; путь проверяется по манифесту. Ядро собственного скилла — ≤4200 знаков, `description` — ≤240.
- **Пилот и стандарт:** `article-craft`, `human-voice`, `editorial-critique`, `public-repo-workflow` разбиты на ядро + `references/`; `business-writing`, `text-editing`, `content-review`, `technical-documentation` переписаны по стандарту v2. Линтер `skills lint` / `validate.skillsLint`, оценка токенов `src/tokens.mjs` и тест бюджета; стандарт и волны — `docs/instruction-quality.md`.

### Создание скиллов ModeSmith (v0.16.0)

- **Собственный скилл `skill-authoring`:** описывает полный цикл создания и изменения собственных скиллов по стандарту v2 — границы и `id`, ядро `SKILL.md` ≤4200 знаков с `description` ≤240, `references/` по требованию, манифест `record.json` с точными `bytes`/`sha256`, привязку к режимам (`skillRefs`/`optionalSkillRefs`), проверки `validate`/`skills lint`/`skills verify` и негативные тесты. Шаблон и чек-лист — в `references/skill-template.md`. Скилл опционален в `docs-update` и `process-quality-review`; общее руководство `skill-creator` и стандарт в `docs/instruction-quality.md` остаются дополнением.
- **Каталог:** 117 встроенных скиллов (56 собственных: 37 internal и 19 MIT-маркетинговых; 61 внешний). Тест проверяет наличие и целостность `skill-authoring`, опциональность в маршрутах и ошибку `validateModeSkillRefs`, если скилл отвязан от всех режимов.

### Плагины и обновление (v0.15.0)

- **OpenCode Psychoscript-плагин (GUI + server + TUI):** `plugin.toml` (contract 1.22, entry `init.js`, capability `process`) + `init.js` + `helper.js` реализуют пилюлю `ModeSmith ON/OFF` над композером в Desktop-приложениях: меню содержит переключатель MCP, подтверждения pending-approvals, **«Обновить плагин из GitHub»** и «Проверить состояние» (доступны в состояниях загрузки/ошибки). Зарегистрированы команды палитры и slash `/modesmith on|off|update|status|pending`. Окно не имеет Node API и запускает `helper.js` через хост-сервис `Process.RunAsync` (таймауты передаются в секундах: 30/60/90 с; при отказе `node` пробуется `/usr/bin/node`). `helper.js` читает состояние через `opencode-state` (`schemaVersion: 1`, `configured`, `strict`, `preferStrict`, `configValid`, `health`, `warnings`), а на старом runtime без команды откатывается на `mcp-status`; конфиг `opencode.json` плагин не разбирает, strict-предпочтение хранит ядро в `opencode-strict.json` (`__preferences`). Health-файл `~/.modesmith/opencode-plugin-health.json` пишется атомарно helper-ом при `status` (`ok`/`degraded`, `stage`, `reason`) и читается `mcp-status`/`doctor`. `server.mjs` (`@opencode/plugin`, `Plugin.define({ id: "modesmith", setup })`) держит плагин в `/api/plugin` (`features: { server: true, gui: true, tui: true }`) и списке «Plugins» серверной/веб-версии; в runtime-хуке `session.context` он скрывает нативные инструменты, у которых эффективное permission-правило агента равно `deny` (strict), а `question` оборачивает так, чтобы в headless/CI вместо ошибки вернуть текстовую подсказку; `tui.mjs` (`@opencode/plugin/tui`, id `modesmith.cli`) добавляет палитру и `/modesmith` со статусом плагина на сервере. Самообновление запускается автоматически при старте Desktop-клиента (`autoUpdate` в фоне; при совпадении локальных файлов с `checksums.json` скачивается только манифест; установка с версией не ниже закреплённого релиза не перезаписывается; отключается `MODESMITH_PLUGIN_AUTO_UPDATE=0`), а также вручную из меню. Оно скачивает `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json`, `skills/modesmith-router/SKILL.md` и `checksums.json` из закреплённого релизного тега `PLUGIN_UPDATE_REF` (`RUNTIME_TAG`) на `raw.githubusercontent.com/Trexx228/modesmith` (`MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF` допускаются только с `MODESMITH_TRUST_UPDATE_OVERRIDE=1`), сверяет SHA-256 каждого файла, проверяет манифест и экспорты, синтаксис всех частей дочерним `node --check` с минимальным окружением (скачанный код не исполняется), пишет через временные файлы с откатом при ошибке, удаляет устаревшие `gui-experimental*.cjs` и синхронизирует скиллы; после обновления нужен перезапуск OpenCode/Reload. Установщик по умолчанию вызывает `connect opencode --strict` (MCP-запись с `AGENT_MODES_PHASE=build`, `OPENCODE=1`, deny-правила для нативных `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory` и авто-инициализация approval-секрета из env или сгенерированного файла `approval.secret`; `execute` — транспорт MCP, вложенные действия блокируются), чтобы агент не работал в обход шлюза; `--no-connect` отключает шаг, ручной opt-out — `connect opencode --no-strict`. OpenCode 2.6.5 больше не загружает legacy Electron `.cjs` GUI-бандлы.
- **Установщик и руководство:** `integrations/opencode-plugin/install.mjs` идемпотентно ставит `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json` и скилл `modesmith-router`, мигрирует старую legacy-установку (удаляет `gui-experimental*.cjs`), проверяет синтаксис, экспорты и `checksums.json`, ищет исходники в чекауте/`--root`, затем в raw с закреплённого тега `PLUGIN_UPDATE_REF` (`MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF` только с `MODESMITH_TRUST_UPDATE_OVERRIDE=1`), при недоступности сети оставляет валидную установленную версию и не ставит legacy-бандл, а также bootstrap runtime из закреплённого commit-пина (`bb-plugin/v1.4.4`); `integrations/opencode-plugin/README.md` и раздел Installing plugins в `docs/reference.md` описывают установку, обновление, диагностику и удаление.
- **BB-плагин:** всегда видимая шапка страницы ModeSmith показывает версию/коммит runtime и единственную кнопку «Обновить runtime», которая обновляет runtime из закреплённых `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT` с проверкой commit и минимальным окружением selftest; оставшийся `runtime.previous` от прерванного обновления само-восстанавливается (здоровый runtime очищает устаревшую копию, сломанный восстанавливается из неё), а статус-бейджи BB показывают «Требует внимания» вместо `Degraded` и «Строгий режим» только при реально подключённых strict-правилах; установка/подключение — из главного README. Bootstrap runtime (`safeResolveRoot`), `defineRpcContract` (через namespace-импорт SDK) и регистрация `settings`/`rpc`/`cli`/`onDispose` изолированы try/catch: при сбое bootstrap или несовместимости части BB API плагин регистрирует доступное, пишет предупреждения в `modesmith_status` и health-файл `~/.modesmith/bb-plugin-health.json`, а внешняя обёртка `plugin()` не отдаёт исключение хосту. UI-регистрация (`app.slots.navPanel`, `app.composer.customize`) проверяет наличие API и обёрнута в React error boundary `UiBoundary`; `doctor` показывает BB health с префиксом `[bb]`. Универсальный плагин в `--client auto` изолирует ошибки целей: сбой одного ADE не прерывает остальные.
- **Проверка:** тест `opencode plugin: self-update from GitHub...` проверяет скачивание с локального HTTP-сервера, атомарную запись, идемпотентность (`unchanged`), быстрый путь `autoUpdate` только по `checksums.json`, отключение через `MODESMITH_PLUGIN_AUTO_UPDATE=0`, автозапуск из `init.js` и отклонение некорректного файла без порчи текущего плагина; `tests/ops.test.mjs` проверяет само-восстановление `runtime.previous`, неблокирующие предупреждения о старых heartbeat и структуру `CHANGELOG.md`; `tests/workflow-fixes.test.mjs` проверяет env-фазу без detection, авто-политику профиля, multi-scope approvals, алиасы действий, переиспользование `gateway_exec`, `advance_task(commandId)`, маршрутизацию `publish`, единое предупреждение HIGH_RISK_DRAFT, компактный вывод методов, INVALID_PROPOSAL с допустимыми областями, test-грант в пределах этапа, авто-инициализацию approval в `connect --strict` и серверный плагин (скрытие denied tools + headless `question` stub).

## Интеграция с существующими роутерами проектов

Демо-профили показывают, как один роутер сосуществует с проектными правилами. Реальный проект может иметь собственный стартовый протокол, задачный трекер или ограничения — ModeSmith не заменяет их: он определяет режим, этап и планку качества, после чего агент выполняет правила проекта. В `docs/integration.md` описан порядок подключения.

### Переходы и рецепты композиции не-IT режимов

Переходы между новыми режимами описаны в `catalog/routing/transitions.json`. Переход из режима без права `write` в изменяющий режим обязан иметь `requiresApproval: true` — это проверяет `validateLibrary`; для такого перехода нужны `approve --action transition` и одноразовый `--grant`.

Примеры рецептов полного цикла:

- **`office-document-flow`:** `communication-materials` → `content-review` → `text-editing` (при необходимости) → `release-gate`.
- **`article-editorial`:** `article-writing` → `content-review` → `text-editing` (при необходимости) → `release-gate`; переход `communication-materials → article-writing` возможен, если материал развился в статью.
- **`book-publishing`:** `book-package` → `content-review` → `text-editing` → `release-gate`; альтернативно `content-review` → `book-package` с подтверждением.
- **`engineering-standards`:** `engineering-standards-check` → `docs-update` → `release-gate`.
- **`finance-decision`:** `comparison-and-decision` → `finance-review` (с подтверждением при переходе из read-only) → `planning-and-okr` → `communication-materials`.
- **`meeting-to-plan`:** `meeting-and-protocol` → `planning-and-okr` → `communication-materials`.

## Академические и учебные потоки (Unreleased)

- **Режимы:** `academic-research` (guarded, НИР/курсовая/ВКР), `academic-practice` (guarded, практика и отчёт), `academic-written-work` (reversible, реферат/эссе/доклад), `academic-session` (reversible, подготовка к сессии), `academic-defense` (reversible, защита и презентация). Все используют `relevantPacks: ["academic"]`; guarded-режимы требуют высокой уверенности при маршрутизации и `approvals: submit/publish`.
- **Пакет и профиль:** `catalog/packs/academic/` — планка требований методички, авторства и допустимых границ ИИ, источников/цитат, этики данных, проверки, оформления и готовности к сдаче/защите; `catalog/projects/demo-university.json` — синтетический профиль с областями `assignments`, `research`, `practice`, `session`, `defense` и owner gate.
- **Флоу и правила:** 5 флоу (`academic-research`, `academic-practice`, `academic-written-work`, `academic-session`, `academic-defense`) и rulesets `academic-work` / `academic-study`; этапы покрывают все `evidenceKeys`, шаблоны — бриф задания, реестр источников, план исследования, дневник практики, структура отчёта, план сессии, журнал самопроверки, бриф защиты, вопросы комиссии и чек-лист сдачи.
- **Маршрутизация:** 6 новых объектов (`research`, `thesis`, `practice`, `assignment`, `exam`, `defense`), 18 пар матрицы (всего 15 × 62, 177 пар) и переходы между академическими режимами, `content-review`, `text-editing`, `planning-and-okr`, `assessment-design`; переход из `research-and-verify` в `academic-research` требует подтверждения.
- **Границы:** помощь легальна и охватывает поиск, план, проверку, объяснение и оформление; флоу запрещают выдавать сгенерированный текст за собственный, обходить антиплагиат/детекторы ИИ, фабриковать источники/результаты и подсказывать на экзамене; сдача/публикация — только после approval владельца.
- **Eval и тесты:** 19 академических кейсов (18 пар + guarded-уточнение), всего 500 сценариев/504 проверок; тесты режимов, флоу, переходов и `demo-university`.

### Прикладные и отраслевые флоу (Unreleased)

- **13 новых флоу:** `release-publication`, `security-incident-response`, `content-publishing`, `product-launch-gtm`, `client-proposal-tender`, `data-migration-cutover`, `contract-negotiation`, `privacy-compliance-launch`, `scientific-publication`, `course-release`, `book-publishing`, `grant-application`, `health-content-publishing`; все guarded, с одним версионируемым ruleset на флоу (итого 21 флоу и 18 rulesets).
- **Слои:** каждый флоу собирает существующие режимы в этапы с обязательным `evidence`, `approvals` на внешних действиях (публикация, отправка, deploy/production-write, бюджет, destructive) и 3 шаблонами артефактов; новые режимы и методы не добавлялись.
- **Скиллы:** добавлены 7 собственных скиллов — `release-publishing` (release-gate), `incident-response` (root-cause-analysis; опционально security-review/data-incident), `data-migration` (migration), `contract-negotiation` (contract-risk-review), `proposal-tender`, `scientific-publication`, `grant-application` (опционально в профильных режимах). Итого 114 встроенных скиллов (53 собственных + 61 внешний).
- **Границы:** релиз подтверждается CI/тегом/checksums; инцидент — доказательствами и согласованными уведомлениями; контент/запуск — правдой claims, правами и согласиями; КП/договор/приватность/грант — конфиденциальностью, отсутствием конфликта интересов и approval владельца/юриста/DPO; миграция — backup/dry-run/сверкой/откатом; наука/курсы/книги/health — авторством/правами/доступностью, а health — медицинским ревью без диагноза и назначений.
- **Проверки:** `validate` покрывает 21 флоу и 18 rulesets, требует переход в `transitions.json` при смене режима между этапами, отклоняет дубли id и symlink-шаблоны; тесты `tests/flows.test.mjs` проверяют покрытие evidence, шаблоны, transitions, guarded-approvals и негативные сценарии.

## Что измерять

- **Точность маршрута** на размеченных реальных фразах (статус, режим, пакеты).
- **Опасное автоматическое продолжение** — доля случаев, где ожидалось уточнение или блокировка, а получен `ready`/`ready_with_assumption`. Цель — 0.
- **Избыточные уточнения** — доля случаев, где вопрос не требовался.
- **Число раундов до результата** и доля задач, доведённых до завершения.
- **Возвраты и правки** после завершения этапов.

### Расширенный словарь и не-IT процедуры

- **Словарь:** 15 действий × 62 объектов с `description`, `aliases`, `examples`, `antiExamples`, `domain`; `validateLibrary` проверяет поля, покрытие каждого действия/объекта матрицей и правило `requiresApproval: true` для перехода из режима без права `write` в изменяющий режим.
- **Режимы:** 57 режимов: офисные процедуры (`communication-materials`, `article-writing`, `text-editing`, `translation-localization`, `meeting-and-protocol`, `planning-and-okr`, `comparison-and-decision`), академические (`academic-research`, `academic-practice`, `academic-written-work`, `academic-session`, `academic-defense`), издательские (`book-package`, `content-review`, `assessment-design`), инженерные (`engineering-standards-check`), финансовый (`finance-review`), профессиональные домены (`contract-risk-review`, `compliance-and-privacy-review`, `requirements-and-specification`, `process-quality-review`, `marketing-and-brand`, `health-information-review`, `creative-brief`), IT-пробелы (`refactor`, `dependency-upgrade`, `performance-improvement`, `migration`, `config-and-ci`, `test-authoring`, `root-cause-analysis`) и базовые 14. Каждый режим обязан иметь `skillRefs` и `methodRefs`.
- **Пакеты и профили:** 19 пакетов качества (`academic`, `office`, `publishing`, `engineering`, `finance`, `legal`, `health`, `marketing`, `management`, `creative`, `editorial` добавлены к IT/контентным) и 12 синтетических демо-профилей (`demo-university`, `demo-office`, `demo-publishing`, `demo-editorial`, `demo-engineering`, `demo-finance`, `demo-web`, `demo-data`, `demo-desktop`, `demo-android`, `demo-marketing`, `demo-ecommerce`).
- **Скиллы:** 117 встроенных скиллов — 56 собственных и 61 внешний из GitHub (Anthropic, obra/superpowers, Matt Pocock, github/awesome-copilot, wshobson/agents) с закреплёнными commit SHA, лицензиями/метаданными и манифестами; атрибуция в `catalog/skills/README.md`. Доверенные репозитории получают лимиты 300 файлов / 2 МБ на файл / 16 МБ всего, инертные бинарные ассеты (PDF, шрифты, изображения) и неблокирующую проверку лицензии; высокорисковые находки сканера по-прежнему отклоняются, medium для доверенных источников фиксируются как `warnings`. Нативная синхронизация копирует файлы скилла по манифесту (лицензии и вспомогательные материалы), а локальный store не может подменить встроенный скилл с тем же id.
- **Проверки:** `validate` проверяет манифесты встроенных скиллов и переходы; eval — 500 сценариев (504 проверок), покрыты все 177 пар матрицы, включая guarded-уточнения и неизвестные пары; `eval/extract-phrases.mjs` — read-only извлекатель частично обезличенных фраз из локального архива сессий (перед публикацией нужна ручная проверка).

Текущий `eval/run.mjs` проверяет детерминированную часть на 500 сценариях (504 проверках), `eval/classifier.mjs` — predictions классификатора на тех же размеченных фразах; сводка включает `successRate`, `clarificationRate` и `blockRate`. `eval/extract-phrases.mjs` читает локальный архив сессий только на чтение, отбрасывает служебные/короткие фразы, редактирует email/телефоны/токены/пути и отдаёт обезличенных кандидатов; сырые выгрузки остаются локально.


## Контракты 1.0 (MS-25, ADR 0003)

- Заморожены 23 MCP-инструмента 1.0 и их `inputSchema` (без i18n-описаний); additive-инструменты `network_request`, `deploy_command` и `publish_command` расширяют набор до 26 в `tests/fixtures/contracts/mcp-tools.v1.json`, проверка в `tests/contracts.test.mjs`. `initialize` отдаёт `serverInfo.name = "modesmith"`, версию `package.json` и `build`; транспорт — только stdio.
- JSON CLI: верхнеуровневые ключи `validate`, `capabilities`, `opencode-state`, `plan`, `route`, `task show`, `task list` и форма ошибки `{ok:false,error:{code,message}}` заморожены.
- `opencode-state` — `schemaVersion: 1` (`ok`, `root`, `configPath`, `configExists`, `configValid`, `configured`, `enabled`, `strict`, `preferStrict`, `health`, `warnings`); GUI-плагин читает только его и откатывается на `mcp-status` при несовпадении.
- `plugin.toml` — `contract = "1.22"` для OpenCode 2.6.5, экспорт `package.json` (`./gui-experimental` → `plugin.toml`, `./tui` → `tui.mjs`, `.`/`./server` → `server.mjs`). В Desktop после обновления файлов trust сбрасывается по SHA (окно «Enable plugin "ModeSmith"?»), в веб-версии GUI-кнопки нет — только серверный плагин и TUI.
- Состояние задач — `version: 2`; файлы 0.17.x (без версии или `version: 1`) мигрируют при чтении, версия новее 2 отклоняется `TASK_VERSION_UNSUPPORTED`.
- Экспериментальное вне гарантий 1.0: локальный vault секретов (OS-keychain — MS-28), GUI-часть OpenCode, исследовательский eval; `autoInstallSkills` удалён и отклоняется `INVALID_PREFERENCES`. Полный текст — [ADR 0003](adr/0003-1.0-contracts-and-scope.md).

## Модули и схемы (MS-15)

- `src/tasks.mjs` — жизненный цикл задач; `src/route-log.mjs` — hash-chain route-log, retention, insights/archive; `src/file-lock.mjs` — межпроцессные lock-файлы.
- `src/mcp.mjs` — MCP JSON-RPC/stdio и обработчики; `src/mcp-tools.mjs` — схемы инструментов (RU/EN).
- `src/skills.mjs` — каталог/синхронизация; `src/skill-safety.mjs` — сканер безопасности и лимиты; `src/skill-bundle.mjs` — verify/export/import.
- `catalog/schemas/*.schema.json` + `src/schema.mjs` — JSON Schema (proposal, policy, routing-policy, profile, mode, flow, ruleset), проверяются в `validate`.
- Тесты разнесены по `tests/routing.test.mjs`, `onboarding.test.mjs`, `ops.test.mjs`, `catalog.test.mjs`, `mcp-stdio.test.mjs`, `engineering.test.mjs`; `npm test` запускает их параллельно.
