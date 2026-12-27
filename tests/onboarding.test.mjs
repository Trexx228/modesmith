import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { loadLibrary, validateLibrary, checkProjectPaths, detectProject, initProjectMarker, withLocalProjectProfile, initLocalProfile } from '../src/registry.mjs';
import { decideRoute } from '../src/router.mjs';
import { handleRoute, advanceTask, transitionTask, approveTask, rejectApprovalRequest, requestApproval, recordLoadedSkill, pruneTasks, loadTask, listTasks, planTask, saveTask, verifyRouteLog, routeLogFile, archiveRouteLog, routeLogInsights, cancelTask, migrateTask, CURRENT_TASK_VERSION, taskBackupsDir } from '../src/tasks.mjs';
import { connectOpencode, diagnoseMcp, buildInfo, disconnectOpencode } from '../src/ops.mjs';
import { normalizeEvidenceValue, validateEvidence } from '../src/evidence.mjs';
import { evaluateClassifier } from '../eval/classifier.mjs';
import { calibrateThresholds } from '../eval/calibrate.mjs';
import { writeFileViaGateway, rollbackLastWrite } from '../src/gateway.mjs';
import { handleJsonRpc, createAgentModesContext } from '../src/mcp.mjs';
import { searchLocalSkills, listLocalSkills, verifyLocalSkills, lintBundledSkills, verifySkillDirectory, exportSkillsBundle, importSkillsBundle, listBundledSkills, syncOpencodeSkills, BUILTIN_SKILLS_DIR, validateModeSkillRefs } from '../src/skills.mjs';
import { getPhase, setPhase, resolvePhase, phaseAllowsBuild } from '../src/phase.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';
import { loadEffectivePolicy, evaluatePath, evaluateCommand, evaluateSecret } from '../src/policy.mjs';
import { initVault, setSecret, listSecretNames, getSecrets, passphraseFromEnv } from '../src/secrets.mjs';
import { runHostCommand, redactSecrets } from '../src/exec.mjs';
import { loadMethodCatalog, validateMethodCatalog, validateModeMethodRefs, searchMethods, getMethod, revisionReport, reviewMethod, reviewMethods } from '../src/methods.mjs';
import { auditCatalog } from '../src/catalog-audit.mjs';
import { initApprovalSecret } from '../src/approval-auth.mjs';
import { loadPreferences } from '../src/preferences.mjs';
import { planSetup, applySetup, diagnoseDoctor } from '../src/setup.mjs';
import { connectClient, disconnectClient, diagnoseClient } from '../src/clients.mjs';
import { extractPhrases } from '../eval/extract-phrases.mjs';
import { runValueBenchmark } from '../eval/value-benchmark.mjs';
import { PRODUCT_SCOPE, featureScope } from '../src/scope.mjs';
import { UserError, RouteInputError } from '../src/util.mjs';
import { estimateTokens } from '../src/tokens.mjs';
import { extractWorkspaceRoots, collectPendingApprovals, isModesmithWorkspace } from '../integrations/bb-plugin/lib/approvals.mjs';
import { runtimeInfo, updateRuntimeGit } from '../integrations/bb-plugin/lib/runtime.mjs';
import { RUNTIME_TAG, RUNTIME_COMMIT, validateRootPackage, validateActiveWorkflow, validateRuntimePinContents, validateBbPluginManifest, validateRepository } from '../ci/release-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = loadLibrary(ROOT);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-test-'));
}

function initTestApproval(dir, secret = 'test-approval-secret') {
  const file = path.join(dir, 'approval.json');
  initApprovalSecret({ file, secret });
  return {
    file,
    secret,
    env: {
      MODESMITH_APPROVAL_SECRET: secret,
      MODESMITH_APPROVAL_FILE: file,
    },
  };
}

function base(overrides = {}) {
  return { action: 'add', object: 'feature', confidence: 0.92, ...overrides };
}


async function loadOpencodePluginForTest(source, { createSignal: signalFactory, hideProcess = false, mainProcess = false } = {}) {
  const { createRequire } = await import('node:module');
  const nodeRequire = createRequire(import.meta.url);
  const cleanups = [];
  const fakeRequire = (name) => {
    if (name === 'effect') {
      return { Schema: { Struct: (shape) => shape, Boolean: 'boolean', String: 'string', Array: (item) => item, optional: (value) => value } };
    }
    if (name === '@opencode/plugin/gui') {
      if (mainProcess) {
        // Main process build exports only main-side SDK surface (no ComposerPill).
        return {
          Ipc: { define: (spec) => spec },
          Plugin: { define: (plugin) => plugin },
        };
      }
      return {
        Ipc: { define: (spec) => spec },
        Plugin: { define: (plugin) => plugin },
        ComposerPill: Symbol('ComposerPill'),
        Command: Symbol('Command'),
      };
    }
    if (name === 'solid-js') {
      if (mainProcess) {
        // In main, solid-js is an inert placeholder; window symbols are unusable.
        return {};
      }
      return {
        createSignal: signalFactory ?? ((value) => [() => value, () => {}]),
        onCleanup: (fn) => cleanups.push(fn),
      };
    }
    throw new Error(`unexpected module: ${name}`);
  };
  const module = { exports: {} };
  const body = hideProcess ? `const process = undefined;\n${source}` : source;
  new Function('require', 'module', 'exports', body)(
    (name) => (name.startsWith('node:') ? nodeRequire(name) : fakeRequire(name)),
    module,
    module.exports,
  );
  return { definition: module.exports, cleanups };
}

