# Аудит безопасности ModeSmith

> **Historical audit snapshot (2026-12-23; таблица статусов актуализирована для 0.17.2/0.17.3).** Документ фиксирует результаты аудита и принятые риски; оперативные проверки — `node src/cli.mjs validate` (включая JSON Schema, лицензии и бюджет каталога), `npm test`, `npm run lint`, `npm run format:check`, `npm run eval`, CI `.github/workflows/ci.yml`.

Дата: 2026-12-23. Область: `src/`, `integrations/`, CI, встроенный каталог скиллов, документация и тесты. Метод: ручное ревью кода и конфигураций, статическая проверка секретов в отслеживаемых файлах, сканирование bundled-скиллов, `npm run check`, `skills verify` и `npm audit --omit=dev` для BB-плагина. Внешний SAST/DAST и пентест не проводились.

## Находки

| ID | Серьёзность | Статус | Описание и исправление |
|---|---|---|---|
| S-1 | Высокая | Исправлено | **Обход path-policy на регистронезависимой ФС (Windows/macOS).** Правила `evaluatePath` сравнивались с путём с учётом регистра, поэтому `read_file(".ENV")` читал `.env`, а `write_file` не блокировал `.GIT/config` и `CERT.PEM`. Добавлен `matchesAnyPath` с регистронезависимым сопоставлением на `win32`/`darwin`; покрыто модульным и MCP-тестом. |
| S-2 | Средняя | Исправлено | **Prototype-chain lookup по пользовательским ключам.** `tools/call` с `name: "constructor"`/`"toString"`, `getMethod("constructor")`, `planTask(projectId: "constructor")`, `transition_task(toMode: "__proto__")` и `exec_command(commandId: "constructor")` попадали в свойства `Object.prototype`, давая странные ответы, внутренние ошибки или обход ожидаемой валидации. Все чувствительные lookup переведены на `Object.hasOwn`; добавлен регрессионный тест. |
| S-3 | Низкая | Исправлено | **Неявные права `GITHUB_TOKEN` и теги вместо SHA в CI.** В `.github/workflows/ci.yml` добавлены `permissions: contents: read` и пиннинг `actions/checkout`/`actions/setup-node` к 40-hex SHA; `release:check` проверяет оба инварианта и отсутствие дублирующего workflow. |
| S-4 | Средняя | Закрыто в 0.17.0 | **Политика Skill Hub для доверенных репозиториев.** Загрузка с GitHub по требованию удалена вместе с Skill Hub; встроенные 107 скиллов лежат в репозитории с манифестами, импорт bundle всегда сканируется как недоверенный (high-risk и архивы отклоняются). ModeSmith не исполняет скрипты скиллов; запуск вложенных команд остаётся ответственностью агента и ADE. |
| S-5 | Средняя | Закрыто в 0.17.0 | **HTTP MCP без обязательного токена на loopback и без TLS.** HTTP-транспорт MCP удалён из ядра (ADR 0001); остаётся только stdio MCP, сетевой доступ делегирован ADE/прокси. |
| S-6 | Средняя | Закрыто в 0.17.2 | **Bootstrap рантайма в плагинах клонирует изменяемый тег.** Все адаптеры используют закреплённый `RUNTIME_COMMIT`: `git init` + `fetch --depth 1 origin <sha>` + `checkout --detach FETCH_HEAD`; `release:check` проверяет единый commit-пин, тег остаётся релизной меткой. |
| S-7 | Низкая | Принятая модель | **`.agent/modes/profile.json` и `policy.json` из репозитория — доверенная конфигурация.** Они могут задавать команды и `approvalPolicy`; при открытии недоверенного репозитория их нужно проверять. Кумулятивные deny, fail-closed фазы, routeId и skill-gate снижают риск, но не заменяют ревью конфигурации. |
| S-8 | Низкая | Принятый риск | **Экспериментальный vault секретов.** AES-256-GCM + scrypt, парольная фраза от 8 символов; на Windows `chmod 0600` не является ACL-защитой, OS-keychain не используется, криптография не аудирована. В 0.17.0 vault помечен `experimental: true` (fallback, не входит в гарантии; ADR 0001). Секреты редактируются в выводе команд и проверяются в evidence/note/approvals/write_file при длине ≥ 4 символов. |

