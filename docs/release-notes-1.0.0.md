# ModeSmith 1.0.0

Первый стабильный выпуск ModeSmith: заморожены контракты 1.0, закрыты находки полного аудита безопасности, добавлены контрактные тесты и release smoke OpenCode-плагина.

## Что вошло

- **Контракты 1.0 (MS-25):** 23 MCP-инструмента и их JSON-схемы, верхнеуровневые ключи JSON CLI (`validate`, `capabilities`, `opencode-state`, `plan`, `route`, `task show`, `task list`), `opencode-state` (`schemaVersion: 1`), `plugin.toml` (contract 1.22 для OpenCode 2.6.5) и состояние задач v2 с миграцией 0.17.x. Решения и границы экспериментального — `docs/adr/0003-1.0-contracts-and-scope.md`.
- **Release smoke OpenCode-плагина (MS-26):** `npm run smoke:opencode` в CI job `plugin`; headless-проверка `GET /api/plugin` (`features: { server: true, tui: true, gui: true }`, `state.status: "active"`) и `GET /api/plugin/gui?id=modesmith`. Локально на OpenCode 2.6.4: `ok: true`, `pluginList: true`, `server: true`, `plugins: 119`, `guiManifest: true`; `npm run test:live`: `skills: ok (107)`, `hostExec: ok`.
- **Полный аудит безопасности (MS-24):** 52 unit-пакета, 486 файлов, 88 подтверждённых находок (16 high, 37 medium, 36 low); все high и ключевые medium исправлены, вендорные скиллы пропатчены с обновлением манифестов. Кратко:
  - approvals и pending-запросы хранятся вне репозитория (`~/.modesmith/grants/...`), подделанные поля в файле задачи не действуют, гранты write/exec/transition расходуются один раз;
  - git-tracked `.agent/modes/phase.json` игнорируется (fail-closed plan), локальная фаза — `phase.local.json`;
  - symlink/TOCTOU-защита в clients/tasks/route-log/registry/universal-plugin/BB, эксклюзивные временные файлы с mode 0600;
  - `approveCommand`/инструкция `request_approval` экранируют аргументы; `bb` capability probe не ищет бинарник в cwd и передаёт минимальное окружение; selftest/runtime updater не наследуют секреты;
  - self-update/installer плагина и runtime updater закреплены на релизном теге/commit, проверяют SHA-256 (`checksums.json`) и не исполняют скачанный код;
  - исправлены path traversal/rmtree, предсказуемые `/tmp` профили и shim, XXE, XSS, symlink-чтения и zip-bomb в вендорных скиллах.
- **Предварительные находки S-9/S-10:** закреплённые `PLUGIN_UPDATE_REF`/`RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT`, `checksums.json`, минимальное окружение selftest, `THREAT-MODEL.md`.

## Upgrade guide (0.17.x → 1.0.0)

- Гранты approvals, созданные до 1.0.0 только в файле задачи, не принимаются: повторите `approve` (секрет прежний).
- `exec.allow` по умолчанию пуст — для `exec_command` нужен явный allow в политике.
- OpenCode-плагин 1.0.0 ставится с тега `bb-plugin/v1.0.0`; после обновления файлов Desktop сбрасывает доверие и просит **Enable plugin "ModeSmith"?** — это ожидаемо. В веб-версии GUI-кнопки нет (серверный плагин, `/api/plugin`, TUI `/modesmith`).
- `secrets` vault остаётся экспериментальным; `autoInstallSkills` удалён и отклоняется `INVALID_PREFERENCES`.
- Пины: root `1.0.0`, BB-плагин `1.0.0`, OpenCode-плагин `1.0.0`, `RUNTIME_TAG = bb-plugin/v1.0.0`, `RUNTIME_COMMIT = 144be452431788576c1bf0d8508e077e089f5cc1`.

## Проверки

- `npm run check`: `validate`, 175 тестов (175 pass), `eval` 291/291, `check:cjs`; `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run release:check` — ok.
- CI `ci` на релизном коммите: Ubuntu/Windows × Node 22/24/26 + job `plugin` (включая `npm run smoke:opencode`).
- Полный отчёт аудита (вне репозитория): `~/security-audit-skill/modesmith/run-1/FINAL-REPORT.md` (помечен `INCOMPLETE`: не запускались entry-point pass, variant search, dependency check/reachability, cross-unit round 2; пробелы и остаточные риски описаны в `docs/security-audit.md` и `THREAT-MODEL.md`).
- `npm run release:guard` — см. финальную проверку выпуска.
