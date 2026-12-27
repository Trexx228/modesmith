import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { UserError } from './util.mjs';
import { ui } from './i18n.mjs';
import { defaultSkillsDir, listBundledSkills, removeOpencodeSkills, syncOpencodeSkills, BUILTIN_SKILLS_DIR } from './skills.mjs';
import { withFileLock } from './file-lock.mjs';
import { autoInitApprovalSecret, defaultApprovalFile } from './approval-auth.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_CACHE = new Map();

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function readConfigObject(file) {
  let config;
  try {
    config = readJson(file);
  } catch (error) {
    throw new UserError(`Не удалось прочитать ${file}: ${error.message}`, 'INVALID_CONFIG');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new UserError(`Не удалось прочитать ${file}: ожидается JSON-объект`, 'INVALID_CONFIG');
  }
  return config;
}

function writeConfigAtomic(configPath, config) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let mode = 0o600;
  try {
    const stat = fs.statSync(configPath);
    mode = stat.mode & 0o777;
  } catch {
    mode = 0o600;
  }
  const tmp = `${configPath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), mode);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, configPath);
}

export function buildInfo() {
  const pkg = readJson(path.join(ROOT, 'package.json'));
  const key = `${pkg.version}:${ROOT}`;
  if (!BUILD_CACHE.has(key)) {
    const srcDir = path.join(ROOT, 'src');
    const hash = createHash('sha256');
    for (const name of fs.readdirSync(srcDir).filter((item) => item.endsWith('.mjs')).sort()) {
      hash.update(name);
      hash.update(fs.readFileSync(path.join(srcDir, name)));
    }
    BUILD_CACHE.set(key, { name: 'modesmith', version: pkg.version, build: hash.digest('hex').slice(0, 16) });
  }
  return BUILD_CACHE.get(key);
}

export function heartbeatDir(env = process.env) {
  return env.MODESMITH_RUN_DIR || path.join(os.homedir(), '.modesmith', 'run');
}

export function registerHeartbeat({ rootDir = process.cwd(), env = process.env, serverInfo = buildInfo() } = {}) {
  const dir = heartbeatDir(env);
  const file = path.join(dir, `mcp-${process.pid}.json`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({
      pid: process.pid,
      build: serverInfo.build,
      version: serverInfo.version,
      root: path.resolve(rootDir),
      startedAt: new Date().toISOString(),
    }, null, 2)}\n`, 'utf8');
  } catch {
    return () => {};
  }
  const cleanup = () => {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // Heartbeat — диагностика, не должен ломать завершение сервера.
    }
  };
  process.once('exit', cleanup);
  return cleanup;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function listHeartbeats(env = process.env, currentInfo = buildInfo()) {
  const dir = heartbeatDir(env);
  if (!fs.existsSync(dir)) return [];
  const result = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^mcp-\d+\.json$/.test(name)) continue;
    try {
      const file = path.join(dir, name);
      const data = readJson(file);
      const alive = pidAlive(data.pid);
      if (!alive) {
        try {
          fs.rmSync(file, { force: true });
        } catch {
          // ignore cleanup error
        }
        continue;
      }
      result.push({
        ...data,
        alive,
        stale: data.build !== currentInfo.build,
      });
    } catch {
      // Повреждённый heartbeat пропускаем.
    }
  }
  return result.sort((a, b) => Number(b.pid) - Number(a.pid));
}

export function defaultOpencodeConfigPath(env = process.env) {
  return env.OPENCODE_CONFIG || path.join(os.homedir(), '.config', 'opencode', 'opencode.json');
}

export function defaultOpencodeSkillsDir(env = process.env, configPath = defaultOpencodeConfigPath(env)) {
  return env.OPENCODE_SKILLS_DIR || path.join(path.dirname(path.resolve(configPath)), 'skills');
}