## Проверено без находок

- В отслеживаемых файлах нет секретов/ключей; `node_modules` не коммитится; root без runtime-зависимостей.
- `npm audit --omit=dev` для `integrations/bb-plugin`: 0 уязвимостей (prod: 2 зависимости).
- Gateway записи: канонический путь, отказ от symlink, `O_NOFOLLOW`, проверка inode до/после записи, атомарная запись.
- `read_file`/`search_files`: containment внутри корня, `realpath`, `O_NOFOLLOW`, проверка inode, лимиты размера.
- `exec_command`: только именованные команды профиля на хосте, Build + `routeId` + `local-exec` + policy allow + approval, минимальное окружение, редактирование секретов, ограничение вывода и kill дерева процессов по таймауту. Docker-песочница удалена в 0.17.0.
- Скиллы: 114 встроенных с манифестами SHA-256 (целостность), импорт bundle — строгий повторный скан, high-risk/архивы отклоняются; загрузки с GitHub по требованию нет.
- Проверка утечек секретов в evidence/note/approvals/transition reason/inputs/причине отмены/файлах читает vault/keychain; отсутствие настроенного vault допустимо, но ошибки keychain, повреждённый vault или отсутствие парольной фразы при существующем vault не отключают проверку молча.

## Проверки

- `npm run check`, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run release:check` — переданы перед ревью 2026-12-24; числовые счётчики намеренно не фиксируются (см. CI).

Актуализация 2026-12-24: S-3 реализовано (`permissions: contents: read` и пиннинг `actions/*` к commit SHA, проверяется `release:check`). Детали — [ci-cd-audit-2026-12-24.md](ci-cd-audit-2026-12-24.md).
- `node src/cli.mjs skills verify`: 114 checked, 0 issues.
- `git diff --check`: чисто.

Актуализация 0.17.2: S-6 реализовано — bootstrap забирает закреплённый commit SHA (`RUNTIME_COMMIT`) через fetch/checkout во всех адаптерах; тег остаётся релизной меткой и проверяется `release:guard`.

## Предварительные находки guidance-ревью MS-24 (2026-12-25)

Полный аудит по skill `security-audit` не запускался (требует отдельного подтверждения владельца до запуска агентов). Предварительные находки guidance-разбора закрыты в рабочем дереве:

| ID | Серьёзность | Статус | Описание и исправление |
|---|---|---|---|
| S-9 | Высокая | Исправлено | **Self-update и установщик OpenCode брали плагин из изменяемой ветки `main`.** Теперь `PLUGIN_UPDATE_REF` закреплён на релизном теге (`RUNTIME_TAG`), скачанные файлы проверяются по `integrations/opencode-plugin/checksums.json` (SHA-256), структура и синтаксис проверяются дочерним `node --check` во временном файле без исполнения кода в процессе установщика/helper, а `MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF` без `MODESMITH_TRUST_UPDATE_OVERRIDE=1` отклоняются (только https или loopback http). `release:check` проверяет пины, checksums и https-умолчания. |
| S-10 | Средняя | Исправлено | **Runtime updater BB тянул `origin/main`, selftest наследовал полный `process.env`.** `updateRuntimeGit` использует закреплённые `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT`, сверяет `HEAD` с ожидаемым commit до selftest и откатывается при несовпадении; selftest в `src/selftest.mjs` и `runtime.mjs` получает минимальное окружение по allowlist без `MODESMITH_APPROVAL_SECRET`, `MODESMITH_VAULT_PASSPHRASE` и токенов. |

Модель угроз — `THREAT-MODEL.md`. Остаточные риски: тот же OS-пользователь с неограниченным shell, экспериментальный vault без OS-keychain, доверие к project-local profile/policy, изоляция исполнения на стороне ADE.

## Полный аудит по skill security-audit (2026-12-25, MS-24)

Запущен по подтверждению владельца; инструменты skill `security-audit` (копия в `~/security-audit-skill/modesmith/run-1/skill`), отчёты вне репозитория — `~/security-audit-skill/modesmith/run-1/` (`report/report.md`, `FINAL-REPORT.md`).

- **Объём:** 52 unit-пакета, 486 файлов, модель `opencode-go/deepseek-v4.1-flash`, effort `high`. Unit review 52/52; second check всех находок: 81 → 69 confirmed, 10 refuted, 2 unclear; cross-unit pass round 1: 21 новая находка → 19 confirmed, 2 refuted; итого 88 confirmed: high 16, medium 37, low 36. Состояние отчёта — `INCOMPLETE` из-за непройденных проходов ниже.
- **Исправлено в 1.0.0:** все 16 high и ключевые medium (подробности — `CHANGELOG.md`, раздел «Безопасность»): доверенное хранилище approvals/запросов `~/.modesmith/grants` и одноразовое расходование грантов; git-tracked `phase.json` игнорируется; symlink/TOCTOU-защита clients/tasks/route-log/registry/universal-plugin/BB; экранирование аргументов approvals; минимальное окружение и абсолютный путь `bb`; политика/лимит file-evidence; project-layer `skillsDir`; лимиты skill-сканера и metadata bundle; XSS/XXE/path traversal/symlink-патчи вендорных скиллов и обновлённые `record.json`. Регрессионные тесты — `tests/security.test.mjs` (13 тестов) и существующие наборы (175 тестов).
- **Entry-point pass (догнан 2026-12-25):** 4 inventory-агента + 8 group-агентов; 11 находок → 10 confirmed, 1 refuted. Исправлены: symlink-запись Markdown/Docx (`convert-*-to-md`, `md-to-docx`), symlink-запись thumbnail, `syncOpencodeSkills --all` берёт только доверенный встроенный каталог (не project-controlled `catalog/skills`), `setPhase`/`getPhase` отклоняют symlink-компоненты, OpenCode-плагин игнорирует `configPath` из plugin options и ограничивает размер конфига, лимиты размера route-log (64 МиБ) и числа task-файлов (1000). Тесты — `tests/security.test.mjs`. Отчёт прохода — `~/security-audit-skill/modesmith/run-1/entry-merge/`.
- **Variant search (догнан 2026-12-25):** 10 агентов, 14 кандидатов; проверка шла уже по исправленному дереву (4 confirmed, 10 refuted как уже закрытые), все 14 закрыты: committed `phase.local.json` не принимается как Build (фаза оператора — `~/.modesmith/phase/<hash>.json`), symlink-защита `tasks/backups` и backup gateway, `diagnoseClient`/`initLocalProfile`/`withLocalProjectProfile`/`readProjectMarker`/`preferences`/`policy` не читают project-файлы через symlink, `importSkillsBundle` пишет без symlink-компонентов, `rollbackLastWrite` проверяет пути до `mkdir`, `viewer.html renderBenchmark` экранирует поля, инструкции скиллов не пишут в фиксированные `/tmp`-пути. Отчёт — `~/security-audit-skill/modesmith/run-1/variants-merge/`.
- **Dependency check (2026-12-25, по разрешению владельца):** `scan-deps.cjs --advisories --yes` отправил 19 публичных пакетов из 6 lockfile в OSV — **0 advisories**; reachability/parsers не требуются (нет advisories; `advise.cjs`: parser dependencies: none found). Результат — `~/security-audit-skill/modesmith/run-1/deps/deps.json`.
- **Не запускалось (пробелы, зафиксированы в `FINAL-REPORT.md`):** history lens (история без security-fix), lifecycle pass (advise не выбрал), cross-unit round 2 (6 unresolved, нужны внешние источники). Часть low/medium находок в вендорных скиллах (непинованные зависимости, размеры распаковки в отдельных скриптах, ElementTree/PIL-лимиты) оставлена как принятый риск: ядро ModeSmith скрипты скиллов не исполняет, они вызываются агентом/пользователем; перечень — в `FINAL-REPORT.md`.
- **Остаточные риски:** тот же принцип: `route_task` выбирает маршрут по proposal агента (гранты и approvals остаются барьером для записи/команд); hash-chain route-log без ключа в репозитории (детектор повреждений, не аутентификация); BB RPC полагается на границу доверия хоста BB в части, кто вызывает RPC (ограничение каталогов и safe-read добавлены).
