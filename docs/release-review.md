# Release review и анализ пробелов (2026-12-23)

> **Historical document (2026-12-23).** Снимок release review и анализа пробелов до публичного релиза; не является актуальным описанием. Текущее состояние — `README*.md`, `CHANGELOG.md`, `docs/backlog.md`; часть направлений уже реализована (MS-01…MS-15).

Срез перед публичным релизом: `475b22d` → `84d227a` → `56bb374` → fix-проход «закрывай хвосты»
(коммит этого прохода указан в отчете сессии). Документ не является одобрением Advisor:
Advisor в этом треде недоступен (инструмент отключён).

## 1. Закрытые находки

### P0/P1 — код и проверки

- **R-01 approvals / self-approval — закрыто на MCP-поверхности.**
  MCP-инструмент `approve_task` удалён. Агент вызывает `request_approval`, который создаёт
  только pending-запрос (`task.approvalRequests`, дедупликация, лимит 20). Grant пишет
  пользовательская CLI-команда `modesmith approve --task <id> --request <req-id> --action ...
  --scope ...`; проверяются совпадение action/scope, одноразовость запроса, длины полей.
  Тесты: MCP JSON-RPC (в списке инструментов нет `approve_task`), `MCP exec_command...`,
  `approvals: request_approval...`. Живой MCP-каталог подтвердил замену инструмента.
  Остаточный риск: агент с доступом к нативному shell/CLI может сам запустить `approve`;
  в strict-режиме shell отключён. UI-карточек подтверждения BB/OpenCode пока нет.

- **R-02 sandbox timeout — закрыто и проверено live.**
  Контейнер получает имя `modesmith-...`, по таймауту выполняется `docker/podman rm -f`,
  дерево процессов убивается (`taskkill /T /F` на Windows, process group `SIGKILL` на POSIX).
  Mock-тест `sandbox: timeout removes named container and kills process tree`; живой прогон
  `runSandboxedCommand({command:'sleep 10', timeoutMs:1500})` на Docker 29.8.1: `timedOut:true`,
  `docker ps -a --filter name=modesmith-` пуст. Сценарий добавлен в `tests/live-smoke.mjs`.

- **R-03 bootstrap runtime — закреплён.**
  BB-плагин, OpenCode-плагин и `install.mjs` по умолчанию клонируют тег `bb-plugin/v0.1.3`
  (`MODESMITH_REPO_REF` — override для dev/тестов). Тег опубликован и проверен чистым
  временным клоном (`66223c8`, `validate` ok).

- **R-04 состояние задач — закрыто.**
  `withFileLock` общий для route-log и задач; `withTaskLock` сериализует `handleRoute`
  (существующий taskId), `advanceTask`, `transitionTask`, `approveTask`, `requestApproval`,
  `writeFileViaGateway` и запись истории `exec_command`. Тест с 4 параллельными CLI `approve`.

- **R-05 валидация approvals — закрыто.**
  action (`[A-Za-z0-9][A-Za-z0-9._:-]{0,63}`), scope (≤512 без переводов строк), note (≤2000),
  лимит pending, дедупликация, запрет повторного использования запроса.

- **R-06 запись через шлюз — закрыто для содержимого.**
  Цель открывается через `O_RDWR|O_CREAT|O_NOFOLLOW` без `O_TRUNC`; проверяются `realpath`,
  `fstat`/`stat` inode и родитель, затем `ftruncate` + write + `fsync` в проверенный fd.
  Смена родителя/симлинка после проверки не перенаправляет контент. Остаточный минимум:
  возможное создание пустого файла вне корня при гонке до проверки (без записи данных).

- **R-07 бэкапы `opencode.json.bak.*` — закрыто.**
  Уникальные имена, retention последних 10; тест `backup retention`.

- **R-08 HTTP MCP — закрыто частично.**
  413 JSON на большое тело, Origin allowlist (loopback/oc/file), `timingSafeEqual` для токена,
  `readLimitedBody` для `/mcp` и `/skills/import`. Остаётся: нет SSE/Streamable HTTP,
  loopback-сервер без токена доступен локальным процессам (доверенная локальная модель).

