# CI workflow и релизные проверки

Единственный источник правды — `.github/workflows/ci.yml` (дублирующая копия
`ci/github-actions.yml` удалена в MS-16; `npm run release:check` проверяет сам
активный workflow и не пропускает возврат дубля).

- `check`: Node **22/24/26** × Ubuntu/Windows — `node src/cli.mjs validate`
  (включая JSON Schema и лицензии/бюджет каталога скиллов), `node src/cli.mjs selftest`
  (реальный MCP stdio handshake), `npm run lint`, `npm run format:check`,
  `npm test` (включая `tests/clean-user.test.mjs`: чистая установка/откат в
  изолированном HOME), `npm run eval`, `npm run check:cjs`.
- `plugin`: Ubuntu + Node 24 — `npm --prefix integrations/bb-plugin ci --ignore-scripts`,
  `npm run typecheck`, `npm run smoke:opencode` (статическая проверка манифеста,
  экспортов и синтаксиса OpenCode-плагина; headless `opencode serve` + `/api/plugin`
  выполняется, когда бинарник `opencode` доступен, иначе шаг фиксирует пропуск),
  `npm run release:check`.
- `plugin-e2e`: Ubuntu + Windows, Node 24 — `npm --prefix integrations/bb-plugin ci --ignore-scripts`,
  `npm run typecheck`, `node scripts/e2e-plugins.mjs` (изолированные install → configure →
  MCP handshake → uninstall сценарии OpenCode/universal-плагинов, нативный Claude Code
  plugin (подстановка `${CLAUDE_PLUGIN_ROOT}`/`${CLAUDE_PROJECT_DIR}` + MCP handshake),
  BB-плагин: статические артефакты, runtime-пин и selftest MCP-рантайма; откат при ошибке),
  `npm run smoke:opencode -- --skip-opencode`.
  GUI-приложения BB/OpenCode в headless CI не запускаются — это остаётся ручным smoke.
- `container-e2e`: Ubuntu + Node 24 — `docker pull node:22-bookworm-slim` и
  `npm run test:container-live` (`MODESMITH_CONTAINER_LIVE=1`): live Docker
  сценарии изоляции `exec_command` (запуск/exit code/stdout/stderr, секреты через
  env и redaction, отсутствие host-секретов, `--network none`, mount только
  корня проекта, symlink-escape, timeout-kill, truncation, `isolation: none`).
- `live`: scheduled smoke встроенных скиллов и host-exec на Node 24 (`npm run test:live`).
- Checkout во всех job'ах использует `fetch-depth: 0`: `release:check` и тесты
  проверяют реальный git-тег (`merge-base --is-ancestor` и `git show <tag>:<file>`),
  которым нужны полная история и теги, а не только константы рабочего дерева.

Перед релизом OpenCode-плагина `npm run smoke:opencode -- --require-opencode`
запускается на машине с OpenCode 2.6.x: плагин ставится во временный
`OPENCODE_CONFIG_DIR`, проверяются `opencode --standalone plugin list`, живой
`opencode serve` и `GET /api/plugin` (`features: { server: true, tui: true, gui: true }`,
`state.status: "active"`) и `GET /api/plugin/gui?id=modesmith`. В CI это
требование выполняется как ручной шаг релизного чек-листа.

`npm run release:check` проверяет: dependency-free root и Node >=22; активный
workflow (обязательные job'ы/команды/матрицу, отсутствие удалённого дубля,
`permissions: contents: read` и пиннинг `uses:` к 40-hex commit SHA);
runtime-пин (`RUNTIME_TAG = bb-plugin/v<версия bb-plugin>` во всех адаптерах и
совпадение с `integrations/bb-plugin/package.json`); согласованность two-step
пина с реальным тегом (`RUNTIME_COMMIT` — предок тега, а константы пина в дереве
тега равны `RUNTIME_COMMIT`); semver/манифест BB-плагина и lock-файл; при наличии
`bb` CLI — дополнительные `plugin build`/`publish --check` (в отчёте `optional`).

`npm run release:check` проверяет статические инварианты репозитория и
согласованность пина с локальным тегом; в pre-release PR, когда новый тег ещё не
создан, tag/pin-проверка откладывается до `release:guard` (если тег существует —
несоответствие всегда ошибка). `release:check` также проверяет манифесты Claude
Code (`.claude-plugin/marketplace.json` + `.claude-plugin/plugin.json`).
`npm run release:guard` — релизный гейт (fail-closed): требует существующий
локальный и опубликованный тег, чистое дерево, `main`, запушенный в `origin`,
`RUNTIME_TAG` на `HEAD`, пин — предок тега и константы в дереве тега равны пину,
последний push-run GitHub Actions `ci` на `main` для `HEAD` зелёный; без этого
релиз не выпускается.
Статус CI/CD виден в GitHub Actions.

CD/автопубликации нет: workflow только запускает проверки на push/PR/schedule;
бамп версии, теги, `bb plugin publish` и push остаются ручными операциями владельца
и должны выполняться только после `release:guard`.

OAuth-токен без scope `workflow` не может пушить изменения `.github/workflows/`;
для таких коммитов используется SSH-remote (`git@github.com:Trexx228/modesmith.git`).

Секреты (если понадобятся) добавляются только через `gh secret set`, не в файлы
репозитория. Локальное состояние `.agent/` не коммитится (`.gitignore`);
`.bb/plugins.json` — обязательный отслеживаемый манифест BB marketplace
(указывает `integrations/bb-plugin`) и проверяется `release:check`.
