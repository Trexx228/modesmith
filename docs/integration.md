# Интеграция в рабочие проекты

В этом репозитории библиотека и профили подготовлены, но `AGENTS.md` и `.agent/` четырёх проектов ещё не изменялись. Ниже — порядок подключения. Проектные правила, существующие роутеры и owner gate остаются в силе; наша система добавляет слой «режим + этап + планка качества + состояние», а не заменяет их.

## 1. Закрепите библиотеку в постоянном месте

Текущий каталог — рабочая папка треда. Для реального использования скопируйте или сделайте отдельный проект из этой библиотеки в постоянном месте и задайте переменную окружения:

```powershell
$env:AGENT_MODES_HOME = '<постоянный путь к modesmith>'
```

в профиле PowerShell или в конфигурации среды, откуда запускаются агенты. Без переменной CLI использует каталог, из которого запущен `src/cli.mjs`; в командах из `ROUTER.md` используется `<MODES_HOME>`.

Чтобы проект и его worktree определялись без ручного `--project`, добавьте маркер в репозиторий (с разрешения владельца):

```powershell
node <MODES_HOME>\src\cli.mjs init-project --project devops-academy --root <путь к репозиторию> --dry-run
node <MODES_HOME>\src\cli.mjs init-project --project devops-academy --root <путь к репозиторию>
```

Маркер `.agent/modes/project.json` коммитится вместе с проектом и работает во всех worktree. Если маркер пока не добавлен, определение идёт по git remote `origin` и имени каталога.

## 2. Добавьте короткий блок в `AGENTS.md` проекта

Блок должен стоять до описания обычного стартового протокола, чтобы агент сначала построил маршрут, а затем выполнил проектные правила. Пример:

```markdown
## Агентские режимы (ModeSmith)

Перед рабочей задачей прочитай `<MODES_HOME>/ROUTER.md` и действуй по нему.
Карточку слотов заполняй по `<MODES_HOME>/catalog/routing/classifier-guide.md`.
Режим определяй через `node "<MODES_HOME>\src\cli.mjs" route ...`, состояние веди
в `.agent/modes/tasks`, разрешения фиксируй через `approve`, evidence сдавай через `advance`.
Этот протокол не отменяет правила ниже, существующий `.agent/router.mjs` и owner gate.
При расхождении приоритет у правил проекта.
```

После этого агент при первом запросе получает режим, этап и список документов (`decision.docs`), а затем всё равно выполняет проектный стартовый протокол.

### Если ADE поддерживает MCP

Вместо CLI-блока можно подключить `node <MODES_HOME>\src\cli.mjs mcp --root <проект> --project <id>` как stdio MCP-сервер (или `serve` как HTTP JSON-RPC для общего контура). В строгом режиме:

- в Plan mode агенту доступны только read-only инструменты (`plan_task`, `get_task`, `list_dir`, `read_file`, `search_files`, `get_phase`, `search_skills`);
- фаза по умолчанию `plan`; Build включается только пользователем из терминала: `node <MODES_HOME>\src\cli.mjs phase set build --root <проект>`; MCP-инструмента смены фазы нет;
- в Build mode изменяющие действия идут через `route_task` → `routeId` → `write_file` / `exec_command` / `advance_task` / `acquire_skill`;
- `exec_command` запускает только именованные команды из профиля проекта; для docker/podman используется контейнер, иначе нужен явный `exec.allowUnsandboxed` в `.agent/modes/policy.json` (host-режим без изоляции);
- секреты хранятся в vault (`secrets init/set`, `MODESMITH_VAULT_PASSPHRASE`) и передаются в `exec_command` только по именам;
- нативные write/shell-инструменты ADE отключаются или также проходят через шлюз, иначе гарантия «нельзя забыть» не действует;
- для owner-gate проектов перед `write_file` нужен `approve_task` с `action: "write"` и `scope` пути, перед `exec_command` — с `action: "local-exec"` и `scope` команды;
- Skill Hub: при отсутствии скилла `ensure_skill`/`acquire_skill` с `routeId` загружает кандидата с GitHub в карантин, проверяет и активирует только `verified`.

Подробности протокола и ограничения — [docs/mcp-gateway-skills.md](mcp-gateway-skills.md).

