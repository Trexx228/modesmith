#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  loadLibrary,
  validateLibrary,
  detectProject,
  initProjectMarker,
  initLocalProfile,
  withLocalProjectProfile,
} from './registry.mjs';
import { UserError, RouteInputError, approvalArgs, formatShellCommand } from './util.mjs';
import {
  planTask,
  handleRoute,
  advanceTask,
  transitionTask,
  approveTask,
  rejectApprovalRequest,
  loadTask,
  listTasks,
  pruneTasks,
  defaultTasksDir,
  verifyRouteLog,
  archiveRouteLog,
  routeLogInsights,
  taskNextStep,
  cancelTask,
} from './tasks.mjs';
import { rollbackLastWrite, rollbackChangeSet } from './gateway.mjs';
import { searchLocalSkills, listLocalSkills, defaultSkillsDir, verifyLocalSkills, lintBundledSkills, exportSkillsBundle, importSkillsBundle, BUILTIN_SKILLS_DIR, validateModeSkillRefs, syncOpencodeSkills } from './skills.mjs';
import { createAgentModesContext, startStdioServer } from './mcp.mjs';
import { auditCatalog } from './catalog-audit.mjs';
import { approvalStatus, defaultApprovalFile, initApprovalSecret, readApprovalSecret, verifyApprovalSecret } from './approval-auth.mjs';
import { getPhase, setPhase, resolvePhase } from './phase.mjs';
import { diagnoseMcp, opencodeState, connectOpencode, disconnectOpencode, defaultOpencodeSkillsDir } from './ops.mjs';
import { selfTestProject } from './selftest.mjs';
import { detectCapabilities, capabilitySummary } from './capabilities.mjs';
import { loadEffectivePolicy, migrateProjectIsolation } from './policy.mjs';
import { loadPreferences } from './preferences.mjs';
import { lockMetrics } from './file-lock.mjs';
import { buildMetricsSnapshot, renderPrometheus } from './metrics.mjs';
import {
  resolveLanguage,
  langFromArgv,
  localizeError,
  withLanguageMeta,
  HELP_EN,
} from './i18n.mjs';
import { planSetup, applySetup, diagnoseDoctor } from './setup.mjs';
import { PRODUCT_SCOPE } from './scope.mjs';
import { validateLibrarySchemas } from './schema.mjs';
import {
  MCP_CLIENT_IDS,
  UNIVERSAL_CLIENT_IDS,
  CONNECT_CLIENT_IDS,
  GENERIC_CLIENT_ID,
  connectClient,
  disconnectClient,
  diagnoseClient,
  renderClientConfig,
  genericMcpSnippet,
} from './clients.mjs';
import {
  initVault,
  setSecret,
  listSecretNames,
  removeSecret,
  collectSecretValues,
  defaultVaultFile,
  passphraseFromEnv,
  vaultStatus,
  vaultWarningText,
  isVaultWarningAcknowledged,
  acknowledgeVaultWarning,
} from './secrets.mjs';
import {
  loadMethodCatalog,
  validateMethodCatalog,
  listMethods,
  searchMethods,
  getMethod,
  revisionReport,
  reviewMethod,
  reviewMethods,
  validateModeMethodRefs,
  methodPolicyWarning,
} from './methods.mjs';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_LIBRARY = path.resolve(path.dirname(__filename), '..');

function parseArgv(argv) {
  const positionals = [];
  const options = {};
  const booleanFlags = new Set(['json', 'save', 'approved', 'help', 'version', 'dry-run', 'strict', 'no-strict', 'fail-on-due', 'apply', 'connect', 'all', 'explain', 'selftest', 'due']);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h') {
      options.help = true;
      continue;
    }
    if (token === '-v') {
      options.version = true;
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    let key;
    let value;
    if (eq >= 0) {
      key = token.slice(2, eq);
      value = token.slice(eq + 1);
    } else {
      key = token.slice(2);
      if (booleanFlags.has(key)) {
        value = true;
      } else {
        if (i + 1 >= argv.length) throw new UserError(`Опция --${key} требует значения`, 'BAD_ARGS');
        value = argv[++i];
      }
    }
    if (key === 'evidence' || key === 'input') {
      if (!options[key]) options[key] = [];
      options[key].push(value);
    } else {
      options[key] = value;
    }
  }
  return { positionals, options };
}

let UI_LANG = 'ru';

function printJson(payload, exitCode = 0) {
  const out = withLanguageMeta(payload, UI_LANG);
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  process.exitCode = exitCode;
}

function printVersion() {
  let version = 'unknown';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(DEFAULT_LIBRARY, 'package.json'), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version.trim()) version = pkg.version.trim();
  } catch {
    // Без package.json версия неизвестна, но команда всё равно отвечает.
  }
  process.stdout.write(`${version}\n`);
}

