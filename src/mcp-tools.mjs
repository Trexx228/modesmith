import { translateToolDefinitions } from './i18n.mjs';

export function toolDefinitions(lang = 'ru') {
  const tools = [
    {
      name: 'get_phase',
      description: 'Read-only: текущая фаза проекта и её владелец (внешняя среда BB/OpenCode или локальный fallback).',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_capabilities',
      description: 'Read-only: матрица возможностей среды (native / adapter / fallback / unavailable) без изменения состояния.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_audit_status',
      description: 'Read-only: сводка задач и целостность hash-chain route-log.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'list_dir',
      description: 'Read-only: список файлов и каталогов внутри корня проекта с учётом политики чтения.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Относительный путь; по умолчанию "."' } },
      },
    },
    {
      name: 'read_file',
      description: 'Read-only: прочитать текстовый файл внутри корня проекта с учётом политики чтения и лимита байт. Для больших файлов и диапазонов строк предпочитай read_range — он не тянет файл целиком в контекст.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          maxBytes: { type: 'number', description: 'Лимит байт (по умолчанию 200000, максимум 1048576)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'read_range',
      description: 'Read-only: прочитать диапазон строк текстового файла внутри проекта с учётом политики чтения; потоково доходит до нужных строк даже в больших файлах и экономит контекст по сравнению с read_file. Возвращает content выбранных строк, точный totalLines, bytesTruncated/truncated; maxBytes ограничивает только возвращаемый диапазон.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          startLine: { type: 'number', description: 'Первая строка (с 1, по умолчанию 1)' },
          endLine: { type: 'number', description: 'Последняя строка включительно; по умолчанию startLine+maxLines-1' },
          maxLines: { type: 'number', description: 'Лимит строк, если endLine не задан (по умолчанию 200, максимум 1000)' },
          numbers: { type: 'boolean', description: 'Нумеровать строки в content (по умолчанию false)' },
          maxBytes: { type: 'number', description: 'Лимит байт (по умолчанию 100000, максимум 1048576)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: 'Read-only: буквальный поиск подстроки по текстовым файлам проекта с учётом политики чтения. Для regex, glob-фильтра и контекста используй search_regex.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          path: { type: 'string', description: 'Стартовый каталог, по умолчанию "."' },
          maxResults: { type: 'number', description: 'Максимум совпадений (по умолчанию 50, максимум 200)' },
        },
        required: ['query'],
      },
    },
    {
      name: 'search_regex',
      description: 'Read-only: поиск по регулярному выражению по текстовым файлам проекта с учётом политики чтения; поддерживает contextLines (0..5), caseSensitive и glob-фильтр (*, ?).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Регулярное выражение (до 300 символов)' },
          path: { type: 'string', description: 'Стартовый каталог, по умолчанию "."' },
          maxResults: { type: 'number', description: 'Максимум совпадений (по умолчанию 50, максимум 200)' },
          contextLines: { type: 'number', description: 'Строк контекста до/после (0..5, по умолчанию 0)' },
          caseSensitive: { type: 'boolean', description: 'Учитывать регистр (по умолчанию false)' },
          glob: { type: 'string', description: 'Фильтр путей, например "*.ts" или "src/**/*.mjs"' },
        },
        required: ['query'],
      },
    },
    {
      name: 'project_map',
      description: 'Read-only: компактная карта проекта — файлы, размеры, заголовки и символы; учитывает политику чтения и пропускает секреты, бинарники и запрещённые пути.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Стартовый каталог для карты (по умолчанию ".")' },
          maxFiles: { type: 'number', description: 'Максимум файлов в карте (по умолчанию 40, максимум 200)' },
          includeSymbols: { type: 'boolean', description: 'Включать заголовки и символы (по умолчанию true)' },
        },
      },
    },
    {
      name: 'search_snippets',
      description: 'Read-only: точечный поиск по локальному индексу проекта: сниппеты строк с контекстом, ближайшим заголовком/символом и диапазоном строк для read_range.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Строка поиска (1..200 символов)' },
          path: { type: 'string', description: 'Стартовый каталог для поиска (по умолчанию ".")' },
          maxResults: { type: 'number', description: 'Максимум совпадений (по умолчанию 20, максимум 100)' },
          contextLines: { type: 'number', description: 'Строк контекста до/после (0..3, по умолчанию 1)' },
          caseSensitive: { type: 'boolean', description: 'Учитывать регистр при поиске (по умолчанию false)' },
          glob: { type: 'string', description: 'Фильтр путей для сниппетов, например "*.md" или "src/**/*.js"' },
        },
        required: ['query'],
      },
    },
    {
      name: 'list_methods',
      description: 'Read-only: список методов из курируемой библиотеки (можно фильтровать по domain).',
      inputSchema: { type: 'object', properties: { domain: { type: 'string' } } },
    },
    {
      name: 'search_methods',
      description: 'Read-only: найти методы/чек-листы по запросу и/или домену.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' }, domain: { type: 'string' } },
        required: ['query'],
      },
    },
    {
      name: 'get_method',
      description: 'Read-only: карточка метода с шагами, антипаттернами, критериями качества и источниками.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
    {
      name: 'methods_due',
      description: 'Read-only: ревизионный отчёт по методам (просроченные ревизии и статусы).',
      inputSchema: { type: 'object', properties: { now: { type: 'string', description: 'Дата YYYY-MM-DD' } } },
    },
    {
      name: 'plan_task',
      description: 'Read-only планирование: определяет режим, этап, область, пакеты качества, нужные документы и вопросы. Ничего не пишет и не выдаёт routeId. Вызывайте в Plan mode; proposal — объект с action/object/confidence/scope/inputs/alternatives.',
      inputSchema: {
        type: 'object',
        properties: {
          proposal: { type: 'object', description: 'Карточка слотов (JSON-объект): action, object, confidence, scope, inputs, alternatives. Пример: {"action":"change","object":"config","confidence":0.9,"scope":{"area":"app"},"inputs":{"key":"value"},"alternatives":[{"action":"fix","object":"bug"}]}. action/object — только id из словаря (например fix/bug, add/feature, review/code, change/docs, produce/text); confidence — число 0..1; scope — {"area":"id"} или {"targets":["путь"]}; inputs — объект {"ключ":"значение"}; alternatives — массив объектов {"action":"...","object":"..."}.' },
          project: { type: 'string', description: 'id проекта; обычно определяется из сессии/каталога' },
          explain: { type: 'boolean', description: 'Добавить decision.explanation с трассировкой решения' },
        },
        required: ['proposal'],
      },
    },
    {
      name: 'route_task',
      description: 'Build mode: валидирует карточку маршрута, сохраняет задачу и выдаёт routeId, без которого шлюз не выполнит побочные действия. Вызывайте первым перед работой в Build. В Plan (включая внешнюю Plan-фазу BB/OpenCode) недоступно — используйте plan_task или переключите ADE в Build.',
      inputSchema: {
        type: 'object',
        properties: {
          proposal: { type: 'object', description: 'Та же карточка слотов, что и в plan_task (JSON-объект): action/object/confidence/scope/inputs/alternatives; пример: {"action":"fix","object":"bug","confidence":0.9,"scope":{"area":"app"},"inputs":{},"alternatives":[]}.' },
          project: { type: 'string' },
          taskId: { type: 'string', description: 'id существующей задачи при уточнении/продолжении' },
          explain: { type: 'boolean', description: 'Добавить decision.explanation с трассировкой решения' },
        },
        required: ['proposal'],
      },
    },
    {
      name: 'get_task',
      description: 'Показать состояние задачи по taskId и блок nextStep «что дальше» (read-only).',
      inputSchema: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
    },
    {
      name: 'list_tasks',
      description: 'Список задач в каталоге состояния (read-only).',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'advance_task',
      description: 'Сдать текущий этап с evidence. Требует routeId и taskId. Можно передать commandId: команда выполнится через шлюз exec_command на этом routeId, а машинное evidence (test_result/check/verify_result/build_result) запишется автоматически без ручной сборки JSON. Остальные evidence передаются в evidence.',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          routeId: { type: 'string' },
          evidence: { type: 'object', description: 'Текстовое/структурированное evidence для не-машинных ключей; можно не передавать' },
          note: { type: 'string' },
          commandId: { type: 'string', description: 'Необязательно: именованная команда project.commands[commandId] через шлюз перед сдачей этапа' },
          secrets: { type: 'array', items: { type: 'string' }, description: 'Имена секретов vault для commandId' },
        },
        required: ['taskId', 'routeId'],
      },
    },
    {
      name: 'request_approval',
      description: 'Создать запрос на подтверждение пользователя (pending). Сам ничего не разрешает: grant появляется только после approve пользователем в CLI/UI.',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          routeId: { type: 'string' },
          action: { type: 'string', description: 'write, local-exec, transition, deploy...' },
          scope: { type: 'string', description: 'Что именно разрешено, например src/ или *' },
          note: { type: 'string' },
          details: {
            type: 'object',
            description: 'Карточка для человека: summary, targets (список файлов/путей), diff (фрагмент до 20000 символов)',
            properties: {
              summary: { type: 'string' },
              targets: { type: 'array', items: { type: 'string' } },
              diff: { type: 'string' },
            },
          },
        },
        required: ['taskId', 'routeId', 'action', 'scope'],
      },
    },
    {
      name: 'transition_task',
      description: 'Перейти в другой режим по таблице transitions. Требует routeId; при requiresApproval также approved=true и grant, подтверждённый пользователем (approve CLI/UI после request_approval).',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          routeId: { type: 'string' },
          toMode: { type: 'string' },
          reason: { type: 'string' },
          approved: { type: 'boolean' },
          grant: { type: 'string' },
          area: { type: 'string' },
          inputs: { type: 'object' },
        },
        required: ['taskId', 'routeId', 'toMode', 'reason'],
      },
    },
    {
      name: 'write_file',
      description: 'Единственная точка записи файлов через шлюз. Требует Build-фазу, активный routeId, разрешение write у режима и policy allow; путь только относительный внутри корня проекта. Для небольших правок существующего файла используй edit_file вместо полной перезаписи.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          path: { type: 'string', description: 'Относительный путь внутри корня проекта' },
          content: { type: 'string' },
        },
        required: ['routeId', 'path', 'content'],
      },
    },
    {
      name: 'edit_file',
      description: 'Build mode: точечное редактирование существующего файла через шлюз. Принимает edits — массив правок {oldText, newText, all?}; oldText должен встречаться один раз (или all:true). Те же routeId/write permission/policy/approval/скиллы и backup/rollback, что у write_file; событие gateway_edit.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          path: { type: 'string', description: 'Относительный путь внутри корня проекта' },
          edits: {
            type: 'array',
            description: 'Точечные замены: [{oldText, newText, all?}]',
            items: {
              type: 'object',
              properties: {
                oldText: { type: 'string' },
                newText: { type: 'string' },
                all: { type: 'boolean', description: 'Заменить все вхождения oldText (по умолчанию требуется единственное)' },
              },
              required: ['oldText', 'newText'],
            },
          },
        },
        required: ['routeId', 'path', 'edits'],
      },
    },
    {
      name: 'verify_evidence',
      description: 'Read-only проверка evidence перед сдачей этапа: обязательные ключи, машинное evidence gateway_exec, секреты и свежесть file-артефактов после последней записи; возвращает verified, checks и blockers.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          taskId: { type: 'string' },
          evidence: { type: 'object' },
          note: { type: 'string' },
          commandId: { type: 'string' },
          requireFreshAfterWrite: { type: 'boolean' },
          scanSecretPatterns: { type: 'boolean' },
        },
        required: ['routeId'],
      },
    },
    {
      name: 'preview_changes',
      description: 'Read-only dry-run для набора изменений: diff, policy, размеры и недостающие approvals/skills; ничего не пишет и не расходует гранты.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string', description: 'Необязательный routeId: включает проверку approvals и загрузки скиллов' },
          changes: {
            type: 'array',
            description: 'Список изменений {path, content|edits}',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: 'Относительный путь внутри корня проекта' },
                content: { type: 'string', description: 'Полное содержимое для записи' },
                edits: { type: 'array', description: 'Точечные замены: [{oldText, newText, all?}]', items: { type: 'object', properties: { oldText: { type: 'string' }, newText: { type: 'string' }, all: { type: 'boolean' } }, required: ['oldText', 'newText'] } },
              },
              required: ['path'],
            },
          },
        },
        required: ['changes'],
      },
    },
    {
      name: 'apply_changes',
      description: 'Build mode: атомарно применить несколько записей/правок через шлюз: один changeSetId, backup/rollback, один approval со списком путей, событие gateway_changes.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          changes: {
            type: 'array',
            description: 'Список изменений {path, content|edits}',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: 'Относительный путь внутри корня проекта' },
                content: { type: 'string', description: 'Полное содержимое для записи' },
                edits: { type: 'array', description: 'Точечные замены: [{oldText, newText, all?}]', items: { type: 'object', properties: { oldText: { type: 'string' }, newText: { type: 'string' }, all: { type: 'boolean' } }, required: ['oldText', 'newText'] } },
              },
              required: ['path'],
            },
          },
        },
        required: ['routeId', 'changes'],
      },
    },
    {
      name: 'exec_command',
      description: 'Экспериментально: запустить именованную команду из project.commands[key] (на хосте или в контейнере по exec.isolation, по умолчанию auto). Требует Build-фазу, routeId, право local-exec, явный policy allow и approval, если его требует проект. Секреты из экспериментального vault передаются именами и редактируются в выводе.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          commandId: { type: 'string', description: 'Ключ из commands профиля проекта' },
          secrets: { type: 'array', items: { type: 'string' }, description: 'Экспериментально: имена секретов локального vault для инъекции в окружение процесса' },
        },
        required: ['routeId', 'commandId'],
      },
    },
    {
      name: 'network_request',
      description: 'Build mode: HTTP-запрос через шлюз политик. Требует routeId, право network-request или network, network.allow/deny политики (URL/домены) и approval при ownerGate/requiresApprovalFor; редиректы не следуются, секреты в истории редактируются.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          url: { type: 'string', description: 'Абсолютный http(s) URL запроса' },
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'], description: 'HTTP-метод: GET, POST, PUT или DELETE' },
          headers: { type: 'object', description: 'Заголовки запроса (имя: строка)' },
          body: { description: 'Тело запроса: строка, JSON-объект или массив' },
        },
        required: ['routeId', 'url', 'method'],
      },
    },
    {
      name: 'deploy_command',
      description: 'Build mode: запустить deploy-команду из project.commands[key] через шлюз политик. Требует routeId, право deploy, явный policy allow, обязательное одноразовое approval с action="deploy" и загрузку обязательных скиллов. Аргументы экранируются, секреты vault передаются по именам и редактируются в выводе и истории (gateway_deploy).',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          commandId: { type: 'string', description: 'Ключ из commands профиля проекта' },
          args: { type: 'array', items: { type: 'string' }, description: 'Аргументы команды (экранируются при сборке командной строки)' },
          secrets: { type: 'array', items: { type: 'string' }, description: 'Экспериментально: имена секретов локального vault для инъекции в окружение процесса' },
        },
        required: ['routeId', 'commandId'],
      },
    },
    {
      name: 'publish_command',
      description: 'Build mode: запустить publish-команду из project.commands[key] через шлюз политик. Требует routeId, право publish, явный policy allow, обязательное одноразовое approval с action="publish" и загрузку обязательных скиллов. Аргументы экранируются, секреты vault передаются по именам и редактируются в выводе и истории (gateway_publish).',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          commandId: { type: 'string', description: 'Ключ из commands профиля проекта' },
          args: { type: 'array', items: { type: 'string' }, description: 'Аргументы команды (экранируются при сборке командной строки)' },
          secrets: { type: 'array', items: { type: 'string' }, description: 'Экспериментально: имена секретов локального vault для инъекции в окружение процесса' },
        },
        required: ['routeId', 'commandId'],
      },
    },
    {
      name: 'search_skills',
      description: 'Найти встроенные и локальные проверенные скиллы по запросу (офлайн).',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
    {
      name: 'list_skills',
      description: 'Read-only: список установленных и встроенных скиллов с признаком bundled.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_skill',
      description: 'Read-only: прочитать SKILL.md или файл из манифеста скилла по id (необязательный file, например references/rubric.md). С routeId фиксирует загрузку SKILL.md в задаче (нужно для write_file/exec_command).',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          file: { type: 'string', description: 'Необязательный файл из манифеста скилла; по умолчанию SKILL.md.' },
          routeId: { type: 'string' },
          taskId: { type: 'string' },
        },
        required: ['id'],
      },
    },
    {
      name: 'get_stage_briefing',
      description: 'Один вызов на этап по активному routeId: проверяет целостность и фиксирует загрузку обязательных скиллов, возвращает ядро SKILL.md новых скиллов (уже загруженные — contentOmitted:true, полный текст через get_skill), карточки методов этапа, обязательные evidence, следующий этап и чек-лист готовности к записи.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string', description: 'Активный routeId задачи' },
        },
        required: ['routeId'],
      },
    },
  ];
  return translateToolDefinitions(tools, lang);
}
