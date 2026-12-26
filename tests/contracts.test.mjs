import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { toolDefinitions } from '../src/mcp-tools.mjs';
import { handleJsonRpc } from '../src/mcp.mjs';
import { validatePreferences } from '../src/preferences.mjs';
import { PRODUCT_SCOPE } from '../src/scope.mjs';
import { CURRENT_TASK_VERSION, handleRoute, migrateTask, loadTask } from '../src/tasks.mjs';
import { loadLibrary } from '../src/registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');
const lib = loadLibrary(ROOT);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-contracts-'));
}

function runCli(args, { env = {}, cwd = ROOT } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd,
    env: { ...process.env, MODESMITH_LANG: 'ru', ...env },
  });
  let payload = null;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    payload = null;
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, payload };
}

function isolatedHome(dir) {
  return {
    HOME: dir,
    USERPROFILE: dir,
    MODESMITH_PREFERENCES_USER: path.join(dir, 'preferences.json'),
    MODESMITH_APPROVAL_FILE: path.join(dir, 'approval.json'),
  };
}

function stripDescriptions(value) {
  if (Array.isArray(value)) return value.map(stripDescriptions);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'description')
        .map(([key, item]) => [key, stripDescriptions(item)]),
    );
  }
  return value;
}

test('MS-25: контракт MCP-инструментов 1.0 заморожен (имена и JSON-схемы)', () => {
  const frozen = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'contracts', 'mcp-tools.v1.json'), 'utf8'));
  const ru = toolDefinitions('ru').map((tool) => ({ name: tool.name, inputSchema: stripDescriptions(tool.inputSchema) }));
  const en = toolDefinitions('en').map((tool) => ({ name: tool.name, inputSchema: stripDescriptions(tool.inputSchema) }));
  assert.equal(frozen.length, 26);
  assert.deepEqual(ru, frozen, 'схема MCP-инструментов изменилась: обновите ADR 0003, CHANGELOG и снимок');
  assert.deepEqual(en, frozen, 'английские и русские инструменты должны иметь одинаковые имена и схемы');
  for (const tool of toolDefinitions('ru')) {
    assert.equal(tool.inputSchema.type, 'object', `${tool.name}: inputSchema.type`);
    for (const key of tool.inputSchema.required ?? []) {
      assert.ok(tool.inputSchema.properties && key in tool.inputSchema.properties, `${tool.name}: required "${key}" без properties`);
    }
  }
});

