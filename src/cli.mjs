#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  loadLibrary,
  validateLibrary,
  detectProject,
  checkProjectPaths,
  initProjectMarker,
  initLocalProfile,
  withLocalProjectProfile,
} from './registry.mjs';
import { UserError, RouteInputError } from './util.mjs';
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
} from './tasks.mjs';
import { ensureSkill, acquireSkill, searchLocalSkills, listLocalSkills, defaultSkillsDir, verifyLocalSkills, lintBundledSkills, exportSkillsBundle, importSkillsBundle, BUILTIN_SKILLS_DIR, validateModeSkillRefs, syncOpencodeSkills } from './skills.mjs';
import { createAgentModesContext, startStdioServer, startHttpServer } from './mcp.mjs';
import { getPhase, setPhase, resolvePhase } from './phase.mjs';
import { diagnoseMcp, connectOpencode, disconnectOpencode, defaultOpencodeSkillsDir } from './ops.mjs';
import { detectCapabilities, capabilitySummary } from './capabilities.mjs';
import { loadEffectivePolicy } from './policy.mjs';
import { loadPreferences } from './preferences.mjs';
import { planSetup, applySetup } from './setup.mjs';
import { detectSandboxBackend } from './sandbox.mjs';
import {
  initVault,
  setSecret,
  listSecretNames,
  removeSecret,
  getSecrets,
  defaultVaultFile,
  passphraseFromEnv,
  vaultStatus,
} from './secrets.mjs';
import {
  loadMethodCatalog,
  validateMethodCatalog,
  listMethods,
  searchMethods,
  getMethod,
  revisionReport,
  reviewMethod,
  validateModeMethodRefs,
} from './methods.mjs';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_LIBRARY = path.resolve(path.dirname(__filename), '..');

