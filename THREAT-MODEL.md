# Модель угроз ModeSmith (1.0)

Документ описывает акторов, границы доверия и инварианты защиты для 1.0.0.
История находок и принятых рисков — `docs/security-audit.md`, решения по
секретам и транспорту — `docs/adr/0001-secrets-and-http-transport.md`.

## Акторы

- **Пользователь/владелец репозитория** — ставит плагины, подтверждает
  approvals командой `approve` в CLI/UI, держит approval-секрет и passphrase
  vault вне репозитория.
- **Агент модели (LLM)** — вызывает MCP-инструменты, формулирует `proposal`,
  пишет файлы и запускает именованные команды только через шлюз.
- **ADE (BB, OpenCode, Claude Code, Cursor, Codex)** — владеет фазой
  Plan/Build, approvals, изоляцией исполнения и сетевым доступом.
- **Недоверенный репозиторий/профиль проекта** — `.agent/modes/profile.json`,
  `policy.json`, `tasks/*.json`, `route-log.jsonl` и содержимое файлов проекта
  считаются данными, а не инструкциями.
- **Внешние источники** — GitHub-репозиторий релизов, raw-файлы, встроенные
  скиллы и внешние скиллы из snapshot; импорт bundle — недоверенный ввод.

## Границы доверия

| Граница | Что пересекает | Защита |
|---|---|---|
| Репозиторий → ядро | profile/policy, задачи, route-log | JSON Schema и валидаторы, deny-правила policy, fail-closed фаза, проверка типов/путей; profile/policy — доверенная конфигурация (риск S-7) |
| Агент → файлы | `write_file` | routeId, право `write`, Build, policy allow, approval, канонический путь, отказ symlink, `O_NOFOLLOW`, проверка inode, атомарная запись |
| Агент → хост | `exec_command` | только именованные `project.commands`, routeId, `local-exec`, явный `exec.allow` (по умолчанию пуст), approval `local-exec` только при явном `requiresApprovalFor` (owner gate и прежние `test`/`build` не блокируют разрешённые dev-команды), редактирование секретов; `exec.isolation: auto` (default) — контейнер при доступном runtime, иначе хост с предупреждением; явный `docker` — fail-closed (`CONTAINER_REQUIRED`), невалидный режим — `BAD_POLICY`; жёсткая изоляция — на стороне ADE. OpenCode `connect`/installer по умолчанию strict (deny `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`) + `AGENT_MODES_PHASE=build`/`OPENCODE=1`; серверный плагин дополнительно скрывает инструменты с эффективным `deny` из контекста модели и даёт headless `question` stub; `execute` — транспорт MCP, вложенные действия под теми же deny |
| Агент → approvals | `request_approval` | MCP создаёт только pending; grant пишет `approve` с секретом, сверяемым со scrypt-хешем; grant и pending-запросы хранятся в `~/.modesmith/grants/<hash tasksDir>/` вне репозитория (`MODESMITH_GRANTS_DIR`), подделанные поля в файле задачи не действуют; грант write/exec/transition расходуется один раз, кроме `test`-гранта: он привязан к routeId/этапу и переиспользуется только в их пределах |
| Фаза fallback | `.agent/modes/phase.json` | Файл, отслеживаемый git, игнорируется (fail-closed plan); локальная фаза хранится в `phase.local.json` |
| Файловые пути состояния и клиентов | `.agent/modes/tasks`, `route-log`, конфиги клиентов, `profile.json` | отклонение symlink-компонентов, `O_NOFOLLOW`/`O_EXCL`, эксклюзивные временные файлы с mode 0600, проверка канонического пути внутри корня |
| Дочерние процессы BB/CLI | capability probe `bb`, `approveCommand` | исполняемый `bb` ищется только как абсолютный путь в PATH (без cwd), дочернее окружение — allowlist + `BB_*` без `MODESMITH_*` секретов; аргументы approvals экранируются `shellQuote` |
| Агент → каталог/скиллы | `get_skill`, bundle import | манифесты SHA-256, сканер недоверенных файлов, отказ high-risk/архивов, офлайн-каталог без загрузки по требованию |
| Установщик/обновление → пользователь | файлы плагинов OpenCode (включая автообновление при старте Desktop GUI), runtime | закреплённый релизный тег `PLUGIN_UPDATE_REF` (равен `RUNTIME_TAG`) и commit-пин `RUNTIME_COMMIT`/`RUNTIME_UPDATE_COMMIT`, `checksums.json` (SHA-256) для всех скачиваемых файлов, проверка структуры и синтаксиса без исполнения скачанного кода, атомарная запись с откатом; автообновление отключается `MODESMITH_PLUGIN_AUTO_UPDATE=0` |
| Runtime updater BB → код | `~/.modesmith/runtime` | закреплённые `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT`, проверка `HEAD == expected commit` до запуска selftest, previous-runtime и откат при провале |
| Ядро → дочерний selftest | MCP stdio | минимальное окружение по allowlist, без `MODESMITH_APPROVAL_SECRET`, `MODESMITH_VAULT_PASSPHRASE`, токенов провайдеров |
| Переопределения update-канала | `MODESMITH_RAW_BASE`, `MODESMITH_UPDATE_REF` | без `MODESMITH_TRUST_UPDATE_OVERRIDE=1` отклоняются; с ним допускаются только https или loopback http; проверяется `release:check` |
| CI и релиз | GitHub Actions, тег, артефакты | `permissions: contents: read`, пиннинг actions к 40-hex SHA, `release:guard` (чистое дерево, push, тег == HEAD, зелёный CI) |

## Инварианты

- Фаза Plan (включая внешнюю) блокирует `route_task` и любые изменяющие
  инструменты; неизвестная внешняя фаза трактуется как `plan` (fail-closed).
- `routeId` обязателен для записи и команд; переход/отмена/уточнение его
  обнуляют или меняют.
- Скачанный из update-канала код не исполняется в процессе установщика или
  helper: проверяются структура, SHA-256 и синтаксис во временном файле
  дочерним `node --check` с минимальным окружением.
- Runtime обновляется только с закреплённого тега/commit; несовпадение
  ожидаемого commit — откат и ошибка.
- Approval-секрет и passphrase vault не наследуются дочерними selftest-
  процессами и не записываются в конфиги, задачи и документацию.

## Вне гарантий (остаточные риски)

- Тот же OS-пользователь с неограниченным shell может обойти шлюз: approvals —
  процедурный барьер, не песочница; жёсткая изоляция — на стороне ADE.
- Экспериментальный vault секретов без OS-keychain не защищает от того же
  пользователя; не входит в гарантии 1.0 (ADR 0003, MS-28).
- Компрометация GitHub-аккаунта или подмена закреплённого тега/коммита:
  защита опирается на права владельца репозитория и `release:guard`;
  `checksums.json` лежит в том же репозитории и не защищает от компрометации
  источника, но ловит повреждение/частичную загрузку.
- Project-local профиль и политика доверены репозиторию (S-7).
- Содержимое evidence и заметок не сканируется на секреты; их проверка —
  обязанность агента и моделей.