- **R-09 секреты в evidence/записях — расширено.**
  `SECRET_IN_EVIDENCE` в `advance_task`, `SECRET_IN_APPROVAL_NOTE` в `request_approval`/`approve`,
  `SECRET_IN_CONTENT` в `write_file`; CLI `approve` также получает значения vault для проверки.
  Проверяются vault-секреты длиной ≥4 из разрешённой policy (для `advance_task`) или все vault
  в CLI/note/content. Остаточный риск: секреты вне vault/короче 4 символов не детектируются.

- **R-12 route-log — закрыто.**
  Быстрый путь `appendRouteLog`: anchor `route-log.head` v2 хранит `count/hash/size`; проверяется
  размер файла и последняя строка (tail ≤64 KiB), без чтения всего журнала. Полный проход и
  миграция остаются для старого anchor/повреждений; `verifyRouteLog` по-прежнему проверяет всю
  цепочку. Тесты аудита/параллельной записи зелёные.

- **R-13 retention задач — закрыто для задач.**
  `pruneTasks` + CLI `task prune [--older-than-days 30] [--status completed,blocked] [--apply]`
  (по умолчанию dry-run), тест dry-run/apply/corrupt. Route-log остаётся append-only аудитом
  (retention журнала не автоматизирован).

- **R-14 устаревшие README/roadmap — закрыто.**
  Разделы «Текущие ограничения» переписаны на 4 языках под фактическое состояние; добавлена
  ссылка на этот отчёт; roadmap помечен статус-заметкой.

- **R-15 doctor — закрыто.**
  `checkProjectPaths` теперь проверяет команды профиля (id/непустота/длина/отсутствие NUL),
  валидность `.agent/modes/policy.json` через `loadEffectivePolicy`, предупреждает об отсутствии
  policy/локального профиля. Тест `doctor расширен`.

- **R-18 live smoke — проверено live.**
  `npm run test:live` (2026-12-23): GitHub skill import `ok` (`requesting-code-review-522986d`,
  `security_high` отклонён), Docker 29.8.1 container `ok`, timeout cleanup `ok`.
  В CI job `live` остаётся scheduled-only (сеть/Docker), это осознанно.

- **Skill Hub hardening — закрыто.**
  `verifySkillDirectory` проверяет manifest paths/bytes/sha256 и не читает вне каталога;
  `exportSkillsBundle` пропускает `CORRUPT_RECORD`/`BAD_RECORD`; `readSkillStore` игнорирует
  не-объекты; `searchLocalSkills` устойчив к записям без `name`.

- **Контекстные скиллы — закрыто.**
  `plan_task`/`route_task` добавляют локальные скиллы пользователя с `contextMatch: true`;
  тест на security/release/data контексты и MCP route_task. Добавлен eval-кейс `security-fix`
  (101 сценарий / 105 проверок).

- **R-16 авто-bootstrap профиля проекта — закрыто.**
  При `AGENT_MODES_AUTO_PROFILE=1` (выставляется `connect opencode` и можно включить через
  `preferences.autoProfile`) `createAgentModesContext` создаёт `.agent/modes/profile.json`
  через `initLocalProfile`, если профиля нет; при ошибке/read-only остаётся `PROJECT_REQUIRED`.
  Тест `auto-profile и setup plan/apply`.

- **R-17 слоистые предпочтения и setup plan/apply — закрыто для базового сценария.**
  `src/preferences.mjs`: слои `default -> server -> user -> project -> environment -> session`,
  значения `language`, `skillsDir`, `autoProfile`, `autoInstallSkills`, `statusVerbosity`;
  CLI `preferences show` и `status` показывают значение и источник. `src/setup.mjs` +
  CLI `setup plan` / `setup apply [--apply] [--connect]`: dry-run по умолчанию, идемпотентное
  создание профиля, опциональный connect MCP с бэкапом, post-check. `autoInstallSkills`
  пока декларативный (автоустановка скиллов без запроса не включается).

