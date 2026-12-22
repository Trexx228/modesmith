# Changelog

Формат — по мотивам Keep a Changelog; версии соответствуют `package.json`.

## [0.6.0] — 2026-12-22

### Добавлено

- Библиотека методов: 17 доменов, 59 методов, 98 авторитетных источников, поиск/ревизия (`methods due/review`) и обязательная привязка методов к режимам и этапам.
- Capability detection среды (BB/OpenCode): матрица `native` / `adapter` / `fallback` / `unavailable`, BB-адаптер фазы и approvals, команда `capabilities`.
- `skillGap` в маршруте: `methodSuggestions` (method-first fallback), протокол поиска кандидатов на GitHub, проверяемая установка `verified`.
- Пакет качества `node-cli`.
- Локальные self-hosting профили вне публичного репозитория (`AGENT_MODES_PROFILE`) с проверкой принадлежности корню проекта и автоопределением локального профиля.
- Машинное evidence шлюза: `gateway_write`/`gateway_exec` с SHA-256 и превью вывода; `test_result`/`check`/`build_result`/`verify_result` берутся только из успешного `gateway_exec` нужного `commandId` после входа в этап.
- Диагностика MCP: `mcp-status`, heartbeat-файлы сборки, `connect opencode` с бэкапом конфига.
- Слоистая политика `default → server → user → project → environment → session`: `deny` объединяются и не ослабляются, `allow` проходит все слои, `network=none` несовместим с `allowUnsandboxed=true` и backend `host/none`.
- Hash-chain аудит `route-log.jsonl` с anchor `route-log.head`, lock-файлом, восстановлением после stale-lock и миграцией чистого legacy-журнала; команда `audit verify`.
- Мультиязычный README: русский канон `README.ru.md`, английский `README.md` (GitHub default), хинди и китайский переводы; language switcher и тест синхронности.
- CI-шаблон `ci/github-actions.yml`, live smoke-тест GitHub+Docker, seeded fuzz маршрута.

### Исправлено

- Строгая валидация дат ревизий методов (`BAD_ARGS`).
- Реальные пути профилей в `route.docs` и защита `AGENT_MODES_PROFILE` от чужого корня.
- Fail-closed внешняя фаза с опцией `phase.unknownExternal="allow"`.
- Запрет обхода `network: "none"` через host-fallback и default-deny при переопределении `deny` слоями.

## [0.5.0] — 2026-12-22

- Базовый роутер режимов, этапы, evidence/approvals/grants, MCP stdio/HTTP, policy, песочница, vault секретов, Skill Hub и eval-набор.
