# MCP, шлюз действий и Skill Hub

Слой `agent-modes` можно использовать двумя способами:

- **CLI** — `node src/cli.mjs ...`;
- **MCP-сервер** — stdio (`mcp`) или HTTP JSON-RPC (`serve`). В этом режиме инструменты видны агенту, а шлюз записи требует `routeId`.

## Привязка проекта

MCP-сервер привязывается к проекту один раз при создании контекста: `--project`, `AGENT_MODES_PROJECT` или автоматически по корню (маркер/git remote/имя). Если проект определить не удалось, MCP-инструменты возвращают `PROJECT_REQUIRED`.

Агент не может подменить проект аргументом `project` или `proposal.project`: при несовпадении возвращается `PROJECT_MISMATCH`. `write_file` дополнительно проверяет, что задача принадлежит тому же проекту, к которому привязан корень записи. Это закрывает обход owner-gate через выбор проекта с менее строгой политикой.

## Plan и Build

| Фаза | Инструмент | Что делает | Запись на диск |
|---|---|---|---|
| Plan | `plan_task` / CLI `plan` | Возвращает режим, этап, область, пакеты, документы, вопросы и требования | Ничего не пишет, `routeId` не выдаёт |
| Build | `route_task` / CLI `route --save` | Валидирует карточку, создаёт/обновляет задачу и выдаёт `routeId` | Пишет задачу в `.agent/modes/tasks` и метаданные в `route-log.jsonl` |

`routeId` — одноразовый идентификатор текущего маршрута активной задачи. Он меняется при переходе в другой режим и обнуляется при уточнении/блокировке. Все изменяющие MCP-инструменты (`advance_task`, `approve_task`, `transition_task`, `write_file`, `acquire_skill`) требуют актуальный `routeId`.

## MCP-инструменты

- `plan_task` — read-only планирование;
- `route_task` — начать/продолжить маршрут в Build, получить `routeId`;
- `get_task`, `list_tasks` — чтение состояния;
- `advance_task` — сдать этап с evidence (проверяются `evidencePolicy` и проектные гаранты);
- `approve_task` — записать разрешение пользователя;
- `transition_task` — переход между режимами (с grant при `requiresApproval`);
- `write_file` — запись файла только через шлюз;
- `search_skills` — поиск по локальному Skill Hub;
- `ensure_skill` — найти локально или (при наличии `source` и активного `routeId`) скачать и проверить с GitHub;
- `acquire_skill` — скачать конкретный скилл с GitHub (нужен активный `routeId`).

### Шлюз записи

`write_file`:

1. требует `routeId` активной задачи (`ROUTE_REQUIRED` / `ROUTE_INVALID` / `ROUTE_INACTIVE`);
2. проверяет, что режим разрешает `write` (`PERMISSION_DENIED`, например у `security-review`);
3. проверяет путь: только относительный, внутри корня проекта, без выхода через `..` и символические ссылки;
4. если проект требует подтверждения на запись (`ownerGate` или `write` в `requiresApprovalFor`), требует запись `approve` с `action: "write"` и покрывающим путь `scope` (`"*"`, `"src/"` или точный путь) — иначе `APPROVAL_REQUIRED`;
5. пишет файл и добавляет событие `gateway_write` в историю задачи (с `grantId`, если он есть).

**Важно:** гарантия «агент не может забыть» действует только для действий, которые проходят через шлюз. Если ADE оставляет агенту нативные `write`/`shell`-инструменты в обход MCP, он может их использовать. Для строгого режима нативные изменяющие инструменты ADE должны быть отключены или также проходить через шлюз. Сейчас шлюз покрывает запись файлов; расширение на команды/сеть/деплой — следующий шаг.

## Транспорты

### stdio

```powershell
node src/cli.mjs mcp --root <проект> --tasks-dir <каталог задач> --skills-dir <каталог скиллов> --project <id>
```

Обмен — по одному JSON-RPC сообщению на строку (`initialize`, `tools/list`, `tools/call`, уведомления). В stdout идёт только протокол.

### HTTP JSON-RPC