test('MS-25: MCP initialize и tools/list соответствуют контракту 1.0', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const temp = tempDir();
  try {
    const init = await handleJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract', version: '1' } },
    }, { rootDir: temp, runtimeEnv: {} });
    assert.equal(init.result.serverInfo.name, 'modesmith');
    assert.equal(init.result.serverInfo.version, pkg.version);
    assert.match(init.result.serverInfo.build, /^[0-9a-f]{16}$/);
    assert.ok(typeof init.result.protocolVersion === 'string' && init.result.protocolVersion.length > 0);

    const list = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, { rootDir: temp, runtimeEnv: {} });
    const names = list.result.tools.map((tool) => tool.name);
    const frozen = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'contracts', 'mcp-tools.v1.json'), 'utf8')).map((tool) => tool.name);
    assert.deepEqual(names, frozen);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('MS-25: контракт JSON CLI, opencode-state schemaVersion 1 и форма ошибки', () => {
  const home = tempDir();
  const env = isolatedHome(home);
  try {
    const validate = runCli(['validate'], { env });
    assert.equal(validate.status, 0, validate.stderr);
    assert.deepEqual(Object.keys(validate.payload), ['ok', 'library', 'counts', 'skillsLint', 'schemas', 'errors', 'warnings']);

    const state = runCli(['opencode-state', '--root', home, '--config', path.join(home, 'opencode.json')], { env });
    assert.equal(state.status, 0, state.stderr);
    assert.equal(state.payload.schemaVersion, 1);
    assert.deepEqual(
      Object.keys(state.payload),
      ['schemaVersion', 'ok', 'root', 'configPath', 'configExists', 'configValid', 'configured', 'enabled', 'strict', 'preferStrict', 'health', 'warnings'],
    );
    assert.deepEqual(Object.keys(state.payload.health), ['ok', 'configured', 'warnings']);

    const capabilities = runCli(['capabilities', '--root', home], { env });
    assert.equal(capabilities.status, 0, capabilities.stderr);
    for (const key of ['ok', 'root', 'external', 'environment', 'capabilities', 'summary']) {
      assert.ok(key in capabilities.payload, `capabilities без ключа ${key}`);
    }

    const proposalFile = path.join(home, 'proposal.json');
    fs.writeFileSync(proposalFile, JSON.stringify({ action: 'fix', object: 'bug', confidence: 0.9, scope: { area: 'app' } }));
    const plan = runCli(['plan', '--project', 'demo-android', '--proposal', proposalFile], { env });
    assert.equal(plan.status, 0, plan.stderr);
    assert.deepEqual(Object.keys(plan.payload), ['ok', 'decision']);
    for (const key of ['status', 'project', 'action', 'object', 'mode', 'risk', 'stage', 'requiredEvidence', 'areas', 'qualityPacks', 'approvals', 'phase', 'planOnly', 'routeId']) {
      assert.ok(key in plan.payload.decision, `plan.decision без ключа ${key}`);
    }
    assert.equal(plan.payload.decision.routeId, null);

    const tasksDir = path.join(home, 'tasks');
    const route = runCli(['route', '--project', 'demo-android', '--proposal', proposalFile, '--task', 'contract-1', '--tasks-dir', tasksDir], { env });
    assert.equal(route.status, 0, route.stderr);
    assert.deepEqual(Object.keys(route.payload), ['ok', 'decision', 'saved']);

    const show = runCli(['task', 'show', '--task', 'contract-1', '--tasks-dir', tasksDir], { env });
    assert.equal(show.status, 0, show.stderr);
    assert.deepEqual(Object.keys(show.payload), ['ok', 'task', 'nextStep']);
    for (const key of ['actionable', 'taskId', 'routeId', 'project', 'status', 'mode', 'stage', 'requiredEvidence', 'recordedEvidence', 'missingEvidence', 'requiredSkills', 'loadedSkills', 'missingSkills', 'pendingApprovals', 'nextAction']) {
      assert.ok(key in show.payload.nextStep, `nextStep без ключа ${key}`);
    }

    const missing = runCli(['task', 'show', '--task', 'nope', '--tasks-dir', tasksDir], { env });
    assert.notEqual(missing.status, 0);
    assert.equal(missing.payload.ok, false);
    assert.equal(typeof missing.payload.error.code, 'string');
    assert.equal(typeof missing.payload.error.message, 'string');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('MS-25: формат задачи v2 и миграция состояния 0.17.x → 1.0', () => {
  assert.equal(CURRENT_TASK_VERSION, 2);
  const tasksDir = tempDir();
  try {
    const route = handleRoute({
      lib,
      projectId: 'demo-android',
      proposal: { action: 'fix', object: 'bug', confidence: 0.9, scope: { area: 'app' } },
      taskId: 'contract-task',
      tasksDir,
      save: true,
    });
    const saved = JSON.parse(fs.readFileSync(path.join(tasksDir, 'contract-task.json'), 'utf8'));
    assert.equal(saved.version, 2);
    for (const key of ['version', 'id', 'project', 'status', 'phase', 'routeId', 'createdAt', 'updatedAt', 'inputs', 'assumptions', 'decisions', 'approvals', 'approvalRequests', 'evidence', 'clarificationRounds', 'requiredSkills', 'loadedSkills', 'writes', 'history']) {
      assert.ok(key in saved, `состояние задачи v2 без ключа ${key}`);
    }
    assert.equal(route.decision.status, 'ready');

    const legacyFile = path.join(tasksDir, 'legacy-v1.json');
    fs.writeFileSync(legacyFile, JSON.stringify({
      id: 'legacy-v1',
      project: 'demo-android',
      status: 'active',
      phase: 'build',
      routeId: 'route-legacy',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      evidence: { check: 'ok' },
    }));
    const legacy = loadTask(tasksDir, 'legacy-v1');
    assert.equal(legacy.version, 2);
    assert.deepEqual(legacy.writes, []);
    assert.deepEqual(legacy.approvals, []);
    assert.deepEqual(legacy.approvalRequests, []);
    assert.deepEqual(legacy.requiredSkills, []);
    assert.deepEqual(legacy.loadedSkills, []);
    assert.deepEqual(legacy.history, []);
    assert.deepEqual(legacy.decisions, []);
    assert.deepEqual(legacy.assumptions, []);
    assert.deepEqual(legacy.inputs, {});
    assert.deepEqual(legacy.evidence, { check: 'ok' });
    assert.equal(legacy.routeId, 'route-legacy');

    assert.throws(
      () => migrateTask({ id: 'future', version: 3 }),
      (error) => error.code === 'TASK_VERSION_UNSUPPORTED',
    );
  } finally {
    fs.rmSync(tasksDir, { recursive: true, force: true });
  }
});

test('MS-25: plugin.toml, экспорты OpenCode-плагина и поддерживаемая версия ADE заморожены', () => {
  const pluginDir = path.join(ROOT, 'integrations', 'opencode-plugin');
  const toml = fs.readFileSync(path.join(pluginDir, 'plugin.toml'), 'utf8');
  const field = (name) => new RegExp(`^\\s*${name}\\s*=\\s*"([^"]+)"`, 'm').exec(toml)?.[1] ?? null;
  const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
  assert.equal(field('id'), 'modesmith');
  assert.equal(field('contract'), '1.22');
  assert.equal(field('entry'), 'init.js');
  assert.equal(field('version'), pkg.version);
  assert.match(toml, /^\s*capabilities\s*=\s*\["process"\]\s*$/m);
  assert.equal(pkg.name, 'modesmith');
  assert.equal(pkg.exports['./gui-experimental'], './plugin.toml');
  assert.equal(pkg.exports['./tui'], './tui.mjs');
  assert.equal(pkg.exports['.'], './server.mjs');

  const install = fs.readFileSync(path.join(pluginDir, 'install.mjs'), 'utf8');
  assert.match(install, /startsWith\("2\.6\."\)/, 'установщик должен фиксировать поддерживаемую линию OpenCode 2.6.x');
  const support = fs.readFileSync(path.join(ROOT, 'docs', 'support-matrix.md'), 'utf8');
  assert.match(support, /OpenCode 2\.6\.5/);
  assert.match(support, /contract 1\.22|schemaVersion 1/);
  const readme = fs.readFileSync(path.join(ROOT, 'README.ru.md'), 'utf8');
  assert.match(readme, /OpenCode 2\.6\.5 \(Psychoscript GUI contract 1\.22\)/);
  assert.match(readme, /веб-версия[^\n]*не запускает внешние GUI-плагины/i);

  const helperSource = fs.readFileSync(path.join(pluginDir, 'helper.js'), 'utf8');
  const helperModule = { exports: {} };
  new Function('require', 'module', 'exports', helperSource)(() => {}, helperModule, helperModule.exports);
  const initSource = fs.readFileSync(path.join(pluginDir, 'init.js'), 'utf8');
  assert.match(initSource, /helperSource = rawHelperSource\.replace/, 'init.js должен сжимать отступы helper для лимита командной строки Windows');
  const trimmed = helperModule.exports.toString().replace(/\r\n/g, '\n').replace(/^[ \t]+/gm, '');
  assert.ok(trimmed.length < 30000, `helper source для node -e должен быть < 30000 символов (сейчас ${trimmed.length})`);
});

test('MS-25: решения 1.0 по экспериментальным частям зафиксированы', () => {
  assert.equal(PRODUCT_SCOPE.features.experimental.some((item) => item.startsWith('secrets:')), true);
  assert.equal(PRODUCT_SCOPE.features.experimental.some((item) => item.includes('Psychoscript')), true);
  assert.throws(
    () => validatePreferences({ autoInstallSkills: true }),
    (error) => error.code === 'INVALID_PREFERENCES',
  );

  const adr = fs.readFileSync(path.join(ROOT, 'docs', 'adr', '0003-1.0-contracts-and-scope.md'), 'utf8');
  assert.match(adr, /contract = "1\.22"/);
  assert.match(adr, /schemaVersion: 1/);
  assert.match(adr, /OS-keychain/);
  assert.match(adr, /autoInstallSkills/);
  assert.match(adr, /веб-версия OpenCode не загружает внешние GUI-плагины/i);
  assert.match(adr, /TASK_VERSION_UNSUPPORTED/);
});
