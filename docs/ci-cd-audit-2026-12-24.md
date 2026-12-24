# Аудит CI/CD и документации (2026-12-24)

> **Historical audit document (2026-12-24).** Снимок состояния CI/CD и документации на дату аудита; разделы 1–7 фиксируют исходные расхождения, разделы 8–9 — финализацию релиза 0.17.0 и последующие уточнения. Актуальное состояние — `CHANGELOG.md`, `docs/support-matrix.md` и `npm run release:guard`.

Цель: сверить заявленное в документации и правилах репозитория с фактическим
состоянием GitHub, workflow и тестов. Практика показала расхождения: CI на
GitHub красный, часть документации утверждает обратное, CD-автоматики нет.

## 1. Фактическое состояние GitHub и локального дерева

| Что | Факт | Источник |
|---|---|---|
| `origin/main` | `e15e343` (`0.15.0`), 2026-12-24 08:38:58 +07:00 | `git ls-remote --heads origin main` |
| Последний тег на GitHub | `bb-plugin/v0.1.20` → `e15e343` | `git ls-remote --tags origin` |
| Локальный `main` | `8536b78` (`0.16.1`), ahead of `origin/main` на 2 коммита (`c4590d8` 0.16.0, `8536b78` 0.16.1) | `git status --short --branch`, `git log` |
| Рабочее дерево | незакоммиченные изменения `0.17.0` + `integrations/bb-plugin` `0.1.22` | `package.json`, `integrations/bb-plugin/package.json` |
| Заявленный runtime-пин | `bb-plugin/v0.1.22` в `ci/release-check.mjs`, `integrations/bb-plugin/server.ts`, `integrations/opencode-plugin/*`, `integrations/universal-plugin/install.mjs`, README | локальные теги только до `bb-plugin/v0.1.20`; на GitHub `v0.1.21`/`v0.1.22` отсутствуют |
| Последние 18 запусков `ci` | **все `failure`** (push main/tags и schedule) | `gh run list --limit 20` |
| Состав последнего push-запуска | `check (windows-latest, 22/24/26)` — failure; `check (ubuntu-latest, 22/24/26)`, `plugin`, `live` — success | `gh run view 51484580601 --json jobs` |
| Scheduled-запуск | `live` — success; `check (windows-latest, *)` — failure; итог запуска — failure | `gh run view 51303418454 --json jobs` |

Вывод: CI-правила существуют и запускаются на push/PR/schedule, но фактически
не проходят; CD/автопубликации (бамп версии, тег, push, `bb plugin publish`)
в репозитории нет — это ручные операции. Документация местами представляет
желаемое как работающее.

## 2. Причина красного CI

Единственная стабильная причина в последних прогонах — Windows-матрица,
тест `bb-plugin runtime update: обновляет shallow tag clone до main и не
перезаписывает локальные правки` (`tests/ops.test.mjs`, ранее
`tests/router.test.mjs`):

- тест создаёт временный git-репозиторий и клонирует его, ожидая LF `v2\n`;
- на `windows-latest` у git включён `core.autocrlf=true`, поэтому checkout
  отдаёт `v2\r\n`;
- падение: `AssertionError: 'v2\r\n' !== 'v2\n'`.

Локально ошибка не воспроизводилась, потому что на этой машине
`core.autocrlf=input`. Воспроизведение с `GIT_CONFIG_GLOBAL` (`[core] autocrlf = true`):
`tests/ops.test.mjs` — `pass 30, fail 1`, `'v2\r\n' !== 'v2\n'`. После
добавления `.gitattributes` (`* text=auto eol=lf`) в seed-репозиторий теста —
тот же прогон `pass 31, fail 0`.

Ubuntu-матрица (Node 22/24/26), job `plugin` (typecheck + release:check) и
scheduled `live` на Ubuntu проходят; то есть Linux-часть CI работает, а
Windows-заявленная поддержка была ложной в документации.