function testSignal(initial) {
  let value = initial;
  return [() => value, (next) => { value = next; }];
}

test('MS-10: connect/disconnect claude|cursor|codex пишут MCP-конфиг и скилл modesmith-router идемпотентно', () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  const projectId = 'demo-desktop';
  const cli = path.join(ROOT, 'src', 'cli.mjs');

  const dry = connectClient({ client: 'claude', rootDir: root, libraryRoot: ROOT, projectId, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(fs.existsSync(path.join(root, '.mcp.json')), false);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);

  const claude = connectClient({ client: 'claude', rootDir: root, libraryRoot: ROOT, projectId });
  assert.equal(claude.changed, true);
  assert.equal(claude.backupPath, null);
  const claudeConfig = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
  const entry = claudeConfig.mcpServers.modesmith;
  assert.equal(entry.type, 'stdio');
  assert.equal(entry.command, process.execPath);
  assert.deepEqual(entry.args, [cli, 'mcp', '--root', '.']);
  assert.equal(entry.env.AGENT_MODES_HOME, ROOT);
  assert.equal(entry.env.AGENT_MODES_AUTO_PROFILE, '1');
  assert.equal(entry.env.AGENT_MODES_PROJECT, projectId);
  assert.match(fs.readFileSync(path.join(root, '.claude', 'skills', 'modesmith-router', 'SKILL.md'), 'utf8'), /name: modesmith-router/);

  const claudeAgain = connectClient({ client: 'claude', rootDir: root, libraryRoot: ROOT, projectId });
  assert.equal(claudeAgain.changed, false);
  assert.equal(claudeAgain.backupPath, null);
  assert.equal(claudeAgain.skill.changed, false);

  const claudeChanged = connectClient({ client: 'claude', rootDir: root, libraryRoot: ROOT, projectId: 'demo-web' });
  assert.ok(claudeChanged.backupPath && fs.existsSync(claudeChanged.backupPath));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')).mcpServers.modesmith.env.AGENT_MODES_PROJECT, 'demo-web');

  const diag = diagnoseClient({ client: 'claude', rootDir: root, libraryRoot: ROOT });
  assert.equal(diag.ok, true);
  assert.equal(diag.configured, true);
  assert.equal(diag.skillInstalled, true);
  const status = JSON.parse(execFileSync(process.execPath, [cli, 'mcp-status', '--client', 'claude', '--root', root, '--library', ROOT], { encoding: 'utf8' }));
  assert.equal(status.ok, true);

  const disconnected = disconnectClient({ client: 'claude', rootDir: root });
  assert.equal(disconnected.removed, true);
  assert.equal(disconnected.configRemoved, true);
  assert.equal(disconnected.skillRemoved, true);
  assert.equal(fs.existsSync(path.join(root, '.mcp.json')), false);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);
  assert.equal(disconnectClient({ client: 'claude', rootDir: root }).removed, false);

  const cursor = connectClient({ client: 'cursor', rootDir: root, libraryRoot: ROOT, projectId });
  const cursorConfig = JSON.parse(fs.readFileSync(path.join(root, '.cursor', 'mcp.json'), 'utf8'));
  assert.equal(cursorConfig.mcpServers.modesmith.type, undefined);
  assert.equal(cursorConfig.mcpServers.modesmith.env.AGENT_MODES_HOME, ROOT);
  const cursorRule = fs.readFileSync(path.join(root, '.cursor', 'rules', 'modesmith-router.mdc'), 'utf8');
  assert.match(cursorRule, /^---\ndescription: /);
  assert.match(cursorRule, /alwaysApply: false/);
  assert.equal(diagnoseClient({ client: 'cursor', rootDir: root, libraryRoot: ROOT }).ok, true);
  assert.equal(cursor.skill.path, path.join(root, '.cursor', 'rules', 'modesmith-router.mdc'));

  const codexFile = path.join(root, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(codexFile), { recursive: true });
  fs.writeFileSync(codexFile, 'model = "gpt-5"\n', 'utf8');
  const codex = connectClient({ client: 'codex', rootDir: root, libraryRoot: ROOT, projectId });
  assert.ok(codex.backupPath && fs.existsSync(codex.backupPath));
  const tomlText = fs.readFileSync(codexFile, 'utf8');
  assert.match(tomlText, /^model = "gpt-5"/m);
  assert.equal((tomlText.match(/\[mcp_servers\.modesmith\]/g) ?? []).length, 1);
  assert.match(tomlText, /# >>> modesmith/);
  assert.match(tomlText, /# <<< modesmith/);
  const codexAgain = connectClient({ client: 'codex', rootDir: root, libraryRoot: ROOT, projectId });
  assert.equal(codexAgain.changed, false);
  const codexDiag = diagnoseClient({ client: 'codex', rootDir: root, libraryRoot: ROOT });
  assert.equal(codexDiag.ok, true);
  assert.equal(codexDiag.entry.command, process.execPath);
  assert.deepEqual(codexDiag.entry.args, [cli, 'mcp', '--root', '.']);
  assert.equal(codexDiag.entry.env.AGENT_MODES_HOME, ROOT);
  assert.equal(fs.existsSync(path.join(root, '.codex', 'skills', 'modesmith-router', 'SKILL.md')), true);
  disconnectClient({ client: 'codex', rootDir: root });
  assert.equal(fs.readFileSync(codexFile, 'utf8').trim(), 'model = "gpt-5"');

  fs.writeFileSync(codexFile, 'model = "gpt-5"\n\n[mcp_servers.modesmith]\ncommand = "node"\n', 'utf8');
  assert.throws(
    () => connectClient({ client: 'codex', rootDir: root, libraryRoot: ROOT }),
    (error) => error instanceof UserError && error.code === 'CLIENT_CONFIG_CONFLICT',
  );

  const badRoot = path.join(base, 'bad');
  fs.mkdirSync(badRoot, { recursive: true });
  fs.writeFileSync(path.join(badRoot, '.mcp.json'), '[]', 'utf8');
  assert.throws(
    () => connectClient({ client: 'claude', rootDir: badRoot, libraryRoot: ROOT }),
    (error) => error instanceof UserError && error.code === 'INVALID_CONFIG',
  );
  const badDiag = diagnoseClient({ client: 'claude', rootDir: badRoot, libraryRoot: ROOT });
  assert.equal(badDiag.ok, false);
  assert.ok(badDiag.warnings.some((item) => item.includes('Не удалось прочитать')));

  const retained = path.join(base, 'retained');
  fs.mkdirSync(retained, { recursive: true });
  const retainedConfig = path.join(retained, '.mcp.json');
  fs.writeFileSync(retainedConfig, JSON.stringify({ keep: true }), 'utf8');
  for (let index = 0; index < 12; index += 1) {
    connectClient({ client: 'claude', rootDir: retained, libraryRoot: ROOT, projectId: `p${index}` });
  }
  const backups = fs.readdirSync(retained).filter((name) => name.startsWith('.mcp.json.bak.'));
  assert.equal(backups.length, 10);
  assert.equal(JSON.parse(fs.readFileSync(retainedConfig, 'utf8')).keep, true);
  assert.ok(JSON.parse(fs.readFileSync(retainedConfig, 'utf8')).mcpServers.modesmith);
});

test('MS-10: doctor проверяет среду, клиентов и объясняет, что именно не настроено', () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'doctor-demo', scripts: { test: 'node --test' } }), 'utf8');
  initLocalProfile({ rootDir: root });
  const env = {
    ...process.env,
    OPENCODE_CONFIG: path.join(base, 'no-opencode.json'),
    MODESMITH_RUN_DIR: path.join(base, 'run'),
  };
  const probe = () => ({ available: false, configured: false });

  const before = diagnoseDoctor({ rootDir: root, env, libraryRoot: ROOT, probe });
  assert.equal(before.platform.supported, true);
  assert.equal(before.platform.os, process.platform);
  assert.equal(before.library.version, buildInfo().version);
  assert.equal(before.project?.id, 'doctor-demo');
  assert.equal(before.clients.length, 4);
  assert.ok(before.clients.every((item) => item.configured === false));
  for (const id of ['opencode', 'claude', 'cursor', 'codex']) {
    assert.ok(before.warnings.some((item) => item.startsWith(`[${id}]`)), `должно быть предупреждение для ${id}`);
    assert.ok(before.actions.some((item) => item.id === `${id}-mcp` && item.command.includes(`connect ${id}`)));
  }
  assert.ok(before.warnings.some((item) => item.includes('Ни один MCP-клиент не настроен')));
  assert.equal(before.phase.owner, 'modesmith');

  connectClient({ client: 'claude', rootDir: root, libraryRoot: ROOT });
  const after = diagnoseDoctor({ rootDir: root, env, libraryRoot: ROOT, probe, client: 'claude' });
  assert.equal(after.clients.length, 1);
  assert.equal(after.clients[0].configured, true);
  assert.equal(after.clients[0].ok, true, JSON.stringify(after.clients[0].warnings));
  assert.deepEqual(after.clients[0].warnings, []);

  fs.rmSync(path.join(root, '.claude', 'skills', 'modesmith-router', 'SKILL.md'));
  const broken = diagnoseDoctor({ rootDir: root, env, libraryRoot: ROOT, probe, client: 'claude' });
  assert.equal(broken.clients[0].ok, false);
  assert.ok(broken.clients[0].warnings.some((item) => item.includes('Скилл modesmith-router не установлен')));

  assert.throws(
    () => diagnoseDoctor({ rootDir: root, env, libraryRoot: ROOT, probe, client: 'unknown' }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );

  const emptyRoot = path.join(base, 'empty');
  fs.mkdirSync(emptyRoot, { recursive: true });
  const empty = diagnoseDoctor({ rootDir: emptyRoot, env, libraryRoot: ROOT, probe });
  assert.ok(empty.warnings.some((item) => item.includes('Проект не определён')));
  assert.ok(empty.actions.some((item) => item.id === 'detect-project'));
  assert.equal(empty.ok, false);
});

