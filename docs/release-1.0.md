# Чек-лист выпуска 1.0.0

Документ фиксирует фактические проверки перед выпуском 1.0.0 (MS-26/MS-27).
Обновляется по мере прохождения шагов; незакрытые пункты помечены явно.

## Предусловия (MS-27)

- [ ] MS-03 (eval на реальных фразах) — закрыть или явно принять ограничение
      `eval/cases.json` (291 сценарий) решением владельца.
- [ ] MS-24 — полный аудит по skill `security-audit` требует подтверждения
      владельца перед запуском агентов; предварительные находки S-9/S-10
      закрыты (см. `docs/security-audit.md`, `THREAT-MODEL.md`).
- [x] MS-25 — контракты и границы 1.0 заморожены (`docs/adr/0003-1.0-contracts-and-scope.md`,
      `tests/contracts.test.mjs`).
- [ ] MS-26 — CI на полной матрице зелёный (см. ниже), live-прогон приложен.

## Локальные проверки (2026-12-25)

Состояние рабочего дерева на момент прогона: изменения MS-24/MS-25/MS-26
поверх `f836cad`.

| Проверка | Результат |
|---|---|
| `npm run check` | exit 0: `validate`, 162 теста (162 pass, 0 fail), `eval` 291/291, `check:cjs` |
| `npm run lint` | `ok: true`, 0 ошибок |
| `npm run format:check` | `ok: true`, unformatted 0 |
| `npm run typecheck` | exit 0 |
| `npm run release:check` | `ok: true`, `bb-cli-skipped` (bb CLI недоступен) |
| `node scripts/plugin-checksums.mjs` | `ok: true`, 7 файлов |
| `npm run smoke:opencode -- --require-opencode` | `ok: true`; OpenCode 2.6.4; `pluginList: true`, `server: true`, `plugins: 119`, `features: { server: true, tui: true, gui: true }`, `guiManifest: true` |
| `npm run test:live` | `skills: ok` (107 проверено), `hostExec: ok` |

## CI и релиз

- [x] Commit и push в `origin/main` (код MS-24..MS-26: `2d1bdba`, исправление
      Windows-лимита helper: `31529e8`); GitHub Actions `ci` run
      `51685286895` — **success** на полной матрице: `check` Ubuntu и Windows
      Node 22/24/26 (6/6) и job `plugin` (включая `npm run smoke:opencode`);
      scheduled job `live` пропущен (запускается по расписанию, live-прогон
      выполнен локально — см. таблицу выше). Первый прогон `51640975657` был
      красным на Windows из-за `spawn ENAMETOOLONG` (helper.js вырос до ~30,5k
      символов в `node -e`); исправлено коротким `require` в тестах и
      сжатием отступов helper в `init.js`, добавлен контрактный тест длины.
- [ ] Обновить версии: root `1.0.0`, `integrations/bb-plugin` и
      `integrations/opencode-plugin`, `RUNTIME_TAG` (`bb-plugin/v1.0.0`),
      `RUNTIME_COMMIT`, `PLUGIN_UPDATE_REF`, `RUNTIME_UPDATE_TAG`,
      `RUNTIME_UPDATE_COMMIT`, `checksums.json`, README (4 языка),
      `docs/support-matrix.md`, `CHANGELOG.md`.
- [ ] `npm run release:guard` после тега.
- [ ] Релизный тег ровно на `HEAD`, GitHub Release с notes и upgrade guide,
      при необходимости переиндексация BB marketplace.
- [ ] Рабочее дерево чистое.
