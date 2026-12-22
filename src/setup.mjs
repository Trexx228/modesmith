import fs from 'node:fs';
import path from 'node:path';
import { loadLibrary, initLocalProfile, checkProjectPaths, detectProject } from './registry.mjs';
import { loadPreferences } from './preferences.mjs';
import { loadEffectivePolicy } from './policy.mjs';
import { connectOpencode, diagnoseMcp, defaultOpencodeConfigPath } from './ops.mjs';
import { UserError } from './util.mjs';

function profileFile(root) {
  return path.join(root, '.agent', 'modes', 'profile.json');
}

function inspectSetup({ rootDir = process.cwd(), env = process.env, libraryRoot = process.env.AGENT_MODES_HOME || rootDir } = {}) {
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new UserError(`Корень проекта не найден: ${root}`, 'NO_PROJECT');
  }
  const library = path.resolve(libraryRoot);
  const preferences = loadPreferences({ rootDir: root, env });
  const actions = [];
  const profileExists = fs.existsSync(profileFile(root));
  if (!profileExists) {
    actions.push({
      id: 'local-profile',
      kind: 'init-profile',
      reason: 'В проекте нет .agent/modes/profile.json; профиль можно создать по package.json/git remote',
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
      reason: 'Нет .agent/modes/policy.json; используются default policy (можно добавить позже)',
      automatic: false,
    });
  } else if (!policy.ok) {
    actions.push({
      id: 'fix-policy',
      kind: 'manual',
      reason: `policy.json невалиден: ${policy.error}`,
      automatic: false,
    });
  }
  const mcp = diagnoseMcp({ rootDir: root, configPath: env.OPENCODE_CONFIG || defaultOpencodeConfigPath(env), env });
  if (!mcp.configured) {
    actions.push({
      id: 'opencode-mcp',
      kind: 'connect-opencode',
      reason: 'MCP modesmith не настроен в opencode.json',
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
      reason: 'Нет .agent/modes/preferences.json; действуют user/default предпочтения',
      automatic: false,
    });
  }
  let doctor = null;
  if (profileExists) {
    try {
      const lib = loadLibrary(library);
      const projectId = detectProject(lib, root, env)?.id ?? null;
      if (projectId) doctor = checkProjectPaths(lib, projectId, root);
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
  configPath = null,
} = {}) {
  const plan = planSetup({ rootDir, env, libraryRoot });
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
    const targetConfig = configPath || env.OPENCODE_CONFIG || defaultOpencodeConfigPath(env);
    const result = connectOpencode({
      rootDir: path.resolve(libraryRoot),
      configPath: targetConfig,
      projectId: null,
      profilePath: null,
      strict: false,
    });
    applied.push({ id: 'opencode-mcp', configured: true, configPath: result.configPath, backupPath: result.backupPath });
  }
  const verified = inspectSetup({ rootDir: root, env, libraryRoot });
  return { ...verified, ok: verified.ok && Boolean(verified.profile.exists), applied, dryRun: false };
}