test('MS-11: --lang en переводит справку и ошибки CLI, каталог помечается явно', () => {
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const baseEnv = { ...process.env };
  for (const key of ['MODESMITH_LANG', 'AGENT_MODES_LANG', 'OPENCODE_CONFIG', 'AGENT_MODES_PROFILE', 'AGENT_MODES_PROJECT']) delete baseEnv[key];

  const help = spawnSync(process.execPath, [cli, '--lang', 'en', '--help'], { encoding: 'utf8', env: { ...baseEnv, LANG: 'ru_RU.UTF-8' } });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /ModeSmith \(modesmith\) — agent mode router and library/);
  assert.equal(/[\u0400-\u04FF]/.test(help.stdout), false, 'английская справка не должна содержать кириллицу');
  assert.match(help.stdout, /--lang <ru\|en>/);

  const bad = spawnSync(process.execPath, [cli, '--lang', 'en', 'no-such-command'], { encoding: 'utf8', env: baseEnv });
  assert.equal(bad.status, 2);
  const badJson = JSON.parse(bad.stdout);
  assert.equal(badJson.error.code, 'UNKNOWN_COMMAND');
  assert.equal(badJson.error.message, 'Unknown command. Use --help.');
  assert.equal(badJson.language.ui, 'en');
  assert.equal(badJson.language.catalog, 'ru');
  assert.equal(badJson.language.mixed, true);
  assert.match(badJson.language.note, /catalog metadata/i);

  const missingArg = spawnSync(process.execPath, [cli, '--lang', 'en', 'route'], { encoding: 'utf8', env: baseEnv });
  assert.equal(missingArg.status, 2);
  const missingJson = JSON.parse(missingArg.stdout);
  assert.equal(missingJson.error.code, 'BAD_ARGS');
  assert.equal(missingJson.error.message, 'route requires --proposal <file|->');
  assert.equal(/[\u0400-\u04FF]/.test(missingJson.error.message), false);

  const envLang = spawnSync(process.execPath, [cli, 'route'], { encoding: 'utf8', env: { ...baseEnv, MODESMITH_LANG: 'en' } });
  assert.equal(envLang.status, 2);
  const envJson = JSON.parse(envLang.stdout);
  assert.equal(envJson.error.message, 'route requires --proposal <file|->');
  assert.equal(envJson.language.ui, 'en');

  const ruDefault = spawnSync(process.execPath, [cli, 'no-such-command'], { encoding: 'utf8', env: baseEnv });
  assert.equal(ruDefault.status, 2);
  const ruJson = JSON.parse(ruDefault.stdout);
  assert.match(ruJson.error.message, /Неизвестная команда/);
  assert.equal(ruJson.language, undefined, 'русский UI с русским каталогом не считается смешанным');

  const modes = spawnSync(process.execPath, [cli, 'modes', 'list', '--lang', 'en', '--library', ROOT], { encoding: 'utf8', env: baseEnv });
  assert.equal(modes.status, 0);
  const modesJson = JSON.parse(modes.stdout);
  assert.equal(modesJson.ok, true);
  assert.equal(modesJson.language.ui, 'en');
  assert.equal(modesJson.language.catalog, 'ru');
  assert.equal(modesJson.language.mixed, true);
  assert.ok(Object.keys(modesJson.modes ?? {}).length > 0 || Array.isArray(modesJson.modes));

  const proposalFile = path.join(tempDir(), 'proposal.json');
  fs.writeFileSync(proposalFile, JSON.stringify({ action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } }), 'utf8');
  const plan = spawnSync(process.execPath, [cli, 'plan', '--proposal', proposalFile, '--lang', 'en', '--project', 'demo-desktop', '--library', ROOT], { encoding: 'utf8', env: baseEnv });
  assert.equal(plan.status, 0);
  const planJson = JSON.parse(plan.stdout);
  assert.equal(planJson.ok, true);
  assert.equal(planJson.language.ui, 'en');
  assert.equal(planJson.language.catalog, 'ru');
  assert.equal(planJson.language.mixed, true);

  const caps = spawnSync(process.execPath, [cli, 'capabilities', '--lang', 'en', '--root', ROOT, '--library', ROOT], { encoding: 'utf8', env: baseEnv });
  assert.equal(caps.status, 0);
  const capsJson = JSON.parse(caps.stdout);
  assert.equal(capsJson.language.ui, 'en');
  assert.equal(/[\u0400-\u04FF]/.test(JSON.stringify(capsJson.capabilities)), false, 'capabilities details должны быть на английском при --lang en');

  const invalidLang = spawnSync(process.execPath, [cli, '--lang', 'de', 'validate'], { encoding: 'utf8', env: baseEnv });
  assert.equal(invalidLang.status, 2);
  assert.equal(JSON.parse(invalidLang.stdout).error.code, 'UNSUPPORTED_LANGUAGE');
});