## 3. Расхождения документации с реальностью

| Документ | Заявление | Реальность |
|---|---|---|
| `docs/support-matrix.md` (Windows/Node) | «Поддерживается; подтверждено CI `windows-latest` Node 22/24/26» | Все Windows-джобы на GitHub красные; локальные прогоны проходят только из-за `core.autocrlf=input` |
| `docs/support-matrix.md` (BB) | «Live smoke на Windows, scheduled job» | Workflow `live` запускается только на `ubuntu-latest`; на Windows live smoke только вручную |
| `docs/security-audit.md` S-3 | «принято: `permissions: contents: read`, actions прибиты к SHA» | В HEAD и рабочем дереве на 2026-12-24 до исправления: нет `permissions`, `actions/checkout@v4` и `actions/setup-node@v4` на плавающих тегах |
| `docs/security-audit.md` S-6 | «принято: bootstrap на commit SHA» | Bootstrap использует тег; дефолтный `bb-plugin/v0.1.22` вообще не существует на GitHub (последний `v0.1.20`) |
| `README.ru.md` / `README.md` / `README.hi.md` / `README.zh.md` | «`npm test` — 131 тест» | Фактически 147 тестов (`node --test --test-reporter=tap`) |
| `README*.md` (Quick start) | «CI: 22/24/26» как подтверждение | Матрица настроена, но Windows-прогоны на GitHub красные до push исправления |
| `ci/README.md` | Описывал workflow, но не фиксировал отсутствие CD и не проверял permissions/SHA | Workflow не имел ни `permissions`, ни пиннинга actions; CD отсутствует |
| `docs/backlog.md` MS-16 | «CI — done» | CI-файл и проверки созданы, но фактический CI на GitHub красный; нет блокировки релиза по статусу CI |

## 4. Что исправлено локально (рабочее дерево, не отправлено в GitHub)

- `tests/ops.test.mjs`: в seed-репозиторий добавлен `.gitattributes`
  `* text=auto eol=lf`; воспроизведение с `autocrlf=true` — 31/31 pass.
- `.github/workflows/ci.yml`: добавлены `permissions: contents: read` и пиннинг
  `actions/checkout` (`11d5960a326750d5838078e36cf38b85af677262`), `actions/setup-node`
  (`49933ea5288caeca8642d1e84afbd3f7d6820020`).
- `ci/release-check.mjs` + `tests/catalog.test.mjs`: `validateActiveWorkflow`
  теперь требует `permissions: contents: read` и 40-hex commit SHA для всех
  `uses:` (с негативными проверками, что guard умеет падать).
- `ci/README.md`: зафиксировано отсутствие CD/автопубликации и новые проверки
  workflow; ссылка на этот аудит.
- `docs/support-matrix.md`: исправлены Windows/Node/BB-строки (CI на GitHub
  красный до push; live job только Ubuntu).
- `docs/security-audit.md`: актуализация по S-3 (сделано локально) и S-6
  (не реализовано; на момент раздела 7 тег v0.1.22 ещё не был опубликован —
  итог в разделе 8).
- `README*.md`: счётчик тестов 131 → 147 (4 языка; затем жёсткий счётчик убран из README); в Quick start
  на момент раздела 7 был зафиксирован статус CI (Windows красный до push, см. раздел 8), а заявления о
  теге `bb-plugin/v0.1.22` были исправлены на «заявленный пин, не опубликован на
  GitHub на 2026-12-24; последний опубликованный — `bb-plugin/v0.1.20`» (после публикации тега обновлено, раздел 8);
- `src/ops.mjs`: обновление `~/.modesmith/opencode-strict.json` в
  `connectOpencode`/`disconnectOpencode` обёрнуто в `withFileLock` — устранён
  флейк параллельных тестов и гонка read-modify-write strict state.
- `docs/backlog.md`: MS-16 переведён в `in_progress` с условием закрытия
  «после commit/push и зелёного Windows+Ubuntu CI»; запись об аудите в MS-16.