// Реальные action-имена permissions OpenCode V2 (подтверждены `opencode debug agents`):
// shell, edit, webfetch, websearch, browser, subagent, read, glob, grep, external_directory.
// read/glob/grep запрещены, чтобы файлы и поиск шли только через MCP (включая .env);
// external_directory не даёт выйти за корень проекта. `execute` (Code Mode) — транспорт
// для MCP-инструментов, а не отдельный permission action, поэтому остаётся доступен,
// но вложенные read/grep/glob/shell всё равно блокируются этими deny-правилами.
// Write/bash — не отдельные actions.
const STRICT_ACTIONS = ['shell', 'edit', 'webfetch', 'websearch', 'browser', 'subagent', 'read', 'glob', 'grep', 'external_directory'];

const STRICT_SCHEMA_CHECKED_ON = 'OpenCode 2.6.7';

function strictConfigStatus(config) {
  const permissions = Array.isArray(config?.permissions) ? config.permissions : [];
  const denied = permissions
    .filter((item) => item && item.effect === 'deny' && typeof item.action === 'string')
    .filter((item) => item.resource === '*' || item.resource === '**')
    .map((item) => item.action);
  const missing = STRICT_ACTIONS.filter((action) => !denied.includes(action));
  return {
    rulesPresent: missing.length === 0,
    deniedActions: [...new Set(denied)],
    missingActions: missing,
    schemaVerified: true,
    verifiedOn: STRICT_SCHEMA_CHECKED_ON,
  };
}

function pluginHealthFile(env) {
  const home = env?.HOME || env?.USERPROFILE;
  if (typeof home !== 'string' || !home) return null;
  return path.join(home, '.modesmith', 'opencode-plugin-health.json');
}

function readOpenCodePluginHealth(env, lang) {
  const file = pluginHealthFile(env);
  if (!file || !fs.existsSync(file)) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    const warning = ui(lang,
      `Не удалось прочитать health-файл GUI-плагина OpenCode ${file}: ${error.message}`,
      `Could not read OpenCode GUI plugin health file ${file}: ${error.message}`);
    return { status: 'invalid', file: null, reason: error.message, attempted: [], warning, healthFile: file };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const status = typeof raw.status === 'string' ? raw.status : 'unknown';
  const pluginFile = typeof raw.file === 'string' ? raw.file : null;
  const reason = typeof raw.reason === 'string' ? raw.reason : '';
  const attempted = Array.isArray(raw.attempted)
    ? raw.attempted.filter((item) => typeof item === 'string')
    : [];
  const previousFallback = status === 'ok'
    && (pluginFile === 'gui-experimental.previous.cjs' || attempted.length > 0);
  let warning = null;
  if (status !== 'ok') {
    warning = ui(lang,
      `GUI-плагин OpenCode в статусе ${status}${reason ? `: ${reason}` : ''}; CLI/MCP продолжают работать. Проверьте ${file}.`,
      `OpenCode GUI plugin is ${status}${reason ? `: ${reason}` : ''}; CLI/MCP keep working. Check ${file}.`);
  } else if (previousFallback) {
    warning = ui(lang,
      `GUI-плагин OpenCode загружен из ${pluginFile || 'previous'} после ошибки текущей реализации (${attempted[0] || 'см. health-файл'}); проверьте ${file}.`,
      `OpenCode GUI plugin loaded from ${pluginFile || 'previous'} after the current implementation failed (${attempted[0] || 'see health file'}); check ${file}.`);
  }
  return {
    status,
    file: pluginFile,
    reason,
    pluginVersion: typeof raw.pluginVersion === 'string' ? raw.pluginVersion : null,
    at: typeof raw.at === 'string' ? raw.at : null,
    attempted,
    healthFile: file,
    ...(warning ? { warning } : {}),
  };
}

