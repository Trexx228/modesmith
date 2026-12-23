# Аудит безопасности ModeSmith

Дата: 2026-12-23. Область: `src/`, `integrations/`, CI, встроенный каталог скиллов, документация и тесты. Метод: ручное ревью кода и конфигураций, статическая проверка секретов в отслеживаемых файлах, сканирование bundled-скиллов, `npm run check`, `skills verify` и `npm audit --omit=dev` для BB-плагина. Внешний SAST/DAST и пентест не проводились.

## Находки

| ID | Серьёзность | Статус | Описание и исправление |
|---|---|---|---|
| S-1 | Высокая | Исправлено | **Обход path-policy на регистронезависимой ФС (Windows/macOS).** Правила `evaluatePath` сравнивались с путём с учётом регистра, поэтому `read_file(".ENV")` читал `.env`, а `write_file` не блокировал `.GIT/config` и `CERT.PEM`. Добавлен `matchesAnyPath` с регистронезависимым сопоставлением на `win32`/`darwin`; покрыто модульным и MCP-тестом. |
| S-2 | Средняя | Исправлено | **Prototype-chain lookup по пользовательским ключам.** `tools/call` с `name: "constructor"`/`"toString"`, `getMethod("constructor")`, `planTask(projectId: "constructor")`, `transition_task(toMode: "__proto__")` и `exec_command(commandId: "constructor")` попадали в свойства `Object.prototype`, давая странные ответы, внутренние ошибки или обход ожидаемой валидации. Все чувствительные lookup переведены на `Object.hasOwn`; добавлен регрессионный тест. |
| S-3 | Низкая | Рекомендация | **Неявные права `GITHUB_TOKEN` и теги вместо SHA в CI.** Рекомендуется добавить `permissions: contents: read` в `.github/workflows/ci.yml` и зеркало `ci/github-actions.yml`, а также закрепить `actions/checkout` и `actions/setup-node` полными SHA. Автоматически не применено: текущий OAuth-токен push не имеет scope `workflow` для изменения файлов workflow. |
| S-4 | Средняя | Принятый риск | **Политика Skill Hub для доверенных репозиториев.** Medium-находки сканера для 8 доверенных репо принимаются как `warnings`, архивы/исполняемые и high-risk отклоняются, импорт bundle всегда сканируется как недоверенный. В каталоге 14 скиллов с medium-находками (`package-install`, `dynamic-exec`, `git-destructive`, `network-access`) и 2 с инертными бинарными ассетами; ModeSmith их не исполняет, но агент может запустить вложенные скрипты/команды. Требует осознанного доверия к списку репозиториев. |
| S-5 | Средняя | Рекомендация | **HTTP MCP без обязательного токена на loopback и без TLS.** На `127.0.0.1` без `AGENT_MODES_MCP_TOKEN` запросы без `Origin` (или с localhost-origin) не аутентифицируются; на не-loopback токен передаётся по plain HTTP. Рекомендуется задавать токен всегда и использовать loopback либо TLS-прокси. |
| S-6 | Средняя | Рекомендация | **Bootstrap рантайма в плагинах клонирует изменяемый тег `bb-plugin/v0.1.4`.** `git clone --branch <tag>` не фиксирует commit SHA и не проверяет подпись/контрольную сумму. Рекомендуется пин на commit SHA или проверка артефакта. |
| S-7 | Низкая | Принятая модель | **`.agent/modes/profile.json` и `policy.json` из репозитория — доверенная конфигурация.** Они могут задавать команды, `approvalPolicy` и явный `exec.allowUnsandboxed: true`; при открытии недоверенного репозитория их нужно проверять. Кумулятивные deny, fail-closed фазы, routeId и skill-gate снижают риск, но не заменяют ревью конфигурации. |
| S-8 | Низкая | Принятый риск | **Vault секретов.** AES-256-GCM + scrypt, парольная фраза от 8 символов; на Windows `chmod 0600` не является ACL-защитой, OS-keychain не используется. Секреты редактируются в выводе команд и проверяются в evidence/note/approvals/write_file при длине ≥ 4 символов. |

## Проверено без находок

- В отслеживаемых файлах нет секретов/ключей; `node_modules` не коммитится; root без runtime-зависимостей.
- `npm audit --omit=dev` для `integrations/bb-plugin`: 0 уязвимостей (prod: 2 зависимости).
- Gateway записи: канонический путь, отказ от symlink, `O_NOFOLLOW`, проверка inode до/после записи, атомарная запись.
- `read_file`/`search_files`: containment внутри корня, `realpath`, `O_NOFOLLOW`, проверка inode, лимиты размера.
- Sandbox: `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, сеть `none` по умолчанию, workspace `:ro` по умолчанию, секреты только по именам, редактирование вывода, cleanup контейнера по таймауту.
- Skill Hub: pinned commit SHA, лимиты файлов/размера, запрет symlink/submodule, отклонение архивов/исполняемых и high-risk, строгий повторный скан при импорте bundle.

## Проверки

- `npm run check`: validate ok, 97/97 тестов, eval 256/256 (0 unsafe, 0 over-clarification), `check:cjs`.
- `node src/cli.mjs skills verify`: 84 checked, 0 issues.
- `git diff --check`: чисто.