test('MS-12: высокорисковые методы без экспертной ревизии в draft, маршрут показывает статус и предупреждение', () => {
  const catalog = loadMethodCatalog(ROOT);
  const highRisk = Object.values(catalog.methods).filter((method) => method.risk === 'high');
  assert.ok(highRisk.length >= 20, `ожидаются высокорисковые методы, получено ${highRisk.length}`);
  for (const method of highRisk) {
    assert.equal(method.status, 'draft', `${method.id}: высокорисковый метод без экспертной ревизии должен быть draft`);
    assert.ok(method.revision?.reviewedBy, `${method.id}: reviewedBy должен сохраняться`);
  }
  for (const domain of ['health-medicine', 'law-compliance-public', 'finance-economics-audit', 'engineering-manufacturing']) {
    const inDomain = Object.values(catalog.methods).filter((method) => method.domain === domain);
    assert.ok(inDomain.length > 0);
    assert.ok(inDomain.every((method) => method.status === 'draft'), `${domain}: все методы после миграции без экспертной ревизии в draft`);
  }
  const report = validateMethodCatalog(catalog);
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.ok(report.warnings.some((item) => item.includes('Высокорисковый метод') && item.includes('draft')));
  const revisions = revisionReport(catalog, { now: '2026-12-23' });
  assert.equal(revisions.ok, true);
  assert.equal(revisions.summary.policyViolations, 0);
  assert.ok(revisions.summary.policyWarnings >= 20);

  const decision = planTask({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'review', object: 'security', confidence: 0.92 },
  });
  const threat = decision.methods.find((item) => item.id === 'threat-modeling');
  assert.ok(threat, 'маршрут security должен содержать threat-modeling');
  assert.equal(threat.status, 'draft');
  assert.match(threat.warning, /draft/);
  assert.ok(decision.warnings.some((item) => item.includes('threat-modeling')));

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const shown = JSON.parse(execFileSync(process.execPath, [cli, 'methods', 'show', 'threat-modeling'], { encoding: 'utf8' }));
  assert.equal(shown.method.status, 'draft');
  assert.match(shown.warning, /draft/);
  const list = JSON.parse(execFileSync(process.execPath, [cli, 'methods', 'list', '--domain', 'health-medicine'], { encoding: 'utf8' }));
  assert.ok(list.methods.every((method) => method.status === 'draft' && method.warning));
});