export function diagnoseMcp({ rootDir = process.cwd(), configPath = defaultOpencodeConfigPath(), env = process.env, lang = 'ru' } = {}) {
  const info = buildInfo();
  const warnings = [];
  let severe = false;
  let entry = null;
  let configured = false;
  let strict = { rulesPresent: false, deniedActions: [], missingActions: STRICT_ACTIONS, schemaVerified: true, verifiedOn: STRICT_SCHEMA_CHECKED_ON };
  if (!fs.existsSync(configPath)) {
    warnings.push(ui(lang, `Конфиг OpenCode не найден: ${configPath}`, `OpenCode config not found: ${configPath}`));
  } else {
    const config = readConfigObject(configPath);
    strict = strictConfigStatus(config);
    entry = config?.mcp?.servers?.modesmith ?? config?.mcp?.modesmith ?? null;
    configured = Boolean(entry && entry.enabled !== false && entry.disabled !== true);
    if (!entry) warnings.push(ui(lang, `В ${configPath} нет mcp.modesmith.`, `No mcp.modesmith in ${configPath}.`));
    else {
      const command = Array.isArray(entry.command) ? entry.command : [];
      const cli = command.find((item) => typeof item === 'string' && item.endsWith('cli.mjs'));
      if (!cli || !fs.existsSync(cli)) {
        severe = true;
        warnings.push(ui(lang,
          'Команда mcp.modesmith указывает на несуществующий cli.mjs.',
          'mcp.modesmith command points to a missing cli.mjs.'));
      } else if (path.resolve(cli) !== path.join(ROOT, 'src', 'cli.mjs')) {
        warnings.push(ui(lang,
          `mcp.modesmith запускает другой экземпляр ModeSmith: ${cli}`,
          `mcp.modesmith runs a different ModeSmith instance: ${cli}`));
      }
      const entryRoot = entry.environment?.AGENT_MODES_HOME;
      if (entryRoot && path.resolve(entryRoot) !== ROOT) {
        warnings.push(ui(lang,
          `AGENT_MODES_HOME=${entryRoot} не совпадает с ${ROOT}.`,
          `AGENT_MODES_HOME=${entryRoot} does not match ${ROOT}.`));
      }
    }
  }
  const heartbeats = listHeartbeats(env, info);
  const alive = heartbeats.filter((item) => item.alive);
  const stale = alive.filter((item) => item.stale);
  for (const item of stale) {
    warnings.push(ui(lang,
      `MCP-процесс pid=${item.pid} работает со старой сборкой ${item.build} (текущая ${info.build}); перезапустите тред/клиент.`,
      `MCP process pid=${item.pid} runs an old build ${item.build} (current ${info.build}); restart the thread/client.`));
  }
  if (configured && alive.length === 0) {
    warnings.push(ui(lang,
      'MCP настроен, но живых heartbeat-процессов нет: запустите сессию с агентом или вызовите инструмент modesmith.',
      'MCP is configured but there are no live heartbeat processes: start an agent session or call a modesmith tool.'));
  }
  const skillsDir = path.join(path.resolve(defaultOpencodeSkillsDir(env, configPath)), 'modesmith');
  let expectedSkills = [];
  if (env.MODESMITH_NATIVE_SKILLS === 'all') {
    try {
      expectedSkills = listBundledSkills({ builtinSkillsDir: BUILTIN_SKILLS_DIR })
        .map((skill) => skill.id)
        .sort();
    } catch {
      expectedSkills = [];
    }
  }
  let syncedSkills = [];
  try {
    if (fs.existsSync(skillsDir)) {
      syncedSkills = fs.readdirSync(skillsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(skillsDir, entry.name, 'SKILL.md')))
        .map((entry) => entry.name)
        .sort();
    }
  } catch {
    syncedSkills = [];
  }
  const missingSkills = expectedSkills.filter((id) => !syncedSkills.includes(id));
  const nativeSkills = { dir: skillsDir, synced: syncedSkills, expected: expectedSkills, missing: missingSkills };
  if (configured && missingSkills.length > 0) {
    warnings.push(ui(lang,
      `Нативные скиллы ModeSmith в OpenCode не синхронизированы (${missingSkills.join(', ')}): выполните "connect opencode" или "skills sync opencode".`,
      `ModeSmith native skills are not synced in OpenCode (${missingSkills.join(', ')}): run "connect opencode" or "skills sync opencode".`));
  }
  if (!strict.rulesPresent) {
    warnings.push(ui(lang,
      `Строгий режим не гарантирован: нативные инструменты (${strict.missingActions.join(', ')}) не запрещены deny-правилами permissions в opencode.json; используйте "connect opencode --strict" или отключите нативные инструменты вручную.`,
      `Strict mode is not guaranteed: native tools (${strict.missingActions.join(', ')}) are not denied by permissions in opencode.json; use "connect opencode --strict" or disable native tools manually.`));
  } else {
    warnings.push(ui(lang,
      `deny-правила для нативных инструментов найдены (schema/actions проверены на ${STRICT_SCHEMA_CHECKED_ON}); на другой версии OpenCode или в другом треде убедитесь, что инструменты действительно недоступны.`,
      `Deny rules for native tools found (schema/actions verified on ${STRICT_SCHEMA_CHECKED_ON}); on another OpenCode version or thread make sure the tools are actually unavailable.`));
  }
  const plugin = readOpenCodePluginHealth(env, lang);
  if (plugin?.warning) warnings.push(plugin.warning);
  return {
    ok: configured && !severe,
    root: path.resolve(rootDir),
    configPath,
    configured,
    current: info,
    entry,
    heartbeats,
    strict,
    skills: nativeSkills,
    plugin,
    warnings,
  };
}

