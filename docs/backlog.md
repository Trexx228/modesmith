# Задачи ModeSmith

Рабочий журнал задач по итогам ревью и брейншторма (2026-12-24).
Формат: `ID — приоритет — статус`. Статусы: `todo`, `in_progress`, `done`, `blocked`.

## P0 — ядро и проверяемость

### MS-01 — `route --explain` и объяснимость решения — done
Добавить машиночитаемую трассировку решения роутера: пара матрицы, кандидаты, пороги уверенности, сработавшее правило, выбранные области/пакеты/документы, уточнение или блокировка.
- CLI/MCP: `plan --explain`, `route --explain`, `plan_task({ explain: true })`, `route_task({ explain: true })`.
- Acceptance: `decision.explanation` описывает `rule`, `thresholds`, `matrix`, `outcome`; без флага ответ не меняется; есть тесты на ready, ready_with_assumption, guarded-уточнение, no_supported_route.

### MS-02 — `insights` по `route-log.jsonl` — done
Read-only аналитика реальных маршрутов: количество задач и статусов, доля уточнений и `no_supported_route`, частые режимы и проекты, подозрительные пары `action+object`.
- CLI `audit insights` / MCP-инструмент или отчёт в `status`.
- Acceptance: отчёт строится офлайн по hash-chain журналу, не содержит текста фраз, покрыт тестами и негативной проверкой повреждённого журнала.

### MS-03 — Eval на реальных фразах и калибровка — done (ограничение принято владельцем)

**Решение 2026-12-25:** владелец принял ограничение для 1.0.0 — эталон `eval/cases.json` (291 сценарий, 295 проверок) считается достаточным для релиза; ручная разметка реальных фраз и калибровка перенесены в MS-28. Реальные фразы и predictions остаются локальными (`.gitignore`), сырые тексты не коммитятся.
Инфраструктура готова: `eval/extract-phrases.mjs`, формат `eval/real-cases*.json`, разбивка
`byProject` в `eval/classifier.mjs`, `eval/calibrate.mjs` (перебор порогов без записи) и
`eval/README.md`; локальные файлы реальных фраз/predictions добавлены в `.gitignore`.
- **Реальные фразы собраны локально (2026-12-24):** `eval/real-phrases.local.json` (архив 359 сессий: 4832 user-сообщения, 3601 уникальный кандидат, выборка 500; it 1824, text-work 1224, books-content 1070, engineering 670…) и `eval/real-phrases-live.local.json` (live `opencode.db`: 5455 сообщений, 4045 уникальных кандидатов: 3750 до 22.12 + 295 после; частичное обезличивание, файлы в `.gitignore`, сырые тексты не коммитятся).
- **Осталось:** ручная проверка/перефразирование части фраз, эталонные карточки слотов (`real-cases.local.json`) и predictions модели, прогон `classifier`/`calibrate` и сравнение «до/после» (нужна разметка владельца).
- Acceptance: воспроизводимая команда сбора/оценки, защита от утечек персональных данных, сравнение «до/после» на реальном наборе.

### MS-04 — `catalog audit`: аудит каталога режимов, методов и скиллов — done
CLI `node src/cli.mjs catalog audit [--now YYYY-MM-DD] [--overlap-threshold 0.5]`: отчёт по 52 режимам
(похожие пары, дубли конфигураций, переходы/входящие, покрытие матрицы), 107 скиллам (own/external,
optional-only, дубликаты файлов и байты, lint ядра) и 114 методам (статусы, сироты, high-risk active,
просроченные ревизии). Покрыто тестами и негативными проверками.
Отчёт по пересечениям и дублям режимов, режимам без переходов, скиллам только в `optionalSkillRefs`, неиспользуемым методам, токенам ядра скиллов, просроченным ревизиям, битым ссылкам.
- Acceptance: CLI-команда и тест; отчёт помогает принять решение о слиянии режимов без изменения матрицы «на глаз».

### MS-05 — `get_stage_briefing`: один вызов на этап — done
MCP-инструмент `get_stage_briefing({ routeId })`: проверяет активный routeId и привязку
проекта, верифицирует манифесты обязательных скиллов, фиксирует их загрузку (`skill_loaded`),
возвращает ядро `SKILL.md`, `references`-список, полные карточки методов этапа,
`optionalSkills`, обязательные evidence, следующий этап, `checklist` (`missingSkills`,
`canWrite`) и `nextStep.advanceWith`. Покрыто тестами, включая `ROUTE_REQUIRED`,
`ROUTE_INVALID` и `PROJECT_MISMATCH`.

## P1 — безопасность, UX и эксплуатация

### MS-06 — UX approvals и evidence — done
- `request_approval` принимает `details: {summary, targets, diff}` (валидация размеров/полей, проверка секретов); `task pending` и BB-панель показывают карточку с action/scope/risk/mode/stage/note/details/diff.
- `task show` и MCP `get_task` возвращают `nextStep`: этап, `requiredEvidence`/`recordedEvidence`/`missingEvidence` с подсказками, скиллы, pending approvals, `nextAction` (`load_skills`/`await_approval`/`collect_evidence`/`advance`) и `advanceWith`.
- MCP `advance_task` принимает `evidence` опционально и `commandId`/`secrets`: команда выполняется через тот же шлюз `exec_command` (Build, routeId, права, policy, approvals, skill gate), машинное evidence этапа подставляется автоматически. Существующие approvals и skill gate не ослаблены.

### MS-07 — Защита от self-approval и опасные дефолты — done
- CLI `approve`/`reject` требуют `MODESMITH_APPROVAL_SECRET`, сверяемый со scrypt-хешем `~/.modesmith/approval.json` (`approval init`/`status`, `--file`/`MODESMITH_APPROVAL_FILE`); без секрета/с неверным секретом grant не создаётся (`APPROVAL_SECRET_REQUIRED`/`APPROVAL_SECRET_INVALID`/`APPROVAL_NOT_CONFIGURED`), существующий конфиг нельзя перезаписать без старого секрета (`APPROVAL_SECRET_MISMATCH`). MCP по-прежнему только создаёт pending через `request_approval`; UI-плагины используют тот же CLI и требуют секрет в окружении хоста.
- Дефолтная политика `exec.allow` изменена с `["*"]` на `[]`: `exec_command` на хосте требует явного allow в политике проекта/слоя.
- Негативный тест: агент с shell без секрета/с неверным секретом не получает grant; позитивные сценарии с явным подтверждением работают. Модель угроз и остаточное ограничение (тот же OS-пользователь + неограниченный shell) описаны в `SECURITY.md`.

