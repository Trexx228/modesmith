# Changelog

Формат — по мотивам Keep a Changelog; версии соответствуют `package.json`.

## [Unreleased]

### Добавлено

- **Автоматическая retention-политика архива route-log (MS-28):** при каждом append/ротации и `audit archive` архив `archive/route-log-*` очищается по `MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS` (по умолчанию 180) и `MODESMITH_ROUTE_LOG_ARCHIVE_KEEP` (по умолчанию 50); symlink в `archive/` отклоняется (`CORRUPT_ROUTE_LOG`), dry-run `archiveRouteLog` показывает `retention.removed` без удаления. Тест — `tests/security.test.mjs`.
- **Дозакрытые low-находки аудита:** `withFileLock` считает stale-lock только при мёртвом владельце (проверка pid) и перечитывает lock перед захватом; `read_file`/`list_dir`/`search_files` проверяют политику чтения до проверки существования пути (нет existence oracle); в вендорных скиллах убраны квадратичные regex (`pptx_chart`/`pptx_theme`/template-tag), ужесточены инструкции `academy-guide` (HTTPS + JSON-валидация), `triage` (изолированный worktree/подтверждение перед запуском PR-кода), `webapp-testing` (проверка helper-скриптов до запуска). Манифесты `record.json` обновлены, тесты — `tests/security.test.mjs`.

## [1.0.0] - 2026-12-25

### Безопасность (полный аудит MS-24)

Проведён полный аудит по skill `security-audit` (52 unit-пакета, 486 файлов, 88 подтверждённых находок; отчёт вне репозитория — `~/security-audit-skill/modesmith/run-1/FINAL-REPORT.md`). Исправлено в 1.0.0:

- **Гранты approvals вынесены из репозитория:** `approve`/`request_approval` пишут доверенное состояние в `~/.modesmith/grants/<hash tasksDir>/<taskId>.json` (`MODESMITH_GRANTS_DIR`); шлюз, `exec_command` и `transition_task` читают гранты и pending-запросы только оттуда и расходуют грант один раз (write/exec/transition). Подделанные `approvals`/`approvalRequests` в файле задачи больше не действуют.
- **Фаза:** отслеживаемый git `.agent/modes/phase.json` игнорируется (fail-closed plan); локальная фаза пишется в `phase.local.json`.
- **Файловые границы:** `connect`/`disconnect`, `initLocalProfile`, `initProjectMarker`, universal-plugin snapshot/rollback, `tasks` и `route-log` отклоняют символические ссылки; временные файлы создаются эксклюзивно с mode 0600, `opencode.json` сохраняет прежний mode; `route-log` пишется через `O_NOFOLLOW` и отклоняет `null`-записи.
- **Политика и evidence:** file-evidence проверяется по `read`-политике и лимиту 1 МиБ; project-layer `preferences.skillsDir` ограничен корнем проекта; skill-сканер не имеет квадратичного бэктрекинга и режет длинные строки; metadata `record.json` импортируемого bundle сканируется наравне с файлами.
- **MCP/CLI:** `approveCommand`/инструкция `request_approval` экранируют аргументы (`shellQuote`/`approveArgs`); `route_task` не меняет режим активной задачи без `transition_task`; evidence этапа привязано к порядку событий истории; BB-плагин проверяет каталог RPC по известным проектам, безопасно читает task-файлы и ограничивает поля в UI; OpenCode-плагин не доверяет `options.node`/`configPath` и безопасно читает task-файлы; `bb` capability probe не ищет исполняемый файл в cwd и не передаёт секреты.
- **Вендорные скиллы:** устранены path traversal/rmtree (`convert-*-to-md`), предсказуемые `/tmp`-профили и shim (`accept_changes`, `office/soffice.py` во всех копиях), XXE в lxml-валидаторах, XSS в eval-viewer и generate_report, symlink-чтения при упаковке и сканировании, unbounded zip-extract и внешние связи в drawn-экспорте LibreOffice; манифесты `record.json` обновлены.

Остаточные риски и пропущенные проходы аудита (entry-point pass, variant search, dependency reachability; часть low-находок в вендорных скиллах) описаны в `docs/security-audit.md` и `THREAT-MODEL.md`.

### Breaking changes и upgrade guide (0.17.x → 1.0.0)

- **Гранты approvals старого формата:** гранты, созданные до 1.0.0 только в файле задачи, не принимаются — повторите `approve` (секрет тот же) после обновления.
- **Явный лимит `exec.allow`** остаётся пустым по умолчанию; для `exec_command` нужен allow в политике.
- **OpenCode-плагин 1.0.0** ставится из релизного тега `bb-plugin/v1.0.0`; после обновления файлов Desktop сбрасывает доверие и просит **Enable plugin "ModeSmith"?** — это ожидаемо. В веб-версии GUI-кнопки нет (серверный плагин, `/api/plugin`, TUI `/modesmith`).
- **Контракты** заморожены в `docs/adr/0003-1.0-contracts-and-scope.md`; `secrets` vault остаётся экспериментальным, `autoInstallSkills` удалён.

### Добавлено

- **Контракты 1.0 (MS-25):** заморожены 23 MCP-инструмента и их `inputSchema` (снимок `tests/fixtures/contracts/mcp-tools.v1.json`), верхнеуровневые ключи JSON CLI (`validate`, `capabilities`, `opencode-state`, `plan`, `route`, `task show`, `task list`), `opencode-state` (`schemaVersion: 1`), `plugin.toml` (contract 1.22 для OpenCode 2.6.5) и формат состояния задач v2 с миграцией 0.17.x; контрактные тесты — `tests/contracts.test.mjs`, решения по экспериментальным частям (vault, GUI OpenCode, web, eval, `autoInstallSkills`) — `docs/adr/0003-1.0-contracts-and-scope.md`. Новая задача теперь сразу пишет `approvalRequests: []`.
- **Release smoke OpenCode-плагина (MS-26):** `scripts/smoke-opencode-plugin.mjs` (`npm run smoke:opencode`) проверяет манифест, экспорты, синтаксис и `checksums.json`, а при наличии `opencode` ставит плагин в изолированный `OPENCODE_CONFIG_DIR`, проверяет `opencode --standalone plugin list`, headless `opencode serve`, `GET /api/plugin` (`features: { server: true, tui: true, gui: true }`, `state.status: "active"`) и `GET /api/plugin/gui?id=modesmith`; шаг добавлен в CI job `plugin`, `release:check` требует его наличия. Перед релизом — `npm run smoke:opencode -- --require-opencode`.
- **Защита update-канала и минимальное окружение selftest (MS-24, предварительные находки):** self-update и установщик OpenCode берут плагин только с закреплённого релизного тега (`PLUGIN_UPDATE_REF` = `RUNTIME_TAG`) и сверяют SHA-256 по `integrations/opencode-plugin/checksums.json` (`node scripts/plugin-checksums.mjs --write`); `MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF` требуют `MODESMITH_TRUST_UPDATE_OVERRIDE=1` (только https или loopback http). Скачанный код не исполняется в процессе установщика/helper — синтаксис проверяется дочерним `node --check` с минимальным окружением. `updateRuntimeGit` использует закреплённые `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT` и сверяет `HEAD` до selftest; `selftest` и runtime updater передают дочернему процессу allowlist-окружение без `MODESMITH_APPROVAL_SECRET`, `MODESMITH_VAULT_PASSPHRASE` и токенов. Добавлены `THREAT-MODEL.md`, обновлены `SECURITY.md`, `docs/security-audit.md`, `docs/architecture.md`, README (4 языка), plugin README и guard-тесты.

### Изменено