- **R-10 совместимость OpenCode — закрыто частично.**
  В `integrations/opencode-plugin/README.md` добавлена матрица совместимости (2.3.0 проверено),
  установщик предупреждает при `opencode --version` не `2.3.x`; другие версии/ОС не тестировались.

- **R-11 approvals UI/CLI — закрыто для CLI и OpenCode.**
  `modesmith task pending` — pending-запросы с готовой командой approve; BB — `bb modesmith pending`
  и `bb modesmith approve ...`; OpenCode Desktop — пилюля показывает `ModeSmith ON/OFF · N`,
  в меню строки «Подтвердить: action scope», IPC `pending(directory)`/`approve(...)`.
  Live CDP-проверка: pending-задача → `ModeSmith ON · 1` → клик по строке меню → grant записан
  (`grantedBy: cli`, `requestId` совпал), пилюля вернулась к `ModeSmith ON`.
  В самом BB UI-карточки пока нет (используется CLI).

- **R-06 TOCTOU — закрыто для содержимого.**
  `write_file` открывает цель через `O_RDWR|O_CREAT|O_NOFOLLOW` без `O_TRUNC`, проверяет
  `realpath`, `fstat`/`stat` inode и родителя, и только затем делает `ftruncate`+write+fsync
  в проверенный fd. Подмена родителя/симлинка после проверки не перенаправляет контент
  (fd остаётся на проверенном inode). Возможное создание пустого файла вне корня при гонке
  до проверки не приводит к записи данных.

- **R-08/R-09 — закрыто практически.**
  `GET /mcp` отвечает `405 Allow: POST` (SSE не поддерживается явно), body/Origin/timing-safe
  уже закрыты; `MODESMITH_SECRET_SCAN_MIN` настраивает минимальную длину сканируемых
  vault-секретов (по умолчанию 4). Остаётся: loopback без токена — доверенная локальная
  модель; секреты вне vault неоткуда знать; SSE/Streamable HTTP не реализован.

- **Route-log retention — закрыто базово.**
  `audit archive [--apply]` проверяет hash-chain и переносит журнал в
  `tasks/archive/route-log-*.jsonl` + `.head.json`, новый активный журнал начинается с GENESIS.
  Автоматическая политика retention по расписанию не включена (аудит не удаляется молча).

## 2. Проверки этого прохода