test('MS-12: validate и methods due отклоняют активный высокорисковый метод без экспертной ревизии', () => {
  const tempRoot = tempDir();
  fs.cpSync(path.join(ROOT, 'catalog', 'methods'), path.join(tempRoot, 'catalog', 'methods'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'catalog', 'authorities'), path.join(tempRoot, 'catalog', 'authorities'), { recursive: true });
  const packFile = path.join(tempRoot, 'catalog', 'methods', 'security-privacy', 'pack.json');
  const pack = JSON.parse(fs.readFileSync(packFile, 'utf8'));
  const threat = pack.methods.find((method) => method.id === 'threat-modeling');
  assert.ok(threat);
  threat.status = 'active';
  threat.revision.reviewedBy = 'baseline-curation-v0.5';
  fs.writeFileSync(packFile, `${JSON.stringify(pack, null, 2)}\n`, 'utf8');

  const invalid = validateMethodCatalog(loadMethodCatalog(tempRoot));
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((item) => item.includes('threat-modeling') && item.toLowerCase().includes('высокорисковый')));
  const report = revisionReport(loadMethodCatalog(tempRoot), { now: '2026-12-23' });
  assert.equal(report.ok, false);
  assert.equal(report.summary.policyViolations, 1);
  assert.equal(report.policyViolations[0].id, 'threat-modeling');
  assert.equal(report.policyViolations[0].code, 'HIGH_RISK_UNREVIEWED');

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const cliDue = spawnSync(process.execPath, [cli, 'methods', 'due', '--library', tempRoot, '--now', '2026-12-23'], { encoding: 'utf8' });
  assert.equal(cliDue.status, 1, 'methods due должен падать при активном высокорисковом методе без ревью');
  const dueJson = JSON.parse(cliDue.stdout);
  assert.equal(dueJson.ok, false);
  assert.equal(dueJson.policyViolations[0].id, 'threat-modeling');

  const reviewed = reviewMethod({
    libraryRoot: tempRoot,
    id: 'threat-modeling',
    note: 'Экспертная проверка шагов и источников',
    now: '2026-12-23',
    status: 'active',
  });
  assert.equal(reviewed.status, 'active');
  const after = loadMethodCatalog(tempRoot);
  assert.equal(getMethod(after, 'threat-modeling').revision.reviewedBy, 'owner-review');
  const afterReport = validateMethodCatalog(after);
  assert.equal(afterReport.ok, true, JSON.stringify(afterReport.errors));
  assert.equal(revisionReport(after, { now: '2026-12-23' }).summary.policyViolations, 0);
  const cliDueAfter = spawnSync(process.execPath, [cli, 'methods', 'due', '--library', tempRoot, '--now', '2026-12-23'], { encoding: 'utf8' });
  assert.equal(cliDueAfter.status, 0);
  assert.equal(JSON.parse(cliDueAfter.stdout).ok, true);
});