- **OpenCode-плагин переведён на Psychoscript и получил серверную/TUI-части (0.2.0):** OpenCode 2.6.5 больше не загружает legacy Electron `.cjs` GUI-бандлы, поэтому `integrations/opencode-plugin` теперь содержит `plugin.toml` (contract 1.22), `init.js` (пилюля и команды Desktop), `helper.js` (состояние через `opencode-state` с откатом на `mcp-status`, атомарный health-файл, self-update с проверкой CommonJS/ESM-синтаксиса и экспортов, откатом записи и удалением legacy-файлов), `server.mjs` (`Plugin.define({ id: "modesmith" })` — плагин виден в `/api/plugin` и «Plugins» серверной/веб-версии) и `tui.mjs` (`/modesmith` и палитра в TUI); `package.json` экспортирует `.`, `./tui` и `./gui-experimental` → `plugin.toml`. `install.mjs` ставит новый набор файлов, мигрирует старую CJS-установку, проверяет синтаксис/экспорты, при недоступности сети использует валидную установленную версию вместо legacy-бандла и остаётся идемпотентным; Веб-версия не запускает внешние GUI-плагины, поэтому кнопки-пилюли в ней нет — плагин виден в «Settings → Extensions → Plugins» и `/api/plugin` (`server/tui/gui`); в Desktop после изменения файлов OpenCode сбрасывает trust по SHA и просит **Enable plugin ModeSmith?**. Тесты, `check:cjs`, `release:check` и документация обновлены.
- **Исправления по ревью документации и кодовых контрактов:** адаптеры поддерживают `MODESMITH_REPO_COMMIT` с алиасом `MODESMITH_REPO_REF` (и документация больше не обещает несуществующий override); исправлены устаревшие пины `bb-plugin/v0.1.22` → commit-пин `v0.1.25`; синхронизированы статусы S-3/S-6 в `docs/security-audit.md`, матрица BB в `docs/support-matrix.md` (убрано ложное утверждение о live BB smoke), список MCP-инструментов и раздел плагинов в `docs/architecture.md`, семантика `--root` в `docs/integration.md`, заголовки и исторические разделы README на 4 языках; `package.json#files` дополнен `integrations/opencode-plugin` и `integrations/bb-plugin`; тесты `ops`/`catalog` изолируют HOME.
- **Health-файлы плагинов пишутся атомарно:** `opencode-plugin-health.json` (загрузчик и реализация OpenCode) и `bb-plugin-health.json` пишутся через уникальный временный файл с rename и очисткой temp, поэтому параллельная запись из main/renderer или чтение диагностикой не видят частичный JSON.
- **Универсальный плагин — изоляция ошибок целей:** при `--client auto` ошибка или битый конфиг одного ADE больше не прерывает установку остальных: сбой фиксируется в `results[i]` (`ok:false`, код `INVALID_CONFIG`/`TARGET_FAILED`), снимки конфига и скилла цели восстанавливаются, а остальные клиенты настраиваются и проходят selftest.
- **BB-плагин — устойчивость к обновлениям и сбоям API:** bootstrap runtime вынесен в `safeResolveRoot` (`lib/resilience.mjs`) и больше не роняет загрузку плагина; `defineRpcContract`/`rpcContract` вычисляются безопасно через namespace-импорт SDK (при отсутствии или изменении API контракт null, плагин не падает на загрузке), `settings`, `rpc`, `cli`, `onDispose` регистрируются независимо с try/catch, ошибки попадают в `warnings` статуса и `~/.modesmith/bb-plugin-health.json`; `doctor` читает health-файл и показывает предупреждение `[bb]`, а страница ModeSmith выводит `warnings`/`bootstrapError`/ошибки CLI в «Диагностике», а регистрация `app.slots.navPanel` и `app.composer.customize` проверяет их наличие и изолирована try/catch; страница и кнопка композера обёрнуты в React error boundary `UiBoundary`, который показывает локальное предупреждение вместо падения UI BB; `@get-bb/plugin-sdk/app` импортируется как namespace, `definePluginApp`/`useRpc` проверяются на наличие (без RPC hook используется безопасная заглушка). Внешняя обёртка `plugin()` перехватывает любые оставшиеся исключения и логирует их вместо падения плагина в BB; добавлены unit-тест `lib/resilience.mjs` и source-guard тесты, `typecheck` проходит.
- **OpenCode GUI-плагин — независимость от версии ADE и безопасные обновления:** состояние и здоровье читаются через новый версионированный CLI-контракт `opencode-state` (`schemaVersion: 1`), плагин больше не разбирает `opencode.json`/`permissions` сам; strict-предпочтение хранит ядро в `opencode-strict.json` (`__preferences`). Проверяются возможности API (не версия OpenCode), ошибки `Schema`/`Plugin.define`/IPC/`ctx.add` ловятся и переводят плагин в no-op/деградированный режим с причиной в `~/.modesmith/opencode-plugin-health.json`; отсутствие `ctx.provide`, `ctx.add`/`createSignal`/`onCleanup` или GUI-элементов (`ComposerPill`/`Command`) фиксируется как degraded-stage `main`/`setup`/`setup-init`. `mcp-status --client opencode` и `doctor --client opencode` читают `~/.modesmith/opencode-plugin-health.json` и предупреждают о degraded/no-op или откате на previous с причиной. Точка входа `gui-experimental.cjs` стала стабильным загрузчиком с `gui-experimental.impl.cjs` и откатом на `gui-experimental.previous.cjs`; самообновление скачивает `impl`, запускает изолированный smoke-тест загрузки, сохраняет previous до замены и само лечит отсутствующий/старый загрузчик `gui-experimental.cjs`. Инсталлятор мигрирует однофайловую установку и ставит три файла; если pinned runtime-снимок старше `gui-experimental.impl.cjs`, он скачивает файлы плагина с raw (`MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF`), а без сети ставит legacy-файл из снимка; плагин на старом runtime без `opencode-state` переходит на `mcp-status`. `check:cjs`, `release:check` и тесты обновлены.

## [0.17.3] - 2026-12-24

### Исправлено

- **Откат runtime (финальный hardening):** при оставшемся `{root}.previous` от прошлой неудачной попытки обновление останавливается с `rolledBack:false` и `backupPath` (backup не удаляется); restore проверяет результат; добавлен негативный тест с имитацией сбоя rename на restore и повторным запуском.
- **Версии:** root `0.17.3`, BB-плагин `0.1.25` (тег `bb-plugin/v0.1.25`), OpenCode-плагин `0.1.14`.

## [0.17.2] - 2026-12-24

### Исправлено

- **S-6 — bootstrap по commit SHA:** адаптеры (BB plugin, OpenCode installer/GUI, universal-plugin) больше не делают `git clone --branch <tag>`: они забирают закреплённый `RUNTIME_COMMIT` через `git init + fetch --depth 1 origin <sha> + checkout --detach FETCH_HEAD`; `release:check` проверяет единый commit-пин во всех адаптерах.
- **Откат runtime hardening:** `updateRuntimeGit` проверяет результат восстановления (`rolledBack:false` + `backupPath` при сбое, backup не удаляется), отсутствие `src/cli.mjs` в новом runtime = fail-closed откат; добавлены негативные тесты.
- **Watcher:** `node scripts/release-guard.mjs --watch [--interval-ms <ms>]` периодически проверяет release-инварианты и печатает только изменения/ошибки.
- **Версии:** root `0.17.2`, BB-плагин `0.1.24` (тег `bb-plugin/v0.1.24`), OpenCode-плагин `0.1.13`.

## [0.17.1] - 2026-12-24

### Исправлено

- **Закрытие хвостов MS-20 (GUI-статус и откат runtime):** BB-плагин и OpenCode GUI-плагин теперь считают статус `Degraded`/ошибкой, если `mcp-status` вернул `ok:false` (устаревшая сборка/несовпадение runtime/сломанный конфиг), а не показывают `ON` по одному наличию записи в конфиге; `ModeSmith ON` в OpenCode и бейдж BB переходят в ошибку/degraded с текстом первой причины.
- **Откат runtime:** `integrations/bb-plugin/lib/runtime.mjs` перед обновлением сохраняет previous-runtime, после checkout запускает реальный `selftest` и при провале восстанавливает previous ( `rolledBack:true`); негативный тест в `tests/ops.test.mjs`.
- **Версии/пины:** root `0.17.1`, BB-плагин `0.1.23` (тег `bb-plugin/v0.1.23`), OpenCode-плагин `0.1.12`; `RUNTIME_TAG` и все адаптеры/README синхронизированы.
- **S-6 (commit SHA pin):** остаётся открытым решением: bootstrap использует тег, контролируемый `release:guard` (тег на `origin` и на `HEAD`); самоссылающийся commit SHA в том же коммите невозможен без отдельного двухшагового релиза.

## [0.17.0] - 2026-12-24

### Добавлено

- **Защита релиза и пользователя (MS-18…MS-22):** `scripts/release-guard.mjs` (`npm run release:guard`) — fail-closed гейт (repository invariants, clean tree, pushed `main`, published `RUNTIME_TAG` на `HEAD`, зелёный GitHub Actions `ci` на `main`); негативные тесты `tests/release-guard.test.mjs`. `src/selftest.mjs` + CLI `selftest`/`doctor --selftest` (реальный MCP handshake: initialize, version/build, tools/list, get_capabilities); универсальный плагин выполняет selftest после установки и откатывает конфиг/скилл при `SELFTEST_FAILED`; `tests/clean-user.test.mjs` (чистая установка/откат/изолированный HOME). В CI добавлен `selftest` и проверка его наличия; README/доки больше не содержат захардкоженного числа тестов и помечают `v0.1.22` как неопубликованный пин; правила релиза/статуса добавлены в `AGENTS.md`.
- **Полевой прогон MS-17 (2026-12-24, `docs/value-report.md` раздел 6):** 5 задач (`code-review`, `docs-update`, `test-authoring`, `security-review`, `bug-fix`) в изолированной копии рабочего дерева через stdio MCP; 21/21 evidence и стадий, 0 ошибок схемы/фазы, audit 5/5 `ok` против 0/21 evidence и отсутствия аудита в baseline; overhead +0.47…+0.95 с/задачу; `ownerGate` в фикстуре выключен (owner-approval путь проверяется unit-тестами); review-задачи — автопроверки фактических файлов; попутно исправлен баг `diagnoseClient generic` (JSON/TOML принимал чужой `SKILL.md` за валидный), добавлены регрессионный тест, тест guard `--top-key`/`--type` и пример `disconnect generic` в `docs/support-matrix.md`; MS-17 закрыт.
- **Универсальный кросс-платформенный плагин для любой ADE:** `integrations/universal-plugin/` (`plugin.json` + `install.mjs`): `install`/`status`/`uninstall` для Windows/macOS/Linux (Node.js 22+), `--client auto` (BB/OpenCode по env, Claude Code/Cursor/Codex по маркерам, `.windsurf/mcp.json`, `.gemini/settings.json`, `.vscode/mcp.json`), явный `--client generic --config <file> [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>]`, `--dry-run`, идемпотентные бэкапы, bootstrap runtime из тега `bb-plugin/v0.1.22`; в ядре `connect|disconnect|mcp-status|doctor` получили клиент `generic` (JSON `mcpServers`/`servers` или managed TOML-блок, сохранение чужих ключей, чужой файл скилла не удаляется); тесты `tests/universal-plugin.test.mjs` и guard манифеста/runtime-пина в `release:check`.