### MS-08 — Ревизия собственных секретов и HTTP MCP — done
Решение зафиксировано в `docs/adr/0001-secrets-and-http-transport.md`:
- HTTP MCP и HTTP-синхронизация скиллов удалены из ядра (`serve`, `/health`, `/mcp`, `/skills/bundle`, `/skills/import`, CLI `skills pull/push`, `AGENT_MODES_MCP_TOKEN`, `createHttpServer`/`startHttpServer`); остаётся stdio MCP и офлайн `skills export/import`, транспорт делегируется ADE.
- Встроенный AES-256-GCM vault оставлен только как явно экспериментальный fallback: `experimental: true`, предупреждение в `vaultStatus`/`capabilities`/`status`, маркировка CLI/документации; модель угроз описана в ADR и `SECURITY.md`.
- Тест проверяет отсутствие HTTP-экспортов/команды `serve`/`skills pull|push` и экспериментальный статус vault.

### MS-09 — Жизненный цикл задач и откат — done
- `task cancel --task <id> [--reason ...]` / `cancelTask`: отменяет активную задачу (или ожидающую уточнения), обнуляет `routeId`, отменяет pending approvals, пишет историю и событие `cancelled` в route-log; продолжение/новый маршрут после отмены блокируются.
- `write_file` сохраняет резервную копию прежнего содержимого (или факт отсутствия файла) в `tasks/backups/<taskId>/`; CLI `rollback --task <id> [--write-id <id>] [--root <dir>]` возвращает старый файл или удаляет созданный, проверяя путь/policy/целостность backup; событие `gateway_rollback` в истории; `task prune` чистит backups отменённых/удалённых задач.
- Версия состояния задач поднята до v2; `migrateTask`/`loadTask`/`listTasks` мигрируют v1 (недостающие `writes`, approvals, skills, history/evidence), будущая версия отклоняется `TASK_VERSION_UNSUPPORTED`.
- Автоматическая ротация route-log в `tasks/archive/` при достижении `MODESMITH_ROUTE_LOG_MAX_BYTES` (5 МБ) или `MODESMITH_ROUTE_LOG_MAX_ENTRIES` (5000); тест проверяет ротацию.

### MS-10 — Универсальный онбординг в ADE — done
- `src/clients.mjs`: `connect claude|cursor|codex` идемпотентно пишет проектный MCP-конфиг (`.mcp.json`, `.cursor/mcp.json`, managed-блок `[mcp_servers.modesmith]` в `.codex/config.toml`) и скилл `modesmith-router` (`integrations/modesmith-router/SKILL.md`) с бэкапами (последние 10) и без потери чужих ключей; `disconnect` удаляет только запись modesmith, managed-блок и установленный скилл; конфликт с ручной TOML-секцией — `CLIENT_CONFIG_CONFLICT`.
- `mcp-config [--client claude|cursor|codex|generic]` — генератор конфига без записи; `mcp-status --client <id>` проверяет выбранного клиента.
- `doctor [--root] [--project] [--client] [--library]`: проверяет ОС/Node 22+, библиотеку, проект, фазу, возможности ADE и всех клиентов; предупреждения с префиксом `[клиент]` объясняют, что не настроено, `actions` дают точные команды исправления.
- Матрица поддержки ОС/ADE — `docs/support-matrix.md`; e2e smoke: сгенерированный Claude Code `.mcp.json` запускает реальный stdio MCP-процесс (`initialize`, `tools/list`, `get_capabilities`) в `tests/mcp-stdio.test.mjs`. Тесты `MS-10` (3) в `tests/router.test.mjs` и `mcp-stdio`.

## P2 — контент, локализация и продукт

### MS-11 — Локализация продукта, а не только README — done
- `src/i18n.mjs`: язык UI (`--lang ru|en`, `MODESMITH_LANG`/`AGENT_MODES_LANG`, preference `language`, `--lang auto` по `LC_ALL`/`LANG`; по умолчанию `ru`); английская справка CLI, карта ошибок по кодам (`localizeError`), `languageMeta`/`withLanguageMeta`, перевод описаний и схем MCP-инструментов.
- При `--lang en` переводятся: справка, ошибки CLI/MCP (коды не зависят от языка), описания/схемы MCP tools, детали capabilities/vault, предупреждения doctor/mcp-status/setup/connect, причины actions. Каталог (режимы/методы/скиллы/шаблоны) остаётся русским; при несовпадении UI и каталога каждый CLI/MCP-ответ получает `language: { ui, catalog, mixed, note }` (для `ru` не добавляется).
- README (4 языка) документируют фактическую локализацию: UI ru/en, каталог ru; счётчики тестов 122.
- Тесты: `MS-11` в `tests/router.test.mjs` (help/errors/env/preference/каталог/`UNSUPPORTED_LANGUAGE`) и `tests/mcp-stdio.test.mjs` (tools/list без кириллицы, английская ошибка, маркер каталога, plan_task).

### MS-12 — Политика высокорисковых методов — done
- `src/methods.mjs`: `isExpertReviewed` (reviewedBy `owner-review`/`expert-review*`), `highRiskPolicy`/`methodPolicyWarning`; `validateMethodCatalog` возвращает ошибку для `risk: "high"` + `status: "active"` без экспертной ревизии и предупреждение для `draft`; `revisionReport` отдаёт `policyViolations`/`policyWarnings`/`ok`; `methods due` падает (exit 1, `ok:false`) при любых `policyViolations`, даже без `--fail-on-due`; `methods review` ставит `reviewedBy: "owner-review"` и может перевести в `active`.
- Данные: все 27 активных high-risk методов без экспертной ревизии (медицина, право, финансы, инженерия, а также security/devops/data/marketing) переведены в `draft`; `validate` проходит без ошибок. Правило и порядок ревизии — `catalog/methods/README.md`.
- Маршрут/UI: `compactMethods` добавляет `status` и `warning`; `decision.warnings` содержит предупреждения high-risk draft; `methods show`/`list` и MCP `get_method` отдают `warning`. Тесты `MS-12`: draft-статусы и warning в маршруте; негативная проверка validate/methods due с активным baseline-методом и восстановление через `methods review`.