## 5. Что осталось (блокеры)

0. ~~Флейк параллельного `npm test`~~ **исправлено (2026-12-24):**
   наблюдался один раз (`ops: connect opencode ... strict=false должен снять
   shell`), причина — общий `~/.modesmith/opencode-strict.json` без блокировки
   (`readStrictState`/`writeStrictState`); теперь strict state обновляется под
   `withFileLock` (`src/ops.mjs`), два подряд полных прогона `tests/*.test.mjs`
   прошли (147/147).

1. **Commit/push** локальных изменений (включая 0.17.0) и создание/публикация
   тега `bb-plugin/v0.1.22` (или смена пина на существующий тег) — без этого
   bootstrap runtime по документации и чистой установке сломается, а GitHub
   останется на `0.15.0` с красным CI.
2. **Проверить зелёный GitHub Actions** после push: Windows + Ubuntu Node
   22/24/26, job `plugin`, scheduled `live`. Только после этого возвращать
   формулировки «подтверждено CI» в матрице.
3. **CD-процесс:** при необходимости описать/добавить отдельный release workflow
   или явно оставить ручной релиз (сейчас ручной; это не отражено как
   требование в правилах).
4. **S-6:** решить, достаточно ли закреплённого тега или нужен commit SHA;
   синхронизировать `security-audit.md`, `ci/README.md`, bootstrap-адаптеры и
   документацию после публикации тега.

## 6. Проверки после локальных исправлений

- Воспроизведение Windows CRLF: до фикса `tests/ops.test.mjs` — `pass 30,
  fail 1` (`'v2\r\n' !== 'v2\n'`); после фикса — `pass 31, fail 0`.
- `node --test --test-reporter=dot tests/*.test.mjs` — два подряд полных прогона
  без ошибок (147 тестов); отдельный `tests/ops.test.mjs` — 31/31.
- `node src/cli.mjs validate`, `npm run lint`, `npm run format:check`,
  `npm run release:check` — успешно (см. прогон после правок).

## 7. Догрузка гарантий (MS-18…MS-22)

- `npm run release:guard` (`scripts/release-guard.mjs`) — fail-closed гейт:
  repository invariants, clean tree, `main`, `HEAD == origin/main`, опубликованный
  `RUNTIME_TAG` на `HEAD`, зелёный push-run `ci` на `main` для `HEAD`. Сейчас на
  локальном дереве ожидаемо `ok:false`: HEAD не запушен, тега `v0.1.22` нет,
  зелёного CI для HEAD нет. Негативные тесты — `tests/release-guard.test.mjs`.
- `src/selftest.mjs` + CLI `selftest` / `doctor --selftest`: реальный MCP stdio
  `initialize → tools/list → tools/call get_capabilities`, проверка версии/build
  и обязательных инструментов. Универсальный плагин выполняет selftest после
  установки, при провале откатывает конфиг/скилл (`SELFTEST_FAILED`,
  `rolledBack:true`); `tests/clean-user.test.mjs` проверяет это на невалидном
  профиле и проверяет установку OpenCode-плагина в изолированном HOME.
- В CI job `check` добавлен `node src/cli.mjs selftest --root . --library .`;
  `release:check` требует его наличия; `npm test` включает clean-user тесты.
- Правила релиза/правды статуса закреплены в `AGENTS.md` (раздел «Релиз и
  правда статуса» и следующие пункты).
- Остаётся: серверные ограничения GitHub (required checks, защита
  тегов/publish) и показ `Degraded` в GUI BB/OpenCode по результату
  selftest/несовпадения версий (MS-20).

## 8. Финализация релиза 0.17.0 (2026-12-24)