function printHelp() {
  if (UI_LANG === 'en') {
    process.stdout.write(HELP_EN);
    return;
  }
  process.stdout.write(`ModeSmith (modesmith) — роутер и библиотека агентских режимов

Команды:
  validate [--library <dir>]
      Проверить целостность реестра режимов, проектов, пакетов и правил.

  catalog audit [--library <dir>] [--now YYYY-MM-DD] [--overlap-threshold 0.5]
      Аудит каталога: похожие/дублирующиеся режимы, переходы, optional-only
      и дублирующиеся скиллы, неиспользуемые/высокорисковые методы и ревизии.

  projects [--library <dir>]
      Показать профили проектов и доступные области.

  modes [list] [--library <dir>]
  modes show <id> [--library <dir>]
      Показать режимы ModeSmith: описание, права, этапы, скиллы и методы.

  flows [list] [--library <dir>]
  flows show <id> [--library <dir>]
      Показать проработанные флоу: этапы, режимы, правила площадок и шаблоны.

  policy show [--root <dir>]
      Показать эффективную политику: правила read/write/exec/secrets/phase и источник слоёв.

  doctor [--root <dir>] [--project <id>] [--client <id>] [--library <dir>] [--config <file>] [--selftest]
      Проверить конкретную среду: ОС/Node, библиотеку, проект, фазу,
      возможности ADE и настройку MCP-клиентов (opencode|claude|cursor|codex|generic;
      для generic нужен --config <file>). --selftest запускает реальный
      MCP stdio handshake (initialize/tools/list/get_capabilities).
      Предупреждения объясняют, что именно не настроено, и дают команду исправления.

  selftest [--root <dir>] [--project <id>] [--library <dir>] [--timeout-ms <ms>]
      Запустить реальный дочерний MCP stdio сервер и проверить handshake:
      initialize, версию/build библиотеки, обязательные инструменты и
      get_capabilities. Возвращает { ok, checks, tools, missingTools, error }.

  init-project --project <id> --root <dir> [--dry-run] [--library <dir>]
      Записать маркер .agent/modes/project.json в корень проекта, чтобы проект
      определялся из worktree и подкаталогов. Не перезаписывает чужой маркер.

  init-profile [--root <dir>] [--project <id>] [--dry-run]
      Создать локальный .agent/modes/profile.json по фактам проекта (package.json
      scripts, git remote, имя каталога). Не перезаписывает существующий профиль.

  plan --proposal <file|-> [--project <id>] [--explain] [--library <dir>]
      Read-only планирование (Plan mode): возвращает режим, этап, документы,
      вопросы и требования, ничего не записывая и не выдавая routeId.
      --explain добавляет decision.explanation с трассировкой решения.

  route --proposal <file|-> [--project <id>] [--task <id>] [--save] [--explain] [--tasks-dir <dir>]
      Проверить карточку маршрута (action/object/scope/confidence) и получить решение:
      ready | ready_with_assumption | needs_clarification | blocked.
      При сохранении выдаёт routeId для шлюза действий (Build mode).
      --explain добавляет decision.explanation с трассировкой решения.

  advance --task <id> --evidence key=value [--evidence key=value ...] [--note <text>]
          [--evidence-file <json>] [--root <dir>]
      Сдать текущий этап задачи с evidence и перейти к следующему (или завершить).
      Строковое evidence должно быть содержательным; структурированные типы:
      {type:"command",command,exitCode:0,output}, {type:"file",path},
      {type:"url",url}, {type:"text",text}. Файлы проверяются внутри --root
      (по умолчанию текущий каталог), для файла сохраняется SHA-256.

  approve --task <id> --action <action> --scope <scope> [--request <req-id>] [--note <text>]
      Записать разрешение пользователя в журнал задачи и вернуть его id.
      Это команда пользователя (CLI/UI), не MCP-инструмент. Требует пользовательский
      секрет MODESMITH_APPROVAL_SECRET, сверенный с approval-конфигом (см. approval init).
      Если агент создал pending-запрос через request_approval, передайте --request <id>.
      Для перехода, требующего подтверждения: --action transition --scope <режим>.

  reject --task <id> --request <req-id> [--note <text>]
      Отклонить pending-запрос подтверждения от имени пользователя: grant не
      создаётся, запрос помечается отклонённым (cancelledAt). Требует тот же секрет.

  approval init|status [--file <path>]
      Настроить/проверить пользовательский approval-секрет. init читает
      MODESMITH_APPROVAL_SECRET (минимум 8 символов) и пишет только scrypt-хеш
      в ~/.modesmith/approval.json (или MODESMITH_APPROVAL_FILE/--file).

  transition --task <id> --to <mode> --reason <text> [--approved] [--area <id>]
             [--grant <approval-id>] [--input key=value ...]
      Перейти в другой режим по таблице transitions (с проверкой подтверждения).
      Если новый режим требует область, а она не определена, укажи --area.
      Обязательные входы целевого режима проверяются; недостающие передай через --input
      (значение может быть JSON, например --input "sources=[\"docs/reference\"]").
      Для перехода с подтверждением нужны --approved и --grant из команды approve.

  capabilities [--root <dir>]
      Проверить доступные функции среды (BB, OpenCode, vault) и
      показать матрицу: native / adapter / fallback / unavailable. Ничего не меняет.

  preferences show [--root <dir>]
      Показать эффективные пользовательские предпочтения (язык, skillsDir,
      autoProfile, statusVerbosity) и источник каждого слоя:
      default -> server -> user -> project -> environment -> session.

  migrate-isolation [--root <dir>] [--mode auto|docker|none] [--apply]
      Добавить exec.isolation в существующий .agent/modes/policy.json (dry-run по умолчанию;
      новые проекты получают default auto).

  setup plan [--root <dir>] [--library <dir>] [--config <file>]
  setup apply [--root <dir>] [--apply] [--connect] [--client <id>] [--project <id>]
      План настройки проекта (локальный профиль, policy, MCP) и идемпотентное
      применение: по умолчанию dry-run; --apply создаёт профиль, --connect
      настраивает MCP для opencode (по умолчанию) или --client claude|cursor|codex|generic.

  mcp-config [--client claude|cursor|codex|generic] [--root <dir>] [--library <dir>]
             [--project <id>] [--profile <file>]
      Сгенерировать конфиг MCP (без записи на диск): .mcp.json для Claude Code,
      .cursor/mcp.json для Cursor, managed-блок TOML для Codex или общий JSON.

  mcp-status [--client opencode|claude|cursor|codex|generic] [--root <dir>] [--library <dir>]
             [--config <file>] [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>]
      Проверить MCP-конфиг клиента, скилл modesmith-router и (для OpenCode)
      живые heartbeat-процессы: текущая сборка, устаревшие процессы, предупреждения.

  opencode-state [--root <dir>] [--config <file>]
      Вернуть стабильное состояние OpenCode для GUI-плагина (schemaVersion 1):
      configured, strict, preferStrict, configValid, health и предупреждения;
      конфиг читает только ядро ModeSmith, без записи в opencode.json.

  connect opencode [--root <dir>] [--project <id>] [--profile <file>]
                   [--config <file>] [--dry-run] [--no-strict]
      Записать mcp.modesmith в opencode.json (с бэкапом и без потери других ключей),
      выставить AGENT_MODES_PHASE=build, OPENCODE=1 и по умолчанию strict deny-правила для
      нативных OpenCode actions shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory.
      --no-strict отключает deny-правила (не рекомендуется: нативные инструменты обойдут шлюз).
  connect claude|cursor|codex|generic [--root <dir>] [--library <dir>] [--project <id>]
                              [--profile <file>] [--config <file>] [--format json|toml]
                              [--top-key <key>] [--type <stdio>] [--skill <file>] [--dry-run]
      Записать MCP-конфиг клиента в проект (.mcp.json, .cursor/mcp.json или
      managed-блок .codex/config.toml) и скилл modesmith-router; generic --config <file>
      подключает любой MCP-совместимый ADE (JSON mcpServers/servers или managed TOML).
      С бэкапом и без потери чужих ключей. --dry-run только показывает результат.

  disconnect opencode [--config <file>] [--dry-run]
  disconnect claude|cursor|codex|generic [--root <dir>] [--config <file>] [--format json|toml]
                                         [--top-key <key>] [--type <stdio>] [--skill <file>] [--dry-run]
      Удалить запись modesmith и установленный скилл modesmith-router (чужие
      ключи и конфиг проекта не трогаются).

  phase show [--root <dir>]
  phase set <plan|build> [--root <dir>]
      Показать или переключить локальную фазу проекта. Если фазой управляет
      внешняя среда (BB/OpenCode), показывается её владелец, а set отклоняется.
      Встроенный phase.json — fallback; по умолчанию фаза plan.

  status [--root <dir>] [--skills-dir <dir>] [--project <id>]
      Показать проект, фазу, эффективную политику, vault и каталоги состояния/скиллов.

  secrets init|set <name>|list|remove <name> [--vault <file>]   (EXPERIMENTAL)
      Экспериментальный локальный зашифрованный vault секретов (AES-256-GCM,
      парольная фраза из MODESMITH_VAULT_PASSPHRASE). Только fallback: своя
      криптография без OS keychain, аудит не проводился; предпочтительно
      использовать секреты ADE/окружения. set читает значение из stdin и не печатает его.

  methods domains
  methods list [--domain <id>]
  methods search --query <text> [--domain <id>]
  methods show <method-id>
  methods due [--now YYYY-MM-DD] [--fail-on-due]
  methods review <method-id>... --note "<что проверено>" [--interval-days 180] [--status active|stale|deprecated] [--now YYYY-MM-DD] [--dry-run]
  methods review --due --note "<что проверено>" [--dry-run] [--interval-days 180] [--status active|stale|deprecated] [--now YYYY-MM-DD]
      Ревизия одного/нескольких методов или всех просроченных (--due); --dry-run только показывает выбор.
      Курируемая библиотека методов: домены, поиск, карточки и ревизия.
      review обновляет дату проверки и следующую дату ревизии в доменном паке.

  audit verify [--tasks-dir <dir>]
      Проверить hash-chain журнала route-log.jsonl на подмену/разрыв.
  audit report [--tasks-dir <dir>]
      Сводка по задачам (статусы/режимы/проекты) и целостности аудита.
  audit insights [--tasks-dir <dir>]
      Офлайн-сводка по проверенному route-log: статусы, причины, режимы,
      проекты, уверенность и доли уточнений/блокировок (без текста фраз).
  audit archive [--tasks-dir <dir>] [--apply]
      Перенести проверенный журнал в tasks/archive/route-log-*.jsonl и начать новый
      (dry-run по умолчанию; --apply выполняет перенос, аудит не удаляется).
  metrics [--tasks-dir <dir>] [--format prometheus|json]
      Снимок состояния для мониторинга: задачи, события gateway_*, аудит и метрики
      блокировок в формате Prometheus text exposition (или JSON).

  task list
  task show --task <id>
  task pending
      Список ожидающих подтверждений (request_approval) с готовой командой approve.
  task cancel --task <id> [--reason "<причина>"]
      Отменить активную задачу: закрыть её, обнулить routeId и pending approvals.
  task prune [--older-than-days 90] [--status completed,blocked,cancelled] [--apply]
      Перенести старые завершённые/заблокированные/отменённые задачи в archive/tasks/ (по умолчанию dry-run).

  rollback --task <id> [--write-id <id> | --change-set <id>] [--root <dir>] [--tasks-dir <dir>]
      Откатить последнюю (или указанную) запись write_file: вернуть прежнее
      содержимое из резервной копии или удалить созданный файл (проверяет policy).

  skills list [--skills-dir <dir>]
  skills sync opencode [--root <dir>] [--skills-dir <dir>] [--opencode-skills-dir <dir>] [--dry-run] [--all]
      Синхронизировать проверенные скиллы ModeSmith (встроенные + store) в
      <opencodeSkillsDir>/modesmith/<id>/SKILL.md, чтобы OpenCode видел их нативно.
  skills search --query <text> [--skills-dir <dir>]
  skills verify [--skills-dir <dir>]
      Проверить установленные скиллы по манифесту record.files (SHA-256/размер).
  skills export --file <bundle.json> [--skills-dir <dir>]
  skills import --file <bundle.json> [--skills-dir <dir>]
      Офлайн-перенос verified-скиллов между store/архивом с проверкой манифеста.

  mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
      Запустить MCP-сервер (stdio) с инструментами планирования, маршрута,
      шлюза записи, задач и встроенного каталога скиллов.

Общие опции:
  --lang ru|en        язык интерфейса (справка, ошибки, сообщения); каталог остаётся русским
  --tasks-dir <dir>   каталог состояния (по умолчанию .agent/modes/tasks в cwd
                      или AGENT_MODES_TASKS_DIR)
  --skills-dir <dir>  локальный store скиллов (по умолчанию AGENT_MODES_SKILLS_DIR
                      или ~/.modesmith/skills)
  --library <dir>     корень библиотеки (по умолчанию AGENT_MODES_HOME или каталог проекта)
  --help, -h          показать эту справку
  --version, -v       показать версию ModeSmith
`);
}