## 3. Особенности по проектам

### `marxism-academy`

- **Профиль:** `catalog/projects/marxism-academy.json`; области `app` (Android) и `content` (контент и книжный конвейер); пакеты `android`, `content`, `data`.
- **Порядок:** маршрут → прочитать `docs`, включая профиль → выполнить проектный порядок чтения (`docs/development.md`, `tasks/current.md`, `docs/plan.md`, `docs/changelog.md`, `.agent/README.md`, применимые `metod-*`) → только после явного разрешения владельца любые записи, сборка, тесты и git.
- **Гарант:** на этапе `release-gate/checks` дополнительно к `checks` требуется evidence `release_gate_checks`.
- **Важно:** `.agent/_legacy` и скопированные правила не являются инструкциями; факт в коде/сборке выше старой документации. Наш профиль не отменяет правило «одна задача = одна ветка = один worktree = один коммит».

### `devops-academy`

- **Профиль:** `catalog/projects/devops-academy.json`; области `web`, `content`, `data`; пакеты `web`, `content`, `data`.
- **Порядок:** маршрут → `node .agent/router.mjs --resume` и загрузка правил через проектный роутер → owner gate перед побочными действиями → работа по режиму.
- **Гарант:** на этапе `course-production/package` дополнительно требуется evidence `content_validation` (например, результат `content:validate`).
- **Важно:** профиль не заменяет Rule Library, формат YAML-контента, стабильные `id` блоков, `BlockVersion` и процессы PR. Большие книги/PDF остаются задачей `book-to-course`; наш режим `course-production` задаёт общую планку, но проектная методика `book-to-course` имеет приоритет в этом репозитории.

### `artel`

- **Профиль:** `catalog/projects/artel.json`; области `app`, `content`, `harness`; пакеты `desktop`, `content`.
- **Порядок:** маршрут → `node .agent/router.mjs --resume` / `--session-start` → owner gate → работа в ролях и scope карточки задачи.
- **Гаранты:** `scope_check` требуется на `bug-fix/verify`, `feature-delivery/review`, `security-fix/reaudit`; на `release-gate/checks` — `scope_check`, `port_check`, `verify`.
- **Важно:** task file, ветка, коммит, роль и acceptance остаются проектными. Наши этапы и evidence дополняют task file, но не заменяют `pnpm verify`, `pnpm port:check`, `scope:check` и проектный diff-gate. Изменения `.agent/`, `core/`, `AGENTS.md` требуют подтверждения даже в auto/show.

### `causal-crisis-analysis`

- **Профиль:** `catalog/projects/causal-crisis-analysis.json`; области `data`, `web`; пакеты `data`, `web`.
- **Порядок:** маршрут (указать `inputs.ticket: "CCA-N"`; если ключа нет — роутер вернёт проектный вопрос и попросит его) → `start`/`take` → `guard` → работа по режиму.
- **Гарант:** профиль требует `ticket` формата `^CCA-\d+$` для любого режима; без него маршрут не запускается.
- **Важно:** этапы и evidence нашего роутера не заменяют статусный пайплайн YouTrack и обязательные доказательства для переходов. Ручная проверка владельца и запрет переводить в Done без неё сохраняются. Числа, источники и причинные связи не выдумываются; лицензионный gate, append-only и `AS OF` обязательны.

## 4. Правила безопасного включения

1. Сначала подключите один проект и один режим (например, `bug-fix` или `course-production`) в режиме наблюдения: агент строит маршрут, но выполняет работу по старому процессу и сравнивает решения.
2. Наберите 20–50 реальных фраз, разметьте эталонные решения и карточки слотов, добавьте их в `eval/cases.json`. Прогоните `npm run eval` и `npm run eval:classifier -- --predictions <файл с карточками модели>`; `unsafeAutoProceed` должен быть 0.
3. Только после этого разрешите этапы `advance` как обязательный элемент закрытия задачи.
4. При изменении профиля проекта (новые модули, команды, области) обновляйте соответствующий JSON, запускайте `node src/cli.mjs validate` и `node src/cli.mjs doctor --project <id> --root <путь к репозиторию>`.
5. Не копируйте проектные правила внутрь `MODE.md`: они живут в профиле и в самом репозитории, иначе быстро устареют.