- **`route --explain` / `plan --explain` / MCP `explain: true`:** `decision.explanation` с правилом, порогами уверенности, кандидатами матрицы, источником пакетов, итогом и метаданными уточнения; без флага ответ не меняется.
- **`audit insights`:** офлайн-сводка по проверенному `route-log.jsonl` (статусы, причины, режимы, проекты, уверенность, доли ready/clarification/blocked/noSupportedRoute) без текста фраз; на повреждённом журнале возвращает `CORRUPT_ROUTE_LOG`.
- **Журнал задач:** `docs/backlog.md` со всеми рекомендациями ревью и брейншторма (MS-01…MS-16).
- **`catalog audit`:** аудит режимов, скиллов и методов (CLI `catalog audit`): похожие режимы и дубли конфигураций, переходы, optional-only скиллы, дубликаты файлов, lint ядра, неиспользуемые/high-risk методы и просроченные ревизии.
- **`get_stage_briefing({ routeId })`:** один MCP-вызов на этап — проверяет целостность и загружает обязательные скиллы, возвращает их ядро, карточки методов, обязательные evidence, следующий этап, `optionalSkills` и `checklist` (`missingSkills`, `canWrite`).
- **UX approvals и evidence:** `request_approval.details` (`summary`/`targets`/`diff`) в карточках CLI/BB; блок `nextStep` в `task show` и `get_task`; `advance_task` с `commandId`/`secrets` выполняет команду через шлюз и автоматически подставляет машинное evidence этапа без ручной сборки JSON.
- **Защита approvals и host-exec:** CLI `approve`/`reject` требуют пользовательский `MODESMITH_APPROVAL_SECRET` (scrypt-хеш в `~/.modesmith/approval.json`, команды `approval init|status`); `exec.allow` по умолчанию пуст — `exec_command` на хосте разрешается только явной политикой. Модель угроз уточнена в `SECURITY.md`.
- **Ревизия секретов и транспорта (ADR 0001):** удалён собственный HTTP MCP (`serve`, `/mcp`, `/health`, `/skills/bundle`, `/skills/import`, CLI `skills pull/push`, `AGENT_MODES_MCP_TOKEN`); MCP-транспорт — только stdio, транспорт делегируется ADE. Локальный AES-256-GCM vault помечен `experimental: true` (fallback, без OS keychain) и не входит в гарантии; модель угроз — в `docs/adr/0001-secrets-and-http-transport.md` и `SECURITY.md`.
- **Гигиена репозитория и CI (MS-16):** `.agent/modes/policy.json` удалён из дерева и `.agent/` в `.gitignore`; `.bb/plugins.json` сохранён как обязательный манифест BB marketplace и проверяется `release:check`; удалён дубль `ci/github-actions.yml`, `release:check` валидирует активный `.github/workflows/ci.yml` и запрещает дубль; `check` job включает `npm run lint` и `npm run format:check`; проверяется `RUNTIME_TAG === bb-plugin/v<версия bb-plugin>` и semver opencode-плагина; 4 обзорных дока помечены `Historical`.
- **Инженерный долг (MS-15):** тесты разбиты на `tests/{routing,onboarding,ops,catalog,mcp-stdio,engineering}.test.mjs` (`npm test` ~23–28 с вместо ~55–61 с); модули выделены (`file-lock`, `route-log`, `mcp-tools`, `skill-safety`, `skill-bundle`) с реэкспортами; JSON Schema `proposal/policy/routing-policy/profile/mode` и dependency-free валидатор в `validate`; скрипты `lint`, `format:check`/`format`, `coverage`.
- **Барьеры MCP по реальным логам (MS-17):** `detectCapabilities` читает BB Session Mode (`bb thread options --self --json`) как внешнюю фазу `bb:session-mode` (в Build `route_task` разрешён, в Plan — блокируется); `validateProposal` и описания инструментов `plan_task`/`route_task` показывают форму и пример `proposal` (RU/EN); `route_task` в внешней Plan-фазе BB объясняет переключение в Build/`plan_task`; runtime `~/.modesmith/runtime` и OpenCode-плагин/скилл синхронизированы с 0.17.0 (запущенные MCP-процессы требуют перезапуска); тест `MS-17`.
- **Полевой анализ реальных сессий (MS-14, 2026-12-24):** по `opencode.db`/BB thread log/архиву — 407 top-level сессий до ModeSmith и 36 после; 20 реальных вызовов ModeSmith MCP в 4 сессиях (11 ok / 9 ошибок, 45%), 0 завершённых контуров и 0 evidence; барьеры — схема `proposal` (`INVALID_PROPOSAL`), `BUILD_PHASE_REQUIRED` в BB Plan; `get_audit_status` в корне без задач ожидаемо вернул `ROUTE_LOG_NOT_FOUND`; плагин работает, но runtime был устаревшим (0.16.1 → синхронизирован с 0.17.0). Отчёт — `docs/value-report.md` раздел 5, ADR 0002 обновлён (расширение scope заморожено, добавлена MS-17); реальные фразы собраны локально в `eval/real-phrases*.local.json` (в `.gitignore`, 4045 уникальных кандидатов live + 500 архивных).
- **Проверка ценности и scope (MS-14):** `eval/value-benchmark.mjs` / `npm run eval:value` (лабораторный микрозамер на 5 сценариях: evidence 100% vs 0%, unsafe auto-proceed 0 vs 1, ~1124 токена решения vs 44 503 полного каталога, audit 4/4), отчёт `docs/value-report.md` с протоколом полевого замера, решение `docs/adr/0002-value-wedge-and-scope.md` (пользователь — владелец/техлид, клин — proof-of-work, лёгкий skill-router отклонён) и `src/scope.mjs` (`capabilities.productScope`: core/supporting/experimental/frozen). Полевой замер на реальных задачах владельца остаётся открытым.
- **Управление внешними скиллами (MS-13):** все `record.json` получили явный `licenseStatus` (`allowed` для MIT/Apache-2.0/internal; `doc-coauthoring` с `NOASSERTION` — `unverified` + `licenseNote`); `lintBundledSkills`/`validate` проверяют `licenseStatus`, provenance (`source.repo/path/ref/commitSha`, `bundled`), `id`, бюджет каталога 12 МиБ и показывают `skillsLint.catalogBytes`; политика лицензий, frozen-by-default правило обновления, provenance и обоснование тяжёлых ассетов — в `catalog/skills/README.md`.
- **Политика высокорисковых методов:** active high-risk метод требует `reviewedBy: "owner-review"`/`expert-review*`; без ревизии он обязан быть `draft` с предупреждением. `validate` возвращает ошибку, `methods due` — `policyViolations` и exit 1, маршрут/`methods show`/`get_method` — `status` и `warning`. Все 27 active high-risk методов baseline/instruction-курации переведены в `draft`; правило — в `catalog/methods/README.md`.
- **Язык интерфейса (i18n):** `--lang ru|en` / `MODESMITH_LANG` / `AGENT_MODES_LANG` / preference `language`; английские справка CLI, сообщения об ошибках по кодам, описания и схемы MCP-инструментов, детали capabilities/vault, предупреждения doctor/setup/connect. Каталог остаётся русским и при английском UI каждый ответ CLI/MCP содержит `language: { ui, catalog, mixed, note }`.
- **Жизненный цикл задач (v2):** `task cancel --task <id>` отменяет активную задачу (обнуляет `routeId`, отменяет pending approvals, пишет событие); `write_file` сохраняет backup в `tasks/backups/<taskId>/`, CLI `rollback --task <id> [--write-id <id>]` возвращает прежний файл или удаляет созданный; state v1 мигрирует в v2 (`CURRENT_TASK_VERSION`), будущая версия отклоняется `TASK_VERSION_UNSUPPORTED`; route-log автоматически ротируется в `archive/` при `MODESMITH_ROUTE_LOG_MAX_BYTES`/`MAX_ENTRIES`.
- **Eval-инфраструктура реальных фраз:** `eval/README.md`, `eval/calibrate.mjs` (сетка порогов без записи), `byProject` в отчёте `eval/classifier.mjs`, `.gitignore` для локальных `eval/real-cases*.json` и `eval/predictions*.json`, скрипт `npm run eval:calibrate`.

### Удалено

- **Skill Hub и загрузка скиллов по требованию:** удалены GitHub-загрузка (`acquireSkill`/`ensureSkill` с `source`, `fetchGithubCandidate`, карантин, сканер целевого соответствия), MCP-инструменты `ensure_skill`/`acquire_skill`, CLI `skills ensure`/`skills acquire`, протокол `skillGap` с поиском кандидатов на GitHub и связанные константы/документация. Встроенный каталог из 107 скиллов, выдача `decision.skills`, skill gate и офлайн-обмен bundle сохранены.
- **Docker-песочница:** удалён `src/sandbox.mjs`, sandbox-раздел политики, `exec.allowUnsandboxed`, `MODESMITH_SANDBOX_BACKEND`, container-ветка `exec_command`, sandbox-возможность в `capabilities` и Docker-проверки live-smoke. `exec_command` запускает именованные команды профиля на хосте под `routeId`, policy и approval (новый `src/exec.mjs`); изоляция остаётся ответственностью ADE.
- **Устаревшее предпочтение `autoInstallSkills`** удалено из preferences.

### Изменено