| Команда | Результат |
|---|---|
| `npm run check` | exit `0`: тесты `82/82`, eval `101/101` (105 проверок), `check:cjs` |
| `npm run typecheck` | exit `0` (BB-плагин, TypeScript 5.9.3, `tsc --noEmit`) |
| `npm run release:check` | `ok: true`: root zero-deps, workflow sync, runtime pin, BB manifest; опционально `bb-plugin-build` + `bb-plugin-publish-check` |
| `npm run test:live` | GitHub `ok`, container `ok`, timeout cleanup `ok` (Docker 29.8.1) |
| `docker image inspect node:20-bookworm-slim` | образ присутствует |
| `bb plugin build` | успешно |
| Живой MCP-каталог | `request_approval` появился, `approve_task` исчез |
| Локальные плагины | BB git-installed обновлён до `d977ffe` (версия `0.1.3`); runtime и OpenCode-плагин/скилл/нативные скиллы обновлены из runtime |
| Live BB RPC | `modesmith_pending` вернул 1 запрос, `modesmith_approve` подтвердил grant (approvals=1, request resolved) |
| Live BB multi-root | `modesmith_pending(null)` через `bb.sdk.projects.sidebarBootstrap` нашёл 6 проектов/workspace с `.agent/modes` (marxism-academy, horizon, artel, devops-academy, causal-crisis-analysis, Personal); явные `directories: [alpha, beta]` вернули 2 запроса из 2 путей, approve одного оставил 1 pending |
| Native skills sync | `skills sync opencode --root .` скопировал `public-repo-workflow` и `technical-documentation` в `~/.config/opencode/skills/modesmith/<id>/SKILL.md`; повторный dry-run — `unchanged: 2`; OpenCode-сессия получила оба скилла в нативном списке, `skill technical-documentation` загружен |
| Skills gate (unit) | `route_task` сохраняет `requiredSkills`; `write_file`/`exec_command` без загрузки → `SKILL_NOT_LOADED` (файл не создан); неверный `routeId` → `ROUTE_INVALID`; после `get_skill({id, routeId})` загрузка фиксируется (`skill_loaded`) и запись проходит |
| Релизный тег и topic | `bb-plugin/v0.1.0` → `ffeee0f`; `bb-plugin/v0.1.1` → `66223c8`; `bb-plugin/v0.1.2` → `37df652`; `bb-plugin/v0.1.3` → `d977ffe`; topic `bb-plugin` в `Trexx228/modesmith` |
| `bb plugin publish --check` | для `0.1.3`: `ok: true`, `tagPushed: true`, `hasTopic: true`, только info (`replaces-listing`, `last-crawl` 0.1.0) |
| Bootstrap по тегу | `install.mjs` без `MODESMITH_REPO_REF` склонировал `bb-plugin/v0.1.3` (`d977ffe`), `validate` ok, плагин/скилл установлены, `native skills: 2 synced` |
| CI `d977ffe` | `success`: matrix Node 22/24/26 × Ubuntu/Windows + job `plugin` (typecheck + release-check); `live` skipped (schedule-only) |
| Marketplace index | `report.json` (`generatedAt 2026-12-22T20:48:48Z`): `status: listed`, `id: modesmith`, `version: 0.1.0`; `0.1.1`/`0.1.2`/`0.1.3` ожидают переиндексации |

## 3. Что ещё остаётся

- **R-10 OpenCode GUI API:** экспериментальный; проверено на Desktop 2.3.0; есть матрица
  совместимости и предупреждение установщика. Другие версии/ОС не тестировались — нужна
  регрессия при обновлении OpenCode.
- **UI approvals:** OpenCode — из меню пилюли (live CDP), BB — панель «Подтверждения approvals»
  на странице ModeSmith (RPC `modesmith_pending/approve` + кнопка «Подтвердить» + CLI
  `bb modesmith pending/approve`). Ручной путь убран: BB-панель сама собирает pending по всем
  проектам/workspace/worktree с `.agent/modes` через `bb.sdk.projects.sidebarBootstrap`
  (fallback `projects.list`), группирует по проекту/пути и обновляется раз в 10 с.
- **Применение скиллов:** `skills sync opencode` / `connect opencode` / `install.mjs`
  синхронизируют проверенные bundled и локальные скиллы в нативный каталог OpenCode
  (`~/.config/opencode/skills/modesmith/<id>/SKILL.md`), `disconnect` очищает управляемый
  каталог, `mcp-status` предупреждает о рассинхроне. `docs-update` получил bundled-скилл
  `technical-documentation`; router-скиллы требуют загружать все `decision.skills` до изменений,
  а шлюз fail-closed: `write_file`/`exec_command` возвращают `SKILL_NOT_LOADED`, пока все
  скиллы маршрута не загружены через `get_skill({ id, routeId })`.
  Проверено на документации: нативные скиллы появились в OpenCode, `skill` загрузил
  `technical-documentation`, `plan_task`/`route_task`/`get_skill` отработали.
- **`autoInstallSkills`:** предпочтение читается и показывается, но автоматическая установка
  скиллов без явного запроса/approval намеренно не включена.
- **Остаточные ограничения:** SSE/Streamable HTTP (есть явный 405 на GET /mcp), loopback без
  токена (доверенная локальная модель), секреты вне vault (сканер знает только vault;
  минимальная длина настраивается `MODESMITH_SECRET_SCAN_MIN`).