/**
 * Stable JSON state for the OpenCode GUI plugin. The plugin must not parse
 * opencode.json itself: config schema and strict preference live here, while
 * the plugin only consumes this versioned contract.
 */
export function opencodeState({
  rootDir = process.cwd(),
  configPath = defaultOpencodeConfigPath(),
  env = process.env,
  lang = 'ru',
} = {}) {
  const resolvedConfig = path.resolve(configPath);
  const configExists = fs.existsSync(resolvedConfig);
  let configError = null;
  let diagnosis = null;
  try {
    diagnosis = diagnoseMcp({ rootDir, configPath: resolvedConfig, env, lang });
  } catch (error) {
    configError = error instanceof Error ? error.message : String(error);
  }
  let configured = false;
  let strict = false;
  let warnings = [];
  let healthOk = true;
  let preferStrict = readStrictPreference(readStrictState(), resolvedConfig);
  if (configError) {
    warnings = [ui(lang,
      `Не удалось прочитать ${resolvedConfig}: ${configError}`,
      `Could not read ${resolvedConfig}: ${configError}`)];
    healthOk = false;
  } else if (diagnosis) {
    configured = Boolean(diagnosis.configured);
    strict = Boolean(diagnosis.strict?.rulesPresent);
    warnings = diagnosis.warnings;
    healthOk = configured ? Boolean(diagnosis.ok) : true;
    if (configured && strict !== preferStrict) {
      preferStrict = strict;
      try {
        withFileLock(strictStateLockFile(), () => {
          const state = readStrictState();
          setStrictPreference(state, resolvedConfig, strict);
          writeStrictState(state);
        });
      } catch {
        // Preference sync is diagnostic convenience, not a reason to fail status.
      }
    }
  }
  return {
    schemaVersion: 1,
    ok: true,
    root: path.resolve(rootDir),
    configPath: resolvedConfig,
    configExists,
    configValid: !configError,
    configured,
    enabled: configured,
    strict,
    preferStrict,
    health: {
      ok: healthOk,
      configured,
      warnings,
    },
    warnings,
  };
}

function strictStateFile() {
  return path.join(os.homedir(), '.modesmith', 'opencode-strict.json');
}

function strictStateLockFile() {
  return `${strictStateFile()}.lock`;
}

const STRICT_PREFERENCES_KEY = '__preferences';