- **Метод `skill-gap-acquisition`** переписан под новый контур: проверка встроенного каталога и библиотеки методов, фиксация блокера без внешней установки.
- Обновлены README на четырёх языках, `ROUTER.md`, `docs/architecture.md`, `docs/mcp-gateway-skills.md`, `docs/integration.md`, `SECURITY.md`, README плагинов и router-скиллы.
- Тестов теперь 131; удалены тесты Skill Hub, sandbox и HTTP-транспорта, добавлены проверки отсутствия `ensure_skill`/`acquire_skill`, матрицы возможностей без sandbox и host-exec runner, `route --explain`, `audit insights`, `eval calibration`, `catalog audit`, `get_stage_briefing`, `MS-06` approvals/evidence, `MS-07` approval secret/exec deny, `MS-08` (HTTP удалён, vault experimental), `MS-09` (state v1→v2, `task cancel`, backup/rollback `write_file`, авто-ротация route-log), `MS-10` (генератор MCP-конфига и скилла для Claude Code/Cursor/Codex, `doctor` среды и матрица поддержки), `MS-11` (`--lang en`/`MODESMITH_LANG`, английские справка/ошибки/описания MCP-инструментов и явная пометка русского каталога), `MS-12` (политика high-risk методов: `validate`/`methods due` не пропускают `active` без экспертной ревизии, 27 high-risk методов в `draft`, статус и предупреждение в маршруте) и `MS-13` (явный `licenseStatus` у всех 107 скиллов, provenance/заморозка внешних скиллов, бюджет каталога 12 МиБ и решение по шрифтам/XSD). Добавлены тесты `MS-14` (лабораторный замер ценности/scope), `MS-15` (разбиение тестов/модулей, JSON Schema, lint/format/coverage) и `MS-16` (гигиена дерева, CI, исторические доки). Версия root 0.17.0.

## [0.16.1] — 2026-12-24

### Исправлено

- **Ревью скиллов и инструкций:** дополнены таблицы README (52 режима, 18 пакетов, 11 демо-профилей) на 4 языках; добавлен тест сверки таблиц режимов и демо-профилей README с реестром. Исправлены `get_skill({ id, file })` и дата ревизии пилотов в `docs/instruction-quality.md`, формулировка `reviewDueAt` и манифест `skill-authoring`, неполные списки Plan-инструментов в `ROUTER.md`/`docs/integration.md`/`docs/mcp-gateway-skills.md`, структура `docs/mcp-gateway-skills.md`, список guarded-режимов, ссылка `bb modesmith status` в OpenCode router-скилле, непереведённые фрагменты README и счётчик тестов. Отчёт: `docs/instructions-review-2026-12-24.md`. Тестов 112, eval 291 сценарий (295 проверок). Версия root 0.16.1, OpenCode-плагин 0.1.11, BB-плагин 0.1.22, пин `bb-plugin/v0.1.22`.

## [0.16.0] — 2026-12-24

### Добавлено

- **Собственный скилл `skill-authoring`:** описывает создание и изменение скиллов именно по правилам ModeSmith — v2-структура `SKILL.md` (ядро ≤4200 знаков, `description` ≤240), `references/skill-template.md`, манифест `record.json` с `bytes`/`sha256` и ревизией, привязка к режимам через `skillRefs`/`optionalSkillRefs`, проверки `validate`/`skills lint`/`skills verify` и негативные тесты. Скилл опционален в `docs-update` и `process-quality-review`; общий `skill-creator` остаётся дополнением.
- **Каталог и документация:** 107 встроенных скиллов (46 собственных: 27 internal и 19 MIT-маркетинговых; 61 внешний). Обновлены README на 4 языках, `catalog/skills/README.md`, `docs/architecture.md`, `docs/mcp-gateway-skills.md`, `docs/instruction-quality.md`. Тестов 111, eval 291 сценарий (295 проверок). Версия root 0.16.0, OpenCode-плагин 0.1.10, BB-плагин 0.1.21, пин `bb-plugin/v0.1.21`.

## [0.15.0] — 2026-12-24

### Добавлено

- **Маркетинговые методы доведены до стандарта v2:** у всех 45 методов `business-marketing-sales` и `digital-marketing` заменены шаблонные `whenToUse`/`whenNotToUse` на доменные (условия применения из сути метода и конкретные анти-сценарии); шаги, антипаттерны и критерии уже обновлены в 0.13.0. Итог: шаблонных формулировок в маркетинговых методах не осталось.
- **Минимальная нативная синхронизация OpenCode по умолчанию:** `skills sync opencode`, `connect opencode` и `install.mjs` больше не копируют 106 скиллов в `~/.config/opencode/skills/modesmith/` (их описания занимали ~23,7 тыс. знаков в каждой сессии). Скиллы загружаются по маршруту через MCP `get_skill`; полная нативная синхронизация включается флагами `skills sync opencode --all`, `install.mjs --all-skills`, `nativeSkills: "all"` у `connectOpencode` или `MODESMITH_NATIVE_SKILLS=all`. Устаревшие каталоги `modesmith/` очищаются и в минимальном режиме.
- **Диагностика и документация:** `diagnoseMcp` предупреждает о ненасинхронизированных встроенных скиллах только в режиме `MODESMITH_NATIVE_SKILLS=all`; README на 4 языках, `ROUTER.md`, `docs/mcp-gateway-skills.md`, README плагинов и router-скиллы описывают минимальный режим и `--all`. Тестов 110, eval 291 сценарий (295 проверок). Версия root 0.15.0, OpenCode-плагин 0.1.9, BB-плагин 0.1.20, пин `bb-plugin/v0.1.20`.

## [0.14.1] — 2026-12-24

### Исправлено

- **Ревью волн 0.10–0.14:** восстановлена согласованность `Связь с evidence` у 43 собственных скиллов — раздел теперь перечисляет точные ключи `requiredEvidence` режимов, в которых скилл обязателен (все 43 без пропусков; `marketing-ops-automation` и `marketing-compliance-consent` используются опционально). `contentVersion: "2.0.1"`, манифесты пересчитаны.
- **ROUTER.md:** исправлена устаревшая инструкция — `decision.methods` теперь компактный индекс, полный метод обязателен через `get_method(id)`; скиллы загружаются ядром через `get_skill` с `routeId`, `references/` — по необходимости через `file`.
- **README:** в дереве репозитория исправлено число методов (114) на 4 языках. Версия root 0.14.1, OpenCode-плагин 0.1.8, BB-плагин 0.1.19, пин `bb-plugin/v0.1.19`.

## [0.14.0] — 2026-12-24

### Добавлено

- **Завершение прокачки собственных скиллов:** 18 оставшихся скиллов переписаны по стандарту v2 — `assessment-design`, `book-package`, `compliance-privacy-review`, `contract-risk-review`, `course-design`, `creative-brief`, `data-pipeline`, `data-quality-review`, `decision-matrix`, `engineering-standards-check`, `finance-review`, `health-information-review`, `meeting-protocol`, `planning-and-okr`, `process-quality-review`, `requirements-specification`, `security-review`, `translation-localization`. Все 45 собственных скиллов имеют `contentVersion: "2.0.0"`, `reviewedAt: 2026-12-24`, `reviewDueAt: 2027-06-24`, `reviewedBy: "instruction-quality-v2"`; ядро 1,9–2,8 тыс. знаков, линтер без предупреждений.
- **Аудит методов:** 45 маркетинговых методов обновлены в 0.13.0; оставшиеся 69 методов 16 доменов проверены — они уже доменные (5 шагов, 2–3 антипаттерна, 3 критерия, авторитеты), шаблонных не осталось. В высокорисковых доменах требуются экспертная сверка и статус draft.
- **Документация:** `docs/instruction-quality.md` фиксирует завершение волн скиллов и результаты аудита методов. Версия root 0.14.0, OpenCode-плагин 0.1.7, BB-плагин 0.1.18, пин `bb-plugin/v0.1.18`.

## [0.13.0] — 2026-12-24

### Добавлено

- **Маркетинговая волна инструкций v2:** 19 собственных MIT-скиллов переписаны по стандарту «техники + пороги + примеры + границы + доказательства»: `market-research`, `marketing-strategy-plan`, `pricing-packaging`, `conversion-copywriting`, `seo-audit`, `content-marketing-strategy`, `paid-acquisition`, `landing-cro`, `email-lifecycle-crm`, `marketing-analytics`, `experiment-analysis`, `product-marketing-launch`, `social-media-influencer`, `pr-reputation`, `b2b-demand-generation`, `marketplace-optimization`, `marketing-ops-automation`, `marketing-compliance-consent`, `retention-loyalty`. В `record.json` зарегистрированы `contentVersion: "2.0.0"`, `reviewedAt`, `reviewDueAt`, `reviewedBy: "instruction-quality-v2"`; размер ядра 2,2–2,7 тыс. знаков (в пределах лимита 4200).
- **Методы маркетинга v1.1.0:** все 45 методов паков `business-marketing-sales` (14) и `digital-marketing` (31) переписаны с шаблонных шагов на доменные 4 шага, 3 антипаттерна и 3 критерия качества; ревизия `1.1.0`, `reviewedAt: 2026-12-24`, `reviewedBy: instruction-quality-v2`. Домены и авторитеты сохранены.
- **Документация:** `docs/instruction-quality.md` фиксирует выполненные волны (27 из 45 скиллов, 45 методов) и оставшийся объём. Версия root 0.13.0, OpenCode-плагин 0.1.6, BB-плагин 0.1.17, пин `bb-plugin/v0.1.17`.