### MS-13 — Управление внешними скиллами — done
- Все 107 `record.json` нормализованы: `licenseStatus: "allowed"` для `MIT` (64), `Apache-2.0` (15), `internal` (27); `doc-coauthoring` (`NOASSERTION`) — явный `licenseStatus: "unverified"`, warning `license_not_allowed_or_unknown` и `licenseNote`.
- `lintBundledSkills`/`validate`: требуют явный `licenseStatus`, запрещают `allowed` для лицензий вне `MIT/Apache-2.0/internal`, требуют provenance (`source.repo/path/ref/commitSha` 40 hex для github, `bundled` для своих), проверяют `id` = имя каталога и бюджет каталога `12 МиБ` (текущий `10 718 209` байт, 538 файлов). `validate` показывает `skillsLint.catalogBytes/catalogBudgetBytes`.
- Документация: `catalog/skills/README.md` — политика лицензий, frozen-by-default правило ручного обновления, provenance по 5 репозиториям/commit SHA, решение по тяжёлым ассетам (шрифты `canvas-design` 5,53 МБ и XSD/scripts office 3,53 МБ сохранены для офлайн-снапшотов; бюджет 12 МиБ), пометка пересечений (office scripts в docx/pptx/xlsx, два ADR-скилла).
- Тесты `MS-13`: полный аудит 107 скиллов/лицензий/provenance/бюджета; негативные проверки — отсутствующий `licenseStatus`, `GPL-3.0/allowed`, `unverified` без warning/note, неполный provenance, превышение бюджета.

### MS-14 — Проверка ценности и выбор клина — done
- Лабораторный микрозамер: `eval/value-benchmark.mjs` / `npm run eval:value` на 5 сценариях-представителях (4 ready + 1 уточнение) с числами в `docs/value-report.md`: evidence 4/4 = 100% против 0% baseline, unsafe auto-proceed 0 против 1, среднее решение 1124.4 токена против 44 503 токенов полного каталога (≈39.6×), ~58 мс контура против ~0.33 мс прямого действия, audit 4/4 ok.
- **Полевой анализ реальных сессий (2026-12-24, `docs/value-report.md` раздел 5):** из `~/.local/share/opencode/opencode.db`, BB thread log и `~/.bb/opencode-archive` — 407 активных top-level сессий до первого коммита ModeSmith (22.12 02:36:54 UTC) и 36 после (до 24.12 06:23); 20 реальных вызовов ModeSmith MCP в 4 сессиях (11 успешно, 9 ошибок = 45%): `plan_task` 11 (4/7), `route_task` 2 (0/2), `get_capabilities` 4, `get_phase` 2, `get_audit_status` 1 (вернул `ROUTE_LOG_NOT_FOUND`); 0 вызовов `get_stage_briefing`/`write_file`/`exec_command`/`advance_task`/`request_approval`, 0 завершённых контуров и 0 принятого evidence в поле. Выбранные 5 реальных задач (3 «без», 2 «с попыткой ModeSmith») и агрегаты — в отчёте.
- **Вывод:** полевое внедрение ModeSmith ≈ 0; доказанной ценности «с/без» нет, барьеры — неочевидная схема `proposal` (6 `INVALID_PROPOSAL`), `route_task` в внешней фазе BB (`BUILD_PHASE_REQUIRED`); `get_audit_status` в корне без задач ожидаемо вернул `ROUTE_LOG_NOT_FOUND`. Плагин работает (MCP-процессы живы, `get_capabilities` отвечает), но работал на устаревшем runtime 0.16.1 — runtime/OpenCode-плагин синхронизированы с 0.17.0, нужен перезапуск процессов. Решение ADR 0002 (клин proof-of-work, лёгкий skill-router отклонён) остаётся гипотезой; расширение scope заморожено до полевого подтверждения (MS-17).
- Решение и классификация scope — `docs/adr/0002-value-wedge-and-scope.md`, `src/scope.mjs` (`capabilities.productScope`: core/supporting/experimental/frozen).
- **Следующий шаг:** MS-17 (устранить барьеры по логам) и повторить полевой замер на 3–5 реальных задачах, проведённых через контур.

### MS-15 — Инженерный долг — done
- `tests/router.test.mjs` (6931 строка) разбит по профильным файлам: `tests/routing.test.mjs` (47), `tests/onboarding.test.mjs` (9), `tests/ops.test.mjs` (31), `tests/catalog.test.mjs` (37); новые тесты — в `tests/engineering.test.mjs`; общие opencode-хелперы в каждом файле не дублируют состояние; `npm test` = `node --test tests/*.test.mjs` (параллельный запуск файлов): 127 тестов проходят за ~23–28 с вместо ~55–61 с (≈2.2× быстрее), 127/127 стабильно; добавлен `npm run coverage` (Node built-in test coverage).
- Модули: `src/file-lock.mjs` (withFileLock/sleepSync), `src/route-log.mjs` (hash-chain, retention, insights, archive), `src/tasks.mjs` 1976→1556 строк с реэкспортами; `src/mcp-tools.mjs` (JSON-схемы инструментов), `src/mcp.mjs` 1188→951; `src/skill-safety.mjs` (scan/patterns/limits), `src/skill-bundle.mjs` (verify/export/import), `src/skills.mjs` 790→393.
- JSON Schema (dependency-free валидатор `src/schema.mjs`, схемы в `catalog/schemas/`): `proposal`, `policy`, `routing-policy`, `profile`, `mode`; `validate` проверяет 52 mode.json, 12 профилей, 3 policy-слоя и 291 proposal из `eval/cases.json` и печатает `schemas: { ok, checked, errors }`.
- Инструменты: `npm run lint` (`scripts/lint.mjs`: `node --check`, JSON parse, trailing spaces, tabs, LF, conflict markers, debugger; вендорный `catalog/skills/` исключён как неизменяемые upstream-снимки), `npm run format:check` / `npm run format` (`scripts/format.mjs`, без внешних зависимостей), `npm run coverage`.
- Тесты `MS-15`: профильные файлы/модули/scripts + схемы (позитив/негатив, `validate` CLI).

