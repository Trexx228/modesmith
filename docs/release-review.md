# Release review и анализ пробелов (2026-12-23)

Срез перед публичным релизом: коммиты `475b22d`, `84d227a` + fix-проход после ревью.
Цель — техническое ревью, рефакторинг и честная карта того, что осталось до релиза.
Документ не является одобрением Advisor: Advisor в этом треде недоступен (инструмент отключён).

## 1. Что исправлено в refactor/fix-проходах

### Безопасность approvals и состояния

1. **R-01 — self-approval через MCP закрыт на уровне API.**
   - MCP-инструмент `approve_task` удалён; агент не может сам выписать себе grant.
   - Добавлен MCP `request_approval`: создаёт только pending-запрос в `task.approvalRequests`
     (с дедупликацией и лимитом 20 pending).
   - Grant появляется только после пользовательского `approve --task <id> --request <req-id> --action ... --scope ...`
     (CLI/UI). `approveTask` валидирует action (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`),
     scope (до 512 символов), note (до 2000), проверяет совпадение с запросом и запрещает
     повторное использование запроса.
   - Тесты: `MCP JSON-RPC...`, `approvals: request_approval только создаёт pending...`,
     `MCP exec_command...`.
   - **Остаточный риск:** агент с доступом к нативному shell/CLI всё ещё может запустить
     `approve` сам; гарантия действует на MCP-поверхности и в strict-режиме, где shell отключён.
     Для полноценного UI-подтверждения нужен канал BB/OpenCode → CLI.

2. **R-04 — per-task lock.**
   - `withFileLock` вынесен в общий helper; `withTaskLock` сериализует read-modify-write задачи.
   - Под lock работают `handleRoute` (при существующем `taskId`), `advanceTask`,
     `transitionTask`, `approveTask`, `requestApproval`, `writeFileViaGateway` и запись
     истории `exec_command`.
   - Тест: `tasks: параллельные approve не теряют approvals (per-task lock)` (4 процесса CLI).

3. **R-05 — валидация approvals.**
   - Проверяются action/scope/note, лимит pending-запросов, дубликаты, повторное использование
     request и mismatch между `approve` и запросом.

4. **R-06 — запись через шлюз.**
   - `write_file` открывает файл с `O_NOFOLLOW` (где поддерживается), проверяет `realpath`
     после записи и остаётся внутри корня; symlink-подмена финального файла отклоняется.
   - **Остаточный риск:** гонка замены родительского каталога между проверкой и записью
     (в Node нет `openat`); для полного закрытия нужен helper на уровне ОС.

5. **R-07 — retention бэкапов `opencode.json.bak.*`.**
   - Имена бэкапов уникальны (суффикс при совпадении миллисекунды), хранятся последние 10.
   - Тест: `ops: connect opencode keeps bounded backup retention`.

### MCP, sandbox, skills, плагины

6. **R-02 — sandbox timeout.**
   - Контейнер получает уникальное имя `modesmith-...` (`--name`), по таймауту выполняется
     `docker/podman rm -f <name>`, затем kill дерева процессов (`taskkill /T /F` на Windows,
     process group `SIGKILL` на POSIX).
   - Тест: `sandbox: timeout removes named container and kills process tree` (mock spawn).
   - **Остаточный риск:** live-проверка с реальным Docker не перезапускалась в этом проходе.

7. **R-03 — bootstrap runtime закреплён.**
   - BB-плагин, OpenCode-плагин и `install.mjs` по умолчанию клонируют тег `bb-plugin/v0.1.0`
     (`MODESMITH_REPO_REF` переопределяет ref для dev/тестов).
   - **Требование релиза:** перед публикацией создать и отправить тег `bb-plugin/v0.1.0`;
     без него чистый bootstrap ожидаемо не найдёт ref (это fail-closed, а не откат на main).

8. **MCP hardening.**
   - `read_file` читает не больше лимита байт (без загрузки файла целиком);
     `truncated` по `stat.size`; `list_dir` корректно выставляет `truncated`.
   - Policy везде берётся из `ctx.runtimeEnv`; задачи изолированы по проекту
     (`get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`).
   - HTTP `/mcp` и `/skills/import` возвращают 413 JSON на слишком большое тело;
     добавлен Origin allowlist (loopback/oc/file) и `timingSafeEqual` для Bearer-токена.
   - `advance_task` отклоняет значения vault-секретов в evidence/note (`SECRET_IN_EVIDENCE`);
     проверяются секреты длиной ≥ 4 из разрешённых policy.
   - **Остаточный риск:** секреты вне vault/короче 4 символов не детектируются; MCP HTTP
     остаётся минимальным JSON-RPC без SSE/Streamable HTTP.

9. **Skill Hub.**
   - `verifySkillDirectory` проверяет manifest entries (`path` без `..`/absolute/`\`,
     корректные `bytes`/`sha256`), не читает вне каталога скилла.
   - `exportSkillsBundle` пропускает битые `record.json` (`CORRUPT_RECORD`/`BAD_RECORD`);
     `readSkillStore` игнорирует массивы/`null`.
   - `searchLocalSkills` устойчив к записям без `name`.
   - Контекстные скиллы: `plan_task`/`route_task` добавляют локальные скиллы пользователя
     с `contextMatch: true` по контексту задачи (`decision.skills`).

10. **Eval и документация.**
    - Добавлен кейс `demo-android-security-fix`; eval теперь 101 сценарий / 105 проверок.
    - README и docs обновлены: approvals описаны как `request_approval` + пользовательский
      `approve --request`; статус-заметка ведёт к этому отчёту; плагины/установка отражены.

## 2. Проверки

| Команда | Результат |
|---|---|
| `npm run check` | exit `0`: тесты `69/69`, eval `101/101` (105 проверок) |
| `node --test tests/router.test.mjs` | 68 тестов, все зелёные |
| `node --test tests/mcp-stdio.test.mjs` | проходит |
| `node eval/run.mjs` | `accuracy: 1`, `unsafeAutoProceed: 0`, `overClarification: 0` |
| `bb plugin publish --check` | `Ready to publish`; тег/topic ещё не созданы (осознанный gate) |
| Живые проверки прошлого прохода | BB git install + runtime bootstrap, OpenCode Desktop 2.3.0 toggle + skill |

Не перезапускалось в этом проходе: `npm run test:live` (реальный GitHub + Docker daemon),
живой Docker timeout, CDP-клик OpenCode после изменения runtime (изменения плагинов не
затрагивали UI-часть, но перед публикацией стоит повторить).

## 3. Открытые находки

### P1 — закрыть до релиза или явно задокументировать

- **R-10. OpenCode GUI API экспериментальный.** Плагин написан под OpenCode Desktop 2.3.0;
  npm `@opencode/plugin@2.6.7` уже имеет другой GUI API. Нужна матрица версий и smoke перед
  обновлением OpenCode.
- **R-11. Нет UI-карточек подтверждения.** Пользователь подтверждает через CLI
  `modesmith approve`; BB/OpenCode UI-канал (pending-запрос → кнопка → approve) не реализован.
- **R-12. `route-log.jsonl` перечитывается целиком** на каждую запись/проверку; на длинной
  истории O(n) на событие. Приемлемо для локального использования, нужна инкрементальная
  запись/стриминг.
- **R-13. Нет retention/архивации задач и route-log**, завершённые задачи и журнал растут.
- **R-14. README/roadmap всё ещё содержат исторические формулировки** о «нет установщика»,
  «Skill Hub не тестировался» и т.п.; добавлена статус-заметка, полная чистка текста
  запланирована отдельно.
- **R-15. `doctor` проверяет только пути областей**, не проверяет команды профиля, policy,
  trust/bootstrap runtime и свежесть heartbeat.
- **R-16. Нет авто-bootstrap профиля проекта**: новый проект без `.agent/modes/profile.json`
  возвращает `PROJECT_REQUIRED`; `init-profile` есть только вручную.
- **R-17. Нет слоистых пользовательских предпочтений и setup plan/apply/rollback.**
- **R-18. Live-проверки Skill Hub и Docker-контейнера не входят в CI** (только ручной
  `npm run test:live` / mock-тесты).

### P2 — после релиза

- O_NOFOLLOW не работает на Windows, родительская директория всё ещё имеет TOCTOU-окно.
- OS-keychain для vault и вход секрета через защищённую карточку.
- Контроль сети/деплоя/публикации/прод-данных и проксирование нативных инструментов ADE.
- Композиции режимов, `refactor`/`dependency-upgrade`, автоматический pre-router.
- Семантический `targetFit`, подписи/издатели/зеркала скиллов, workflow `needs_approval`.
- Пополнение eval реальными фразами (101 сценарий пока в основном шаблонный/демо).

## 4. Что осталось до публикации

1. Создать и запушить релизный тег `bb-plugin/v0.1.0` и GitHub topic `bb-plugin`
   (публичное действие — отдельный release gate; без тега bootstrap по умолчанию не найдёт ref).
2. Повторить живые проверки: `npm run test:live`, реальный Docker timeout, OpenCode
   toggle/skill после обновления runtime.
3. При желании закрыть R-10..R-18; для alpha-релиза их можно явно перечислить в
   «Известных ограничениях».
4. После тега marketplace-листинг появится автоматически в течение ~30 минут; проверить
   `https://getbb.app/marketplace/index/v1/report.json`.

## 5. Итоговая оценка

Код-фиксы этого прохода закрывают критические замечания R-01..R-05 и R-07 на уровне
MCP/CLI/тестов; R-06/R-08/R-09 закрыты частично с оставшимися описанными рисками.
Релиз можно готовить после тега и повторных live-проверок; для формулировок
«полная гарантия approvals/песочницы» оснований пока нет — нужны UI-подтверждения и live
Docker-тест.
