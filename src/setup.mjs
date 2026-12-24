import fs from 'node:fs';
import path from 'node:path';
import { loadLibrary, withLocalProjectProfile, initLocalProfile, checkProjectPaths, detectProject } from './registry.mjs';
import { loadPreferences } from './preferences.mjs';
import { loadEffectivePolicy } from './policy.mjs';
import { buildInfo, connectOpencode, diagnoseMcp, defaultOpencodeConfigPath } from './ops.mjs';
import { detectCapabilities, capabilitySummary } from './capabilities.mjs';
import { resolvePhase } from './phase.mjs';
import { MCP_CLIENT_IDS, UNIVERSAL_CLIENT_IDS, GENERIC_CLIENT_ID, LIBRARY_ROOT, connectClient, diagnoseClient } from './clients.mjs';
import { UserError } from './util.mjs';
import { ui } from './i18n.mjs';

function profileFile(root) {
  return path.join(root, '.agent', 'modes', 'profile.json');
}

function readBbPluginHealth(env, lang) {
  const home = env?.HOME || env?.USERPROFILE;
  if (typeof home !== 'string' || !home) return null;
  const file = path.join(home, '.modesmith', 'bb-plugin-health.json');
  if (!fs.existsSync(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const status = typeof raw.status === 'string' ? raw.status : 'unknown';
    const warnings = Array.isArray(raw.warnings) ? raw.warnings.filter((item) => typeof item === 'string') : [];
    const reason = typeof raw.error === 'string' && raw.error
      ? raw.error
      : typeof raw.bootstrapError === 'string' && raw.bootstrapError
        ? raw.bootstrapError
        : warnings[0] || '';
    const degraded = status !== 'ok' || warnings.length > 0 || Boolean(reason);
    const warning = degraded
      ? ui(lang,
        `BB-плагин в статусе ${status}${reason ? `: ${reason}` : ''}; проверьте ${file}.`,
        `BB plugin is ${status}${reason ? `: ${reason}` : ''}; check ${file}.`)
      : null;
    return {
      status,
      root: typeof raw.root === 'string' ? raw.root : null,
      warnings,
      healthFile: file,
      ...(warning ? { warning } : {}),
    };
  } catch (error) {
    const warning = ui(lang,
      `Не удалось прочитать health-файл BB-плагина ${file}: ${error instanceof Error ? error.message : String(error)}`,
      `Could not read BB plugin health file ${file}: ${error instanceof Error ? error.message : String(error)}`);
    return { status: 'invalid', root: null, warnings: [], healthFile: file, warning };
  }
}

function inspectSetup({ rootDir = process.cwd(), env = process.env, libraryRoot = process.env.AGENT_MODES_HOME || rootDir, lang = 'ru' } = {}) {
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new UserError(`Корень проекта не найден: ${root}`, 'NO_PROJECT', `Project root not found: ${root}`);
  }
  const library = path.resolve(libraryRoot);
  const preferences = loadPreferences({ rootDir: root, env });
  const actions = [];
  const profileExists = fs.existsSync(profileFile(root));
  if (!profileExists) {
    actions.push({
      id: 'local-profile',
      kind: 'init-profile',
      reason: ui(lang,
        'В проекте нет .agent/modes/profile.json; профиль можно создать по package.json/git remote',
        'No .agent/modes/profile.json in the project; a profile can be created from package.json/git remote'),
      command: `node src/cli.mjs init-profile --root "${root}"`,
      automatic: true,
    });
  }
  const policyFile = path.join(root, '.agent', 'modes', 'policy.json');
  let policy = { exists: fs.existsSync(policyFile), ok: true, error: null };
  if (policy.exists) {
    try {
      loadEffectivePolicy(root, env);
    } catch (error) {
      policy = { exists: true, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (!policy.exists) {
    actions.push({
      id: 'project-policy',
      kind: 'manual',
      reason: ui(lang,
        'Нет .agent/modes/policy.json; используются default policy (можно добавить позже)',
        'No .agent/modes/policy.json; default policy is used (can be added later)'),
      automatic: false,
    });
  } else if (!policy.ok) {
    actions.push({
      id: 'fix-policy',
      kind: 'manual',
      reason: ui(lang, `policy.json невалиден: ${policy.error}`, `policy.json is invalid: ${policy.error}`),
      automatic: false,
    });
  }
  const mcp = diagnoseMcp({ rootDir: root, configPath: env.OPENCODE_CONFIG || defaultOpencodeConfigPath(env), env, lang });
  const clients = UNIVERSAL_CLIENT_IDS.map((client) => {
    const report = diagnoseClient({ client, rootDir: root, libraryRoot: library, lang });
    return {
      client,
      ok: report.ok,
      configured: report.configured,
      configPath: report.configPath,
      skillInstalled: report.skillInstalled,
    };
  });
  if (!mcp.configured) {
    actions.push({
      id: 'opencode-mcp',
      kind: 'connect-opencode',
      reason: ui(lang, 'MCP modesmith не настроен в opencode.json', 'MCP modesmith is not configured in opencode.json'),
      command: `node src/cli.mjs connect opencode --root "${library}"`,
      automatic: false,
      optional: true,
    });
  }
  const preferencesProjectFile = path.join(root, '.agent', 'modes', 'preferences.json');
  if (!fs.existsSync(preferencesProjectFile)) {
    actions.push({
      id: 'project-preferences',
      kind: 'manual',
      reason: ui(lang,
        'Нет .agent/modes/preferences.json; действуют user/default предпочтения',
        'No .agent/modes/preferences.json; user/default preferences apply'),
      automatic: false,
    });
  }
  let doctor = null;
  if (profileExists) {
    try {
      const lib = loadLibrary(library);
      const projectId = detectProject(lib, root, env)?.id ?? null;
      if (projectId) doctor = checkProjectPaths(lib, projectId, root, { lang });
    } catch (error) {
      doctor = { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
    }
  }
  return {
    ok: policy.ok,
    root,
    libraryRoot: library,
    profile: { exists: profileExists, path: profileFile(root) },
    policy,
    mcp: { configured: mcp.configured, configPath: mcp.configPath, strict: Boolean(mcp.strict?.rulesPresent) },
    clients,
    preferences: { values: preferences.preferences, effective: preferences.effective },
    actions,
    doctor,
  };
}

export function planSetup(options = {}) {
  const plan = inspectSetup(options);
  return { ...plan, phase: 'plan', dryRun: true };
}

export function applySetup({
  rootDir = process.cwd(),
  env = process.env,
  libraryRoot = process.env.AGENT_MODES_HOME || rootDir,
  projectId = null,
  dryRun = true,
  connect = false,
  client = null,
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
  lang = 'ru',
} = {}) {
  const plan = planSetup({ rootDir, env, libraryRoot, lang });
  if (dryRun) {
    return { ...plan, ok: plan.ok, applied: [], dryRun: true };
  }
  const applied = [];
  const root = plan.root;
  const profileAction = plan.actions.find((item) => item.id === 'local-profile');
  if (profileAction) {
    const result = initLocalProfile({ rootDir: root, projectId, dryRun: false });
    applied.push({ id: 'local-profile', created: result.created, path: result.path, projectId: result.projectId });
  } else {
    applied.push({ id: 'local-profile', created: false, path: profileFile(root), skipped: true });
  }
  if (connect) {
    const targetClient = client || 'opencode';
    if (targetClient === 'opencode') {
      const targetConfig = configPath || env.OPENCODE_CONFIG || defaultOpencodeConfigPath(env);
      const result = connectOpencode({
        rootDir: path.resolve(libraryRoot),
        configPath: targetConfig,
        projectId: null,
        profilePath: null,
        strict: false,
      });
      applied.push({ id: 'opencode-mcp', configured: true, configPath: result.configPath, backupPath: result.backupPath });
    } else if (UNIVERSAL_CLIENT_IDS.includes(targetClient) || targetClient === GENERIC_CLIENT_ID) {
      const result = connectClient({
        client: targetClient,
        rootDir: root,
        libraryRoot,
        projectId: projectId ?? null,
        configPath: configPath ? path.resolve(configPath) : null,
        format,
        skillPath,
        topKey,
        entryType,
      });
      applied.push({
        id: `${targetClient}-mcp`,
        configured: true,
        configPath: result.configPath,
        skillPath: result.skill.path,
        backupPath: result.backupPath,
      });
    } else {
      throw new UserError(
        `Неизвестный клиент "${String(targetClient)}". Доступно: ${MCP_CLIENT_IDS.join(', ')}.`,
        'BAD_ARGS',
      );
    }
  }
  const verified = inspectSetup({ rootDir: root, env, libraryRoot, lang });
  return { ...verified, ok: verified.ok && Boolean(verified.profile.exists), applied, dryRun: false };
}

/**
 * Проверяет конкретную среду: ОС/Node, библиотеку, проект, фазу, доступности
 * ADE и настройку MCP-клиентов (OpenCode, Claude Code, Cursor, Codex).
 * Каждое предупреждение сопровождается командой исправления.
 */
export function diagnoseDoctor({
  rootDir = process.cwd(),
  env = process.env,
  libraryRoot = env.AGENT_MODES_HOME || LIBRARY_ROOT,
  projectId = null,
  client = null,
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
  probe = undefined,
  lang = 'ru',
} = {}) {
  if (client !== null && client !== undefined && !MCP_CLIENT_IDS.includes(client)) {
    throw new UserError(
      `Неизвестный клиент "${String(client)}". Доступно: ${MCP_CLIENT_IDS.join(', ')}.`,
      'BAD_ARGS',
      `Unknown client "${String(client)}". Available: ${MCP_CLIENT_IDS.join(', ')}.`,
    );
  }
  if (client === GENERIC_CLIENT_ID && !configPath) {
    throw new UserError(
      'Для --client generic нужен --config <file> (путь к MCP-конфигу ADE).',
      'BAD_ARGS',
      '--client generic requires --config <file> (path to the ADE MCP config).',
    );
  }
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new UserError(`Корень проекта не найден: ${root}`, 'NO_PROJECT', `Project root not found: ${root}`);
  }
  const libRoot = path.resolve(libraryRoot);
  const cli = path.join(libRoot, 'src', 'cli.mjs');
  const errors = [];
  const warnings = [];
  const actions = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const nodeSupported = Number.isFinite(nodeMajor) && nodeMajor >= 22;
  if (!nodeSupported) {
    errors.push(ui(lang,
      `Node.js ${process.version} не поддерживается: требуется Node.js 22+.`,
      `Node.js ${process.version} is not supported: Node.js 22+ is required.`));
  }
  let libraryInfo = null;
  try {
    libraryInfo = buildInfo();
  } catch (error) {
    errors.push(ui(lang,
      `Не удалось прочитать сведения о сборке ModeSmith: ${error instanceof Error ? error.message : String(error)}`,
      `Could not read ModeSmith build info: ${error instanceof Error ? error.message : String(error)}`));
  }
  let capabilities = null;
  try {
    capabilities = detectCapabilities({ rootDir: root, env, lang, ...(probe ? { probe } : {}) });
  } catch (error) {
    errors.push(ui(lang,
      `Не удалось определить возможности среды: ${error instanceof Error ? error.message : String(error)}`,
      `Could not detect environment capabilities: ${error instanceof Error ? error.message : String(error)}`));
  }
  let phase = null;
  try {
    phase = resolvePhase(root, capabilities);
  } catch (error) {
    errors.push(ui(lang,
      `Не удалось определить фазу: ${error instanceof Error ? error.message : String(error)}`,
      `Could not resolve phase: ${error instanceof Error ? error.message : String(error)}`));
  }

  let lib = null;
  try {
    lib = withLocalProjectProfile(loadLibrary(libRoot), root);
  } catch (error) {
    errors.push(ui(lang,
      `Библиотека/локальный профиль не загружены: ${error instanceof Error ? error.message : String(error)}`,
      `Library/local profile failed to load: ${error instanceof Error ? error.message : String(error)}`));
  }
  let resolvedProjectId = projectId;
  if (!resolvedProjectId && lib) {
    try {
      resolvedProjectId = detectProject(lib, root, env)?.id ?? null;
    } catch (error) {
      errors.push(ui(lang,
        `Не удалось определить проект: ${error instanceof Error ? error.message : String(error)}`,
        `Could not detect project: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  let projectReport = null;
  if (resolvedProjectId && lib) {
    try {
      projectReport = checkProjectPaths(lib, resolvedProjectId, root, { lang });
      errors.push(...(projectReport.errors ?? []));
      warnings.push(...(projectReport.warnings ?? []));
    } catch (error) {
      errors.push(ui(lang,
        `Проверка проекта не удалась: ${error instanceof Error ? error.message : String(error)}`,
        `Project check failed: ${error instanceof Error ? error.message : String(error)}`));
    }
  } else if (!resolvedProjectId) {
    warnings.push(ui(lang,
      'Проект не определён: укажите --project <id> или создайте .agent/modes/profile.json (init-profile).',
      'Project is not detected: pass --project <id> or create .agent/modes/profile.json (init-profile).'));
    actions.push({
      id: 'detect-project',
      reason: ui(lang, 'Проект не определён', 'Project is not detected'),
      command: `node "${cli}" init-profile --root "${root}"`,
    });
  }

  const requestedClients = client ? [client] : ['opencode', ...UNIVERSAL_CLIENT_IDS];
  const clients = [];
  for (const id of requestedClients) {
    if (id === 'opencode') {
      const configPath = env.OPENCODE_CONFIG || defaultOpencodeConfigPath(env);
      try {
        const report = diagnoseMcp({ rootDir: root, configPath, env, lang });
        const stale = (report.heartbeats ?? []).filter((item) => item.alive && item.stale);
        const clientWarnings = [...(report.warnings ?? [])];
        const configured = Boolean(report.configured);
        const pluginWarning = typeof report.plugin?.warning === 'string' ? report.plugin.warning : null;
        clients.push({
          client: 'opencode',
          ok: configured && stale.length === 0,
          configured,
          configPath,
          strict: Boolean(report.strict?.rulesPresent),
          strictRulesPresent: Boolean(report.strict?.rulesPresent),
          skills: { dir: report.skills?.dir ?? null, missing: report.skills?.missing ?? [] },
          heartbeatCount: (report.heartbeats ?? []).filter((item) => item.alive).length,
          ...(report.plugin ? { plugin: report.plugin } : {}),
          warnings: clientWarnings,
        });
        if (pluginWarning) warnings.push(`[opencode] ${pluginWarning}`);
      } catch (error) {
        clients.push({
          client: 'opencode',
          ok: false,
          configured: false,
          configPath,
          strict: false,
          strictRulesPresent: false,
          skills: { dir: null, missing: [] },
          heartbeatCount: 0,
          warnings: [ui(lang,
            `Не удалось проверить OpenCode: ${error instanceof Error ? error.message : String(error)}`,
            `Could not check OpenCode: ${error instanceof Error ? error.message : String(error)}`)],
        });
      }
    } else {
      const report = diagnoseClient({
        client: id,
        rootDir: root,
        libraryRoot: libRoot,
        ...(id === GENERIC_CLIENT_ID
          ? { configPath: configPath ? path.resolve(configPath) : null, format, skillPath, topKey, entryType }
          : {}),
        lang,
      });
      clients.push(report);
    }
    const entry = clients[clients.length - 1];
    if (!entry.ok) {
      for (const message of entry.warnings ?? []) warnings.push(`[${id}] ${message}`);
      const connectCommand = id === 'opencode'
        ? `node "${cli}" connect opencode --root "${libRoot}"`
        : id === GENERIC_CLIENT_ID
          ? `node "${cli}" connect generic --config "${path.resolve(configPath)}" --root "${root}" --library "${libRoot}"`
          : `node "${cli}" connect ${id} --root "${root}" --library "${libRoot}"`;
      if (!entry.configured || !entry.ok) {
        actions.push({
          id: `${id}-mcp`,
          reason: `${id}: ${(entry.warnings ?? [])[0] ?? ui(lang, 'MCP настроен неполно', 'MCP is partially configured')}`,
          command: connectCommand,
        });
      }
    }
  }
  const anyConfigured = clients.some((item) => item.configured);
  if (client === null && !anyConfigured) {
    warnings.push(ui(lang,
      'Ни один MCP-клиент не настроен (OpenCode, Claude Code, Cursor, Codex); подключите нужный через connect <client>.',
      'No MCP client is configured (OpenCode, Claude Code, Cursor, Codex); connect one with connect <client>.'));
  }
  const bbPlugin = readBbPluginHealth(env, lang);
  if (bbPlugin?.warning) warnings.push(`[bb] ${bbPlugin.warning}`);
  const unique = (items) => [...new Set(items)];
  const finalErrors = unique(errors);
  const finalWarnings = unique(warnings);
  const ok = nodeSupported && finalErrors.length === 0 && Boolean(projectReport?.ok);
  return {
    ok,
    root,
    libraryRoot: libRoot,
    library: libraryInfo ? { version: libraryInfo.version, build: libraryInfo.build } : null,
    ...(bbPlugin ? { bbPlugin } : {}),
    platform: {
      os: process.platform,
      arch: process.arch,
      node: process.version,
      supported: nodeSupported,
    },
    project: resolvedProjectId ? { id: resolvedProjectId, ...(projectReport ?? { ok: false }) } : null,
    phase,
    capabilities: capabilities ? { summary: capabilitySummary(capabilities) } : null,
    clients,
    errors: finalErrors,
    warnings: finalWarnings,
    actions,
  };
}