function readStrictState() {
  try {
    const data = JSON.parse(fs.readFileSync(strictStateFile(), 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function setStrictPreference(state, configPath, strict) {
  const key = path.resolve(configPath);
  const prefs = state[STRICT_PREFERENCES_KEY] && typeof state[STRICT_PREFERENCES_KEY] === 'object' && !Array.isArray(state[STRICT_PREFERENCES_KEY])
    ? { ...state[STRICT_PREFERENCES_KEY] }
    : {};
  if (strict) prefs[key] = true;
  else delete prefs[key];
  if (Object.keys(prefs).length > 0) state[STRICT_PREFERENCES_KEY] = prefs;
  else delete state[STRICT_PREFERENCES_KEY];
}

function readStrictPreference(state, configPath) {
  const prefs = state?.[STRICT_PREFERENCES_KEY];
  return Boolean(prefs && typeof prefs === 'object' && !Array.isArray(prefs) && prefs[path.resolve(configPath)] === true);
}

function writeStrictState(state) {
  const file = strictStateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (Object.keys(state).length === 0) {
    fs.rmSync(file, { force: true });
    return;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function removeTrackedStrictRules(config, configPath, state) {
  const key = path.resolve(configPath);
  const tracked = Array.isArray(state[key]) ? state[key] : [];
  if (tracked.length === 0) return false;
  if (Array.isArray(config.permissions)) {
    config.permissions = config.permissions.filter(
      (item) => !tracked.some(
        (rule) => item && item.action === rule.action && item.resource === rule.resource && item.effect === rule.effect,
      ),
    );
  }
  delete state[key];
  return true;
}

function pruneOpencodeBackups(configPath, keep = 10) {
  const dir = path.dirname(configPath);
  const prefix = `${path.basename(configPath)}.bak.`;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const stampRe = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d+)?$/;
  const backups = names
    .filter((name) => name.startsWith(prefix) && stampRe.test(name.slice(prefix.length)))
    .map((name) => {
      const full = path.join(dir, name);
      let mtime = 0;
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch {
        // ignore
      }
      return { full, name, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  for (const item of backups.slice(Math.max(0, keep))) {
    try {
      fs.rmSync(item.full, { force: true });
    } catch {
      // Retention не должен ломать connect.
    }
  }
}

export function connectOpencode({
  rootDir = process.cwd(),
  projectId = null,
  profilePath = null,
  configPath = defaultOpencodeConfigPath(),
  dryRun = false,
  strict = true,
  skillsDir = null,
  opencodeSkillsDir = defaultOpencodeSkillsDir(process.env, configPath),
  nativeSkills = process.env.MODESMITH_NATIVE_SKILLS === 'all' ? 'all' : 'minimal',
  env = process.env,
} = {}) {
  const root = path.resolve(rootDir);
  let config = {};
  let backupPath = null;
  if (fs.existsSync(configPath)) {
    config = readConfigObject(configPath);
  }
  if (config.mcp === undefined) config.mcp = {};
  if (!config.mcp || typeof config.mcp !== 'object' || Array.isArray(config.mcp)) {
    throw new UserError(`Некорректный ${configPath}: mcp должен быть объектом`, 'INVALID_CONFIG');
  }
  if (config.mcp.servers === undefined) config.mcp.servers = {};
  if (!config.mcp.servers || typeof config.mcp.servers !== 'object' || Array.isArray(config.mcp.servers)) {
    throw new UserError(`Некорректный ${configPath}: mcp.servers должен быть объектом`, 'INVALID_CONFIG');
  }
  const environment = {
    ...(config.mcp.servers.modesmith?.environment ?? config.mcp.modesmith?.environment ?? {}),
    AGENT_MODES_HOME: root,
    AGENT_MODES_AUTO_PROFILE: '1',
    // Маркер клиента: OpenCode может не передавать OPENCODE_SESSION_ID
    // MCP-процессу, но детектор должен знать, что фаза/approvals — внешние.
    OPENCODE: '1',
  };
  // OpenCode не отдаёт наблюдаемую Plan/Build-фазу MCP-процессу; штатная
  // интеграция работает в Build, иначе route_task всегда fail-closed.
  if (!['plan', 'build'].includes(environment.AGENT_MODES_PHASE)) {
    environment.AGENT_MODES_PHASE = 'build';
  }
  if (projectId) environment.AGENT_MODES_PROJECT = projectId;
  else delete environment.AGENT_MODES_PROJECT;
  if (profilePath) environment.AGENT_MODES_PROFILE = path.resolve(profilePath);
  else delete environment.AGENT_MODES_PROFILE;
  const entry = {
    type: 'local',
    command: [process.execPath, path.join(ROOT, 'src', 'cli.mjs'), 'mcp', '--root', '.'],
    disabled: false,
    environment,
  };
  config.mcp.servers.modesmith = entry;
  delete config.mcp.modesmith;
  withFileLock(strictStateLockFile(), () => {
    const state = readStrictState();
    const stateKey = path.resolve(configPath);
    if (strict) {
      config.permissions = Array.isArray(config.permissions) ? config.permissions : [];
      const added = [];
      for (const action of STRICT_ACTIONS) {
        const exists = config.permissions.some(
          (item) => item && item.action === action && item.effect === 'deny' && (item.resource === '*' || item.resource === '**'),
        );
        if (!exists) {
          const rule = { action, resource: '*', effect: 'deny' };
          config.permissions.push(rule);
          added.push(rule);
        }
      }
      if (added.length > 0) {
        state[stateKey] = [...(Array.isArray(state[stateKey]) ? state[stateKey] : []), ...added];
      }
    } else {
      removeTrackedStrictRules(config, configPath, state);
    }
    setStrictPreference(state, configPath, strict === true);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      if (fs.existsSync(configPath)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        backupPath = `${configPath}.bak.${stamp}`;
        for (let index = 1; fs.existsSync(backupPath); index += 1) {
          backupPath = `${configPath}.bak.${stamp}-${index}`;
        }
        fs.copyFileSync(configPath, backupPath, fs.constants.COPYFILE_EXCL);
        try {
          fs.chmodSync(backupPath, 0o600);
        } catch {
          // chmod may be unavailable on some filesystems.
        }
        pruneOpencodeBackups(configPath, 10);
      }
      writeConfigAtomic(configPath, config);
      writeStrictState(state);
    }
  });
  const skills = syncOpencodeSkills({
    rootDir: root,
    skillsDir: skillsDir ?? defaultSkillsDir(),
    opencodeSkillsDir,
    dryRun,
    mode: nativeSkills,
  });
  // В strict-режиме approval-секрет должен быть готов сразу, иначе первый же
  // request_approval отправляет пользователя на ручной approval init.
  let approval = { configured: false, initialized: false, skipped: true, reason: 'STRICT_DISABLED' };
  if (strict) {
    try {
      approval = autoInitApprovalSecret({
        file: defaultApprovalFile(env),
        env,
        dryRun,
      });
    } catch (error) {
      approval = {
        configured: false,
        initialized: false,
        valid: false,
        file: defaultApprovalFile(env),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return { ok: true, dryRun, root, configPath, backupPath, entry, strict: strictConfigStatus(config), skills, approval };
}

export function disconnectOpencode({
  configPath = defaultOpencodeConfigPath(),
  dryRun = false,
  opencodeSkillsDir = defaultOpencodeSkillsDir(process.env, configPath),
} = {}) {
  let removed = false;
  let strictRemoved = false;
  if (fs.existsSync(configPath)) {
    const config = readConfigObject(configPath);
    if (config.mcp?.servers?.modesmith) {
      delete config.mcp.servers.modesmith;
      removed = true;
      if (Object.keys(config.mcp.servers).length === 0) delete config.mcp.servers;
    }
    if (config.mcp?.modesmith) {
      delete config.mcp.modesmith;
      removed = true;
    }
    if (config.mcp && Object.keys(config.mcp).length === 0) delete config.mcp;
    withFileLock(strictStateLockFile(), () => {
      const strictState = readStrictState();
      strictRemoved = removeTrackedStrictRules(config, configPath, strictState);
      if (strictRemoved) removed = true;
      if (!dryRun && removed) {
        writeConfigAtomic(configPath, config);
        writeStrictState(strictState);
      }
    });
  }
  const skills = removeOpencodeSkills({ opencodeSkillsDir, dryRun });
  return { ok: true, dryRun, configPath, removed, strictRemoved, skills, skillsRemoved: skills.removed };
}
