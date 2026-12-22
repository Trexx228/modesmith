# Release review и анализ пробелов (2026-12-23)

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
  BB-плагин, OpenCode-плагин и `install.mjs` по умолчанию клонируют тег `bb-plugin/v0.1.0`
  (`MODESMITH_REPO_REF` — override для dev/тестов). Тег ещё не создан: это отдельный release
  gate. До создания тега чистый bootstrap ожидаемо завершается fail-closed ошибкой.

- **R-04 состояние задач — закрыто.**
  `withFileLock` общий для route-log и задач; `withTaskLock` сериализует `handleRoute`
  (существующий taskId), `advanceTask`, `transitionTask`, `approveTask`, `requestApproval`,
  `writeFileViaGateway` и запись истории `exec_command`. Тест с 4 параллельными CLI `approve`.

- **R-05 валидация approvals — закрыто.**
  action (`[A-Za-z0-9][A-Za-z0-9._:-]{0,63}`), scope (≤512 без переводов строк), note (≤2000),
  лимит pending, дедупликация, запрет повторного использования запроса.

- **R-06 запись через шлюз — закрыто практически.**
  Контент пишется во временный файл в каноническом родителе через
  `O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW`, проверяется `realpath` + inode (`fstat`/`stat`),
  затем `rename` (Windows fallback: удалить цель и переименовать), после записи проверяются
  `realpath` и inode цели. Остаётся теоретическая гонка переименования родителя (в Node нет
  `openat`); для локального доверенного окружения приемлемо.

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

## 2. Проверки этого прохода

| Команда | Результат |
|---|---|
| `npm run check` | exit `0`: тесты `71/71`, eval `101/101` (105 проверок) |
| `npm run test:live` | GitHub `ok`, container `ok`, timeout cleanup `ok` (Docker 29.8.1) |
| `docker image inspect node:20-bookworm-slim` | образ присутствует |
| `bb plugin build` | успешно |
| Живой MCP-каталог | `request_approval` появился, `approve_task` исчез |
| Локальные плагины | BB git-installed обновлён до `56bb374`; OpenCode-плагин и скилл переустановлены из runtime |

## 3. Что ещё остаётся (осознанно не в этом fix-проходе)

- **R-10 OpenCode GUI API:** экспериментальный; проверено на Desktop 2.3.0. Нужна матрица
  версий/регрессия при обновлении OpenCode.
- **R-11 UI-карточки approvals:** подтверждение сейчас через CLI `modesmith approve ...`;
  интеграция pending-запросов в BB/OpenCode UI (кнопка/диалог) не реализована.
- **R-16 авто-bootstrap профиля проекта:** новый проект без `.agent/modes/profile.json`
  возвращает `PROJECT_REQUIRED`; `init-profile`/`doctor` есть, автоматического создания нет.
- **R-17 слоистые пользовательские предпочтения и setup plan/apply/rollback:** не реализованы;
  policy-слои есть, пользовательские настройки (язык, каталог скиллов, автоустановка) — нет.
- **Route-log retention/архивация:** `task prune` чистит задачи, журнал остаётся append-only.
- **Остаточные ограничения:** TOCTOU rename родителя (R-06), отсутствие SSE/Streamable HTTP и
  локальный loopback без токена (R-08), секреты вне vault/короче 4 символов (R-09).
- **Релизный gate:** тег `bb-plugin/v0.1.0`, topic `bb-plugin`, marketplace-листинг и повторный
  live smoke после тега — не выполнялись (публикация запрещена до отдельного решения).

## 4. Итог

Все критические и основные P1-находки предыдущего ревью закрыты кодом и тестами;
R-06/R-08/R-09 имеют описанные остаточные ограничения, R-10/R-11/R-16/R-17 остаются
продуктовыми хвостами (не блокируют локальный alpha при явном списке ограничений).
Перед публикацией нужно создать релизный тег (bootstrap по нему закреплён) и повторить
live smoke/живой OpenCode smoke.