- Коммиты: `aaf715a` (релиз 0.17.0, universal-plugin, guards, MS-17),
  `b5ba1c9` (фикс clean-user selftest без локального профиля проекта: убрана
  передача несуществующего `--project modesmith` в CI-чекауте и добавлена
  диагностика stdout/exit MCP-сервера в `src/selftest.mjs`), `5e35477`
  (документация/статусы: CI green, тег опубликован), `03b21ee` (строгий
  release-guard: `tag == HEAD` без ancestor-послабления, негативный тест,
  финальные статусы). Все отправлены в `origin/main` (push через SSH, т.к.
  HTTPS OAuth-токен без scope `workflow` не может менять
  `.github/workflows/ci.yml`).
- GitHub Actions: первый прогон `51561162377` (`aaf715a`) упал на
  `tests/clean-user.test.mjs` (selftest ожидал проект `modesmith`, которого нет
  в чистом чекауте без `.agent/`); после `b5ba1c9` прогон `51562733971` —
  **success**; после `5e35477` прогон `51564910041` — **success**; после
  `03b21ee` прогон `51565988955` — **success** на всех job'ах:
  Ubuntu/Windows Node 22/24/26 (`check`), `plugin`, `live` skipped
  (schedule-only).
- Тег `bb-plugin/v0.1.22` опубликован в `origin` и указывает ровно на
  финальный релизный `HEAD`: изначально тег был поставлен на `b5ba1c9`, но
  после docs-коммита advisor выявил ослабление release-guard (ancestor-тег
  вместо `tag == HEAD`); guard возвращён к строгому условию, ancestor-тест
  негативный, тег переставлен на финальный `HEAD` через
  `--force-with-lease` (тег создан в этой же сессии, не чужой). После этого
  `npm run release:guard` — **`ok:true`** по всем шести проверкам
  (repository, branch, clean-tree, pushed-main, published-tag строго на HEAD,
  github-actions-green).
- `bb plugin publish --check --json` (в `integrations/bb-plugin`) на финальном
  `HEAD` — `ok:true`, `tagPushed:true`, `headTag: bb-plugin/v0.1.22`,
  `release-behind-head`/`version-mismatch` отсутствуют; crawler marketplace
  подхватит листинг в течение ~30 мин (последний crawl видел `0.1.20`).
- Остаточные внешние шаги (вне репозитория): GitHub branch protection /
  required checks; GUI-пилюли BB/OpenCode показывают `ON` по конфигу/статусу
  без обязательного selftest — запланировано в MS-20; S-6 (commit SHA вместо
  тега в bootstrap) остаётся открытым.


## 10. Плагин OpenCode 2.6.5 и актуализация (2026-12-25)

- Коммит `d57fcc3` (`feat: migrate OpenCode plugin to Psychoscript and harden plugins`) отправлен в `Trexx228/modesmith` ветку `main`; push выполнен по SSH-алиасу `github-stepan` (ключ аккаунта `Trexx228`).
- GitHub Actions run `51634456880` на `d57fcc3` — **success** (Ubuntu/Windows, Node 22/24/26, job `plugin`; scheduled `live` — Ubuntu).
- Локальные проверки 2026-12-25: `npm run check` — validate ok, 153/153 теста, eval 291/291 (295 проверок), `check:cjs`; `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run release:check` — ok. `release:check` не требует нового тега; `release:guard` для нового релиза не запускался, поскольку тег `bb-plugin/v0.1.25` относится к предыдущему релизному коммиту.
- Проверка плагина в OpenCode 2.6.5: `/api/plugin` возвращает `modesmith` со статусом `active` и `features: { server: true, tui: true, gui: true }`; `opencode plugin list` показывает `modesmith`; веб-версия показывает его в «Настройки → Расширения → Плагины». Веб-версия не запускает внешние GUI-плагины, поэтому кнопка-пилюля `ModeSmith ON/OFF` отображается только в Desktop после подтверждения **Enable plugin "ModeSmith"?** (после обновления файлов OpenCode сбрасывает trust по SHA; `--plugin-index` до подтверждения показывает `Installed, Waiting for your OK`).