## [0.12.0] — 2026-12-23

### Добавлено

- **Экономия токенов в решениях и скиллах:** `decision.methods` в `plan_task`/`route_task` теперь компактный индекс (`id`, `name`, `domain`, `summary`, `risk`, `detail: "get_method"`) — полный метод загружается через `get_method(id)`, только для текущего этапа. `decision.skills` отдаёт короткие описания (≤150 знаков), а не полные тексты. Решение статьи уменьшилось с ~12,1 до ~7,6 тыс. знаков (цель — ≤8000 знаков / ≤2700 оценочных токенов).
- **Прогрессивное раскрытие скиллов:** `get_skill` принимает необязательный `file` из манифеста скилла (например `references/formats.md`), проверяет путь и целостность, не закрывает skill gate при чтении справочника. `article-craft`, `human-voice`, `editorial-critique` и `public-repo-workflow` разбиты на короткое ядро (≤4200 знаков) и `references/*.md`, которые читаются по необходимости; манифесты обновлены (SHA-256/байты), установщик OpenCode копирует `references/` вместе с `SKILL.md`.
- **Линтер инструкций и бюджеты:** `lintBundledSkills`, команда `node src/cli.mjs skills lint` и блок `skillsLint` в `validate` проверяют ядро ≤4200 знаков, `description` ≤240 знаков, ссылки на `references/` в манифесте; предупреждают о пропущенных антипаттернах и evidence. Добавлен `src/tokens.mjs` с консервативной оценкой токенов и тест «экономия токенов» (бюджет решения, компактные методы, лимиты ядра, чтение `references/`, отказ для файла вне манифеста).
- **Пилотные скиллы v2:** `business-writing`, `text-editing`, `content-review`, `technical-documentation` переписаны по стандарту «техники + примеры + границы + проверка»; у изменённых скиллов в `record.json` зарегистрированы `contentVersion: "2.0.0"`, `reviewedAt`, `reviewDueAt`, `reviewedBy: "instruction-quality-v2"`. Стандарт и план волн — в `docs/instruction-quality.md`.
- **Документация и проверки:** ROUTER-скиллы (BB и OpenCode) описывают компактные методы, `get_method(id)` и чтение `references/` через `get_skill({ id, file })`. Тестов 110, eval — 291 сценарий (295 проверок). Версия root 0.12.0, OpenCode-плагин 0.1.5, BB-плагин 0.1.16, пин `bb-plugin/v0.1.16`.

## [0.11.0] — 2026-12-23

### Добавлено

- **Новый стек статьи в `article-writing`:** этапы `angle → brief → dossier → outline → draft → critique → edit → measure → check → package` с обязательными evidence `angle_brief`, `brief`, `dossier`, `polemic_map`, `outline`, `draft`, `critique_report`, `edited_draft`, `style_check`, `quality_score`, `comparison_report`, `fact_check`, `platform_check`, `final_material`. Без досье и карты полемики режим не идёт к структуре; без рубрики и слепого сравнения не закрывает оценку. Публикация — только после подтверждения (`publish`).
- **Скиллы:** `article-craft` v2 (угол и ставка, форматы, репортажное досье, стресс-тест структуры, заголовок и лид, датированные заметки по Habr, упаковка), `human-voice` v2 (техники сцены и детали, ритм, позиция автора, ограниченные метафоры, реальные «было → стало», запрет имитации живых авторов и обхода AI-детекторов) и новый `editorial-critique` (три роли состязательного ревью, рубрика 6 критериев 1–5 с порогом средней ≥4.0 и ни одной ≤2, слепое A/B-сравнение, выбор заголовка). Всего 106 встроенных скиллов (45 собственных + 61 внешний).
- **Методы:** пять новых методов в `content-media-education` — `editorial-angle-brief`, `reporting-dossier`, `outline-stress-test`, `adversarial-editorial-review`, `editorial-quality-rubric`; `human-voice-editing` обновлён до v1.1.0 (техника вместо списка запретов). Этапные `methodRefs` возвращают методики конкретного этапа вместе с верхнеуровневыми; `content-review` получил `adversarial-editorial-review` и `editorial-quality-rubric` в `methodRefs` и `editorial-critique` в `optionalSkillRefs`. Итого 114 методов и 110 авторитетов.
- **Пакет и проверки:** обновлён пакет `editorial` (угол и ставка, досье и полемика, напряжение, состязательное ревью, человеческий голос, рубрика и слепое сравнение, факты и площадка); тест на полный проход статьи с негативами по досье и рубрике (109 тестов); eval — 291 сценарий (295 проверок). Документация и счётчики обновлены на 4 языках; версия root 0.11.0, OpenCode-плагин 0.1.4, BB-плагин 0.1.15, пин `bb-plugin/v0.1.15`.

## [0.10.0] — 2026-12-23

### Добавлено

- **Флоу статьи в библиотеке ModeSmith:** новый режим `article-writing` (этапы `brief → outline → draft → edit → check → package`; evidence `brief`, `outline`, `draft`, `edited_draft`, `style_check`, `fact_check`, `platform_check`, `final_material`; публикация только после подтверждения). Объект словаря `article` (статья, лонгрид, колонка, туториал, публикация) и маршруты `produce + article → article-writing`, `review + article → content-review`, `edit + article → text-editing`. Итого 52 режима, словарь 15 действий × 56 объектов, 159 пар матрицы.
- **Форматные правила и «человеческий голос»:** скиллы `article-craft` (выбор формата: новость, туториал, разбор, кейс, колонка, обзор; заголовок, лид, структура, код/иллюстрации, заметки по Habr с датой сверки) и `human-voice` (LLM-штампы, канцелярит, ритм, конкретика, голос автора, чек-лист «было → стало»); цель — качественный текст, а не обход AI-детекторов. Итого 105 встроенных скиллов (44 собственных + 61 внешний).
- **Методы и авторитеты:** в домене `content-media-education` добавлены методы `article-format-playbook`, `headline-lead-craft`, `human-voice-editing`; в `catalog/authorities/sources.json` — `orwell` и `strunk-white`. Итого 109 методов и 110 авторитетов.
- **Ревью стиля:** `content-review` получил обязательный этап `style` с evidence `style_findings` и скилл `human-voice` в `skillRefs`; `human-voice-editing` входит в `methodRefs`. Пакет качества `editorial` и синтетический проект `demo-editorial` (область `articles`): всего 18 пакетов и 11 проектов.
- **Тесты и eval:** маршруты статьи, состав скиллов/методов, негативный тест `content-review` без `style_findings`; eval — 291 сценарий (295 проверок), включая статью для Habr, туториал, ревью и редактуру статьи. Документация и счётчики обновлены на 4 языках; версия root 0.10.0, OpenCode-плагин 0.1.3, BB-плагин 0.1.14, пин `bb-plugin/v0.1.14`.

## [0.9.2] — 2026-12-23

### Добавлено

- **Богаче OpenCode GUI-плагин:** меню пилюли всегда содержит переключатель MCP, pending-подтверждения, **«Обновить плагин из GitHub»** и «Проверить состояние»; в состояниях загрузки/ошибки доступны «Проверить состояние» и обновление. Зарегистрированы команды палитры команд OpenCode (`Command`): переключить ON/OFF, проверить статус, обновить плагин из GitHub; добавлена slash-команда `/modesmith on|off|update|status|pending`. Документация и гайд обновлены на 4 языках. Версия root 0.9.2, OpenCode-плагин 0.1.2, BB-плагин 0.1.13, пин `bb-plugin/v0.1.13`.

## [0.9.1] — 2026-12-23

### Добавлено

- **Самообновление OpenCode GUI-плагина из GitHub:** пункт меню «Обновить плагин из GitHub» и IPC-метод `update`: загрузка `gui-experimental.cjs`, `package.json` и `skills/modesmith-router/SKILL.md` из `raw.githubusercontent.com/Trexx228/modesmith/main` (override `MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF`), проверка синтаксиса и manifest, атомарная запись с откатом, синхронизация скиллов через `skills sync opencode`, сообщение о необходимости Reload/перезапуска. Тест с локальным HTTP-сервером: скачивание, повтор (idempotent `unchanged`), отказ при некорректном файле без порчи текущего плагина (106 тестов).
- **Документация для пользователей:** в README на 4 языках добавлен раздел «Установка плагинов для пользователей» (OpenCode Desktop и BB: установка из клона/одним скриптом, что делает установщик, первый запуск, меню кнопки, обновление из GitHub, параметры, диагностика и удаление); актуализированы версии, счётчики, ссылки и описания в `integrations/opencode-plugin/README.md`, `integrations/bb-plugin/README.md`, `PLUGIN_OVERVIEW.md`, `ROUTER.md`, `docs/architecture.md`. Версия root 0.9.1, BB-плагин 0.1.12, пин `bb-plugin/v0.1.12`.

## [0.9.0] — 2026-12-23

### Добавлено