function parseArgv(argv) {
  const positionals = [];
  const options = {};
  const booleanFlags = new Set(['json', 'save', 'approved', 'help', 'version', 'dry-run', 'strict', 'fail-on-due', 'apply', 'connect', 'all']);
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

function printJson(payload, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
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
  process.stdout.write(`ModeSmith (modesmith) — роутер и библиотека агентских режимов

Команды:
  validate [--library <dir>]
      Проверить целостность реестра режимов, проектов, пакетов и правил.

  projects [--library <dir>]
      Показать профили проектов и доступные области.

  modes [list] [--library <dir>]
  modes show <id> [--library <dir>]
      Показать режимы ModeSmith: описание, права, этапы, скиллы и методы.

  policy show [--root <dir>]
      Показать эффективную политику: правила read/write/exec/secrets/sandbox/phase и источник слоёв.

  doctor --project <id> --root <dir> [--library <dir>]
      Проверить, что пути областей из профиля проекта существуют в его корне.

  init-project --project <id> --root <dir> [--dry-run] [--library <dir>]
      Записать маркер .agent/modes/project.json в корень проекта, чтобы проект
      определялся из worktree и подкаталогов. Не перезаписывает чужой маркер.

  init-profile [--root <dir>] [--project <id>] [--dry-run]
      Создать локальный .agent/modes/profile.json по фактам проекта (package.json
      scripts, git remote, имя каталога). Не перезаписывает существующий профиль.

  plan --proposal <file|-> [--project <id>] [--library <dir>]
      Read-only планирование (Plan mode): возвращает режим, этап, документы,
      вопросы и требования, ничего не записывая и не выдавая routeId.

  route --proposal <file|-> [--project <id>] [--task <id>] [--save] [--tasks-dir <dir>]
      Проверить карточку маршрута (action/object/scope/confidence) и получить решение:
      ready | ready_with_assumption | needs_clarification | blocked.
      При сохранении выдаёт routeId для шлюза действий (Build mode).

  advance --task <id> --evidence key=value [--evidence key=value ...] [--note <text>]
          [--evidence-file <json>] [--root <dir>]
      Сдать текущий этап задачи с evidence и перейти к следующему (или завершить).
      Строковое evidence должно быть содержательным; структурированные типы:
      {type:"command",command,exitCode:0,output}, {type:"file",path},
      {type:"url",url}, {type:"text",text}. Файлы проверяются внутри --root
      (по умолчанию текущий каталог), для файла сохраняется SHA-256.

  approve --task <id> --action <action> --scope <scope> [--request <req-id>] [--note <text>]
      Записать разрешение пользователя в журнал задачи и вернуть его id.
      Это команда пользователя (CLI/UI), не MCP-инструмент. Если агент создал
      pending-запрос через request_approval, передайте --request <id>.
      Для перехода, требующего подтверждения: --action transition --scope <режим>.

  reject --task <id> --request <req-id> [--note <text>]
      Отклонить pending-запрос подтверждения от имени пользователя: grant не
      создаётся, запрос помечается отклонённым (cancelledAt).

  transition --task <id> --to <mode> --reason <text> [--approved] [--area <id>]
             [--grant <approval-id>] [--input key=value ...]
      Перейти в другой режим по таблице transitions (с проверкой подтверждения).
      Если новый режим требует область, а она не определена, укажи --area.
      Обязательные входы целевого режима проверяются; недостающие передай через --input
      (значение может быть JSON, например --input "sources=[\"docs/reference\"]").
      Для перехода с подтверждением нужны --approved и --grant из команды approve.

  capabilities [--root <dir>]
      Проверить доступные функции среды (BB, OpenCode, песочница, vault) и
      показать матрицу: native / adapter / fallback / unavailable. Ничего не меняет.

  preferences show [--root <dir>]
      Показать эффективные пользовательские предпочтения (язык, skillsDir,
      autoProfile, autoInstallSkills, statusVerbosity) и источник каждого слоя:
      default -> server -> user -> project -> environment -> session.

  setup plan [--root <dir>] [--library <dir>] [--config <file>]
  setup apply [--root <dir>] [--apply] [--connect] [--project <id>]
      План настройки проекта (локальный профиль, policy, MCP) и идемпотентное
      применение: по умолчанию dry-run; --apply создаёт профиль, --connect
      настраивает MCP modesmith в opencode.json с бэкапом.

  mcp-status [--root <dir>] [--config <file>]
      Проверить mcp.modesmith в opencode.json и живые heartbeat-процессы:
      текущая сборка, устаревшие процессы, предупреждения.

  connect opencode [--root <dir>] [--project <id>] [--profile <file>]
                   [--config <file>] [--dry-run] [--strict]
      Записать mcp.modesmith в opencode.json (с бэкапом и без потери других ключей).
      --strict добавляет deny-правила для нативных OpenCode actions shell/edit/webfetch/websearch/browser/subagent.

  disconnect opencode [--config <file>] [--dry-run]
      Удалить запись modesmith из opencode.json (остальные ключи не трогаются).

  phase show [--root <dir>]
  phase set <plan|build> [--root <dir>]
      Показать или переключить локальную фазу проекта. Если фазой управляет
      внешняя среда (BB/OpenCode), показывается её владелец, а set отклоняется.
      Встроенный phase.json — fallback; по умолчанию фаза plan.

  status [--root <dir>] [--skills-dir <dir>] [--project <id>]
      Показать проект, фазу, эффективную политику, доступный sandbox backend,
      vault и каталоги состояния/скиллов.

  secrets init|set <name>|list|remove <name> [--vault <file>]
      Локальный зашифрованный vault секретов (AES-256-GCM, парольная фраза из
      MODESMITH_VAULT_PASSPHRASE). set читает значение из stdin и не печатает его.

  methods domains
  methods list [--domain <id>]
  methods search --query <text> [--domain <id>]
  methods show <method-id>
  methods due [--now YYYY-MM-DD] [--fail-on-due]
  methods review <method-id> --note "<что проверено>" [--interval-days 180] [--status active|stale|deprecated] [--now YYYY-MM-DD]
      Курируемая библиотека методов: домены, поиск, карточки и ревизия.
      review обновляет дату проверки и следующую дату ревизии в доменном паке.

  audit verify [--tasks-dir <dir>]
      Проверить hash-chain журнала route-log.jsonl на подмену/разрыв.
  audit report [--tasks-dir <dir>]
      Сводка по задачам (статусы/режимы/проекты) и целостности аудита.
  audit archive [--tasks-dir <dir>] [--apply]
      Перенести проверенный журнал в tasks/archive/route-log-*.jsonl и начать новый
      (dry-run по умолчанию; --apply выполняет перенос, аудит не удаляется).

  task list
  task show --task <id>
  task pending
      Список ожидающих подтверждений (request_approval) с готовой командой approve.
  task prune [--older-than-days 30] [--status completed,blocked] [--apply]
      Удалить старые завершённые/заблокированные задачи (по умолчанию dry-run).

  skills list [--skills-dir <dir>]
  skills sync opencode [--root <dir>] [--skills-dir <dir>] [--opencode-skills-dir <dir>] [--dry-run] [--all]
      Синхронизировать проверенные скиллы ModeSmith (встроенные + store) в
      <opencodeSkillsDir>/modesmith/<id>/SKILL.md, чтобы OpenCode видел их нативно.
  skills search --query <text> [--skills-dir <dir>]
  skills verify [--skills-dir <dir>]
      Проверить установленные скиллы по манифесту record.files (SHA-256/размер).
  skills export --file <bundle.json> [--skills-dir <dir>]
  skills import --file <bundle.json> [--skills-dir <dir>]
      Офлайн-перенос verified-скиллов между store/сервером с проверкой манифеста.
  skills pull --url <http://host:port/skills/bundle> [--token <token>] [--skills-dir <dir>]
  skills push --url <http://host:port/skills/import> [--token <token>] [--skills-dir <dir>]
      Синхронизация verified-скиллов с HTTP-сервером ModeSmith (serve).
  skills ensure --query <text> [--target <text>] [--repo <owner/repo> --path <dir> --ref <sha>] [--skills-dir <dir>]
  skills acquire --repo <owner/repo> --path <dir> --ref <sha> --target <text> [--skills-dir <dir>]
      Локальный Skill Hub: поиск, загрузка с GitHub в карантин, проверка
      безопасности/лицензии/целевого действия, установка только verified.

  mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
      Запустить MCP-сервер (stdio) с инструментами планирования, маршрута,
      шлюза записи, задач и Skill Hub.
  serve [--host 127.0.0.1] [--port 3737] [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
      Запустить HTTP JSON-RPC транспорт (POST /mcp, GET /health).
      Не-loopback bind требует AGENT_MODES_MCP_TOKEN.

Общие опции:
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
  const skillErrors = [
    ...skillRefsReport.errors,
    ...bundledSkillsReport.issues.map((issue) => `skill ${issue.id}: ${issue.code}${issue.path ? ` (${issue.path})` : ''}`),
    ...skillsLintReport.issues.map((issue) => `skills lint: ${issue}`),
  ];
  const errors = [...report.errors, ...methodsReport.errors, ...skillErrors];
  const ok = report.ok && methodsReport.ok && skillRefsReport.ok && bundledSkillsReport.ok && skillsLintReport.ok;
  printJson(
    {
      ok,
      library: lib.root,
      counts: {
        modes: Object.keys(lib.modes).length,
        packs: Object.keys(lib.packs).length,
        projects: Object.keys(lib.projects).length,
        domains: catalog?.domains.length ?? 0,
        authorities: catalog?.authorities.length ?? 0,
        methods: catalog ? Object.keys(catalog.methods).length : 0,
      },
      skillsLint: {
        own: skillsLintReport.own,
        maxCoreChars: 4200,
        maxDescriptionChars: 240,
        issues: skillsLintReport.issues.length,
      },
      errors,
      warnings: [...report.warnings, ...skillsLintReport.warnings],
    },
    ok ? 0 : 1,
  );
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
      sandbox: policy.sandbox,
      phase: policy.phase,
    },
  });
}

function cmdDoctor(options) {
  if (!options.project) throw new UserError('doctor требует --project <id>', 'BAD_ARGS');
  if (!options.root) throw new UserError('doctor требует --root <dir>', 'BAD_ARGS');
  const lib = loadCliLibrary(options, options.root);
  const report = checkProjectPaths(lib, options.project, options.root);
  printJson({ ok: report.ok, ...report }, report.ok ? 0 : 1);
}

function cmdInitProject(options) {
  if (!options.project) throw new UserError('init-project требует --project <id>', 'BAD_ARGS');
  if (!options.root) throw new UserError('init-project требует --root <dir>', 'BAD_ARGS');
  const lib = loadCliLibrary(options, options.root);
  const result = initProjectMarker(lib, options.project, options.root, {
    dryRun: options['dry-run'] === true,
  });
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
  const decision = planTask({ lib, projectId, proposal, skillsDir: skillsDir(options) });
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
  };
  if (sub === 'plan') {
    printJson(planSetup(common));
    return;
  }
  if (sub === 'apply') {
    printJson(applySetup({
      ...common,
      dryRun: options.apply !== true,
      connect: options.connect === true,
    }));
    return;
  }
  throw new UserError('Используйте: setup plan [--root <dir>] | setup apply [--root <dir>] [--apply] [--connect] [--config <file>]', 'BAD_ARGS');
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
  if (sub === 'pull' || sub === 'push') {
    if (!options.url) throw new UserError(`skills ${sub} требует --url <url>`, 'BAD_ARGS');
    const token = options.token ?? process.env.AGENT_MODES_MCP_TOKEN ?? process.env.MODESMITH_MCP_TOKEN ?? null;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      if (sub === 'push') {
        const bundle = exportSkillsBundle({ skillsDir: dir });
        const response = await fetch(options.url, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(bundle),
        });
        const payload = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }));
        printJson({ status: response.status, sent: bundle.skills.length, ...payload, ok: response.ok && payload.ok !== false }, response.ok && payload.ok !== false ? 0 : 1);
        return;
      }
      const response = await fetch(options.url, { headers });
      const bundle = await response.json().catch(() => null);
      if (!response.ok || !bundle) {
        printJson({ ok: false, status: response.status, error: `HTTP ${response.status}` }, 1);
        return;
      }
      const report = importSkillsBundle({ skillsDir: dir, bundle });
      const errors = report.skipped.filter((item) => item.reason !== 'ALREADY_INSTALLED');
      const alreadyInstalled = report.skipped.filter((item) => item.reason === 'ALREADY_INSTALLED').map((item) => item.id);
      printJson({ status: response.status, ...report, alreadyInstalled, errors, ok: errors.length === 0 }, errors.length === 0 ? 0 : 1);
      return;
    } catch (error) {
      throw new UserError(`Не удалось синхронизировать скиллы с ${options.url}: ${error.message}`, 'SKILL_SYNC_FAILED');
    }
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
  if (sub === 'acquire' || sub === 'ensure') {
    const result = sub === 'acquire'
      ? await acquireSkill({
        skillsDir: dir,
        repo: options.repo,
        path: options.path,
        ref: options.ref,
        target: options.target ?? options.query,
      })
      : await ensureSkill({
        skillsDir: dir,
        query: options.query ?? options.target ?? '',
        target: options.target ?? options.query ?? '',
        source: options.repo
          ? { provider: 'github', repo: options.repo, path: options.path, ref: options.ref }
          : null,
      });
    printJson({ ok: true, result });
    return;
  }
  throw new UserError('Используйте: skills list | search | verify | export | import | pull | push | ensure | acquire', 'BAD_ARGS');
}

function serverContext(options) {
  return createAgentModesContext({
    libraryRoot: libraryRoot(options),
    rootDir: path.resolve(options.root ?? process.cwd()),
    tasksDir: options['tasks-dir'] ?? null,
    skillsDir: options['skills-dir'] ?? null,
    projectId: options.project ?? null,
  });
}

function cmdMcp(options) {
  const ctx = serverContext(options);
  startStdioServer(ctx);
}

async function cmdServe(options) {
  const ctx = serverContext(options);
  const host = options.host ?? '127.0.0.1';
  const port = options.port !== undefined ? Number(options.port) : 3737;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new UserError('--port должен быть целым числом от 0 до 65535', 'BAD_ARGS');
  }
  const { server, address } = await startHttpServer(ctx, { host, port });
  const actualPort = address.port;
  const shownHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  printJson({
    ok: true,
    url: `http://${shownHost}:${actualPort}/mcp`,
    health: `http://${shownHost}:${actualPort}/health`,
    host,
    port: actualPort,
  });
  await new Promise((resolve) => server.on('close', resolve));
}