### MS-16 — Гигиена репозитория и CI — done
- **Локальные конфиги:** `.agent/modes/policy.json` (локальное состояние self-hosting) удалён из дерева, `.agent/` целиком в `.gitignore` (вместе с profile/phase/tasks); `.bb/plugins.json` оставлен отслеживаемым — это обязательный манифест BB marketplace (`modesmith → ./integrations/bb-plugin`), без него `bb plugin publish --check` падает с `no-manifest`; `release:check` проверяет его наличие/содержимое.
- **CI:** дублирующий `ci/github-actions.yml` удалён; единственный источник правды — `.github/workflows/ci.yml`; `release:check` проверяет активный workflow (`validateActiveWorkflow`: job'ы check/plugin/live, команды validate/lint/format:check/test/eval/check:cjs/typecheck/release:check/test:live, Node 22/24/26 × Ubuntu/Windows) и запрещает возврат дубля. В `check` job добавлены `npm run lint` и `npm run format:check`.
- **Версионирование:** `release:check` требует `RUNTIME_TAG === bb-plugin/v<version из integrations/bb-plugin/package.json>` и semver у opencode-плагина; runtime-пин проверяется в трёх адаптерах; `ci/README.md` описывает актуальный процесс.
- **Исторические доки:** `docs/full-review-2026-12-23.md`, `docs/instructions-review-2026-12-24.md`, `docs/release-review.md`, `docs/security-audit.md` помечены баннером `Historical` в начале; актуальное состояние — README/CHANGELOG/backlog/support-matrix.
- **Тест `MS-16`:** отсутствие локальной policy.json/дубля CI, наличие и корректность `.bb/plugins.json`, `.gitignore`, баннеры historical, наличие lint/format:check в workflow и тексте `ci/README.md`; негативные проверки `validateActiveWorkflow`/`validateRepository` — в `release guards`.
- **Аудит CI/CD и документации (2026-12-24, `docs/ci-cd-audit-2026-12-24.md`):** GitHub Actions на всех последних push/schedule прогонах красный — Windows-матрица (Node 22/24/26) падала на `bb-plugin runtime update` тесте из-за CRLF (`core.autocrlf=true`, ожидался `v2\n`, получен `v2\r\n`); Ubuntu-матрица, job `plugin` и scheduled `live` (Ubuntu) проходят. Причина не ловилась локально, т.к. локальный `core.autocrlf=input`. Исправлено в рабочем дереве: `.gitattributes` в temp git-репозитории теста (`tests/ops.test.mjs`), проверка воспроизведения с `GIT_CONFIG_GLOBAL` `autocrlf=true` — 31/31; в workflow добавлены `permissions: contents: read` и пиннинг `actions/checkout`/`actions/setup-node` к 40-hex SHA с негативными guard-тестами в `catalog.test.mjs`/`release:check`; README-счётчики тестов 131→141 (4 языка); `docs/support-matrix.md` исправлена (Windows CI красный до push, live job только Ubuntu); CD/автопубликации нет — теги/версии/publish ручные, `bb-plugin/v0.1.25` отсутствует на GitHub (последний `v0.1.20`), поэтому bootstrap с дефолтным пином сломается до публикации тега. Осталось: commit/push локальных изменений и тега, зелёный прогон GitHub Actions на Windows+Ubuntu, обновить S-6 (пиннинг на commit SHA/свежий тег). Дополнительно наблюдался флейк параллельного `npm test` (`ops` strict state: общий `~/.modesmith/opencode-strict.json` без блокировки) — исправлено `withFileLock` в `src/ops.mjs`, два полных прогона подряд 147/147; зафиксировано в `docs/ci-cd-audit-2026-12-24.md` разделы 4–6.

### MS-17 — Барьеры использования MCP по реальным логам — done
По полевым данным MS-14 (20 вызовов, 45% ошибок, 0 завершённых контуров) убрать барьеры входа и проверить контур на реальных задачах.
- **Сделано:** `validateProposal` при `INVALID_PROPOSAL` показывает форму карточки, пример и допустимые id вместо голого «должно быть объектом/неизвестное значение»; описания MCP-инструментов `plan_task`/`route_task` содержат пример `proposal` (RU/EN) и предупреждение про Plan/Build; `route_task` во внешней фазе BB Plan объясняет, что нужно переключить BB Plan/Build или использовать `plan_task`; runtime `~/.modesmith/runtime` синхронизирован с текущим рабочим деревом (0.17.0) и OpenCode-плагин/скилл `modesmith-router` обновлены; добавлен тест `MS-17`.; `detectCapabilities` читает BB Session Mode (`bb thread options --self --json`, option `mode`) как внешнюю фазу `bb:session-mode`: в BB Build `route_task` разрешён без `AGENT_MODES_PHASE`/policy allow, в Plan блокируется
- **Осталось:** перезапустить существующие MCP-процессы/треды (они держат старую сборку 0.16.1) и провести 3–5 реальных задач подряд через `plan_task → route_task → get_stage_briefing → write_file/exec_command → advance_task` без ошибок схемы/фазы; повторить полевой замер в `docs/value-report.md` и подтвердить/опровергнуть клин proof-of-work (иначе пересмотр ADR 0002 в пользу лёгкого skill-router/сокращения).
- **Универсальный кросс-платформенный плагин для любой ADE (2026-12-24):** добавлены `integrations/universal-plugin/` (`plugin.json`, `install.mjs`, `README.md`: `install`/`status`/`uninstall`, `--client auto|bb|opencode|claude|cursor|codex|generic`, `--config`/`--format`/`--top-key`/`--type`/`--skill`, `--dry-run`, бэкапы, runtime-pin) и клиент `generic` в `connect`/`disconnect`/`mcp-status`/`doctor`; тесты `tests/universal-plugin.test.mjs`, guard манифеста и runtime-пина в `release:check`; README (4 языка), `docs/integration.md`, `docs/support-matrix.md`, `docs/mcp-gateway-skills.md`, `CHANGELOG.md`. Проверки: `npm run check`, `npm run typecheck`, `npm run release:check` — ok. **Полевой прогон MS-17 выполнен (2026-12-24, `docs/value-report.md` раздел 6):** в изолированной копии рабочего дерева через настоящий stdio MCP-процесс выполнены 5 задач (`code-review`, `docs-update`, `test-authoring`, `security-review`, `bug-fix`): 21/21 стадий/evidence, 0 ошибок схемы/фазы, hash-chain audit 5/5 `ok`; baseline без ModeSmith — 0/21 evidence и без аудита; overhead +0.47…+0.95 с/задачу (скриптовый runner, токены LLM не измерялись). Попутно найден и исправлен баг: `diagnoseClient generic` JSON/TOML возвращал `ok:true` при чужом/невалидном `SKILL.md`; добавлены регрессионный тест и тест guard `--top-key`/`--type`; в `docs/support-matrix.md` добавлен `disconnect generic`. Ограничение: `ownerGate` в фикстуре выключен, поэтому owner-approval путь в поле не проверялся (только unit-тесты); review-задачи — автоматизированные проверки файлов, не LLM-ревью. Для токенного/временного A/B с живым LLM и approvals — отдельный замер. Клин proof-of-work не опровергнут; MS-17 закрыт по барьерам/работоспособности контура.

### MS-18 — Release guard и запрет ложного релиза — done

Тезисы из аудита CI/CD: релиз нельзя считать готовым по локальным тестам; нужен машинный fail-closed гейт.
- **Сделано:** `scripts/release-guard.mjs` (`npm run release:guard`): проверяет инварианты `ci/release-check.mjs`, чистое дерево, ветку `main`, `HEAD == origin/main`, существование `RUNTIME_TAG` на `origin` и совпадение с `HEAD`, свежий push-run GitHub Actions `ci` на `main` для `HEAD` со статусом `success`; печатает JSON и падает exit 1/2. Негативные guard-тесты — `tests/release-guard.test.mjs` (каждая проверка умеет падать: грязное дерево, unpushed, нет тега, чужой SHA тега, красный/незавершённый/чужой CI, repository errors).
- **Проверки:** `node --test tests/release-guard.test.mjs` — 3/3 (включая негатив на ancestor-тег); на живом remote `npm run release:guard` — `ok:true` при строгом условии `tag == HEAD` (CI runs `51562733971`/`51564910041`/`51565988955` success, тег `bb-plugin/v0.1.25` указывает на финальный HEAD).
- **Осталось:** серверные ограничения GitHub (required checks/branch protection, запрет обхода тегов/publish) включаются в настройках репозитория вне кода.

### MS-19 — Clean-user e2e и Windows/Linux надёжность — done

- **Сделано:** `tests/clean-user.test.mjs`: `selftest` реального MCP stdio, универсальный плагин устанавливает конфиг, сам делает selftest, сгенерированный конфиг поднимает MCP и отвечает `initialize/tools/list/get_capabilities`; невалидный профиль проекта → `SELFTEST_FAILED` + откат конфига/скилла; OpenCode installer в изолированном HOME без сети. `tests/ops.test.mjs` получил `.gitattributes` в temp-репозитории — воспроизведение Windows `core.autocrlf=true` даёт 31/31. В CI `check` добавлен `node src/cli.mjs selftest --root . --library .`; `release:check` требует его наличия.
- **Проверено:** GitHub Actions run `51562733971` — success на Ubuntu и Windows Node 22/24/26 (включая clean-user тесты, selftest и eval); perf: первый run `51561162377` упал на clean-user selftest из-за несуществующего `--project modesmith` в CI-чекауте без `.agent` — исправлено в `b5ba1c9` (selftest без project + диагностика ошибки сервера в stdout).

### MS-20 — Самопроверка плагина и fail-closed установка — done (базовый уровень)

- **Сделано:** `src/selftest.mjs` — реальный дочерний MCP-процесс: `initialize`, проверка `serverInfo` (name/version/build), `tools/list` (обязательные инструменты), `tools/call get_capabilities`; CLI `selftest` и `doctor --selftest` с warning/action при провале. Универсальный плагин (`integrations/universal-plugin/install.mjs`) после реальной установки выполняет selftest по фактическому entry, при провале восстанавливает/удаляет конфиг и скилл (`rolledBack:true`, `SELFTEST_FAILED`) и возвращает exit 1.
- **Закрыто (0.17.1):** BB и OpenCode GUI показывают `Degraded`/ошибку, если `mcp-status` вернул `ok:false` (устаревшая сборка/несовпадение runtime/сломанный конфиг); runtime update сохраняет previous-runtime, проверяет `selftest` и откатывает при провале (`rolledBack:true`, негативный тест в `tests/ops.test.mjs`).

### MS-21 — Правда документации и отсутствие дрейфа — done

- **Сделано:** README (4 языка) без жёсткого числа тестов (было 131 при факте 147); Quick start сообщает фактический статус CI и тега на 2026-12-24 (green, `bb-plugin/v0.1.25` опубликован); все упоминания пина `bb-plugin/v0.1.25` приведены к опубликованному тегу; `docs/support-matrix.md` подтверждает Windows/Ubuntu CI и честно указывает live job только Ubuntu; `docs/security-audit.md` актуализирован (S-3 в remote, S-6 не реализован); `ci/README.md` фиксирует отсутствие CD и требования `release:guard`; MS-16 закрыт после зелёного CI и тега.
- **Проверено:** GitHub Actions runs `51562733971`/`51564910041` — success (Ubuntu/Windows Node 22/24/26 + plugin); `bb plugin publish --check --json` — `ok:true`, `tagPushed:true`, `headTag: bb-plugin/v0.1.25`; `npm run release:guard` — `ok:true`.

### MS-22 — Процессный контур против повтора — done (правила + guard)

- **Сделано:** правила в `AGENTS.md`: релиз `done` только после `release:guard`/зелёного CI/пуша/тега; документация — проверяемое утверждение; clean-user + selftest обязательны; плагин не имитирует `ON`; `release:guard` и `release:check` — часть проверок. Зафиксирован инцидент/аудит в `docs/ci-cd-audit-2026-12-24.md`.
- **По решению владельца:** серверные настройки GitHub (branch protection/required checks/watcher) не внедряются; контроль — `npm run release:guard` перед релизом и зелёный CI по тегу/коммиту.

### MS-23 — S-6 commit-pinned bootstrap и watcher — done

- **S-6:** адаптеры (`integrations/bb-plugin/server.ts`, `integrations/opencode-plugin/install.mjs`, `integrations/opencode-plugin/helper.js`, `integrations/universal-plugin/install.mjs`) забирают runtime по закреплённому `RUNTIME_COMMIT` (`git init` + `fetch --depth 1 origin <sha>` + `checkout --detach FETCH_HEAD`), а не по плавающему тегу; `ci/release-check.mjs` экспортирует `RUNTIME_COMMIT` и проверяет единый commit-пин во всех адаптерах; `RUNTIME_TAG` остаётся релизной меткой/пином версии.
- **Watcher:** `node scripts/release-guard.mjs --watch [--interval-ms <ms>]` периодически проверяет release-инварианты и печатает только изменения/ошибки; CLI-проверки в `tests/release-guard.test.mjs`.
- **Runtime rollback hardening:** проверка результата restore (`rolledBack:false` + `backupPath` при неудаче, backup не удаляется), отсутствие `src/cli.mjs` = fail-closed откат; негативные тесты в `tests/ops.test.mjs`.
- **Версии:** root `0.17.2`, BB-плагин `0.1.24`, OpenCode-плагин `0.1.13`.

## Пакет инициатив по аудиту безопасности

### MS-24 — Полный аудит безопасности и устранение его находок — done (с зафиксированными ограничениями)

Пакет объединяет все инициативы по аудиту безопасности приложения в один трек; исходный расчёт `security-audit/advise.cjs`: 51 unit, 480 файлов, threat model отсутствует, автономное исполнение кода в окружении недоступно; полный маршрут — 102 агента, 4 одновременно, около 2 часов при effort medium.

- **Полный аудит по skill `security-audit` (требует подтверждения перед запуском агентов):**
  - unit review + second check — 56 агентов, ~1 ч, с покрытием всех 51 unit и записью находок в `findings.json` + baseline (отчёты вне целевого репозитория);
  - cross-unit pass round 1 — 4 агента + second check;
  - dependency check — 10 агентов, один сетевой шаг OSV только после отдельного разрешения (имена/версии публичных пакетов; приватные не отправляются);
  - cross-unit pass round 2 с контекстом зависимостей — 4 агента + second check, при необходимости чтение исходников не более 5 публичных зависимостей после разрешения;
  - entry-point pass — 12 агентов + second check (23 route/RPC-регистрации);
  - variant search — 10 агентов + second check; chain step — 1 агент при наличии 2+ примитивов;
  - решение по high-stakes second unit pass (около 17 дополнительных агентов) и черновику `THREAT-MODEL.md` до старта.
- **Устранить предварительные находки guidance-ревью:**
  - self-update/installer OpenCode: не исполнять скачанный код из изменяемой ветки `main` с полным окружением и `node:*` в `smokeTestPluginSource`/`validatePluginUpdate`; перейти на закреплённый релизный тег/commit + SHA-256/подпись либо изолированный smoke без сети и секретов; ограничить `MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF` явным доверенным сценарием;
  - BB runtime update (`integrations/bb-plugin/lib/runtime.mjs`): обновлять runtime с закреплённого commit/tag вместо `origin/main`, передавать selftest минимальное окружение без `MODESMITH_APPROVAL_SECRET`/`MODESMITH_VAULT_PASSPHRASE`/токенов; проверить и перевести локальный `origin` с `http://` на `https://`;
  - `src/selftest.mjs`: заменить наследование полного `process.env` дочерним MCP-процессом на allowlist/минимальное окружение для updater-сценариев;
  - добавить/обновить regression-тесты на минимальное окружение, отказ от исполнения непроверенного кода и защиту update-канала.
- **Документация и модель угроз:** подготовить первый `THREAT-MODEL.md` (акторы, границы доверия, поверхности, инварианты, wanted/not-wanted), обновить `SECURITY.md` и `docs/security-audit.md` по итогам аудита; зафиксировать остаточные риски (экспериментальный vault без OS-keychain, доверие к проектным `.agent/modes/profile.json`/`policy.json`, изоляция исполнения на стороне ADE).
- **Приёмка пакета:** полный отчёт и coverage-ledger вне репозитория; все `confirmed` находки с воспроизводимыми доказательствами и исправлениями; зелёные `validate`, `npm test`, `npm run eval`, `npm run lint`, `npm run format:check`, `npm run check:cjs`, `npm run typecheck`, `npm run release:check`; при выпуске — commit/push, зелёный CI и `npm run release:guard`.

**Статус (2026-12-25):** `done` с ограничениями. Предварительные находки S-9/S-10 закрыты ранее. По подтверждению владельца проведён полный аудит по skill `security-audit`: 52 unit-пакета (486 файлов, модель `opencode-go/deepseek-v4.1-flash`, effort high), second check всех находок (81 → 69 confirmed, 10 refuted, 2 unclear), cross-unit pass round 1 (+21 находка → 19 confirmed, 2 refuted), итог 88 confirmed (high 16, medium 37, low 36); отчёт и `FINAL-REPORT.md` вне репозитория — `~/security-audit-skill/modesmith/run-1/`. Все high-находки и существенные medium исправлены в 1.0.0 (см. `CHANGELOG.md` раздел «Безопасность», `docs/security-audit.md`, `THREAT-MODEL.md`): доверенное хранилище approvals/запросов вне репозитория и одноразовые гранты, защита symlink/TOCTOU в clients/tasks/route-log/registry/universal-plugin/BB, git-tracked phase.json, shell-quote approvals, фильтрация bb probe, лимиты evidence/skill-scanner/bundle metadata, патчи вендорных скиллов и обновлённые манифесты. **Entry-point pass догнан 2026-12-25:** 12 агентов (4 inventory + 8 groups), 11 находок → 10 confirmed, 1 refuted; все 10 исправлены (symlink-запись Markdown/Docx/thumbnail, доверенный каталог в `syncOpencodeSkills --all`, symlink-проверка phase, отказ от `configPath` из plugin options, лимиты route-log/listTasks). **Variant search догнан 2026-12-25:** 10 агентов, 14 кандидатов (4 confirmed / 10 refuted на уже исправленном дереве); все 14 закрыты (committed phase.local.json, symlink-защита backups/диагностики/профилей/политик/preferences/skill-bundle/gateway rollback, XSS benchmark viewer, `/tmp`-инструкции). **Dependency check (2026-12-25, по разрешению владельца):** `scan-deps.cjs --advisories --yes` — 19 публичных пакетов в 6 lockfile, **0 advisories** в OSV; reachability/parsers не требуются. **Оставшиеся пробелы закрыты как принятые/неприменимые:** history lens — в истории репозитория нет security-fix коммитов (advise: history none); lifecycle pass — advise.cjs не выбрал проход, жизненный цикл грантов закрыт доверенным хранилищем/тестами; cross-unit round 2 (6 unresolved) — все 6 решены в коде защитными мерами (санитизация расширений PyMuPDF, игнор `options.node`/`configPath`, защита от цикла `/Parent` в pypdf, лимиты zip в `slide_text.py`, санитизация HTML XLSX в viewer, проверка номера/symlink в `task-done`); часть low/medium находок в вендорных скиллах остаётся принятым риском (не исполняются ядром; перечислены в `FINAL-REPORT.md`). Отчёт аудита сохранён вне репозитория.

## Пакет 1.0 — выпуск стабильной версии

### MS-25 — Заморозка контрактов и границ 1.0 — done

**Сделано (2026-12-25):** `tests/contracts.test.mjs` и снимок `tests/fixtures/contracts/mcp-tools.v1.json` фиксируют 23 MCP-инструмента и их `inputSchema` (без i18n-описаний), `initialize`/`tools/list`, верхнеуровневые ключи JSON CLI (`validate`, `capabilities`, `opencode-state`, `plan`, `route`, `task show`, форма ошибки `{ok:false,error:{code,message}}`), `opencode-state` (`schemaVersion: 1` и ключи), `plugin.toml` (`contract = "1.22"`, OpenCode 2.6.5, экспорты `package.json`), состояние задач v2 (включая `approvalRequests: []` в новой задаче) и миграцию 0.17.x→1.0 (`TASK_VERSION_UNSUPPORTED` для будущей версии). Решения по экспериментальным частям — `docs/adr/0003-1.0-contracts-and-scope.md`: vault остаётся experimental вне гарантий (OS-keychain — MS-28), GUI OpenCode привязан к contract 1.22/2.6.5 и trust-окну после обновления, веб-версия без GUI-кнопки, `autoInstallSkills` удалён и отклоняется `INVALID_PREFERENCES`. Обновлены `docs/architecture.md`, `docs/support-matrix.md`, README (4 языка), `CHANGELOG.md`.

- **Контракты:** заморозить и покрыть контрактными тестами MCP-инструменты и их JSON-схемы, CLI JSON, `opencode-state` (`schemaVersion: 1`), `plugin.toml` (contract 1.22 для OpenCode 2.6.5), формат `state v2`/задач и миграцию с 0.17.x.
- **Экспериментальные части:** решить судьбу локального `secrets` vault (оставить `experimental` вне гарантий или доделать OS-keychain), `autoInstallSkills` (реализовать или убрать/пометить зарезервированным), GUI OpenCode (зафиксировать поддерживаемую версию/contract и trust после обновления), веб-версии OpenCode (явно оставить ограничение «кнопки-пилюли нет, только серверный плагин и TUI»).
- **Acceptance:** контрактные тесты на обратную совместимость и миграцию 0.17.x→1.0; README/`docs/architecture.md`/`docs/support-matrix.md` не содержат неоднозначных обещаний; `docs/adr` фиксирует принятые решения.

### MS-26 — Релизный smoke OpenCode-плагинов и live-проверки — done

**Сделано (2026-12-25):** `scripts/smoke-opencode-plugin.mjs` (`npm run smoke:opencode`): статика (plugin.toml, экспорты, синтаксис, `checksums.json`) всегда; при доступном бинарнике `opencode` — изолированный `OPENCODE_CONFIG_DIR`, `opencode --standalone plugin list`, headless `opencode serve`, `GET /api/plugin` (`modesmith`, `features: {server:true,tui:true,gui:true}`, `state.status: "active"`, source path) и `GET /api/plugin/gui?id=modesmith` (manifest + revision). Шаг `npm run smoke:opencode` добавлен в CI job `plugin` и в обязательные команды `release:check`; тесты `MS-26` в `tests/engineering.test.mjs` (статика, `--require-opencode` без бинарника, подмена `plugin.toml`, подмена `init.js` → sha256 mismatch); `ci/README.md` описывает ручной шаг релиза `npm run smoke:opencode -- --require-opencode` и чек-лист `docs/release-1.0.md`. Локально 2026-12-25: OpenCode 2.6.4, `npm run smoke:opencode -- --require-opencode` — `ok:true`, `pluginList:true`, `server:true`, `plugins:119`, `features:{server:true,tui:true,gui:true}`, `guiManifest:true`; `npm run test:live` — `skills: ok (107)`, `hostExec: ok`. **CI:** run `51685286895` на `31529e8` — success: Ubuntu/Windows × Node 22/24/26 (6/6) и job `plugin`; первый прогон `51640975657` упал на Windows (`spawn ENAMETOOLONG` из-за размера helper в `node -e`) — исправлено коротким `require` в тестах и сжатием отступов helper в `init.js`, добавлен контрактный тест длины helper < 30 000; подробности — `docs/release-1.0.md`.

- Добавить в CI smoke OpenCode-плагина: манифест/экспорты, `opencode --plugin-index` или headless-проверку `/api/plugin` с `features: { server: true, tui: true, gui: true }`.
- Прогнать `npm run test:live` перед релизом и зафиксировать результат в release-документе.
- Убедиться, что HEAD зелёный на полной матрице Ubuntu/Windows × Node 22/24/26.
- **Acceptance:** smoke выполняется в CI (или явно описан как ручной шаг релиза с чек-листом); live-результат приложен к выпуску; матрица CI зелёная.

### MS-27 — Выпуск 1.0.0 и upgrade guide — done

**Сделано 2026-12-25:** версии `1.0.0` (root, BB-плагин, OpenCode-плагин, `plugin.toml`), `RUNTIME_TAG`/`PLUGIN_UPDATE_REF`/`RUNTIME_UPDATE_TAG` = `bb-plugin/v1.0.0`, `RUNTIME_COMMIT` = `144be452431788576c1bf0d8508e077e089f5cc1` (двухшаговый пин), `checksums.json` пересчитан, README (4 языка), `docs/support-matrix.md`, `CHANGELOG.md` 1.0.0, upgrade guide и release notes в `docs/release-notes-1.0.0.md`; CI run `51697454839` на `8dcb62e` — success (Ubuntu/Windows × Node 22/24/26 + `plugin`); тег `bb-plugin/v1.0.0` указывает на релизный коммит `be2349d`; `npm run release:guard` — `ok: true` (через API-обёртку `GH_BIN`, т.к. `gh` в окружении таймаутился; после перевыпуска токена через device-flow под `Trexx228` `gh auth status` и `gh release view` работают штатно). **GitHub Release опубликован:** https://github.com/Trexx228/modesmith/releases/tag/bb-plugin/v1.0.0 (id `496849907`, 2026-12-25T02:35:50Z, `name: ModeSmith 1.0.0`, notes из `docs/release-notes-1.0.0.md`). После выпуска в `main` вошли пост-релизные исправления аудита/MS-28 (коммиты `1ff6198`…`3197147`, см. `CHANGELOG.md` `[Unreleased]`). Переиндексация BB marketplace — crawler по topic/tag.

Подготовить и опубликовать чистый релиз 1.0.0.

- **Зависимости:** закрыть MS-03 (или явно принять ограничение eval) и MS-24; выполнить MS-25–MS-26.
- **Версии и пины:** выбрать единую схему версий (root `1.0.0`, версии плагинов, `RUNTIME_TAG` например `bb-plugin/v1.0.0`), обновить `RUNTIME_COMMIT` и пины во всех адаптерах и `ci/release-check.mjs`.
- **Документы:** обновить `package.json`, `integrations/*/package.json`, `CHANGELOG.md` раздел `1.0.0`, все 4 README, `docs/support-matrix.md`; описать breaking changes (удаление legacy `.cjs` GUI OpenCode, повторное подтверждение `Enable plugin "ModeSmith"?` после обновления, отсутствие кнопки в веб-версии, новые пины runtime).
- **Релиз:** после коммита и зелёного CI поставить релизный тег ровно на HEAD, опубликовать GitHub Release с notes и upgrade guide, при необходимости переиндексировать BB marketplace; `npm run release:guard` должен проходить.
- **Acceptance:** тег указывает на HEAD, CI зелёный, `release:guard` проходит, GitHub Release опубликован, рабочее дерево чистое.

### MS-28 — Задачи после 1.0 — done (решения и принятые ограничения зафиксированы)

Зафиксированные направления, не блокирующие 1.0 (если явно задокументированы как ограничения):

- [x] OS-keychain — 2026-12-25: `src/secrets.mjs` использует `secret-tool` (Linux/libsecret) или `security` (macOS) при наличии; `MODESMITH_SECRETS_BACKEND=auto|keychain|vault`, `MODESMITH_KEYCHAIN_BACKEND=none`; `vaultStatus`/`capabilities` сообщают `backend` и `experimental:false`; AES-256-GCM vault остаётся fallback (Windows/без keychain), тест с fake `secret-tool` — `tests/security.test.mjs`.
- [x] SSE/Streamable HTTP MCP — закрыто решением: транспорт только stdio (ADR 0001); встроенный HTTP не добавляется из-за рисков аутентификации/loopback, транспорт и доступ делегируются ADE.
- [x] Автоматическая retention-политика route-log — сделано 2026-12-25: `pruneRouteLogArchives`/автоочистка `archive/route-log-*` по `MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS` (180) и `MODESMITH_ROUTE_LOG_ARCHIVE_KEEP` (50) при append/ротации и `audit archive`; symlink в `archive/` отклоняется, `dry-run` показывает `retention.removed`; тест в `tests/security.test.mjs`.
- [x] GUI/BB e2e в CI — закрыто принятым ограничением среды: в CI автоматизированы `npm run smoke:opencode` (headless `opencode serve` + `/api/plugin` + `/api/plugin/gui`), `typecheck`/`release:check` BB-плагина, mocked SDK/unit-тесты и `test:live`; реальные Desktop/BB-приложения в CI недоступны, их проверка остаётся ручным чек-листом релиза (`docs/release-1.0.md`, `integrations/opencode-plugin/README.md`).
- [x] Версии OpenCode Desktop помимо 2.6.5 — политика зафиксирована: эталон 2.6.5 / GUI contract 1.22; другие 2.x поддерживаются best-effort — установщик предупреждает, а плагин проверяет возможности API (`/api/plugin`, `Plugin.define`, composer pill) и переходит в degraded/no-op с причиной в health-файле; автоматически иные версии не проверяются.
- [x] macOS-проверки — закрыто принятым ограничением среды: попытка добавить `macos-latest` в CI (2026-12-25) откачена, macOS-job'ы остаются `queued` в GitHub Actions этого репозитория; macOS поддерживается переносимым Node.js-кодом и POSIX-путями, локальная проверка — `npm run check`/`doctor`; нужен доступный macOS-раннер/план для CI.



## Актуализация документации (2026-12-25)

- **Коммит `d57fcc3`** (`feat: migrate OpenCode plugin to Psychoscript and harden plugins`) отправлен в `Trexx228/modesmith` (`main`); GitHub Actions run `51634456880` — **success** (Ubuntu/Windows, Node 22/24/26, job `plugin`; scheduled `live` — Ubuntu).
- **OpenCode 2.6.5:** плагин `0.2.0` проверен локально: `npm run check` (153 теста), `eval` (291/291), `lint`, `format:check`, `check:cjs`, `typecheck`, `release:check`; `/api/plugin` отдаёт `modesmith` `features: { server: true, tui: true, gui: true }`, `opencode plugin list` и веб-страница «Настройки → Расширения → Плагины» показывают `modesmith`.
- **Ограничения зафиксированы в README и `integrations/opencode-plugin/README.md`:** в веб-версии кнопки-пилюли нет (OpenCode web не загружает внешние GUI-плагины); в Desktop после обновления файлов доверие сбрасывается по SHA и пилюля появляется после **Enable plugin "ModeSmith"?**. Тег `bb-plugin/v0.1.25` остаётся релизной меткой предыдущего релиза; для нового релиза нужен отдельный тег/`release:guard` после зелёного CI.
