# Release review и анализ пробелов (2026-12-23)

Срез перед первым публичным релизом: коммиты `475b22d` + локальный refactor-проход.
Цель — техническое ревью, безопасный рефакторинг и честная карта того, чего ещё не хватает.
Документ не является одобрением Advisor: Advisor в этом треде недоступен.

## 1. Что проверено и отрефакторено в этом проходе

### Исправлено кодом

1. **MCP: ограниченное чтение файлов** (`src/mcp.mjs`)
   - `read_file` больше не читает файл целиком в память перед обрезкой: читает не больше
     `maxBytes` (до 1 МиБ), `truncated` считается по `stat.size`.
   - Тест: `MCP hardening: read_file caps bytes and honors context policy env`.

2. **MCP: единый источник env для policy** (`src/mcp.mjs`)
   - `requireBuildPhase`, `read_file`, `list_dir`, `search_files`, `write_file`,
     `exec_command` используют `ctx.runtimeEnv`, а не глобальный `process.env`.
   - Тест: пользовательская policy через `env.MODESMITH_POLICY_USER` запрещает чтение.

3. **MCP: изоляция задач по проекту** (`src/mcp.mjs`)
   - `get_task`, `list_tasks`, `advance_task`, `approve_task`, `transition_task` теперь
     проверяют `task.project === ctx.projectId` (для привязанного контекста).
   - Раньше при общем `tasksDir` контекст проекта B мог читать/одобрять/двигать задачу A.
   - Тест: `MCP hardening: a bound project cannot read or mutate another project task`.

4. **MCP HTTP: корректный 413 для слишком большого тела** (`src/mcp.mjs`)
   - `/mcp` и `/skills/import` читают тело через общий `readLimitedBody`; превышение лимита
     возвращает JSON с HTTP 413 вместо обрыва сокета без ответа.
   - Тест: `HTTP MCP: health и POST /mcp работают; сервер закрывается`.