function cmdCapabilities(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const { policy } = loadEffectivePolicy(root);
  let sandbox = null;
  if (!['none', 'host'].includes(policy.sandbox.backend)) {
    const env = policy.sandbox.backend === 'auto'
      ? process.env
      : { ...process.env, MODESMITH_SANDBOX_BACKEND: policy.sandbox.backend };
    sandbox = detectSandboxBackend({ env });
  }
  const vault = vaultStatus({ file: vaultFile(options) });
  const report = detectCapabilities({ rootDir: root, env: process.env, sandbox, vault });
  printJson({ ok: true, ...report, summary: capabilitySummary(report) });
}

function cmdMcpStatus(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const report = diagnoseMcp({
    rootDir: root,
    ...(options.config ? { configPath: path.resolve(options.config) } : {}),
  });
  printJson(report, report.ok ? 0 : 1);
}

function cmdConnect(positionals, options) {
  const target = positionals[1] ?? 'opencode';
  if (target !== 'opencode') throw new UserError('Используйте: connect opencode [--root <dir>] [--project <id>] [--profile <file>]', 'BAD_ARGS');
  const result = connectOpencode({
    rootDir: path.resolve(options.root ?? process.cwd()),
    projectId: options.project ?? null,
    profilePath: options.profile ?? null,
    ...(options.config ? { configPath: path.resolve(options.config) } : {}),
    ...(options['skills-dir'] ? { skillsDir: path.resolve(options['skills-dir']) } : {}),
    ...(options['opencode-skills-dir'] ? { opencodeSkillsDir: path.resolve(options['opencode-skills-dir']) } : {}),
    dryRun: options['dry-run'] === true,
    strict: options.strict === true,
  });
  printJson(result);
}

