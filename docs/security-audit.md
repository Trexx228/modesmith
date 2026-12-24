# Аудит безопасности ModeSmith

> **Historical audit snapshot (2026-12-23; счётчики и статусы обновлены для 0.17.0).** Документ фиксирует результаты аудита и принятые риски; оперативные проверки — `node src/cli.mjs validate` (включая JSON Schema, лицензии и бюджет каталога), `npm test`, `npm run lint`, `npm run format:check`, `npm run eval`, CI `.github/workflows/ci.yml`.

Дата: 2026-12-23. Область: `src/`, `integrations/`, CI, встроенный каталог скиллов, документация и тесты. Метод: ручное ревью кода и конфигураций, статическая проверка секретов в отслеживаемых файлах, сканирование bundled-скиллов, `npm run check`, `skills verify` и `npm audit --omit=dev` для BB-плагина. Внешний SAST/DAST и пентест не проводились.

## Находки

| ID | Серьёзность | Статус | Описание и исправление |
|---|---|---|---|
| S-1 | Высокая | Исправлено | **Обход path-policy на регистронезависимой ФС (Windows/macOS).** Правила `evaluatePath` сравнивались с путём с учётом регистра, поэтому `read_file(".ENV")` читал `.env`, а `write_file` не блокировал `.GIT/config` и `CERT.PEM`. Добавлен `matchesAnyPath` с регистронезависимым сопоставлением на `win32`/`darwin`; покрыто модульным и MCP-тестом. |
| S-2 | Средняя | Исправлено | **Prototype-chain lookup по пользовательским ключам.** `tools/call` с `name: "constructor"`/`"toString"`, `getMethod("constructor")`, `planTask(projectId: "constructor")`, `transition_task(toMode: "__proto__")` и `exec_command(commandId: "constructor")` попадали в свойства `Object.prototype`, давая странные ответы, внутренние ошибки или обход ожидаемой валидации. Все чувствительные lookup переведены на `Object.hasOwn`; добавлен регрессионный тест. |
| S-3 | Низкая | Рекомендация | **Неявные права `GITHUB_TOKEN` и теги вместо SHA в CI.** Рекомендуется добавить `permissions: contents: read` в `.github/workflows/ci.yml` и зеркало `ci/github-actions.yml`, а также закрепить `actions/checkout` и `actions/setup-node` полными SHA. Автоматически не применено: текущий OAuth-токен push не имеет scope `workflow` для изменения файлов workflow. |
| S-4 | Средняя | Закрыто в 0.17.0 | **Политика Skill Hub для доверенных репозиториев.** Загрузка с GitHub по требованию удалена вместе с Skill Hub; встроенные 107 скиллов лежат в репозитории с манифестами, импорт bundle всегда сканируется как недоверенный (high-risk и архивы отклоняются). ModeSmith не исполняет скрипты скиллов; запуск вложенных команд остаётся ответственностью агента и ADE. |
| S-5 | Средняя | Закрыто в 0.17.0 | **HTTP MCP без обязательного токена на loopback и без TLS.** HTTP-транспорт MCP удалён из ядра (ADR 0001); остаётся только stdio MCP, сетевой доступ делегирован ADE/прокси. |
| S-6 | Средняя | Рекомендация | **Bootstrap рантайма в плагинах клонирует изменяемый тег `bb-plugin/v0.1.4`.** `git clone --branch <tag>` не фиксирует commit SHA и не проверяет подпись/контрольную сумму. Рекомендуется пин на commit SHA или проверка артефакта. |
| S-7 | Низкая | Принятая модель | **`.agent/modes/profile.json` и `policy.json` из репозитория — доверенная конфигурация.** Они могут задавать команды и `approvalPolicy`; при открытии недоверенного репозитория их нужно проверять. Кумулятивные deny, fail-closed фазы, routeId и skill-gate снижают риск, но не заменяют ревью конфигурации. |
| S-8 | Низкая | Принятый риск | **Экспериментальный vault секретов.** AES-256-GCM + scrypt, парольная фраза от 8 символов; на Windows `chmod 0600` не является ACL-защитой, OS-keychain не используется, криптография не аудирована. В 0.17.0 vault помечен `experimental: true` (fallback, не входит в гарантии; ADR 0001). Секреты редактируются в выводе команд и проверяются в evidence/note/approvals/write_file при длине ≥ 4 символов. |

## Проверено без находок

- В отслеживаемых файлах нет секретов/ключей; `node_modules` не коммитится; root без runtime-зависимостей.
- `npm audit --omit=dev` для `integrations/bb-plugin`: 0 уязвимостей (prod: 2 зависимости).
- Gateway записи: канонический путь, отказ от symlink, `O_NOFOLLOW`, проверка inode до/после записи, атомарная запись.
- `read_file`/`search_files`: containment внутри корня, `realpath`, `O_NOFOLLOW`, проверка inode, лимиты размера.
- `exec_command`: только именованные команды профиля на хосте, Build + `routeId` + `local-exec` + policy allow + approval, минимальное окружение, редактирование секретов, ограничение вывода и kill дерева процессов по таймауту. Docker-песочница удалена в 0.17.0.
- Скиллы: 107 встроенных с манифестами SHA-256 (целостность), импорт bundle — строгий повторный скан, high-risk/архивы отклоняются; загрузки с GitHub по требованию нет.

## Проверки

- `npm run check` (при аудите 2026-12-23): validate ok, 97/97 тестов, eval 256/256 (0 unsafe, 0 over-clarification), `check:cjs`; актуальный прогон 0.17.0: validate ok, 147/147 тестов, eval 291 сценарий (295 проверок), `check:cjs`.

Актуализация 2026-12-24 (после push): S-3 реализовано и отправлено в GitHub (`permissions: contents: read` и пиннинг `actions/*` к commit SHA, проверяется `release:check`); S-6 не реализовано (bootstrap использует тег, а не commit SHA; тег `bb-plugin/v0.1.25` опубликован 2026-12-24, `tagPushed: true`). Детали аудита — [ci-cd-audit-2026-12-24.md](ci-cd-audit-2026-12-24.md).
- `node src/cli.mjs skills verify`: 107 checked, 0 issues.
- `git diff --check`: чисто.

Актуализация 0.17.2: S-6 реализовано — bootstrap забирает закреплённый commit SHA (`RUNTIME_COMMIT`) через fetch/checkout во всех адаптерах; тег остаётся релизной меткой и проверяется `release:guard`.