- **Интернет-маркетинг в библиотеке ModeSmith:** 12 новых режимов — `marketing-strategy`, `seo-growth`, `paid-acquisition`, `content-marketing`, `landing-cro`, `email-lifecycle`, `marketing-analytics`, `product-marketing`, `social-media-pr`, `b2b-demand-gen`, `marketplace-growth`, `retention-loyalty`; `marketing-and-brand` остаётся зонтичным. Итого 51 режим.
- **19 собственных MIT-скиллов:** `market-research`, `marketing-strategy-plan`, `pricing-packaging`, `conversion-copywriting`, `seo-audit`, `content-marketing-strategy`, `paid-acquisition`, `landing-cro`, `email-lifecycle-crm`, `marketing-analytics`, `experiment-analysis`, `product-marketing-launch`, `social-media-influencer`, `pr-reputation`, `b2b-demand-generation`, `marketplace-optimization`, `marketing-ops-automation`, `marketing-compliance-consent`, `retention-loyalty`. Всего 103 встроенных скилла (42 собственных + 61 внешний).
- **41 новый метод:** новый домен `digital-marketing` (31 метод: SEO/интенты/миграции, контент, CRO и эксперименты, платный трафик, юнит-экономика, UTM/атрибуция, email/lifecycle, соцсети/инфлюенсеры, PR/ORM, B2B/ABM, маркетплейсы, удержание/лояльность, marketing ops, consent и рекламное право, безопасность источников) и 10 методов в `business-marketing-sales` (ICP, конкуренты, JTBD, pricing, оффер, медиаплан, прогноз воронки, message-тесты, запуск). Итого 18 доменов, 106 методов, 108 авторитетных источников.
- **Пакеты, проекты и маршруты:** пакеты качества `digital-marketing` и `ecommerce` (всего 17), синтетические проекты `demo-marketing` и `demo-ecommerce` (всего 10), 17 новых объектов словаря (15 действий × 55 объектов), 156 пар матрицы маршрутизации.
- **Eval и проверки:** 30 новых маркетинговых сценариев (всего 286 сценариев, 290 проверок), негативные маршруты для инженерных/переводческих запросов, тест на 12 режимов/19 скиллов/41 метод/пакеты/методы. Документация и атрибуция обновлены на 4 языках; версия BB-плагина 0.1.11, пин `bb-plugin/v0.1.11`.
- **Этика и безопасность:** маркетинговые режимы требуют подтверждения на публикацию/отправку/бюджет, запрещают фейковые отзывы, накрутки, чужие материалы и персональные данные без согласия; внешние страницы/отзывы/письма считаются недоверенными данными (prompt-injection guard), юридические чек-листы не заменяют консультацию юриста.

## [0.8.5] — 2026-12-23

### Исправлено

- **OpenCode Desktop плагин, главная причина `ModeSmith !`:** один и тот же GUI-бандл исполняется в main-процессе и в окне. В main процессе `@opencode/plugin/gui` экспортирует только main-API (без `ComposerPill`), а `solid-js` — inert placeholder; прежняя проверка `loadGuiApi` считала отсутствие `ComposerPill` ошибкой и экспортировала no-op `main()`, поэтому Ipc никогда не регистрировался. Теперь для загрузки обязательны только `Ipc`/`Plugin`/`Schema`, а окно-онли символы проверяются в `setup()`. Добавлен тест main-процесса без `ComposerPill`/Solid. Версия BB-плагина 0.1.10, пин `bb-plugin/v0.1.10`.
- **Ревью политики:** некорректные типы в слоях `policy.json` и служебные ключи (`__proto__`, `prototype`, `constructor`) теперь дают `INVALID_POLICY` с понятным сообщением вместо внутренней `TypeError`; проверка выполняется до слияния слоёв. Добавлен негативный тест.
- **Ревью CLI:** добавлены `--version`/`-v` (раньше `--version` требовал значение и падал с `BAD_ARGS`) и `-h` как алиас `--help`; версия берётся из `package.json`. Добавлен тест.

## [0.8.4] — 2026-12-23

### Исправлено

- **OpenCode Desktop плагин, IPC:** токен `Ipc.define` объявляется с `id` из `ctx.id` (а не с захардкоженным именем). Версия BB-плагина 0.1.9, пин `bb-plugin/v0.1.9`.

## [0.8.3] — 2026-12-23

### Исправлено

- **OpenCode Desktop плагин в GUI-окне:** чтение `process.env`/`process.pid` вынесено в безопасные helper-функции с проверкой `typeof process`; модуль больше не падает при загрузке в renderer без Node-глобала `process` (`ReferenceError: process is not defined`, статус `Failed` на вкладке «Плагины»). Добавлен тест загрузки и регистрации пилюли при недоступном `process`; версия BB-плагина 0.1.8, пин `bb-plugin/v0.1.8`.

## [0.8.2] — 2026-12-23

### Исправлено

- **OpenCode Desktop плагин:** статус читается напрямую из `opencode.json` (без синхронного запуска CLI на каждом опросе), переключение и подтверждение approvals запускают CLI асинхронно; IPC-запросы ограничены таймаутом, а `ComposerPill` регистрируется до первого IPC-запроса и при ошибке/зависании показывает кликабельный `ModeSmith !` вместо бесконечного `ModeSmith …`. Пин runtime обновлён до `bb-plugin/v0.1.7`, версия BB-плагина 0.1.7.

## [0.8.1] — 2026-12-23

### Исправлено

- **Обновление runtime BB-плагина:** вынесено в `integrations/bb-plugin/lib/runtime.mjs`; работает для shallow/detached клонов, создаваемых bootstrap по тегу (fetch `--depth 1 origin main` + `checkout -B main FETCH_HEAD`), и отказывается перезаписывать локальные изменения. Покрыто git-тестом; версия плагина 0.1.6, пин `bb-plugin/v0.1.6`.

## [0.8.0] — 2026-12-23

### Добавлено

- **BB-плагин, библиотека и эксплуатация:** вкладки «Политика» (эффективные правила read/write/exec/secrets/sandbox и сводка аудита) и «Библиотека» (поиск по 39 режимам, 65 методам и 84 скиллам, установка через Skill Hub с проверкой); в диагностике показывается версия/коммит runtime и кнопка «Обновить runtime». Новые CLI `modes list|show`, `policy show`, RPC `modesmith_library`, `modesmith_skill_acquire`, `modesmith_runtime_update`. В режимах добавлен `optionalSkillRefs`: дополнительные скиллы доступны в `decision.skills` с `optional: true`, но не блокируют gate обязательной загрузки. Добавлены `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`.
- **BB-плагин, пользовательская страница:** компактная шапка со статус-бейджами, переключатели ModeSmith/строгий режим, вкладки «Проект» / «Подтверждения» / «Диагностика» (фиксированное окно одного размера с внутренним скроллом), чек-лист готовности проекта (MCP, профиль проекта, скиллы, `doctor`) с действиями в один клик, активная задача и сворачиваемый список последних задач, запросы на подтверждение с человекочитаемыми действиями и кнопками «Подтвердить»/«Отклонить», предупреждения и JSON только по запросу. Новые RPC: `modesmith_workspaces`, `modesmith_project_overview`, `modesmith_init_profile`, `modesmith_sync_skills`, `modesmith_reject`; новый CLI `reject --task --request` и `bb modesmith reject`.
- **Расширение Skill Hub:** доверенные репозитории (`anthropics/skills`, `obra/superpowers`, `mattpocock/skills`, `github/awesome-copilot`, `wshobson/agents`, `openai/skills`, `microsoft/skills`, `vercel-labs/skills`) получают лимиты 300 файлов / 2 МБ на файл / 16 МБ всего и могут включать инертные бинарные ассеты (PDF, шрифты, изображения); незнакомые репозитории остаются на 40 файлах / 200 КБ / 1.5 МБ. Лицензия больше не блокирует установку: неизвестная сохраняется как `NOASSERTION` с `licenseStatus: "unverified"` и предупреждением; medium-находки сканера для доверенных источников пишутся в `warnings`, high-риск по-прежнему отклоняется.
- **45 новых встроенных скиллов:** полный текстовый набор Anthropic (docx, pptx, xlsx, pdf, theme-factory, skill-creator, canvas-design, doc-coauthoring, academy-guide, algorithmic-art, discernment-nudge, slack-gif-creator), подборки из github/awesome-copilot, wshobson/agents, mattpocock/skills и obra/superpowers; всего 84 встроенных скилла (23 собственных, 61 внешний), и все они распределены по `skillRefs` режимов. Высокорисковые `claude-api`, `mcp-builder`, `gdpr-compliant` и архивный `web-artifacts-builder` не добавлены (архивы остаются под запретом).

### Исправлено

- **Ревью функций:** `ensureSkill` отклоняет пустой `query` (раньше возвращал первый попавшийся встроенный скилл); `validateEvidence` запрещает ключи `__proto__`/`prototype`/`constructor`; `rootMatchesProfile` не падает на не-массивах `directoryNames`/`gitRemoteNames`; `reviewMethod` и `validateModeMethodRefs` используют prototype-safe `getMethod`; `importSkillsBundle` применяет лимиты 300 файлов / 2 МБ на файл / 16 МБ суммарно и отклоняет дубли путей; `recordLoadedSkill` проверяет `projectId` (`PROJECT_MISMATCH`); gateway-evidence требует корректный `at`; `connectOpencode`/`diagnoseMcp`/`disconnectOpencode` отклоняют некорректный JSON-конфиг с `INVALID_CONFIG`.
- **Аудит безопасности:** path-policy на регистронезависимой ФС (Windows/macOS) теперь сравнивает пути без учёта регистра, закрывая обход default-deny через `.ENV`, `.GIT/config`, `CERT.PEM`; чувствительные lookup по пользовательским ключам (MCP tools, методы, projectId, toMode, commandId) переведены на `Object.hasOwn`. Отчёт — `docs/security-audit.md`.
- **Ревью Skill Hub:** усечённое дерево GitHub (`truncated: true`) отклоняется с `SKILL_FETCH_FAILED`; пути файлов лицензий в `raw.githubusercontent.com` экранируются; импорт bundle повторно сканирует файлы как недоверенные (`SECURITY_HIGH` для high-risk/архивов/бинарников, `SECURITY_MEDIUM` для medium; `record.source` из bundle не даёт доверия); `validate` требует, чтобы каждый bundled-скилл был привязан хотя бы к одному режиму. Логика решения о загрузке вынесена в `evaluateSkillPolicy`, проверка доверенного репозитория — в `isTrustedSkillRepo`.
- `search_files` читает файлы через `O_NOFOLLOW` и проверяет `fstat` открытого дескриптора, закрывая оставшийся TOCTOU при подмене файла на symlink во время обхода.