test('MS-27: methods review --due batch/dry-run автоматизирует ревизию просроченных методов', () => {
  const tempRoot = tempDir();
  fs.cpSync(path.join(ROOT, 'catalog', 'methods'), path.join(tempRoot, 'catalog', 'methods'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'catalog', 'authorities'), path.join(tempRoot, 'catalog', 'authorities'), { recursive: true });
  const packFile = path.join(tempRoot, 'catalog', 'methods', 'security-privacy', 'pack.json');
  const pack = JSON.parse(fs.readFileSync(packFile, 'utf8'));
  const threat = pack.methods.find((method) => method.id === 'threat-modeling');
  threat.status = 'active';
  threat.revision = {
    ...threat.revision,
    reviewedBy: 'owner-review',
    reviewedAt: '2026-01-01',
    reviewDueAt: '2026-06-01',
  };
  fs.writeFileSync(packFile, `${JSON.stringify(pack, null, 2)}\n`, 'utf8');

  const before = fs.readFileSync(packFile, 'utf8');
  const preview = reviewMethods({ libraryRoot: tempRoot, due: true, dryRun: true, now: '2026-12-26' });
  assert.equal(preview.ok, true);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.reviewed.some((item) => item.id === 'threat-modeling'), true);
  assert.equal(preview.reviewed.find((item) => item.id === 'threat-modeling').nextReviewDueAt, '2027-06-24');
  assert.equal(fs.readFileSync(packFile, 'utf8'), before, 'dry-run не меняет каталог');

  assert.throws(
    () => reviewMethods({ libraryRoot: tempRoot, ids: ['threat-modeling'], now: '2026-12-26' }),
    (error) => error.code === 'BAD_ARGS',
  );
  assert.throws(
    () => reviewMethods({ libraryRoot: tempRoot, ids: ['constructor'], note: 'x', now: '2026-12-26' }),
    (error) => error.code === 'METHOD_NOT_FOUND',
  );
  assert.throws(
    () => reviewMethods({ libraryRoot: tempRoot, due: true, note: 'x', intervalDays: 0, now: '2026-12-26' }),
    (error) => error.code === 'BAD_ARGS',
  );

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const dryCli = spawnSync(process.execPath, [
    cli, 'methods', 'review', '--due', '--dry-run', '--library', tempRoot, '--now', '2026-12-26',
  ], { encoding: 'utf8' });
  assert.equal(dryCli.status, 0, dryCli.stderr);
  const dryJson = JSON.parse(dryCli.stdout);
  assert.equal(dryJson.ok, true);
  assert.equal(dryJson.dryRun, true);
  assert.ok(dryJson.reviewed.some((item) => item.id === 'threat-modeling'));
  assert.equal(fs.readFileSync(packFile, 'utf8'), before);

  const appliedCli = spawnSync(process.execPath, [
    cli, 'methods', 'review', '--due', '--note', 'Плановая ревизия просроченных методов',
    '--library', tempRoot, '--now', '2026-12-26',
  ], { encoding: 'utf8' });
  assert.equal(appliedCli.status, 0, appliedCli.stderr);
  const appliedJson = JSON.parse(appliedCli.stdout);
  assert.equal(appliedJson.ok, true);
  assert.equal(appliedJson.dryRun, false);
  assert.ok(appliedJson.reviewed.some((item) => item.id === 'threat-modeling'));
  const after = getMethod(loadMethodCatalog(tempRoot), 'threat-modeling');
  assert.equal(after.revision.reviewedBy, 'owner-review');
  assert.equal(after.revision.reviewedAt, '2026-12-26');
  assert.equal(after.revision.reviewDueAt, '2027-06-24');
  assert.equal(after.revision.notes.at(-1).note, 'Плановая ревизия просроченных методов');

  const secondDue = reviewMethods({ libraryRoot: tempRoot, due: true, dryRun: true, now: '2026-12-26' });
  assert.equal(secondDue.reviewed.some((item) => item.id === 'threat-modeling'), false);
});