5. **Skill Hub: защита от path traversal и битых записей** (`src/skills.mjs`)
   - `verifySkillDirectory` проверяет каждую запись manifest (`path` без `..`, абсолютных
     путей и `\`; корректные `bytes`/`sha256`), не читает файлы вне каталога скилла и
     сообщает `BAD_MANIFEST_ENTRY`/`DUPLICATE_MANIFEST_ENTRY`.
   - `exportSkillsBundle` пропускает повреждённые `record.json` (`CORRUPT_RECORD`) и
     не-объектные записи (`BAD_RECORD`), не падая на всём store.
   - `readSkillStore` игнорирует массивы/`null` и нормализует `id`.
   - Тест: `skills hardening: malicious manifest paths and corrupt records are rejected safely`.

6. **Устойчивость поиска скиллов** (`src/skills.mjs`, сделано в предыдущем коммите)
   - `searchLocalSkills` не падает на записи без `name`.

7. **Контекстные скиллы** (`src/tasks.mjs`)
   - `plan_task`/`route_task` добавляют в `decision.skills` локальные скиллы пользователя
     с `contextMatch: true`, если лексически совпадают действие/объект/область/режим.
   - Тест: `skills: MCP plan selects bundled and user-context skills by task context`.

8. **Установка плагинов без чекаута** (`integrations/bb-plugin/server.ts`,
   `integrations/opencode-plugin/gui-experimental.cjs`, `install.mjs`)
   - Оба плагина и OpenCode-установщик умеют сами клонировать runtime в
     `~/.modesmith/runtime`; BB-плагин ставится из git, OpenCode-установщик работает одним
     скачанным файлом.
   - Тесты: installer без чекаута, bootstrap runtime плагина, плюс живые проверки BB/OpenCode.

### Проверки

| Команда | Результат |
|---|---|
| `npm run check` | exit `0`, тесты `65/65`, eval `100/100` проверок |
| `node --test tests/router.test.mjs` | все тесты зелёные |
| `bb plugin build` / `bb plugin reload modesmith` | собирается и работает |
| `bb plugin publish --check` | `Ready to publish`, но нет тега/topic (см. release gate) |
| Живой BB install из GitHub | `modesmith@0.1.0 running`, runtime склонирован, MCP configured |
| Живой OpenCode Desktop 2.3.0 | пилюля `ON/OFF` меняет `opencode.json`, скилл виден в `skill.list` |
| `npm run test:live` | не перезапускался в этом проходе; требует Docker daemon и сети |

## 2. Ревью: находки и риски

### P0 — блокеры для релиза с заявленными гарантиями

#### R-01. `approve_task` в MCP позволяет агенту самому выдавать себе approval
- **Где:** `src/mcp.mjs` (`approve_task` доступен как MCP-инструмент), `src/tasks.mjs`
  (`approveTask` пишет `action/scope` в `task.approvals` без проверки внешнего подтверждения).
- **Суть:** агент в Build может сам вызвать `approve_task({action:"write", scope:"*"})`,
  затем `write_file` или `transition_task` с `--grant`. Владелец/пользователь в цикле
  подтверждения не участвует; проверяется только наличие записи в той же задаче.
- **Влияние:** заявления «owner gate», «approval обязателен», «grant нельзя подделать»
  неверны для MCP-клиента, который не ограничивает агента отдельным UI-подтверждением.
- **Что нужно:** развести `request_approval` (создаёт pending) и `resolve_approval`
  (вызывает только пользователь/ADE после UI-подтверждения); либо принимать
  подписанный/одноразовый approval-token от BB/OpenCode-адаптера и сверять ожидающую
  интеракцию. До этого в README/доках называть approvals аудитом намерения, а не
  криптографической/пользовательской гарантией.
- **Статус:** открыто, требует решения по дизайну.

#### R-02. Таймаут sandbox не гарантирует остановку контейнера/дочерних процессов
- **Где:** `src/sandbox.mjs` (`runSandboxedCommand`).
- **Суть:** по таймауту вызывается `child.kill()` только для прямого процесса (CLI docker или
  powershell). На Windows `TerminateProcess` не убивает дерево grandchildren; принудительно
  убитый `docker run` может оставить контейнер работать. `--rm` срабатывает только при
  штатном завершении контейнера. Лимит вывода считается в символах, не в байтах.
- **Влияние:** зависшая команда/контейнер продолжает занимать ресурсы и может дописывать
  файлы после того, как агент получил `timedOut: true`.
- **Что нужно:** имя контейнера + `docker rm -f` в cleanup; kill дерева процессов
  (`taskkill /T /F` на Windows, process group на POSIX); тест с таймаутом и проверкой, что
  процесс/контейнер реально завершён.
- **Статус:** открыто.

#### R-03. Bootstrap runtime плагинов тянет `main` без pin/проверки целостности
- **Где:** `integrations/bb-plugin/server.ts`, `integrations/opencode-plugin/gui-experimental.cjs`,
  `integrations/opencode-plugin/install.mjs`.
- **Суть:** при отсутствии чекаута выполняется `git clone --branch main` публичного
  репозитория. Нет фиксации версии/тега и проверки sha256/подписи; плагин исполняется в
  main-процессе Electron/BB с полными правами.
- **Влияние:** любой будущий push в `main` (или компромисс репозитория) автоматически
  становится кодом у пользователей при следующей установке/чистом runtime.
- **Что нужно:** после релиза закрепить тег/commit в `MODESMITH_REPO_REF` по умолчанию,
  проверять manifest/версию runtime перед запуском, предусмотреть offline install.
- **Статус:** открыто (осознанный компромисс ради «одной команды»).

### P1 — существенные проблемы надёжности/безопасности

#### R-04. Нет блокировки файлов задач при параллельных вызовах
- **Где:** `src/tasks.mjs` (`saveTaskFile`/`loadTask`), `src/gateway.mjs`.
- **Суть:** lock есть только у `route-log.jsonl`; JSON задач пишутся напрямую. Два
  параллельных `route_task`/`advance_task`/`approve_task` могут перезаписать изменения друг
  друга и разойтись с audit-логом.
- **Что нужно:** per-task lock/атомарный read-modify-write (tmp+rename уже есть, нужен lock),
  тест параллельных advance/approve.

#### R-05. `approve_task` не валидирует `action`/`scope` и размеры полей
- **Где:** `src/tasks.mjs` (`approveTask`), `src/mcp.mjs`.
- **Суть:** принимается любая непустая строка, без ограничения длины и без привязки к
  известным действиям/областям; агент может раздувать `task.approvals`/историю.
- **Что нужно:** whitelist действий или строгая схема, лимиты длины/количества записей,
  нормализация scope.

#### R-06. `gateway_write`/path race и symlink-защита не атомарны
- **Где:** `src/gateway.mjs` (`writeFileViaGateway`).
- **Суть:** между `lstat`/`realpath` и `writeFileSync` есть окно TOCTOU; при конкурентной
  замене родителя на symlink можно выйти за root. Для локального доверенного окружения риск
  низкий, для многопользовательского/CI — значимый.
- **Что нужно:** открывать файл с `O_NOFOLLOW`/проверкой inode или писать в temp+rename с
  повторной проверкой; тест symlink-swap.

#### R-07. Накопление резервных копий `opencode.json.bak.*`
- **Где:** `src/ops.mjs` (`connectOpencode`).
- **Суть:** каждый connect создаёт новый `.bak.<timestamp>` без retention (в этом окружении
  уже десятки файлов). Со временем каталог конфигурации засоряется.
- **Что нужно:** retention последних N (например, 10) с явным флагом/документацией; не
  удалять пользовательские файлы с другим шаблоном имени.

#### R-08. MCP HTTP: минимальный JSON-RPC и отсутствие проверки Origin/Content-Type
- **Где:** `src/mcp.mjs` (`createHttpServer`).
- **Суть:** только `POST /mcp` (без SSE/resumable), `/health` и skills routes; нет
  SSE/Streamable HTTP, нет проверки `Origin` для браузерных клиентов, токен сравнивается
  обычным `===`. На loopback без токена `/skills/import` доступен любому локальному процессу.
- **Что нужно:** явно документировать локальную модель угроз; для non-loopback — обязательный
  токен уже есть; добавить `timingSafeEqual`, проверку размера/схемы, опционально Origin.

#### R-09. Артефакты секретов в evidence/задачах
- **Где:** `src/evidence.mjs`, `src/tasks.mjs`, `src/gateway.mjs`.
- **Суть:** вывод `exec_command` редактируется, но secret values не проверяются в
  произвольных evidence (строки/файлы/URL), в `note` и в `outputPreview` при ошибках вне
  runner. Секрет может попасть в task JSON и route-log.
- **Что нужно:** централизованный redaction при записи evidence/notes (по известным именам
  vault или хотя бы по entropy-эвристикам), тест.

### P2 — качество, совместимость, документация

- **R-10. OpenCode GUI API экспериментальный.** Плагин написан под OpenCode Desktop 2.3.0
  (`Plugin.define`/`ComposerPill`, CJS bundle) и на npm-пакете `@opencode/plugin@2.6.7`
  уже другой авторский API (`gui-experimental` Psychoscript). Нужна матрица версий и
  smoke-тест перед обновлением OpenCode.
- **R-11. BB-плагин зависит от `git`/сети при первом bootstrap**, ошибки bootstrap видны
  только в статусе/логе; нет `bb modesmith bootstrap`/повторной попытки вручную.
- **R-12. `route-log.jsonl` перечитывается целиком на каждую запись** (`appendRouteLog`) и
  `verifyRouteLog`; на длинной истории это O(n) на событие. Пока приемлемо, но нужен
  стриминг/инкрементальный hash-head.
- **R-13. `list_tasks`/`get_audit_status` и route-log не имеют retention/архивации**:
  завершённые задачи и журнал растут бесконечно; нужна политика хранения.
- **R-14. README/roadmap частично устарели**: в разделе «Целевая архитектура» и
  «Текущие ограничения» остались утверждения «нет установщика/плагинов» и «Skill Hub не
  тестировался на GitHub», хотя плагины уже работают, а live smoke проходил ранее.
- **R-15. Eval не покрывает режим `security-fix`**: 14 режимов, 13 режимов в `eval/cases.json`
  (100 сценариев, часть шаблонные). Нужны реальные фразы и кейсы для security-fix.
- **R-16. `doctor` проверяет только пути областей**, не проверяет команды профиля,
  доступность policy-файлов, trust/bootstrap runtime и свежесть heartbeat.
- **R-17. Нет авто-bootstrap профиля проекта**: новый проект без `.agent/modes/profile.json`
  возвращает `PROJECT_REQUIRED`; `init-profile` есть только как ручная CLI-команда.
- **R-18. Нет слоистого конфига предпочтений и setup-режима**: policy слоистая есть, но
  язык/каталог skills/автоустановка/URL MCP не имеют user/server слоёв и `status --sources`.
- **R-19. Плагины не покрыты автоматическим e2e в CI**: unit-тесты/локальные CDP-проверки
  есть, но CI не поднимает BB/OpenCode Desktop.

## 3. Чего не хватает в приложении (gap analysis)

### Установка и распространение
- **Есть:** git-установка BB, standalone OpenCode installer, bootstrap runtime в
  `~/.modesmith/runtime`, скилл `modesmith-router` в OpenCode, `.bb/plugins.json`,
  marketplace-манифест.
- **Нет:** публикация в BB marketplace (нужны topic `bb-plugin` и тег `bb-plugin/v0.1.0`),
  pinned-версии runtime и проверка целостности, `modesmith` launcher в PATH, реестр
  установок/версий и откат, единый uninstall/upgrade, offline-установка.

### Доверие и подтверждения
- **Есть:** журнал approvals, одноразовые grant, hash-chain audit, owner gate в policy.
- **Нет:** реального user-approval канала для MCP (`approve_task` сейчас может вызвать сам
  агент), UI-карточек подтверждения в BB/OpenCode, подписи/срока жизни grant, запрета
  самоподтверждения, проверки actor в audit.

### Безопасность исполнения
- **Есть:** policy-слои, path containment, symlink-guard, контейнерные аргументы, redaction
  вывода, host-режим только по явному `allowUnsandboxed`.
- **Нет:** гарантированного kill дерева процессов/контейнера по таймауту, лимитов CPU/RAM/IO,
  live-проверки docker/podman в CI, TOCTOU-безопасной записи, OS-keychain для vault,
  проверки секретов в evidence, контроля сети/деплоя/публикации и нативных инструментов ADE.

### Состояние и надёжность
- **Есть:** routeId, task JSON, атомарная запись tmp+rename, hash-chain route-log, lock
  route-log, тесты конкурентного логирования.
- **Нет:** lock на задачи, миграции версий состояния, retention/архивация, восстановление
  после аварийного завершения, дедупликация повторных вызовов.

### Конфигурация и UX
- **Есть:** локальные профили `.agent/modes/profile.json`, `init-profile`, policy-слои,
  `status`/`capabilities`/`phase`, composer-тумблеры BB/OpenCode.
- **Нет:** setup plan/apply с dry-run/rollback, авто-bootstrap профиля, слоистые
  пользовательские предпочтения, `locate` и объяснение источника каждого параметра,
  понятные пользовательские ошибки без JSON-кодов, карточки approvals, retention.

### Скиллы и методы
- **Есть:** Skill Hub (GitHub fetch с pinned SHA, quarantine, статический скан, лицензии,
  target-fit baseline), контекстный подбор локальных скиллов, 17 доменов/59 методов/98
  источников, ревизии и `methods due`.
- **Нет:** семантической проверки target-fit, подписей/разрешённых издателей/зеркал,
  workflow одобрения `needs_approval`, автоматического планировщика ревизий, покрытия
  `security-fix` в eval, пополнения eval реальными фразами, live-Skill-Hub в CI.

### Продуктовые режимы и шлюз
- **Есть:** 14 режимов, 6 quality-паков, KB-переходы, evidence-типы, `write_file` и
  именованные команды через шлюз.
- **Нет:** композиций (`webapp-fullcycle`, `content-from-books`, `security-audit-and-fix`),
  режимов `refactor`/`dependency-upgrade`, контроля сети/деплоя/публикации/прод-данных,
  проксирования нативных инструментов ADE через шлюз, автоматического pre-router.

## 4. Рекомендация перед релизом

**Не публиковать релиз как «безопасный/с гарантией approvals» до закрытия P0.**

Минимальный план:
1. Закрыть R-01 (approval нельзя самому себе выписать через MCP) — дизайн
   `request/resolve approval` + интеграция с BB/OpenCode UI; до этого честно указать
   ограничение в README/доках и не называть approvals гарантией.
2. Закрыть R-02 (kill дерева процессов/контейнера по таймауту и тест).
3. Закрепить runtime-версию/тег и проверку целостности (R-03).
4. Закрыть lock задач (R-04) и валидацию approvals (R-05).
5. Синхронизировать README/roadmap и добавить security-fix в eval (R-14, R-15).
6. После этого — тег `bb-plugin/v0.1.0`, topic `bb-plugin`, публикация marketplace
   (отдельный release gate).

Если нужен ранний alpha-релиз для ограниченного круга, его можно выпускать только с явным
разделом «Известные ограничения» (R-01..R-03) и без маркетинговых обещаний гарантий
approvals/песочницы.