- **Плагинные e2e в CI:** live smoke scheduled-only; OpenCode GUI/approval проверяются
  unit-тестами + ручным CDP-smoke, нативная синхронизация скиллов — unit-тестами + live-проверкой
  появления скиллов в OpenCode-сессии.
- **Marketplace-листинг:** теги `bb-plugin/v0.1.0`, `bb-plugin/v0.1.1`, `bb-plugin/v0.1.2`,
  `bb-plugin/v0.1.3` и topic `bb-plugin` опубликованы; `bb plugin publish --check` для `0.1.3` —
  `ok: true`, без error/warning. Листинг `0.1.0` появился в `report.json`
  (`generatedAt 2026-12-22T20:48:48Z`); `0.1.1`/`0.1.2`/`0.1.3` появятся после следующей
  переиндексации витрины (`bb plugin search modesmith` на локальном клиенте пока пуст —
  нужен refresh/перезапуск BB).

## 4. Итог

Критические и P1-находки закрыты; R-16/R-17 закрыты (`preferences`, `setup plan/apply`,
auto-profile), R-11 закрыт для CLI/OpenCode UI и BB-панели, route-log архивируется через
`audit archive`. Остаются описанные выше ограничения (другие версии OpenCode,
autoInstallSkills, SSE/loopback-токен, секреты вне vault, CI e2e, retention-политика).
Публикация BB-плагина `0.1.0`, `0.1.1`, `0.1.2` и `0.1.3` выполнена тегами `bb-plugin/v0.1.0`,
`bb-plugin/v0.1.1`, `bb-plugin/v0.1.2` и `bb-plugin/v0.1.3` и topic `bb-plugin`; листинг `0.1.0`
появился в marketplace (`report.json`, 2026-12-22T20:48:48Z), `0.1.1`/`0.1.2`/`0.1.3`
ожидают переиндексации. Bootstrap по тегу `bb-plugin/v0.1.3` проверен на чистом временном
окружении (включая `native skills: 2 synced`). Апгрейд проекта выполнен: Node `>=22`
(CI 22/24/26), dependency-free корень, очистка BB-плагина (удалено 114 пакетов),
`typecheck`/`release:check`/`check:cjs` в CI, feature-detection no-op fallback для OpenCode GUI API.
Связка скиллов замкнута: native sync + `technical-documentation` в `docs-update` + fail-closed
gate `SKILL_NOT_LOADED` для `write_file`/`exec_command` до загрузки всех `decision.skills`
через `get_skill({ id, routeId })`; проверено unit-тестами и на документации.

## 5. Релиз 0.7.0 и BB-плагин 0.1.4 (2026-12-23)

Коммит `55c01a5` (`chore: release 0.7.0 and bb-plugin 0.1.4`), тег `bb-plugin/v0.1.4` запушен в
`origin`; основная ветка и тег синхронизированы с GitHub.

| Проверка | Результат |
|---|---|
| `node src/cli.mjs validate` | `ok: true`: 39 режимов, 15 пакетов, 8 профилей, 17 доменов, 65 методов, 100 источников |
| `npm run check` | exit 0: 93 теста, 256/256 eval-сценариев (260 проверок), `unsafeAutoProceed: 0`, `overClarification: 0`, `check:cjs` |
| `npm run typecheck` | exit 0 |
| `npm run release:check` | `ok: true`: root-package, workflow-sync, runtime-pin, bb-plugin-manifest, bb-plugin-build, bb-plugin-publish-check |
| `bb plugin publish --check --json` | `ok: true`, `tagPushed: true`, `hasTopic: true`, только info-находки (`replaces-listing`, `last-crawl`: listed 0.1.3) |
| CI GitHub Actions | main и тег `bb-plugin/v0.1.4`: `success` (matrix Node 22/24/26 × Ubuntu/Windows + job `plugin`) |
| Marketplace | тег `bb-plugin/v0.1.4` опубликован; витрина подхватит листинг после переиндексации (~30 мин) |