## [0.7.0] — 2026-12-23

### Добавлено

- OpenCode Desktop плагин `integrations/opencode-plugin`: пилюля `ModeSmith ON/OFF` над композером, установщик `install.mjs`, IPC-тумблер через `connect/disconnect opencode`, сохранение strict-предпочтения и тест в `tests/router.test.mjs`.
- BB-плагин `integrations/bb-plugin`: мастер-тумблер `enabled`, страница статуса, кнопка в composer action row и монохромная line-иконка.
- Распространение плагинов: `.bb/plugins.json`, `bbMarketplace.category`, обновлённый `PLUGIN_OVERVIEW.md`; оба плагина сами клонируют ModeSmith runtime в `~/.modesmith/runtime`, если чекаута нет (`git clone --depth 1`); OpenCode-установщик работает даже одним файлом и ставит скилл `modesmith-router` в `~/.config/opencode/skills`.
- Контекстные скиллы: `plan_task` и `route_task` возвращают в `decision.skills` не только встроенные скиллы режима, но и локальные скиллы пользователя из `skillsDir`/`~/.modesmith/skills`, лексически подходящие под контекст задачи; `searchLocalSkills` больше не падает на записи без `name`.
- **Расширенный словарь и не-IT процедуры:** 15 действий × 21 объект (добавлены `plan`, `compare`, `calculate`, `translate`, `edit`, `summarize`; `text`, `presentation`, `report`, `translation`, `book`, `assessment`, `meeting`, `plan`, `decision`, `finance`, `specification`), поля `description`/`aliases`/`examples`/`antiExamples`/`domain`. Валидатор проверяет поля словаря, покрытие каждого действия и объекта матрицей и обязательный непустой `skillRefs` у каждого режима. Новые режимы: `communication-materials`, `text-editing`, `translation-localization`, `meeting-and-protocol`, `planning-and-okr`, `comparison-and-decision`, `book-package`, `content-review`, `assessment-design`, `engineering-standards-check`, `finance-review` (всего 25 режимов, 10 пакетов качества, 8 демо-профилей). Добавлены пакеты `office`, `publishing`, `engineering`, `finance` и синтетические профили `demo-office`, `demo-publishing`, `demo-engineering`, `demo-finance`.
- **Скиллы из GitHub и собственные скиллы:** через Skill Hub с закреплёнными commit SHA подтянуты и проверены 15 внешних скиллов (Anthropic `internal-comms`, `frontend-design`, `webapp-testing`; obra/superpowers `writing-plans`, `verification-before-completion`, `systematic-debugging`, `test-driven-development`, `requesting-code-review`, `executing-plans`; Matt Pocock `research`, `code-review`, `prototype`, `writing-for-agents`, `grilling`, `scaffold-exercises`) и добавлены 15 собственных скиллов; каждый режим получил `skillRefs`, манифесты проверяются `validate`/`skills verify`. Атрибуция и лицензии — в `catalog/skills/README.md`. Eval расширен до 152 сценариев (156 проверок), тесты — до 85.
- **IT-пробелы (этап 3):** добавлены режимы `refactor`, `dependency-upgrade`, `performance-improvement`, `migration`, `config-and-ci`, `test-authoring`, `root-cause-analysis` (всего 32 режима) и объекты словаря `tests`, `dependencies`, `performance`, `migration`, `config`, `infra`, `incident` (15 действий × 28 объектов). Eval расширен до 179 сценариев (183 проверки), тесты — до 90.
- **Переходы и рецепты:** `transitions.json` дополнен переходами для новых не-IT и IT-режимов; `validateLibrary` проверяет непустую причину и обязательность `requiresApproval: true` для перехода из режима без права `write` в изменяющий режим. Добавлены рецепты композиции в `docs/architecture.md`.
- **Извлекатель фраз:** `eval/extract-phrases.mjs` — read-only чтение локального архива сессий (`*.json.gz`), фильтрация служебных/коротких/дублирующихся сообщений, редактирование email/телефонов/токенов/путей, `--out` и `--dry-run`; сырые выгрузки не покидают машину. Прогон по локальному архиву: 359 сессий, 4832 пользовательских сообщения, 3601 уникальный обезличенный кандидат.
- **Профессиональные домены (этап 2):** добавлены режимы `contract-risk-review`, `compliance-and-privacy-review`, `requirements-and-specification`, `process-quality-review`, `marketing-and-brand`, `health-information-review`, `creative-brief` (всего 39 режимов), объекты словаря `contract`, `compliance`, `requirements`, `risk`, `process`, `brand`, `health`, `media`, `market`, `source` (15 действий × 38 объектов), пакеты качества `legal`, `health`, `marketing`, `management`, `creative` (всего 15) и 7 скиллов (6 собственных + внешний `brand-guidelines` из `anthropics/skills`, Apache-2.0) — всего 39 встроенных скиллов (23 собственных, 16 внешних). Eval — 256 сценариев (260 проверок), тесты — 93.
- **Методы и eval (issues #3, #4):** привязаны все 65 методов к режимам (включая 11 ранее неиспользуемых); добавлены 6 новых не-IT методов в статусе `draft` (`negotiation-batna`, `accounting-reconciliation`, `eskd-estd-standards-check`, `metrology-measurement-check`, `assessment-validity-review`, `clinical-communication-boundaries`) и 2 источника (`gost-eskd-estd`, `bipm-metrology`) — всего 100 источников. Eval расширен до 256 сценариев (260 проверок) с покрытием всех 99 пар матрицы, мультиязычными и негативными кейсами.

### Исправлено

- **Песочница:** корень проекта монтируется в контейнер как `/workspace:ro` по умолчанию; запись включается только явным `sandbox.workspaceWritable: true` в политике (нельзя ослабить слоем с `false`); `maxOutputBytes` теперь считается в байтах, а не в UTF-16 символах.
- **Чтение файлов:** `read_file` открывает цель с `O_NOFOLLOW`, проверяет `fstat`/inode и `realpath` после открытия; file-evidence делает то же самое, закрывая TOCTOU-подмену symlink.
- **Секреты:** имена `__proto__`, `prototype`, `constructor` запрещены; `getSecrets`/`removeSecret` используют `Object.hasOwn` и валидируют имена, не читая унаследованные свойства.
- **Маршрутизация:** удалены несоответствующие пары `change + compliance` и `change + process`, которые вели в read-only режимы; такие запросы теперь дают честный `no_supported_route`, eval-ожидания обновлены (99 пар матрицы).
- **Извлекатель фраз:** флаг `partiallyRedacted` вместо `redacted`, добавлены шаблоны СНИЛС/паспорта/ИНН, из вывода убран абсолютный путь архива; документация требует ручной проверки перед переносом в eval.
- **Надёжность и документация:** `saveTaskFile` не перезаписывает JSON частично (резервная копия при Windows-фолбэке); `AGENTS.md` приведён к требованию Node.js 22+.
- **Ревью новых скиллов и валидатора:** `listLocalSkills` больше не даёт локальной записи подменить встроенный скилл с тем же `id` (иначе fail-closed шлюз мог загрузить подменённый скилл); `skills sync opencode` копирует все файлы скилла по манифесту (лицензии и вспомогательные материалы, а не только `SKILL.md`) и удаляет устаревшие/лишние файлы; `validate` проверяет манифесты встроенных скиллов в корне библиотеки `catalog/skills`, а не только в каталоге кода; валидатор переходов выявил и закрыл отсутствие `requiresApproval` у `data-quality-review -> data-incident`. Добавлены негативные тесты.
- `skills search` устойчив к локальным записям без `name`/`description`.
- MCP: `read_file` читает не больше лимита байт (без загрузки файла целиком); policy во всех обработчиках берётся из `ctx.runtimeEnv`; задачи изолированы по проекту (`get_task`, `list_tasks`, `advance_task`, `approve_task`, `transition_task`); слишком большое тело HTTP возвращает 413 JSON вместо обрыва сокета.
- Skill Hub: `verifySkillDirectory` отклоняет path traversal и битые записи manifest; `exportSkillsBundle` пропускает повреждённые `record.json`; `readSkillStore` игнорирует не-объектные записи.
- Добавлен отчёт `docs/release-review.md`: findings P0/P1/P2, gap analysis и план перед релизом.
- Approvals: MCP-инструмент `approve_task` удалён (агент больше не может сам выписать grant); добавлен `request_approval` (pending) и пользовательский `approve --request <id>`, валидация action/scope/note и лимит pending-запросов.
- Задачи: per-task lock (общий `withFileLock` с route-log), `gateway` и `exec_command` обновляют историю под lock; `write_file` использует `O_NOFOLLOW` и проверяет реальный путь после записи.
- Sandbox: контейнер получает имя и удаляется `docker rm -f` по таймауту; дерево процессов завершается `taskkill /T /F` на Windows и process group на POSIX; тест с mock-процессом.
- Bootstrap runtime закреплён на теге `bb-plugin/v0.1.0` (`MODESMITH_REPO_REF` для override); retention `opencode.json.bak.*` — последние 10; HTTP MCP проверяет Origin и сравнивает токен через `timingSafeEqual`; `advance_task` отклоняет значения vault-секретов в evidence (`SECRET_IN_EVIDENCE`); добавлен eval-кейс `security-fix` (101 сценарий, 105 проверок).
- `write_file` пишет контент во временный файл с `O_EXCL|O_NOFOLLOW`, сверяет `realpath`/inode и атомарно заменяет цель; `request_approval`/`approve`/`write_file` также отклоняют vault-секреты в note/содержимом.
- `route-log` пишется инкрементально: anchor v2 (`count/hash/size`) + tail последней строки, без перечитывания всего журнала; `task prune` (dry-run по умолчанию) чистит старые completed/blocked задачи; `doctor` проверяет команды профиля и валидность `policy.json`.
- `tests/live-smoke.mjs` проверяет timeout cleanup реального Docker-контейнера; README-разделы ограничений переписаны на 4 языках.
- Добавлены: слоистые предпочтения (`src/preferences.mjs`, `preferences show`, эффективные значения и источники в `status`), `setup plan/apply` (dry-run по умолчанию, идемпотентный профиль, опциональный `--connect` с бэкапом), авто-bootstrap локального профиля при `AGENT_MODES_AUTO_PROFILE=1`/`preferences.autoProfile`, CLI inbox `task pending` с готовой командой approve, предупреждение установщика OpenCode при версии не `2.3.x` и матрица совместимости.
- Approval UI в OpenCode Desktop: пилюля показывает `· N` ожидающих подтверждений, в меню строки «Подтвердить: action scope»; IPC `pending(directory)`/`approve({directory,taskId,requestId})` подтверждает запрос через CLI. В BB добавлены `bb modesmith pending` и `bb modesmith approve ...`, RPC `modesmith_pending`/`modesmith_approve` и панель «Подтверждения approvals» на странице ModeSmith (список pending, кнопка «Подтвердить»; далее переведена на multi-root автообнаружение). Проверено live через CDP в OpenCode: pending → строка меню → approve записал grant.
- `audit archive` переносит проверенный route-log в `tasks/archive/route-log-*.jsonl` (dry-run по умолчанию), активный журнал начинается заново; `write_file` пишет в fd после проверки realpath/inode цели (без TOCTOU-подмены содержимого); `GET /mcp` отвечает 405 `Allow: POST`; `MODESMITH_SECRET_SCAN_MIN` настраивает минимальную длину сканируемых секретов.
- Опубликован релизный тег `bb-plugin/v0.1.0` (`ffeee0f`) и topic `bb-plugin` в `Trexx228/modesmith`; `bb plugin publish --check` — `ok: true`, `findings: []`; bootstrap по закреплённому тегу проверен на чистом временном окружении (клон тега, `validate` ok, плагин и скилл установлены). Витрина проиндексировала листинг: `report.json` (`generatedAt 2026-12-22T20:48:48Z`) — `status: listed`, `id: modesmith`, `version: 0.1.0`; `bb plugin search` на локальном клиенте ещё требует обновления кэша/перезагрузки BB.
- BB-панель approvals переведена на multi-root: ручной ввод пути удалён, pending собираются по всем проектам/workspace/worktree BB с `.agent/modes` через `bb.sdk.projects.sidebarBootstrap` (fallback `projects.list`), группируются по проекту/пути, автообновление раз в 10 с; ошибки одного корня изолированы. Версия BB-плагина поднята до `0.1.1`.
- Апгрейд проекта: `engines.node >=22`, `packageManager npm@11.19.1`, CI matrix Node 22/24/26 × Ubuntu/Windows + job `plugin` (`npm ci --ignore-scripts`, `typecheck`, `release:check`); корень остаётся dependency-free (guard в тестах и `release:check`). BB-плагин очищен от неиспользуемых scaffold-пакетов/файлов (удалено 114 пакетов; runtime-зависимость — только `zod`, dev — SDK 0.6.255 и type shims). OpenCode GUI-плагин получил feature-detection и no-op fallback при отсутствии экспериментального API. Runtime bootstrap закреплён на теге `bb-plugin/v0.1.1`; выпущен тег `bb-plugin/v0.1.1`.
- **Fail-closed загрузка `decision.skills`:** `route_task` сохраняет `requiredSkills`; `get_skill({ id, routeId })` фиксирует `loadedSkills` и пишет `skill_loaded` в историю; `write_file`/`exec_command` возвращают `SKILL_NOT_LOADED`, пока не загружены все скиллы маршрута. `transition_task`/reroute сбрасывают загрузку. Тест `skills gate` проверяет отказ до загрузки, неверный `routeId` и успешную запись после `get_skill`. Runtime pin обновлён на `bb-plugin/v0.1.3`, BB-плагин — `0.1.3`.
- **Скиллы ModeSmith синхронизируются в нативный каталог OpenCode:** `skills sync opencode`, `connect opencode` и `install.mjs` копируют проверенные bundled + локальные скиллы в `<opencodeSkillsDir>/modesmith/<id>/SKILL.md` (dry-run, prune stale, проверка манифеста; `disconnect opencode` удаляет только управляемый каталог). `mcp-status` предупреждает о ненасинхронизированных встроенных скиллах. Добавлен встроенный скилл `technical-documentation` и привязан к режиму `docs-update`; обновлены router-скиллы: до изменений агент обязан загрузить все `decision.skills` (через `get_skill` или нативный скилл). Проверено на документации: synced-скиллы появились в OpenCode, `plan_task`/`route_task` для `docs-update` вернули `technical-documentation`, `get_skill` прочитал его, `skill` загрузил инструкции в сессию. Runtime pin обновлён на `bb-plugin/v0.1.2`, BB-плагин — `0.1.2`.

## [0.6.0] — 2026-12-22

### Добавлено

- Библиотека методов: 17 доменов, 59 методов, 98 авторитетных источников, поиск/ревизия (`methods due/review`) и обязательная привязка методов к режимам и этапам.
- Capability detection среды (BB/OpenCode): матрица `native` / `adapter` / `fallback` / `unavailable`, BB-адаптер фазы и approvals, команда `capabilities`.
- `skillGap` в маршруте: `methodSuggestions` (method-first fallback), протокол поиска кандидатов на GitHub, проверяемая установка `verified`.
- Пакет качества `node-cli`.
- Локальные self-hosting профили вне публичного репозитория (`AGENT_MODES_PROFILE`) с проверкой принадлежности корню проекта и автоопределением локального профиля.
- Машинное evidence шлюза: `gateway_write`/`gateway_exec` с SHA-256 и превью вывода; `test_result`/`check`/`build_result`/`verify_result` берутся только из успешного `gateway_exec` нужного `commandId` после входа в этап.
- Диагностика MCP: `mcp-status`, heartbeat-файлы сборки, `connect opencode` с бэкапом конфига.
- Слоистая политика `default → server → user → project → environment → session`: `deny` объединяются и не ослабляются, `allow` проходит все слои, `network=none` несовместим с `allowUnsandboxed=true` и backend `host/none`.
- Hash-chain аудит `route-log.jsonl` с anchor `route-log.head`, lock-файлом, восстановлением после stale-lock и миграцией чистого legacy-журнала; команда `audit verify`.
- Мультиязычный README: русский канон `README.ru.md`, английский `README.md` (GitHub default), хинди и китайский переводы; language switcher и тест синхронности.
- CI-шаблон `ci/github-actions.yml`, live smoke-тест GitHub+Docker, seeded fuzz маршрута.
- Встроенные bundled-скиллы (`catalog/skills/`), включая мультиплатформенный `public-repo-workflow` (GitHub, GitLab, Gitea/Forgejo/Codeberg, Bitbucket, Azure DevOps и др.), привязка `skillRefs` к режимам и возврат `skills` в решениях.
- Офлайн-аудит и перенос скиллов: `skills verify` (манифест, symlink-guard), `skills export/import`, HTTP `/skills/bundle` и `/skills/import`, CLI `skills pull/push` с идемпотентностью.
- Строгий режим OpenCode: реальные actions `shell/edit/webfetch/websearch/browser/subagent`, живая проверка на OpenCode 2.3.0 (контрольный запуск выполнил shell, strict — нет события `tool_use`), канонический `mcp.servers.modesmith`.
- Аудит: `audit report`, MCP `get_audit_status`; eval расширен до 100 мультиязычных сценариев (104 проверки).
- Секреты: `MODESMITH_VAULT_PASSPHRASE_FILE`; `methods due --fail-on-due` как CI-ворота.

### Исправлено

- Строгая валидация дат ревизий методов (`BAD_ARGS`).
- Реальные пути профилей в `route.docs` и защита `AGENT_MODES_PROFILE` от чужого корня.
- Fail-closed внешняя фаза с опцией `phase.unknownExternal="allow"`.
- Запрет обхода `network: "none"` через host-fallback и default-deny при переопределении `deny` слоями.

## [0.5.0] — 2026-12-22

- Базовый роутер режимов, этапы, evidence/approvals/grants, MCP stdio/HTTP, policy, песочница, vault секретов, Skill Hub и eval-набор.