test('MS-13: лицензии всех 117 скиллов имеют явный статус, provenance и бюджет каталога', () => {
  const report = lintBundledSkills({ builtinSkillsDir: BUILTIN_SKILLS_DIR });
  assert.equal(report.ok, true, JSON.stringify(report.issues));
  assert.equal(report.checked, 117);
  assert.equal(report.own, 56);
  assert.equal(report.catalog.budgetBytes, 12 * 1024 * 1024);
  assert.ok(report.catalog.bytes > 10 * 1024 * 1024 && report.catalog.bytes <= report.catalog.budgetBytes);
  assert.equal(report.catalog.files, 548);

  const bundled = listBundledSkills();
  const external = bundled.filter((skill) => skill.source?.provider === 'github');
  const own = bundled.filter((skill) => skill.source?.provider === 'bundled');
  assert.equal(external.length, 61);
  assert.equal(own.length, 56);
  const licenseCounts = {};
  for (const skill of bundled) {
    assert.ok(['allowed', 'unverified'].includes(skill.licenseStatus), `${skill.id}: licenseStatus=${skill.licenseStatus}`);
    assert.ok(['MIT', 'Apache-2.0', 'internal', 'NOASSERTION'].includes(skill.license), `${skill.id}: license=${skill.license}`);
    if (['MIT', 'Apache-2.0', 'internal'].includes(skill.license)) {
      assert.equal(skill.licenseStatus, 'allowed', `${skill.id}: известная лицензия должна быть allowed`);
    }
    licenseCounts[skill.license] = (licenseCounts[skill.license] ?? 0) + 1;
    if (skill.source?.provider === 'github') {
      assert.match(skill.source.commitSha ?? '', /^[0-9a-f]{40}$/i, `${skill.id}: commitSha`);
      assert.ok(skill.source.ref && skill.source.repo && skill.source.path, `${skill.id}: provenance`);
    } else {
      assert.equal(skill.source.provider, 'bundled');
      assert.equal(skill.source.commitSha, undefined);
    }
  }
  assert.deepEqual(licenseCounts, { internal: 37, MIT: 64, 'Apache-2.0': 15, NOASSERTION: 1 });
  const doc = bundled.find((skill) => skill.id === 'doc-coauthoring');
  assert.equal(doc.license, 'NOASSERTION');
  assert.equal(doc.licenseStatus, 'unverified');
  assert.ok(doc.warnings.includes('license_not_allowed_or_unknown'));
  assert.match(doc.licenseNote, /NOASSERTION/);

  const readme = fs.readFileSync(path.join(BUILTIN_SKILLS_DIR, 'README.md'), 'utf8');
  for (const needle of ['Политика лицензий', 'Правило обновления', 'Бюджет каталога', 'doc-coauthoring', 'canvas-fonts', '12 МиБ']) {
    assert.ok(readme.includes(needle), `catalog/skills/README.md должен содержать "${needle}"`);
  }
});

test('MS-13: линтер отклоняет неизвестную лицензию без статуса, неполный provenance и превышение бюджета', () => {
  const dir = tempDir();
  const ownDir = path.join(dir, 'technical-documentation');
  fs.cpSync(path.join(BUILTIN_SKILLS_DIR, 'technical-documentation'), ownDir, { recursive: true });
  const ownRecordFile = path.join(ownDir, 'record.json');
  const original = JSON.parse(fs.readFileSync(ownRecordFile, 'utf8'));

  const noStatus = { ...original };
  delete noStatus.licenseStatus;
  fs.writeFileSync(ownRecordFile, JSON.stringify(noStatus, null, 2), 'utf8');
  let report = lintBundledSkills({ builtinSkillsDir: dir });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.includes('licenseStatus не задан')));

  fs.writeFileSync(ownRecordFile, JSON.stringify({ ...original, license: 'GPL-3.0', licenseStatus: 'allowed' }, null, 2), 'utf8');
  report = lintBundledSkills({ builtinSkillsDir: dir });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.includes('не входит в разрешённый список')));

  fs.writeFileSync(ownRecordFile, JSON.stringify({ ...original, license: 'NOASSERTION', licenseStatus: 'unverified', warnings: [] }, null, 2), 'utf8');
  report = lintBundledSkills({ builtinSkillsDir: dir });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.includes('license_not_allowed_or_unknown')));

  fs.writeFileSync(ownRecordFile, JSON.stringify({ ...original, license: 'NOASSERTION', licenseStatus: 'unverified', warnings: ['license_not_allowed_or_unknown'] }, null, 2), 'utf8');
  report = lintBundledSkills({ builtinSkillsDir: dir });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.includes('NOASSERTION без явной licenseNote')));

  fs.writeFileSync(ownRecordFile, JSON.stringify(original, null, 2), 'utf8');
  const extDir = path.join(dir, 'brand-guidelines');
  fs.cpSync(path.join(BUILTIN_SKILLS_DIR, 'brand-guidelines'), extDir, { recursive: true });
  const extRecordFile = path.join(extDir, 'record.json');
  const extRecord = JSON.parse(fs.readFileSync(extRecordFile, 'utf8'));
  delete extRecord.source.commitSha;
  fs.writeFileSync(extRecordFile, JSON.stringify(extRecord, null, 2), 'utf8');
  report = lintBundledSkills({ builtinSkillsDir: dir });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.includes('неполный provenance')));

  report = lintBundledSkills({ builtinSkillsDir: dir, maxCatalogBytes: 10 });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.includes('превышает бюджет')));
});