function cmdDisconnect(positionals, options) {
  const target = positionals[1] ?? 'opencode';
  if (target !== 'opencode') throw new UserError('Используйте: disconnect opencode [--config <file>] [--dry-run]', 'BAD_ARGS');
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

function cmdSecrets(positionals, options) {
  const sub = positionals[1];
  const file = vaultFile(options);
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
  let sandbox = null;
  if (!['none', 'host'].includes(policy.sandbox.backend)) {
    const env = policy.sandbox.backend === 'auto'
      ? process.env
      : { ...process.env, MODESMITH_SANDBOX_BACKEND: policy.sandbox.backend };
    sandbox = detectSandboxBackend({ env });
  }
  const vault = vaultStatus({ file: vaultFile(options) });
  const capabilities = detectCapabilities({ rootDir: root, env: process.env, sandbox, vault });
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
      allowUnsandboxedExec: policy.exec.allowUnsandboxed,
      timeoutMs: policy.exec.timeoutMs,
      sandboxBackendPreference: policy.sandbox.backend,
      network: policy.sandbox.network,
    },
    sandbox: {
      backend: sandbox?.name ?? null,
      version: sandbox?.version ?? null,
      isolation: sandbox ? 'container' : 'none',
    },
    vault,
    skillsDir: skillsDir(options),
    tasksDir: tasksDir(options),
  });
}