function loadCliLibrary(options, rootDir = process.cwd()) {
  const lib = withLocalProjectProfile(loadLibrary(libraryRoot(options)), rootDir);
  const report = validateLibrary(lib);
  if (!report.ok) throw new UserError(`Реестр ModeSmith невалиден: ${report.errors.join('; ')}`, 'INVALID_LIBRARY');
  return lib;
}

function libraryRoot(options) {
  return path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? DEFAULT_LIBRARY);
}

function tasksDir(options) {
  return path.resolve(
    options['tasks-dir'] ?? process.env.AGENT_MODES_TASKS_DIR ?? defaultTasksDir(process.cwd()),
  );
}

function readJsonInput(file) {
  let raw;
  try {
    raw = file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(file), 'utf8');
  } catch (error) {
    throw new UserError(`Не удалось прочитать файл карточки "${file}": ${error.message}`, 'BAD_PROPOSAL_FILE');
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Карточка маршрута не является валидным JSON: ${error.message}`, 'BAD_PROPOSAL_JSON');
  }
}

function cmdValidate(options) {
  const root = libraryRoot(options);
  const lib = loadLibrary(root);
  const report = validateLibrary(lib);
  let methodsReport = { ok: true, errors: [] };
  let catalog = null;
  try {
    catalog = loadMethodCatalog(root);
    methodsReport = validateMethodCatalog(catalog);
    if (methodsReport.ok) {
      const refsReport = validateModeMethodRefs(lib, catalog);
      methodsReport = { ok: refsReport.ok, errors: [...methodsReport.errors, ...refsReport.errors] };
    }
  } catch (error) {
    methodsReport = { ok: false, errors: [error.message] };
  }
  const skillRefsReport = validateModeSkillRefs(lib);
  const bundledSkillsReport = verifyLocalSkills({ skillsDir: path.join(root, 'catalog', 'skills') });
  const skillsLintReport = lintBundledSkills({ builtinSkillsDir: path.join(root, 'catalog', 'skills') });
  const schemasReport = validateLibrarySchemas(root);
  const skillErrors = [
    ...skillRefsReport.errors,
    ...bundledSkillsReport.issues.map((issue) => `skill ${issue.id}: ${issue.code}${issue.path ? ` (${issue.path})` : ''}`),
    ...skillsLintReport.issues.map((issue) => `skills lint: ${issue}`),
    ...schemasReport.errors.map((issue) => `schema: ${issue}`),
  ];
  const errors = [...report.errors, ...methodsReport.errors, ...skillErrors];
  const ok = report.ok && methodsReport.ok && skillRefsReport.ok && bundledSkillsReport.ok && skillsLintReport.ok && schemasReport.ok;
  printJson(
    {
      ok,
      library: lib.root,
      counts: {
        modes: Object.keys(lib.modes).length,
        packs: Object.keys(lib.packs).length,
        projects: Object.keys(lib.projects).length,
        flows: Object.keys(lib.flows ?? {}).length,
        rulesets: Object.keys(lib.rulesets ?? {}).length,
        domains: catalog?.domains.length ?? 0,
        authorities: catalog?.authorities.length ?? 0,
        methods: catalog ? Object.keys(catalog.methods).length : 0,
      },
      skillsLint: {
        checked: skillsLintReport.checked,
        own: skillsLintReport.own,
        maxCoreChars: 4200,
        maxDescriptionChars: 240,
        catalogBytes: skillsLintReport.catalog.bytes,
        catalogBudgetBytes: skillsLintReport.catalog.budgetBytes,
        issues: skillsLintReport.issues.length,
      },
      schemas: {
        ok: schemasReport.ok,
        checked: schemasReport.checked,
        errors: schemasReport.errors.length,
      },
      errors,
      warnings: [...report.warnings, ...skillsLintReport.warnings],
    },
    ok ? 0 : 1,
  );
}

function cmdCatalog(positionals, options) {
  const sub = positionals[1] ?? 'audit';
  if (sub !== 'audit') {
    throw new UserError('Используйте: catalog audit [--library <dir>] [--now YYYY-MM-DD] [--overlap-threshold 0.5]', 'BAD_ARGS');
  }
  const root = libraryRoot(options);
  const lib = loadLibrary(root);
  const validation = validateLibrary(lib);
  if (!validation.ok) throw new UserError(`Реестр невалиден: ${validation.errors.join('; ')}`, 'INVALID_LIBRARY');
  const catalog = loadMethodCatalog(root);
  const overlapThreshold = options['overlap-threshold'] !== undefined
    ? Number(options['overlap-threshold'])
    : 0.5;
  printJson(auditCatalog({
    lib,
    catalog,
    libraryRoot: root,
    now: options.now,
    overlapThreshold,
  }));
}

function cmdProjects(options) {
  const lib = loadCliLibrary(options);
  const projects = Object.values(lib.projects).map((project) => ({
    id: project.id,
    title: project.title,
    summary: project.summary,
    areas: project.areas.map((area) => ({ id: area.id, title: area.title, qualityPacks: area.qualityPacks })),
    qualityPacks: project.qualityPacks,
    approvalPolicy: project.approvalPolicy ?? null,
  }));
  printJson({ ok: true, projects });
}

function cmdModes(positionals, options) {
  const lib = loadCliLibrary(options);
  const sub = positionals[1] ?? 'list';
  if (sub === 'list') {
    const modes = Object.values(lib.modes).map((mode) => ({
      id: mode.id,
      title: mode.title,
      summary: mode.summary,
      risk: mode.risk,
      areaPolicy: mode.areaPolicy,
      permissions: mode.permissions,
      stages: (mode.stages ?? []).map((stage) => ({ id: stage.id, title: stage.title })),
      skillRefs: mode.skillRefs ?? [],
      optionalSkillRefs: mode.optionalSkillRefs ?? [],
      methodRefs: mode.methodRefs ?? [],
      relevantPacks: mode.relevantPacks ?? [],
    }));
    printJson({ ok: true, count: modes.length, modes });
    return;
  }
  if (sub === 'show') {
    const id = positionals[2];
    if (!id) throw new UserError('modes show требует id режима', 'BAD_ARGS');
    const mode = Object.hasOwn(lib.modes ?? {}, id) ? lib.modes[id] : null;
    if (!mode) throw new UserError(`Режим "${id}" не найден`, 'MODE_NOT_FOUND');
    const { _dir, _docPath, _hasDoc, ...clean } = mode;
    printJson({ ok: true, mode: clean });
    return;
  }
  throw new UserError('Используйте: modes list [--library <dir>] | modes show <id>', 'BAD_ARGS');
}

function cmdFlows(positionals, options) {
  const lib = loadCliLibrary(options);
  const sub = positionals[1] ?? 'list';
  if (sub === 'list') {
    const flows = Object.values(lib.flows ?? {}).map((flow) => ({
      id: flow.id,
      title: flow.title,
      summary: flow.summary,
      version: flow.version,
      risk: flow.risk ?? null,
      modes: flow.modes ?? [],
      rulesets: flow.rulesets ?? [],
      stages: (flow.stages ?? []).map((stage) => ({ id: stage.id, title: stage.title, mode: stage.mode ?? null })),
    }));
    printJson({ ok: true, count: flows.length, flows });
    return;
  }
  if (sub === 'show') {
    const id = positionals[2];
    if (!id) throw new UserError('flows show требует id флоу', 'BAD_ARGS');
    const flow = Object.hasOwn(lib.flows ?? {}, id) ? lib.flows[id] : null;
    if (!flow) throw new UserError(`Флоу "${id}" не найден`, 'FLOW_NOT_FOUND');
    const { _dir, _docPath, _hasDoc, ...clean } = flow;
    const rulesets = (flow.rulesets ?? [])
      .map((rulesetId) => lib.rulesets?.[rulesetId])
      .filter(Boolean)
      .map(({ _dir: _rulesetDir, _docPath: _rulesetDoc, _hasDoc: _rulesetHasDoc, ...ruleset }) => ruleset);
    printJson({
      ok: true,
      directory: _dir,
      docPath: _docPath,
      flow: clean,
      rulesets,
    });
    return;
  }
  throw new UserError('Используйте: flows list [--library <dir>] | flows show <id> [--library <dir>]', 'BAD_ARGS');
}

function cmdPolicy(positionals, options) {
  const sub = positionals[1] ?? 'show';
  if (sub !== 'show') throw new UserError('Используйте: policy show [--root <dir>]', 'BAD_ARGS');
  const root = path.resolve(options.root ?? process.cwd());
  const { policy, sources, projectFile } = loadEffectivePolicy(root);
  printJson({
    ok: true,
    root,
    sources,
    projectFile,
    policy: {
      read: policy.read,
      write: policy.write,
      exec: policy.exec,
      secrets: policy.secrets,
      phase: policy.phase,
    },
  });
}

async function cmdDoctor(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const library = path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? DEFAULT_LIBRARY);
  const report = diagnoseDoctor({
    rootDir: root,
    env: process.env,
    libraryRoot: library,
    projectId: options.project ?? null,
    client: options.client ?? null,
    configPath: options.config ? path.resolve(options.config) : null,
    format: options.format ?? null,
    skillPath: options.skill ? path.resolve(options.skill) : null,
    topKey: options['top-key'] ?? null,
    entryType: options.type ?? null,
    lang: UI_LANG,
  });
  if (options.selftest === true) {
    const selfTest = await selfTestProject({
      rootDir: root,
      libraryRoot: library,
      projectId: options.project ?? report.project?.id ?? null,
      timeoutMs: Number(options['timeout-ms'] ?? 15000),
    });
    report.selfTest = selfTest;
    if (!selfTest.ok) {
      report.ok = false;
      const message = selfTest.error || 'MCP self-test failed';
      report.warnings.push(ui(UI_LANG, `Самопроверка MCP не пройдена: ${message}`, `MCP self-test failed: ${message}`));
      report.actions.push({
        id: 'selftest',
        reason: ui(UI_LANG, 'MCP self-test не прошёл', 'MCP self-test failed'),
        command: `node "${path.join(library, 'src', 'cli.mjs')}" selftest --root "${root}" --library "${library}"`,
      });
    }
  }
  printJson(report, report.ok ? 0 : 1);
}

async function cmdSelfTest(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const library = path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? DEFAULT_LIBRARY);
  const timeoutMs = Number(options['timeout-ms'] ?? 15000);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 500) {
    throw new UserError('--timeout-ms должен быть числом >= 500', 'BAD_ARGS');
  }
  const result = await selfTestProject({
    rootDir: root,
    libraryRoot: library,
    projectId: options.project ?? null,
    timeoutMs,
  });
  printJson({ ok: result.ok, ...result, root, library }, result.ok ? 0 : 1);
}

function promptIsolationMode() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  process.stderr.write([
    'Container isolation: auto (recommended)',
    '- auto: use Docker/Podman if available, fallback to host',
    '- docker: require container, fail if unavailable',
    '- none: host execution (not recommended for production)',
    'Select isolation mode [auto]: ',
  ].join('\n'));
  const answer = fs.readFileSync(0, 'utf8').split(/\r?\n/)[0].trim().toLowerCase();
  if (!answer) return 'auto';
  return ['none', 'docker', 'auto'].includes(answer) ? answer : 'auto';
}

function applyInteractiveIsolationChoice(root, dryRun) {
  if (dryRun) return null;
  const mode = promptIsolationMode();
  if (!mode) return null;
  const result = migrateProjectIsolation({ rootDir: root, mode, dryRun: false });
  process.stderr.write(`exec.isolation: ${mode}${result.file ? ` (${result.file})` : ''}\n`);
  return result;
}

function cmdMigrateIsolation(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const mode = options.mode ?? 'auto';
  const result = migrateProjectIsolation({ rootDir: root, mode, dryRun: options.apply !== true });
  printJson(result);
}

function cmdInitProject(options) {
  if (!options.project) throw new UserError('init-project требует --project <id>', 'BAD_ARGS');
  if (!options.root) throw new UserError('init-project требует --root <dir>', 'BAD_ARGS');
  const lib = loadCliLibrary(options, options.root);
  const result = initProjectMarker(lib, options.project, options.root, {
    dryRun: options['dry-run'] === true,
  });
  applyInteractiveIsolationChoice(path.resolve(options.root), options['dry-run'] === true);
  printJson({ ok: true, ...result });
}

function cmdInitProfile(options) {
  const result = initLocalProfile({
    rootDir: path.resolve(options.root ?? process.cwd()),
    projectId: options.project ?? null,
    dryRun: options['dry-run'] === true,
  });
  printJson(result);
}

function cmdRoute(positionals, options) {
  const lib = loadCliLibrary(options);
  const proposalFile = options.proposal;
  if (!proposalFile) throw new UserError('route требует --proposal <file|->', 'BAD_ARGS');
  const proposal = readJsonInput(proposalFile);
  let projectId = options.project ?? (typeof proposal.project === 'string' ? proposal.project : null);
  if (options.project && typeof proposal.project === 'string' && proposal.project !== options.project) {
    throw new UserError(
      `Проект в --project (${options.project}) не совпадает с project в карточке (${proposal.project})`,
      'PROJECT_MISMATCH',
    );
  }
  if (!projectId && proposal.continuation !== true) {
    projectId = detectProject(lib, process.cwd())?.id ?? null;
  }
  const tDir = tasksDir(options);
  if (!projectId && options.task) {
    const existing = loadTask(tDir, options.task);
    projectId = existing.project;
  }
  const { decision, saved } = handleRoute({
    lib,
    projectId,
    proposal,
    taskId: options.task ?? null,
    tasksDir: tDir,
    save: Boolean(options.save),
    skillsDir: skillsDir(options),
    explain: options.explain === true,
  });
  printJson({ ok: true, decision, saved });
}

function cmdPlan(options) {
  const lib = loadCliLibrary(options);
  if (!options.proposal) throw new UserError('plan требует --proposal <file|->', 'BAD_ARGS');
  const proposal = readJsonInput(options.proposal);
  let projectId = options.project ?? (typeof proposal.project === 'string' ? proposal.project : null);
  if (options.project && typeof proposal.project === 'string' && proposal.project !== options.project) {
    throw new UserError(
      `Проект в --project (${options.project}) не совпадает с project в карточке (${proposal.project})`,
      'PROJECT_MISMATCH',
    );
  }
  if (!projectId) projectId = detectProject(lib, process.cwd())?.id ?? null;
  if (!projectId) throw new UserError('Не удалось определить проект для plan. Передайте --project.', 'NO_PROJECT');
  const decision = planTask({ lib, projectId, proposal, skillsDir: skillsDir(options), explain: options.explain === true });
  printJson({ ok: true, decision });
}

function skillsDir(options) {
  const explicit = options['skills-dir'] ?? process.env.AGENT_MODES_SKILLS_DIR;
  if (explicit) return path.resolve(explicit);
  const root = path.resolve(options.root ?? process.cwd());
  const prefs = loadPreferences({ rootDir: root });
  if (prefs.preferences.skillsDir) return path.resolve(prefs.preferences.skillsDir);
  return path.resolve(defaultSkillsDir());
}

function cmdPreferences(positionals, options) {
  const root = path.resolve(options.root ?? process.cwd());
  const loaded = loadPreferences({ rootDir: root });
  const sub = positionals[1] ?? 'show';
  if (sub !== 'show') throw new UserError('Используйте: preferences show [--root <dir>] [--json]', 'BAD_ARGS');
  printJson({
    ok: true,
    root,
    preferences: loaded.preferences,
    effective: loaded.effective,
    sources: loaded.sources,
    projectFile: loaded.projectFile,
  });
}

function cmdSetup(positionals, options) {
  const sub = positionals[1] ?? 'plan';
  const root = path.resolve(options.root ?? process.cwd());
  const libraryRoot = path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? DEFAULT_LIBRARY);
  const common = {
    rootDir: root,
    env: process.env,
    libraryRoot,
    projectId: options.project ?? null,
    configPath: options.config ? path.resolve(options.config) : null,
    format: options.format ?? null,
    skillPath: options.skill ? path.resolve(options.skill) : null,
    topKey: options['top-key'] ?? null,
    entryType: options.type ?? null,
  };
  if (sub === 'plan') {
    printJson(planSetup({ ...common, lang: UI_LANG }));
    return;
  }
  if (sub === 'apply') {
    const result = applySetup({
      ...common,
      lang: UI_LANG,
      dryRun: options.apply !== true,
      connect: options.connect === true,
      client: options.client ?? null,
    });
    applyInteractiveIsolationChoice(root, options.apply !== true);
    printJson(result);
    return;
  }
  throw new UserError(`Используйте: setup plan [--root <dir>] | setup apply [--root <dir>] [--apply] [--connect] [--client ${MCP_CLIENT_IDS.join('|')}] [--config <file>]`, 'BAD_ARGS');
}

async function cmdSkills(positionals, options) {
  const sub = positionals[1];
  const dir = skillsDir(options);
  if (sub === 'sync') {
    const target = positionals[2] ?? 'opencode';
    if (target !== 'opencode') {
      throw new UserError('Используйте: skills sync opencode [--root <dir>] [--skills-dir <dir>] [--opencode-skills-dir <dir>] [--dry-run] [--all]', 'BAD_ARGS');
    }
    const report = syncOpencodeSkills({
      rootDir: path.resolve(options.root ?? process.cwd()),
      skillsDir: dir,
      opencodeSkillsDir: options['opencode-skills-dir']
        ? path.resolve(options['opencode-skills-dir'])
        : defaultOpencodeSkillsDir(process.env),
      dryRun: options['dry-run'] === true,
      mode: options.all === true || process.env.MODESMITH_NATIVE_SKILLS === 'all' ? 'all' : 'minimal',
    });
    printJson(report, report.ok ? 0 : 1);
    return;
  }
  if (sub === 'list') {
    printJson({ ok: true, skills: listLocalSkills({ skillsDir: dir }).map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      path: skill.path,
      license: skill.license,
      source: skill.source,
      bundled: Boolean(skill.bundled),
    })) });
    return;
  }
  if (sub === 'search') {
    if (!options.query) throw new UserError('skills search требует --query <text>', 'BAD_ARGS');
    printJson({ ok: true, skills: searchLocalSkills({ skillsDir: dir, query: options.query }) });
    return;
  }
  if (sub === 'verify') {
    const report = verifyLocalSkills({ skillsDir: dir });
    const bundled = verifyLocalSkills({ skillsDir: BUILTIN_SKILLS_DIR });
    const combined = {
      ok: report.ok && bundled.ok,
      checked: report.checked + bundled.checked,
      issues: [...bundled.issues.map((item) => ({ ...item, bundled: true })), ...report.issues],
    };
    printJson({ ok: combined.ok, ...combined }, combined.ok ? 0 : 1);
    return;
  }
  if (sub === 'lint') {
    const report = lintBundledSkills({ builtinSkillsDir: BUILTIN_SKILLS_DIR });
    printJson(report, report.ok ? 0 : 1);
    return;
  }
  if (sub === 'export') {
    if (!options.file) throw new UserError('skills export требует --file <bundle.json>', 'BAD_ARGS');
    const bundle = exportSkillsBundle({ skillsDir: dir });
    fs.writeFileSync(path.resolve(options.file), `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
    printJson({ ok: true, file: path.resolve(options.file), skills: bundle.skills.length });
    return;
  }
  if (sub === 'import') {
    if (!options.file) throw new UserError('skills import требует --file <bundle.json>', 'BAD_ARGS');
    let bundle;
    try {
      bundle = JSON.parse(fs.readFileSync(path.resolve(options.file), 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new UserError(`Не удалось прочитать bundle ${options.file}: ${error.message}`, 'INVALID_SKILL_BUNDLE');
    }
    const report = importSkillsBundle({ skillsDir: dir, bundle });
    printJson({ ok: report.skipped.length === 0, ...report }, report.skipped.length === 0 ? 0 : 1);
    return;
  }
  throw new UserError('Используйте: skills list | search | verify | export | import', 'BAD_ARGS');
}

function serverContext(options) {
  return createAgentModesContext({
    libraryRoot: libraryRoot(options),
    rootDir: path.resolve(options.root ?? process.cwd()),
    tasksDir: options['tasks-dir'] ?? null,
    skillsDir: options['skills-dir'] ?? null,
    projectId: options.project ?? null,
    lang: UI_LANG,
  });
}

function cmdMcp(options) {
  const ctx = serverContext(options);
  startStdioServer(ctx);
}

function cmdCapabilities(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const vault = vaultStatus({ file: vaultFile(options), lang: UI_LANG });
  const report = detectCapabilities({ rootDir: root, env: process.env, vault, lang: UI_LANG });
  printJson({ ok: true, ...report, summary: capabilitySummary(report), productScope: PRODUCT_SCOPE });
}

function cmdMcpStatus(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const client = options.client ?? 'opencode';
  if (!MCP_CLIENT_IDS.includes(client)) {
    throw new UserError(`Используйте: mcp-status [--client ${MCP_CLIENT_IDS.join('|')}] [--root <dir>] [--library <dir>] [--config <file>]`, 'BAD_ARGS');
  }
  if (client !== 'opencode') {
    const report = diagnoseClient({
      client,
      rootDir: root,
      libraryRoot: libraryRoot(options),
      configPath: options.config ? path.resolve(options.config) : null,
      format: options.format ?? null,
      skillPath: options.skill ? path.resolve(options.skill) : null,
      topKey: options['top-key'] ?? null,
      entryType: options.type ?? null,
      lang: UI_LANG,
    });
    printJson(report, report.ok ? 0 : 1);
    return;
  }
  const report = diagnoseMcp({
    rootDir: root,
    ...(options.config ? { configPath: path.resolve(options.config) } : {}),
    lang: UI_LANG,
  });
  printJson(report, report.ok ? 0 : 1);
}

function cmdOpencodeState(options) {
  const report = opencodeState({
    rootDir: path.resolve(options.root ?? process.cwd()),
    ...(options.config ? { configPath: path.resolve(options.config) } : {}),
    lang: UI_LANG,
  });
  printJson(report);
}

function cmdMcpConfig(options) {
  const client = options.client ?? 'generic';
  const root = path.resolve(options.root ?? process.cwd());
  const library = libraryRoot(options);
  const common = {
    libraryRoot: library,
    projectId: options.project ?? null,
    profilePath: options.profile ?? null,
  };
  if (client === 'generic') {
    printJson({ ok: true, client: 'generic', ...genericMcpSnippet(common) });
    return;
  }
  if (!UNIVERSAL_CLIENT_IDS.includes(client)) {
    throw new UserError(`Используйте: mcp-config [--client claude|cursor|codex|generic] [--root <dir>] [--library <dir>] [--project <id>] [--profile <file>]`, 'BAD_ARGS');
  }
  const rendered = renderClientConfig({ ...common, client, rootDir: root });
  // Секрет не нужен; наружу отдаём готовый конфиг и путь, ничего не записывая.
  printJson({
    ok: true,
    dryRun: true,
    client,
    root: rendered.root,
    configPath: rendered.configPath,
    entry: rendered.entry,
    content: rendered.content,
    skill: { path: rendered.skillPath, content: rendered.skillContent },
  });
}

function cmdConnect(positionals, options) {
  const target = positionals[1] ?? 'opencode';
  if (CONNECT_CLIENT_IDS.includes(target)) {
    const result = connectClient({
      client: target,
      rootDir: path.resolve(options.root ?? process.cwd()),
      libraryRoot: libraryRoot(options),
      projectId: options.project ?? null,
      profilePath: options.profile ?? null,
      configPath: options.config ? path.resolve(options.config) : null,
      format: options.format ?? null,
      skillPath: options.skill ? path.resolve(options.skill) : null,
      topKey: options['top-key'] ?? null,
      entryType: options.type ?? null,
      dryRun: options['dry-run'] === true,
    });
    printJson(result);
    return;
  }
  if (target !== 'opencode') {
    throw new UserError(`Используйте: connect opencode|${CONNECT_CLIENT_IDS.join('|')} [--root <dir>] [--library <dir>] [--project <id>] [--profile <file>] [--dry-run] (generic: --config <file> [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>])`, 'BAD_ARGS');
  }
  const result = connectOpencode({
    rootDir: path.resolve(options.root ?? process.cwd()),
    projectId: options.project ?? null,
    profilePath: options.profile ?? null,
    ...(options.config ? { configPath: path.resolve(options.config) } : {}),
    ...(options['skills-dir'] ? { skillsDir: path.resolve(options['skills-dir']) } : {}),
    ...(options['opencode-skills-dir'] ? { opencodeSkillsDir: path.resolve(options['opencode-skills-dir']) } : {}),
    dryRun: options['dry-run'] === true,
    strict: options['no-strict'] === true ? false : true,
  });
  printJson(result);
}

function cmdDisconnect(positionals, options) {
  const target = positionals[1] ?? 'opencode';
  if (CONNECT_CLIENT_IDS.includes(target)) {
    printJson(disconnectClient({
      client: target,
      rootDir: path.resolve(options.root ?? process.cwd()),
      configPath: options.config ? path.resolve(options.config) : null,
      format: options.format ?? null,
      skillPath: options.skill ? path.resolve(options.skill) : null,
      topKey: options['top-key'] ?? null,
      entryType: options.type ?? null,
      dryRun: options['dry-run'] === true,
    }));
    return;
  }
  if (target !== 'opencode') {
    throw new UserError(`Используйте: disconnect opencode|${CONNECT_CLIENT_IDS.join('|')} [--root <dir>] [--config <file>] [--dry-run]`, 'BAD_ARGS');
  }
  printJson(disconnectOpencode({
    ...(options.config ? { configPath: path.resolve(options.config) } : {}),
    dryRun: options['dry-run'] === true,
  }));
}

function cmdPhase(positionals, options) {
  const sub = positionals[1] ?? 'show';
  const root = path.resolve(options.root ?? process.cwd());
  const capabilities = detectCapabilities({ rootDir: root, env: process.env });
  if (sub === 'show') {
    printJson({ ok: true, ...resolvePhase(root, capabilities) });
    return;
  }
  if (sub === 'set') {
    const value = positionals[2] ?? options.to;
    const result = setPhase(root, value, capabilities);
    printJson({ ok: true, ...result });
    return;
  }
  throw new UserError('Используйте: phase show | phase set <plan|build>', 'BAD_ARGS');
}

function vaultFile(options) {
  return path.resolve(options.vault ?? process.env.MODESMITH_VAULT_FILE ?? defaultVaultFile(process.env));
}

function ensureVaultWarning() {
  const status = vaultStatus({ file: vaultFile({}), lang: UI_LANG });
  if (status.mode !== 'vault' || !status.experimental) return;
  if (isVaultWarningAcknowledged(process.env)) return;
  console.error(vaultWarningText(UI_LANG));
  if (process.stdin.isTTY && process.stdout.isTTY && String(process.env.MODESMITH_VAULT_ACCEPT ?? '') !== '1') {
    process.stderr.write(UI_LANG === 'en' ? 'Continue with experimental vault? [y/N] ' : 'Продолжить с экспериментальным vault? [y/N] ');
    const answer = fs.readFileSync(0, 'utf8').split(/\r?\n/)[0].trim();
    if (!/^y(es)?$/i.test(answer)) {
      throw new UserError(
        'Использование экспериментального vault отклонено. Используйте OS keychain или секреты ADE/окружения, либо задайте MODESMITH_VAULT_ACCEPT=1.',
        'VAULT_DECLINED',
        'Experimental vault use declined. Use OS keychain or ADE/environment secrets, or set MODESMITH_VAULT_ACCEPT=1.',
      );
    }
  }
  acknowledgeVaultWarning(process.env);
}

function cmdSecrets(positionals, options) {
  const sub = positionals[1];
  const file = vaultFile(options);
  ensureVaultWarning();
  const passphrase = passphraseFromEnv(process.env);
  if (sub === 'init') {
    printJson({ ok: true, ...initVault({ file, passphrase }) });
    return;
  }
  if (sub === 'list') {
    printJson({ ok: true, file, secrets: listSecretNames({ file, passphrase }) });
    return;
  }
  if (sub === 'set') {
    const name = positionals[2];
    if (!name) throw new UserError('secrets set требует имя секрета', 'BAD_ARGS');
    const raw = fs.readFileSync(0, 'utf8');
    const value = raw.replace(/\r?\n$/, '');
    printJson({ ok: true, ...setSecret({ file, passphrase, name, value }) });
    return;
  }
  if (sub === 'remove') {
    const name = positionals[2];
    if (!name) throw new UserError('secrets remove требует имя секрета', 'BAD_ARGS');
    printJson({ ok: true, ...removeSecret({ file, passphrase, name }) });
    return;
  }
  throw new UserError('Используйте: secrets init | set <name> | list | remove <name>', 'BAD_ARGS');
}

function cmdStatus(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const lib = loadCliLibrary(options, root);
  const detected = detectProject(lib, root, process.env);
  const projectId = options.project ?? detected?.id ?? null;
  const { policy, sources, projectFile } = loadEffectivePolicy(root);
  const vault = vaultStatus({ file: vaultFile(options), lang: UI_LANG });
  const capabilities = detectCapabilities({ rootDir: root, env: process.env, vault, lang: UI_LANG });
  const preferences = loadPreferences({ rootDir: root });
  printJson({
    ok: true,
    project: projectId,
    root,
    preferences: {
      values: preferences.preferences,
      effective: preferences.effective,
      sources: preferences.sources,
    },
    phase: resolvePhase(root, capabilities),
    capabilities: capabilitySummary(capabilities),
    policy: {
      sources,
      projectFile,
      timeoutMs: policy.exec.timeoutMs,
    },
    vault,
    approvalAuth: approvalStatus({ file: approvalFile(options), env: process.env }),
    skillsDir: skillsDir(options),
    tasksDir: tasksDir(options),
  });
}

function cmdMethods(positionals, options) {
  const root = libraryRoot(options);
  const sub = positionals[1] ?? 'list';
  if (sub === 'review') {
    const ids = positionals.slice(2);
    const due = options.due === true;
    if (!due && ids.length === 0) throw new UserError('methods review требует id метода или --due', 'BAD_ARGS');
    const interval = options['interval-days'] !== undefined ? Number(options['interval-days']) : 180;
    if (!due && ids.length === 1 && options['dry-run'] !== true) {
      const result = reviewMethod({
        libraryRoot: root,
        id: ids[0],
        note: options.note,
        now: options.now,
        intervalDays: interval,
        status: options.status ?? 'active',
      });
      printJson({ ok: true, ...result });
      return;
    }
    const result = reviewMethods({
      libraryRoot: root,
      ids,
      due,
      note: options.note,
      now: options.now,
      intervalDays: interval,
      status: options.status ?? 'active',
      dryRun: options['dry-run'] === true,
    });
    printJson(result);
    return;
  }
  const catalog = loadMethodCatalog(root);
  if (sub === 'domains') {
    printJson({
      ok: true,
      domains: catalog.domains.map((domain) => ({
        ...domain,
        methods: Object.values(catalog.methods).filter((method) => method.domain === domain.id).length,
      })),
    });
    return;
  }
  if (sub === 'list') {
    printJson({ ok: true, methods: listMethods(catalog, { domain: options.domain ?? null }) });
    return;
  }
  if (sub === 'search') {
    if (!options.query) throw new UserError('methods search требует --query <text>', 'BAD_ARGS');
    printJson({ ok: true, methods: searchMethods(catalog, { query: options.query, domain: options.domain ?? null }) });
    return;
  }
  if (sub === 'show') {
    const id = positionals[2];
    if (!id) throw new UserError('methods show требует id метода', 'BAD_ARGS');
    const method = getMethod(catalog, id);
    if (!method) throw new UserError(`Метод "${id}" не найден`, 'METHOD_NOT_FOUND');
    const authorities = method.authorityIds.map((authorityId) => catalog.authorities.find((item) => item.id === authorityId)).filter(Boolean);
    const { _packFile, ...clean } = method;
    const warning = methodPolicyWarning(method);
    printJson({ ok: true, method: clean, authorities, ...(warning ? { warning } : {}) });
    return;
  }
  if (sub === 'due') {
    const report = revisionReport(catalog, { now: options.now });
    const policyFailed = report.policyViolations.length > 0;
    const failed = policyFailed || (options['fail-on-due'] === true && report.summary.due > 0);
    printJson({ ...report, ok: !failed }, failed ? 1 : 0);
    return;
  }
  throw new UserError('Используйте: methods domains|list|search|show|due|review', 'BAD_ARGS');
}

function cmdAdvance(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('advance требует --task <id>', 'BAD_ARGS');
  const lib = loadCliLibrary(options);
  let evidence = {};
  if (options['evidence-file']) {
    const fromFile = readJsonInput(options['evidence-file']);
    if (!fromFile || typeof fromFile !== 'object' || Array.isArray(fromFile)) {
      throw new UserError('evidence-file должен содержать JSON-объект', 'INVALID_EVIDENCE');
    }
    evidence = { ...evidence, ...fromFile };
  }
  for (const raw of options.evidence ?? []) {
    const index = raw.indexOf('=');
    if (index <= 0) throw new UserError(`evidence должен быть в формате key=value, получено: "${raw}"`, 'BAD_ARGS');
    evidence[raw.slice(0, index)] = raw.slice(index + 1);
  }
  const result = advanceTask({
    lib,
    tasksDir: tasksDir(options),
    taskId,
    evidence,
    note: options.note,
    root: path.resolve(options.root ?? process.cwd()),
    forbiddenValues: vaultSecretValues(options),
  });
  printJson({ ok: true, ...result });
}

function vaultSecretValues(options) {
  return collectSecretValues({
    file: vaultFile(options),
    passphrase: passphraseFromEnv(process.env),
  });
}

function approvalFile(options) {
  return path.resolve(options['approval-file'] ?? defaultApprovalFile(process.env));
}

function requireApprovalSecret(options) {
  const file = approvalFile(options);
  return verifyApprovalSecret({
    file,
    secret: readApprovalSecret({ file, env: process.env }),
  });
}

function cmdApproval(positionals, options) {
  const sub = positionals[1] ?? 'status';
  const file = path.resolve(options.file ?? options['approval-file'] ?? defaultApprovalFile(process.env));
  if (sub === 'init') {
    printJson(initApprovalSecret({ file, secret: readApprovalSecret({ file, env: process.env }) }));
    return;
  }
  if (sub === 'status') {
    printJson({ ok: true, ...approvalStatus({ file, env: process.env }) });
    return;
  }
  throw new UserError('Используйте: approval init|status [--file <path>]', 'BAD_ARGS');
}

function cmdApprove(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('approve требует --task <id>', 'BAD_ARGS');
  requireApprovalSecret(options);
  const { task, approval } = approveTask({
    tasksDir: tasksDir(options),
    taskId,
    action: options.action,
    scope: options.scope,
    note: options.note,
    requestId: options.request ?? null,
    grantedBy: 'cli',
    forbiddenValues: vaultSecretValues(options),
  });
  printJson({ ok: true, approval, task });
}

function cmdReject(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('reject требует --task <id>', 'BAD_ARGS');
  const requestId = options.request;
  if (!requestId) throw new UserError('reject требует --request <req-id>', 'BAD_ARGS');
  requireApprovalSecret(options);
  const { task, request } = rejectApprovalRequest({
    tasksDir: tasksDir(options),
    taskId,
    requestId,
    reason: options.note ?? options.reason ?? null,
    rejectedBy: 'cli',
    forbiddenValues: vaultSecretValues(options),
  });
  printJson({
    ok: true,
    taskId: task.id,
    requestId: request.id,
    action: request.action,
    scope: request.scope,
    cancelledAt: request.cancelledAt,
  });
}

function parseInputs(rawValues = []) {
  const inputs = {};
  for (const raw of rawValues) {
    const index = raw.indexOf('=');
    if (index <= 0) throw new UserError(`input должен быть в формате key=value, получено: "${raw}"`, 'BAD_ARGS');
    const key = raw.slice(0, index);
    const rawValue = raw.slice(index + 1);
    let value = rawValue;
    if (/^[[{]/.test(rawValue.trim())) {
      try {
        value = JSON.parse(rawValue);
      } catch {
        // Оставляем строкой: не все входы обязаны быть JSON.
      }
    }
    inputs[key] = value;
  }
  return inputs;
}

function cmdTransition(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('transition требует --task <id>', 'BAD_ARGS');
  if (!options.to) throw new UserError('transition требует --to <mode>', 'BAD_ARGS');
  const lib = loadCliLibrary(options);
  const result = transitionTask({
    lib,
    tasksDir: tasksDir(options),
    taskId,
    toMode: options.to,
    reason: options.reason,
    approved: options.approved === true,
    area: options.area ?? null,
    inputs: parseInputs(options.input ?? []),
    grant: options.grant ?? null,
    forbiddenValues: vaultSecretValues(options),
  });
  printJson({ ok: true, ...result });
}

function cmdAudit(positionals, options) {
  const sub = positionals[1] ?? 'verify';
  const tDir = tasksDir(options);
  if (sub === 'verify') {
    const report = verifyRouteLog(tDir);
    printJson(report, report.ok ? 0 : 1);
    return;
  }
  if (sub === 'report') {
    const tasks = listTasks(tDir);
    const countBy = (values) => values.reduce((acc, value) => {
      const key = value ?? 'unknown';
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});
    const audit = verifyRouteLog(tDir);
    printJson({
      ok: audit.ok,
      tasksDir: tDir,
      total: tasks.length,
      byStatus: countBy(tasks.map((task) => task.status)),
      byMode: countBy(tasks.map((task) => task.mode)),
      byProject: countBy(tasks.map((task) => task.project)),
      audit,
      locks: lockMetrics(),
    }, audit.ok ? 0 : 1);
    return;
  }
  if (sub === 'insights') {
    printJson(routeLogInsights({ tasksDir: tDir }));
    return;
  }
  if (sub === 'archive') {
    printJson(archiveRouteLog({ tasksDir: tDir, dryRun: options.apply !== true }));
    return;
  }
  throw new UserError('Используйте: audit verify | audit report | audit insights [--tasks-dir <dir>] | audit archive [--tasks-dir <dir>] [--apply]', 'BAD_ARGS');
}

function cmdMetrics(options) {
  const snapshot = buildMetricsSnapshot({ tasksDir: tasksDir(options) });
  if (String(options.format ?? 'prometheus').toLowerCase() === 'json') {
    printJson(snapshot);
    return;
  }
  process.stdout.write(renderPrometheus(snapshot));
}

function cmdTask(positionals, options) {
  const sub = positionals[1];
  const tDir = tasksDir(options);
  if (sub === 'list') {
    const tasks = listTasks(tDir).map((task) => ({
      id: task.id,
      project: task.project,
      mode: task.mode,
      stage: task.stage,
      status: task.status,
      updatedAt: task.updatedAt,
      pendingClarification: task.pendingClarification ?? null,
    }));
    printJson({ ok: true, count: tasks.length, tasks });
    return;
  }
  if (sub === 'show') {
    if (!options.task) throw new UserError('task show требует --task <id>', 'BAD_ARGS');
    const task = loadTask(tDir, options.task);
    const lib = loadCliLibrary(options);
    printJson({ ok: true, task, nextStep: taskNextStep({ lib, task }) });
    return;
  }
  if (sub === 'pending') {
    const pending = [];
    for (const task of listTasks(tDir)) {
      const requests = Array.isArray(task.approvalRequests) ? task.approvalRequests : [];
      for (const request of requests) {
        if (request.resolvedAt || request.cancelledAt) continue;
        pending.push({
          taskId: task.id,
          project: task.project,
          taskStatus: task.status,
          requestId: request.id,
          action: request.action,
          scope: request.scope,
          note: request.note ?? null,
          details: request.details ?? null,
          risk: task.route?.risk ?? null,
          mode: task.mode ?? null,
          stage: task.stage ?? null,
          requestedAt: request.requestedAt,
          approveArgs: approvalArgs({ taskId: task.id, requestId: request.id, action: request.action, scope: request.scope }),
          approveCommand: formatShellCommand(['modesmith', ...approvalArgs({ taskId: task.id, requestId: request.id, action: request.action, scope: request.scope })]),
        });
      }
    }
    printJson({ ok: true, count: pending.length, pending });
    return;
  }
  if (sub === 'cancel') {
    if (!options.task) throw new UserError('task cancel требует --task <id>', 'BAD_ARGS');
    const result = cancelTask({
      tasksDir: tDir,
      taskId: options.task,
      reason: options.reason ?? options.note ?? null,
      cancelledBy: 'cli',
      forbiddenValues: vaultSecretValues(options),
    });
    printJson({ ok: true, ...result });
    return;
  }
  if (sub === 'prune') {
    const days = options['older-than-days'] !== undefined ? Number(options['older-than-days']) : 90;
    const statuses = typeof options.status === 'string' && options.status.trim()
      ? options.status.split(',').map((item) => item.trim()).filter(Boolean)
      : undefined;
    printJson(pruneTasks({
      tasksDir: tDir,
      olderThanDays: days,
      ...(statuses ? { statuses } : {}),
      dryRun: !options.apply,
      ...(options.now ? { nowMs: Date.parse(options.now) } : {}),
    }));
    return;
  }
  throw new UserError('Используйте: task list | task show --task <id> | task pending | task cancel --task <id> | task prune [--older-than-days 90] [--status completed,blocked,cancelled] [--apply] [--dry-run]', 'BAD_ARGS');
}

function cmdRollback(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('rollback требует --task <id>', 'BAD_ARGS');
  const root = path.resolve(options.root ?? process.cwd());
  const lib = loadCliLibrary(options, root);
  const { policy } = loadEffectivePolicy(root);
  if (options['change-set']) {
    const result = rollbackChangeSet({
      lib,
      tasksDir: tasksDir(options),
      taskId,
      rootDir: root,
      policy,
      changeSetId: options['change-set'],
    });
    printJson({ ok: true, ...result });
    return;
  }
  const result = rollbackLastWrite({
    lib,
    tasksDir: tasksDir(options),
    taskId,
    rootDir: root,
    policy,
    writeId: options['write-id'] ?? null,
  });
  printJson({ ok: true, ...result });
}

async function main(argv) {
  const { positionals, options } = parseArgv(argv);
  let preferenceLanguage = null;
  try {
    preferenceLanguage = loadPreferences({
      rootDir: path.resolve(options.root ?? process.cwd()),
      env: process.env,
    }).preferences.language;
  } catch {
    preferenceLanguage = null;
  }
  UI_LANG = resolveLanguage({ explicit: options.lang ?? null, env: process.env, preference: preferenceLanguage });
  if (options.version) {
    printVersion();
    return;
  }
  if (options.help || positionals.length === 0) {
    printHelp();
    return;
  }
  const command = positionals[0];
  switch (command) {
    case 'validate':
      cmdValidate(options);
      break;
    case 'catalog':
      cmdCatalog(positionals, options);
      break;
    case 'projects':
      cmdProjects(options);
      break;
    case 'modes':
      cmdModes(positionals, options);
      break;
    case 'flows':
      cmdFlows(positionals, options);
      break;
    case 'policy':
      cmdPolicy(positionals, options);
      break;
    case 'doctor':
      await cmdDoctor(options);
      break;
    case 'selftest':
      await cmdSelfTest(options);
      break;
    case 'migrate-isolation':
      cmdMigrateIsolation(options);
      break;
    case 'init-project':
      cmdInitProject(options);
      break;
    case 'init-profile':
      cmdInitProfile(options);
      break;
    case 'plan':
      cmdPlan(options);
      break;
    case 'route':
      cmdRoute(positionals, options);
      break;
    case 'advance':
      cmdAdvance(options);
      break;
    case 'approve':
      cmdApprove(options);
      break;
    case 'reject':
      cmdReject(options);
      break;
    case 'approval':
      cmdApproval(positionals, options);
      break;
    case 'transition':
      cmdTransition(options);
      break;
    case 'audit':
      cmdAudit(positionals, options);
      break;
    case 'metrics':
      cmdMetrics(options);
      break;
    case 'task':
      cmdTask(positionals, options);
      break;
    case 'rollback':
      cmdRollback(options);
      break;
    case 'methods':
      cmdMethods(positionals, options);
      break;
    case 'capabilities':
      cmdCapabilities(options);
      break;
    case 'preferences':
      cmdPreferences(positionals, options);
      break;
    case 'setup':
      cmdSetup(positionals, options);
      break;
    case 'mcp-status':
      cmdMcpStatus(options);
      break;
    case 'opencode-state':
      cmdOpencodeState(options);
      break;
    case 'mcp-config':
      cmdMcpConfig(options);
      break;
    case 'connect':
      cmdConnect(positionals, options);
      break;
    case 'disconnect':
      cmdDisconnect(positionals, options);
      break;
    case 'phase':
      cmdPhase(positionals, options);
      break;
    case 'secrets':
      cmdSecrets(positionals, options);
      break;
    case 'status':
      cmdStatus(options);
      break;
    case 'skills':
      await cmdSkills(positionals, options);
      break;
    case 'mcp':
      cmdMcp(options);
      break;
    default:
      throw new UserError(`Неизвестная команда "${command}". Используйте --help.`, 'UNKNOWN_COMMAND');
  }
}

main(process.argv.slice(2)).catch((error) => {
  const isKnown = error instanceof UserError || error instanceof RouteInputError;
  if (UI_LANG === 'ru') {
    const hinted = langFromArgv(process.argv.slice(2));
    if (hinted) UI_LANG = hinted;
  }
  const localized = localizeError(error, UI_LANG, isKnown);
  printJson(
    {
      ok: false,
      error: {
        code: isKnown ? error.code ?? 'ERROR' : 'INTERNAL_ERROR',
        message: localized.message,
        ...(isKnown && error.details && typeof error.details === 'object' ? { details: error.details } : {}),
      },
    },
    isKnown ? 2 : 3,
  );
});