test('MS-14: лабораторный замер ценности и scope-манифест подтверждают клин proof-of-work', () => {
  assert.equal(PRODUCT_SCOPE.wedge, 'proof-of-work');
  assert.equal(PRODUCT_SCOPE.rejectedWedge, 'lightweight-skill-router');
  assert.equal(featureScope('plan_task'), 'core');
  assert.equal(featureScope('connect/doctor/onboarding'), 'supporting');
  assert.equal(featureScope('secrets'), 'experimental');

  const report = runValueBenchmark();
  assert.equal(report.ok, true, JSON.stringify(report.summary));
  assert.equal(report.kind, 'lab-proxy');
  assert.equal(report.results.length, 5);
  assert.equal(report.summary.tasks, 5);
  assert.equal(report.summary.completed, 4);
  assert.equal(report.summary.clarifications, 1);
  assert.equal(report.summary.unsafeAutoProceedModeSmith, 0);
  assert.equal(report.summary.baselineUnsafeAutoProceed, 1);
  assert.equal(report.summary.errors, 0);
  assert.equal(report.summary.evidenceAcceptance, 1);
  assert.equal(report.summary.baselineEvidenceAcceptance, 0);
  assert.equal(report.summary.writesThroughGateway, 2);
  assert.equal(report.summary.baselineDirectWrites, 2);
  assert.equal(report.summary.auditOk, 4);
  assert.ok(report.summary.avgDecisionTokens < report.summary.baselineCatalogTokens);
  assert.ok(report.summary.contextReductionFactor > 10, `сжатие контекста ${report.summary.contextReductionFactor}`);

  const adr = path.join(ROOT, 'docs', 'adr', '0002-value-wedge-and-scope.md');
  const reportDoc = path.join(ROOT, 'docs', 'value-report.md');
  assert.ok(fs.existsSync(adr), 'ADR 0002 должен существовать');
  assert.ok(fs.existsSync(reportDoc), 'docs/value-report.md должен существовать');
  assert.match(fs.readFileSync(adr, 'utf8'), /proof-of-work/);
  assert.match(fs.readFileSync(adr, 'utf8'), /лёгкий skill-router/i);
  const reportText = fs.readFileSync(reportDoc, 'utf8');
  assert.match(reportText, /1124\.4/);
  assert.match(reportText, /44 503|44503/);
  assert.match(reportText, /полевой (замер|анализ)/i);
  assert.match(reportText, /20 реальных вызовов|20 вызовов/);

  const caps = spawnSync(process.execPath, [path.join(ROOT, 'src', 'cli.mjs'), 'capabilities', '--root', ROOT, '--library', ROOT], { encoding: 'utf8' });
  assert.equal(caps.status, 0);
  assert.equal(JSON.parse(caps.stdout).productScope.wedge, 'proof-of-work');
});

test('README поддерживается на русском, английском, хинди и китайском с общим language switcher', () => {
  const languages = ['README.ru.md', 'README.md', 'README.hi.md', 'README.zh.md'];
  for (const file of languages) {
    const full = path.join(ROOT, file);
    assert.ok(fs.existsSync(full), `нет файла ${file}`);
    const text = fs.readFileSync(full, 'utf8');
    assert.match(text, /^# ModeSmith$/m, `${file} должен содержать заголовок # ModeSmith`);
    for (const other of languages) {
      assert.ok(text.includes(`](${other})`), `${file} должен ссылаться на ${other} в language switcher`);
    }
    assert.ok(text.length > 4000, `${file} не должен быть заглушкой`);
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    assert.ok(text.includes(`docs/release-notes-${version}.md`), `${file} должен ссылаться на актуальные release notes`);
    assert.doesNotMatch(text, /github\.com\/Trexx228\/modesmith\/issues\/12\b/, `${file} не должен ссылаться на закрытый issue #12 в баннере перевода`);
    assert.ok(text.includes('bb plugin install'), `${file} должен содержать установку BB`);
    assert.ok(text.includes('claude plugin marketplace add'), `${file} должен содержать установку Claude Code`);
    assert.ok(text.includes('node integrations/universal-plugin/install.mjs --client auto'), `${file} должен содержать установку universal plugin`);
  }
  const english = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const expectedSections = (english.match(/^## /gm) ?? []).length;
  for (const file of languages) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.equal((text.match(/^## /gm) ?? []).length, expectedSections, `${file} должен совпадать с README.md по структуре разделов`);
  }
});