function cmdMethods(positionals, options) {
  const root = libraryRoot(options);
  const sub = positionals[1] ?? 'list';
  if (sub === 'review') {
    const id = positionals[2];
    if (!id) throw new UserError('methods review требует id метода', 'BAD_ARGS');
    const interval = options['interval-days'] !== undefined ? Number(options['interval-days']) : 180;
    const result = reviewMethod({
      libraryRoot: root,
      id,
      note: options.note,
      now: options.now,
      intervalDays: interval,
      status: options.status ?? 'active',
    });
    printJson({ ok: true, ...result });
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
    printJson({ ok: true, method: clean, authorities });
    return;
  }
  if (sub === 'due') {
    const report = revisionReport(catalog, { now: options.now });
    const failed = options['fail-on-due'] === true && report.summary.due > 0;
    printJson({ ok: !failed, ...report }, failed ? 1 : 0);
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
  });
  printJson({ ok: true, ...result });
}

function vaultSecretValues(options) {
  try {
    const file = vaultFile(options);
    const passphrase = passphraseFromEnv(process.env);
    if (!fs.existsSync(file) || !passphrase) return [];
    const names = listSecretNames({ file, passphrase });
    if (names.length === 0) return [];
    const data = getSecrets({ file, passphrase, names });
    return Object.values(data).filter((value) => typeof value === 'string' && value.length > 0);
  } catch {
    return [];
  }
}

