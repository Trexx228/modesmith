[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

**Детерминированная маршрутизация + принудительные evidence, подтверждения и hash-chain аудит для кодирующих агентов.**

ModeSmith добавляет детерминированный слой управления в Claude Code, OpenCode, BB, Cursor, Codex и любую другую MCP-совместимую агентскую среду. Агент понимает задачу; ModeSmith выбирает из реестра режим, этап, область проекта, пакеты качества, скиллы и методы, а затем через stdio MCP-шлюз обеспечивает фазы Plan/Build, проектные гаранты, подтверждения и evidence.

- **Детерминированная маршрутизация:** действие + объект, уверенность, риск, область, обязательные входы и проектные гаранты выбирают режим и этап вместо ставки на формулировку промпта.
- **Управляемое исполнение:** `write_file`, именованные `exec_command`/`deploy_command`/`publish_command` и сетевой `network_request` требуют маршрут, права, разрешение политики, containment и подтверждения там, где они нужны; контейнерная изоляция по умолчанию `exec.isolation: auto` (Docker/Podman при наличии, иначе хост с предупреждением).
- **Секреты и шлюз:** OS keychain (`secret-tool`/`security`) или экспериментальный AES-256-GCM fallback vault с предупреждением при первом использовании; `deploy_command`/`publish_command` требуют одноразовый approval, экранируют `args` и редактируют значения секретов в выводе и истории.
- **Принудительные evidence и подтверждения:** структурированное evidence и одноразовые grants закрывают разрыв, где агент может пропустить доказательства; этап не закрывается без принятого evidence.
- **Hash-chain аудит:** решения маршрутизации, действия шлюза, подтверждения и события evidence записываются для проверки.
- **Переносимость и приватность:** профили проектов остаются локально в `.agent/modes/profile.json`; публичный репозиторий содержит только синтетические демо-профили.
- **Без runtime-зависимостей:** Node.js 22+ и только stdio MCP (без HTTP-транспорта).

![Демо ModeSmith: route_task -> шлюз политик -> подтверждение -> evidence -> аудит](docs/assets/demo.gif)

*Короткий синтетический сценарий управляемого процесса (иллюстрация, не бенчмарк). Лабораторные проверки `npm run eval:value` (5 репрезентативных сценариев, не полевой замер):*

| Проверка | Без ModeSmith | С ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed (неоднозначная задача) | 1 | 0 |
| Evidence принято | 0/4 | 4/4 |
| Hash-chain аудит | — | 4/4 ok |

Селективная маршрутизация возвращает ~1,1K токенов релевантных указаний против полного каталога 48K (baseline 48 421 токен против 1 144,4 токена контекста решения в лабораторном замере; **НЕ реальная экономия токенов**). Полевая валидация продолжается — см. [docs/value-report.md](docs/value-report.md) §5–8: ограничения исторических реальных сессий, скриптовый прогон и первая живая проверка 1.2.0.

## Установка в одну команду

**BB:**

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

**Claude Code** (нативный plugin marketplace):

```powershell
claude plugin marketplace add Trexx228/modesmith; claude plugin install modesmith@modesmith
```

**OpenCode** (PowerShell; в macOS/Linux выполните `curl -fsSL https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -o install-modesmith.mjs && node install-modesmith.mjs && opencode reload`):

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs; node install-modesmith.mjs; opencode reload
```

Требуются OpenCode 2.6.5 (Psychoscript GUI contract 1.22), Node.js 22+, `git` и доступ к GitHub при первой установке. Пилюля в Desktop-приложении работает локально; веб-версия сервера не запускает внешние GUI-плагины и показывает ModeSmith как серверный плагин через `/api/plugin` (подробности — в [docs/reference.md](docs/reference.md#installing-plugins-user-guide)).

**Любая MCP-совместимая ADE** (Claude Code, Cursor, Codex, Windsurf, Gemini, VS Code, generic JSON/TOML):

```powershell
git clone https://github.com/Trexx228/modesmith.git; node modesmith/integrations/universal-plugin/install.mjs --client auto
```

Из готового чекаута: `node integrations/universal-plugin/install.mjs --client auto`.

## Как это работает

1. Агент заполняет строгую карточку маршрута (`action`, `object`, `confidence`, `scope`, `inputs`, `alternatives`).
2. ModeSmith проверяет её по реестру и проектным гарантам и возвращает режим, этап, документы, пакеты качества, скиллы и методы.
3. В Plan инструменты доступны только для чтения; в Build агент получает `routeId`, а изменяющие инструменты проходят через шлюз политик.
4. Перед изменениями нужно загрузить обязательные скиллы маршрута, а перед переходом этапа — подтвердить структурированное evidence и approvals.

Поддерживаемые точки входа: плагин BB, плагин OpenCode (пилюля в Desktop, серверный плагин, TUI `/modesmith`), универсальный MCP-плагин, `connect claude|cursor|codex|generic`, а также прямой CLI или stdio MCP. Полный справочник — в [docs/reference.md](docs/reference.md).

## Быстрая проверка из исходников

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

## Документация

- [docs/reference.md](docs/reference.md) — полный справочник: детали установки, CLI, MCP-инструменты, режимы, пакеты качества, профили проектов, состояние и evidence, автономный runtime, встроенные скиллы, методы, eval, переменные окружения, структура репозитория, проверки, дорожная карта и текущие ограничения.
- [ROUTER.md](ROUTER.md) — протокол маршрутизации для агента.
- [docs/architecture.md](docs/architecture.md) — архитектура и решения.
- [docs/integration.md](docs/integration.md) — подключение ModeSmith к рабочим проектам.
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP-шлюз, политика и каталог скиллов.
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — добавление режима.
- [docs/support-matrix.md](docs/support-matrix.md) — матрица поддержки ОС и ADE.
- [docs/release-notes-1.3.0.md](docs/release-notes-1.3.0.md) — заметки о выпуске; [CHANGELOG.md](CHANGELOG.md) — история изменений.
- [SECURITY.md](SECURITY.md) и [THREAT-MODEL.md](THREAT-MODEL.md) — политика безопасности и модель угроз.
- [CONTRIBUTING.md](CONTRIBUTING.md) — правила участия.

## Статус

Текущий релиз — ModeSmith 1.3.0; CI проверяет Ubuntu и Windows на Node 22/24/26, включая smoke-job `plugin`, `plugin-e2e` (установка и MCP handshake для OpenCode, universal/Claude/BB-плагинов) и `container-e2e` (live-сценарии Docker-изоляции). Заметки о выпуске — в [docs/release-notes-1.3.0.md](docs/release-notes-1.3.0.md); известные ограничения и дорожная карта — в [docs/reference.md](docs/reference.md#current-limitations).