```powershell
node src/cli.mjs serve --host 127.0.0.1 --port 3737 --root <проект> --project <id>
```

- `GET /health` — проверка доступности;
- `POST /mcp` — JSON-RPC запросы;
- если задан `AGENT_MODES_MCP_TOKEN`, требуется `Authorization: Bearer <token>`;
- bind на не-loopback адрес без токена запрещён;
- это минимальный HTTP JSON-RPC транспорт, а не полная реализация Streamable HTTP/SSE.

## Skill Hub

Локальный store: `AGENT_MODES_SKILLS_DIR` или `~/.agent-modes/skills`. Активные проверенные скиллы лежат в `<store>/<id>/`, карантин — в `<store>/.quarantine/<id>/`.

### Как искать и добирать

```powershell
node src/cli.mjs skills list
node src/cli.mjs skills search --query "pdf text extraction"
node src/cli.mjs skills ensure --query "pdf text extraction" --target "pdf text extraction" --repo owner/repo --path skills/pdf --ref <commit-sha>
node src/cli.mjs skills acquire --repo owner/repo --path skills/pdf --ref <commit-sha> --target "pdf text extraction"
```

В MCP: `search_skills`, `ensure_skill`, `acquire_skill`. `ensure_skill` сначала ищет локально; если скилла нет и передан `source`, требует активный `routeId` и запускает загрузку.

### Что происходит при загрузке с GitHub

1. `GET /repos/{repo}/commits/{ref}` — ref фиксируется до конкретного 40-символьного commit SHA.
2. `GET /repos/{repo}/git/trees/{sha}?recursive=1` — берутся только `blob` внутри указанного пути; символические ссылки и submodule запрещены.
3. Файлы скачиваются через `raw.githubusercontent.com` в карантин. Лимиты: до 40 файлов, до 200 КБ на файл, до 1.5 МБ суммарно.
4. `SKILL.md` обязателен; из frontmatter извлекаются `name` и `description`.
5. **Сканирование безопасности:** статические правила ищут pipe-to-shell, encoded PowerShell, prompt injection, доступ к ключам/`.env`, разрушительные команды, динамическое исполнение, установку пакетов, base64-декодирование, destructive git, бинарные файлы.
6. **Лицензия:** определяется по файлам `LICENSE`/`COPYING` в скилле и в корне репозитория. Автоматически допустимы `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`.
7. **Целевое соответствие:** лексическое сопоставление `target` с `SKILL.md` (стемминг по префиксу, порог 0.34). Это базовая проверка, а не доказательство смысла; для сложных задач нужен дополнительный обзор или eval.
8. **Решение:**
   - `verified` — высокий риск не найден, лицензия допустима, цель совпадает → при `autoInstall` копируется в активный store;
   - `needs_approval` — есть medium-находки или неизвестная/недопустимая лицензия → остаётся в карантине, не ищется локально;
   - `rejected` — high-риск или несовпадение цели → не активируется.

Содержимое скилла при загрузке **не исполняется**. Переменная `GITHUB_TOKEN` используется для API-запросов и не логируется.

### Без сервера и без сети

- Без центрального сервера: локальный store + stdio MCP/CLI; поиск и установка работают без внешнего сервиса.
- Без сети: уже установленные и закэшированные скиллы доступны; новый скилл с GitHub скачать нельзя. `ensure_skill` вернёт `skill_gap` или ошибку загрузки — это честный отказ, а не имитация.
- С сервером: HTTP MCP может работать как общий сервис с общим `--tasks-dir`/`--skills-dir`; аутентификация — bearer-токен.

## Переменные окружения

- `AGENT_MODES_HOME` — корень библиотеки;
- `AGENT_MODES_PROJECT` — id проекта;
- `AGENT_MODES_TASKS_DIR` — каталог состояния;
- `AGENT_MODES_SKILLS_DIR` — каталог Skill Hub;
- `AGENT_MODES_MCP_TOKEN` — bearer-токен для HTTP MCP;
- `GITHUB_TOKEN` — опциональный токен GitHub API.