function cmdApprove(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('approve требует --task <id>', 'BAD_ARGS');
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
    }, audit.ok ? 0 : 1);
    return;
  }
  if (sub === 'archive') {
    printJson(archiveRouteLog({ tasksDir: tDir, dryRun: options.apply !== true }));
    return;
  }
  throw new UserError('Используйте: audit verify | audit report [--tasks-dir <dir>] | audit archive [--tasks-dir <dir>] [--apply]', 'BAD_ARGS');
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
    printJson({ ok: true, task: loadTask(tDir, options.task) });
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
          requestedAt: request.requestedAt,
          approveCommand: `modesmith approve --task ${task.id} --request ${request.id} --action ${request.action} --scope "${request.scope}"`,
        });
      }
    }
    printJson({ ok: true, count: pending.length, pending });
    return;
  }
  if (sub === 'prune') {
    const days = options['older-than-days'] !== undefined ? Number(options['older-than-days']) : 30;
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
  throw new UserError('Используйте: task list | task show --task <id> | task pending | task prune [--older-than-days 30] [--status completed,blocked] [--apply] [--dry-run]', 'BAD_ARGS');
}

async function main(argv) {
  const { positionals, options } = parseArgv(argv);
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
    case 'projects':
      cmdProjects(options);
      break;
    case 'modes':
      cmdModes(positionals, options);
      break;
    case 'policy':
      cmdPolicy(positionals, options);
      break;
    case 'doctor':
      cmdDoctor(options);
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
    case 'transition':
      cmdTransition(options);
      break;
    case 'audit':
      cmdAudit(positionals, options);
      break;
    case 'task':
      cmdTask(positionals, options);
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
    case 'serve':
      await cmdServe(options);
      break;
    default:
      throw new UserError(`Неизвестная команда "${command}". Используйте --help.`, 'UNKNOWN_COMMAND');
  }
}

main(process.argv.slice(2)).catch((error) => {
  const isKnown = error instanceof UserError || error instanceof RouteInputError;
  printJson(
    {
      ok: false,
      error: {
        code: isKnown ? error.code ?? 'ERROR' : 'INTERNAL_ERROR',
        message: error.message,
      },
    },
    isKnown ? 2 : 3,
  );
});
