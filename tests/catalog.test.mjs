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
import { loadMethodCatalog, validateMethodCatalog, validateModeMethodRefs, searchMethods, getMethod, revisionReport, reviewMethod } from '../src/methods.mjs';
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
import { RUNTIME_TAG, RUNTIME_COMMIT, validateRootPackage, validateActiveWorkflow, validateRuntimePinContents, validateUpdatePins, validateHttpsDefaults, validateBbPluginManifest, validateRepository } from '../ci/release-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = loadLibrary(ROOT);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-test-'));
}

const ISOLATED_TEST_HOME = tempDir();
process.env.HOME = ISOLATED_TEST_HOME;
process.env.USERPROFILE = ISOLATED_TEST_HOME;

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


function opencodeHelperRunnerScript() {
  const helperPath = path.join(ROOT, 'integrations', 'opencode-plugin', 'helper.js');
  return `const helper = require(${JSON.stringify(helperPath)}); helper();`;
}

function runOpencodeHelper(command, payload = {}, env = {}) {
  const result = spawnSync(process.execPath, ['-e', opencodeHelperRunnerScript(), command, JSON.stringify(payload)], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 60000,
    windowsHide: true,
  });
  let json = null;
  try {
    json = JSON.parse(String(result.stdout || '').trim());
  } catch {
    json = null;
  }
  return { status: result.status, stdout: String(result.stdout || ''), stderr: String(result.stderr || ''), json };
}

function runOpencodeHelperAsync(command, payload = {}, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', opencodeHelperRunnerScript(), command, JSON.stringify(payload)], {
      cwd: ROOT,
      env: { ...process.env, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => {
      let json = null;
      try {
        json = JSON.parse(stdout.trim());
      } catch {
        json = null;
      }
      resolve({ status, stdout, stderr, json });
    });
  });
}

function evaluateOpencodeModule(name, importLine, replacement) {
  const source = fs.readFileSync(path.join(ROOT, 'integrations', 'opencode-plugin', name), 'utf8');
  const body = source
    .replace(importLine, replacement)
    .replace(/export\s+default\s+/, 'module.exports = ');
  const module = { exports: {} };
  new Function('module', 'exports', body)(module, module.exports);
  return module.exports;
}

test('skills sync opencode: copies verified bundled/local skills, prunes stale, supports dry-run and rejects corruption', () => {
  const base = tempDir();
  const root = path.join(base, 'root');
  const localSkills = path.join(base, 'local-skills');
  const opencodeSkills = path.join(base, 'opencode-skills');
  fs.cpSync(path.join(ROOT, 'catalog', 'skills'), path.join(root, 'catalog', 'skills'), { recursive: true });
  const checksum = (text) => createHash('sha256').update(text).digest('hex');
  const writeSkill = (dir, id, content, { status = 'verified', corrupt = false } = {}) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
    fs.writeFileSync(path.join(dir, 'record.json'), JSON.stringify({
      id,
      name: id,
      description: `${id} skill`,
      status,
      license: 'internal',
      source: { provider: 'local', repo: null, path: dir, ref: null },
      files: [{
        path: 'SKILL.md',
        bytes: corrupt ? content.length + 1 : Buffer.byteLength(content),
        sha256: corrupt ? '0'.repeat(64) : checksum(content),
      }],
    }), 'utf8');
  };
  const helperContent = '---\nname: docs-helper\ndescription: Helper for documentation work.\n---\n\n# Docs helper\n\nRead the existing README first.\n';
  writeSkill(path.join(localSkills, 'docs-helper'), 'docs-helper', helperContent);
  const staleDir = path.join(opencodeSkills, 'modesmith', 'stale-skill');
  fs.mkdirSync(staleDir, { recursive: true });
  fs.writeFileSync(path.join(staleDir, 'SKILL.md'), 'stale', 'utf8');
  const foreignDir = path.join(opencodeSkills, 'other-tool');
  fs.mkdirSync(foreignDir, { recursive: true });
  fs.writeFileSync(path.join(foreignDir, 'SKILL.md'), 'foreign', 'utf8');

  const dry = syncOpencodeSkills({ rootDir: root, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, dryRun: true, mode: 'all' });
  assert.equal(dry.ok, true);
  assert.equal(dry.mode, 'all');
  assert.equal(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'technical-documentation')), false, 'dry-run writes nothing');
  assert.ok(dry.synced.some((item) => item.id === 'technical-documentation'));
  assert.ok(dry.synced.some((item) => item.id === 'docs-helper'));
  assert.deepEqual(dry.removed, ['stale-skill']);

  const first = syncOpencodeSkills({ rootDir: root, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, mode: 'all' });
  assert.equal(first.ok, true, JSON.stringify(first.skipped));
  const expectedSynced = listBundledSkills().filter((item) => !item.status || item.status === 'verified').length + 1;
  assert.equal(first.synced.length, expectedSynced);
  assert.equal(fs.readFileSync(path.join(opencodeSkills, 'modesmith', 'docs-helper', 'SKILL.md'), 'utf8'), helperContent);
  const nativeDocs = fs.readFileSync(path.join(opencodeSkills, 'modesmith', 'technical-documentation', 'SKILL.md'), 'utf8');
  assert.match(nativeDocs, /README/);
  assert.match(nativeDocs, /4 языках|четыр/i);
  assert.ok(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'internal-comms', 'LICENSE.txt')), 'внешний Apache-скилл синхронизируется с лицензией');
  assert.ok(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'internal-comms', 'examples', '3p-updates.md')), 'вспомогательные файлы внешнего скилла синхронизируются');
  assert.ok(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'code-review', 'LICENSE')), 'внешний MIT-скилл синхронизируется с лицензией');
  assert.equal(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'stale-skill')), false, 'stale managed skill pruned');
  assert.equal(fs.readFileSync(path.join(foreignDir, 'SKILL.md'), 'utf8'), 'foreign', 'non-managed directory untouched');

  const second = syncOpencodeSkills({ rootDir: root, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, mode: 'all' });
  assert.equal(second.ok, true);
  assert.equal(second.synced.length, 0);
  assert.equal(second.unchanged.length, expectedSynced);

  const extraFile = path.join(opencodeSkills, 'modesmith', 'code-review', 'STALE.md');
  fs.writeFileSync(extraFile, 'stale auxiliary file', 'utf8');
  const third = syncOpencodeSkills({ rootDir: root, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, mode: 'all' });
  assert.equal(third.ok, true);
  assert.ok(third.synced.some((item) => item.id === 'code-review'), 'лишний файл делает скилл изменённым');
  assert.equal(fs.existsSync(extraFile), false, 'устаревший вспомогательный файл удалён');

  writeSkill(path.join(localSkills, 'broken-skill'), 'broken-skill', helperContent, { corrupt: true });
  const broken = syncOpencodeSkills({ rootDir: root, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, mode: 'all' });
  assert.equal(broken.ok, false, 'integrity failure must be visible');
  assert.equal(broken.synced.length, 0);
  assert.equal(broken.skipped.length, 1);
  assert.equal(broken.skipped[0].id, 'broken-skill');
  assert.match(broken.skipped[0].reason, /integrity/);
  assert.equal(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'broken-skill')), false);

  const minimal = syncOpencodeSkills({ rootDir: root, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills });
  assert.equal(minimal.ok, true);
  assert.equal(minimal.mode, 'minimal');
  assert.equal(minimal.synced.length, 0);
  assert.equal(fs.existsSync(path.join(opencodeSkills, 'modesmith', 'technical-documentation')), false, 'minimal sync keeps native catalog empty');
  assert.ok(minimal.removed.includes('technical-documentation'));
});

test('connect/disconnect opencode: minimal native sync by default, all mode, dry-run and diagnose', () => {
  const base = tempDir();
  const configPath = path.join(base, 'opencode', 'opencode.json');
  const opencodeSkillsDir = path.join(path.dirname(configPath), 'skills');
  const localSkills = path.join(base, 'local-skills');
  fs.mkdirSync(localSkills, { recursive: true });
  const dry = connectOpencode({ rootDir: ROOT, configPath, dryRun: true, skillsDir: localSkills, opencodeSkillsDir });
  assert.equal(dry.skills.dryRun, true);
  assert.equal(dry.skills.mode, 'minimal');
  assert.equal(dry.skills.synced.length, 0);
  assert.equal(fs.existsSync(opencodeSkillsDir), false);

  const connected = connectOpencode({ rootDir: ROOT, configPath, strict: true, skillsDir: localSkills, opencodeSkillsDir });
  assert.equal(connected.skills.ok, true);
  assert.equal(connected.skills.mode, 'minimal');
  assert.equal(fs.existsSync(path.join(opencodeSkillsDir, 'modesmith', 'technical-documentation', 'SKILL.md')), false);
  const env = { MODESMITH_RUN_DIR: path.join(base, 'run') };
  const healthy = diagnoseMcp({ rootDir: ROOT, configPath, env });
  assert.deepEqual(healthy.skills.missing, []);
  assert.equal(healthy.warnings.some((item) => item.includes('не синхронизированы')), false);

  const full = connectOpencode({ rootDir: ROOT, configPath, strict: true, skillsDir: localSkills, opencodeSkillsDir, nativeSkills: 'all' });
  assert.equal(full.skills.mode, 'all');
  assert.ok(fs.existsSync(path.join(opencodeSkillsDir, 'modesmith', 'technical-documentation', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(opencodeSkillsDir, 'modesmith', 'public-repo-workflow', 'SKILL.md')));
  const envAll = { MODESMITH_RUN_DIR: path.join(base, 'run'), MODESMITH_NATIVE_SKILLS: 'all' };
  const healthyAll = diagnoseMcp({ rootDir: ROOT, configPath, env: envAll });
  assert.deepEqual(healthyAll.skills.missing, []);
  assert.equal(healthyAll.warnings.some((item) => item.includes('не синхронизированы')), false);
  fs.rmSync(path.join(opencodeSkillsDir, 'modesmith', 'technical-documentation'), { recursive: true, force: true });
  const missing = diagnoseMcp({ rootDir: ROOT, configPath, env: envAll });
  assert.deepEqual(missing.skills.missing, ['technical-documentation']);
  assert.ok(missing.warnings.some((item) => item.includes('не синхронизированы')));

  const removed = disconnectOpencode({ configPath, opencodeSkillsDir });
  assert.equal(removed.ok, true);
  assert.equal(removed.skillsRemoved, true);
  assert.equal(fs.existsSync(path.join(opencodeSkillsDir, 'modesmith')), false);
});

test('docs-update route selects bundled technical-documentation skill with valid manifest', () => {
  const decision = planTask({
    lib,
    projectId: 'demo-web',
    proposal: { action: 'change', object: 'docs', confidence: 0.93 },
  });
  assert.equal(decision.status, 'ready', JSON.stringify(decision));
  assert.equal(decision.mode, 'docs-update');
  const docsSkill = decision.skills.find((item) => item.id === 'technical-documentation');
  assert.ok(docsSkill, 'docs-update must expose technical-documentation in decision.skills');
  assert.equal(docsSkill.bundled, true);
  assert.equal(docsSkill.path, 'catalog/skills/technical-documentation/SKILL.md');
  const optionalDocs = decision.skills.find((item) => item.id === 'docs-sync-audit');
  assert.equal(optionalDocs?.optional, true, 'added docs skills are optional');
  const optionalAuthoring = decision.skills.find((item) => item.id === 'skill-authoring');
  assert.equal(optionalAuthoring?.optional, true, 'skill-authoring is offered for docs/skill authoring');
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-web',
    proposal: { action: 'change', object: 'docs', confidence: 0.93 },
    taskId: 'docs-optional-refs',
    tasksDir,
    save: true,
  });
  const storedDocsTask = loadTask(tasksDir, 'docs-optional-refs');
  assert.equal(storedDocsTask.requiredSkills.includes('docs-sync-audit'), false, 'optional skill is not a required gate');
  assert.equal(storedDocsTask.requiredSkills.includes('skill-authoring'), false, 'skill-authoring stays optional');
  assert.equal(storedDocsTask.requiredSkills.includes('technical-documentation'), true);
  const integrity = verifySkillDirectory(path.join(BUILTIN_SKILLS_DIR, 'technical-documentation'), { id: 'technical-documentation' });
  assert.equal(integrity.ok, true, JSON.stringify(integrity.issues));
});

test('skill-authoring: собственный скилл создания скиллов доступен, опционален в маршрутах и ловится при отвязке', () => {
  const authoring = listBundledSkills().find((item) => item.id === 'skill-authoring');
  assert.ok(authoring, 'skill-authoring должен быть во встроенных');
  assert.equal(authoring.license, 'internal');
  assert.deepEqual(authoring.source, {
    provider: 'bundled',
    repo: null,
    path: 'catalog/skills/skill-authoring',
    ref: 'builtin',
  });
  assert.ok(authoring.description.length <= 240);
  const text = fs.readFileSync(path.join(authoring.path, 'SKILL.md'), 'utf8');
  assert.match(text, /references\/skill-template\.md/);
  assert.match(text, /record\.json/);
  assert.equal(verifyLocalSkills({ skillsDir: BUILTIN_SKILLS_DIR }).ok, true);

  const processDecision = planTask({
    lib,
    projectId: 'demo-office',
    proposal: { action: 'review', object: 'process', confidence: 0.93 },
  });
  assert.equal(processDecision.mode, 'process-quality-review');
  assert.equal(processDecision.skills.find((item) => item.id === 'skill-authoring')?.optional, true);

  const unwired = {
    ...lib,
    modes: Object.fromEntries(Object.entries(lib.modes).map(([modeId, mode]) => [
      modeId,
      {
        ...mode,
        skillRefs: (mode.skillRefs ?? []).filter((ref) => ref !== 'skill-authoring'),
        optionalSkillRefs: (mode.optionalSkillRefs ?? []).filter((ref) => ref !== 'skill-authoring'),
      },
    ])),
  };
  const report = validateModeSkillRefs(unwired);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((item) => item.includes('skill-authoring') && item.includes('не привязан')));
});

test('инструкции: таблицы режимов и демо-профилей в docs/reference.md синхронизированы с реестром', () => {
  const modes = Object.keys(lib.modes).sort();
  const projects = Object.keys(lib.projects).sort();
  for (const file of ['README.ru.md', 'README.md', 'README.hi.md', 'README.zh.md']) {
    const readme = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(readme.includes('docs/reference.md'), `${file} должен ссылаться на docs/reference.md`);
  }
  const lines = fs.readFileSync(path.join(ROOT, 'docs', 'reference.md'), 'utf8').split(/\r?\n/);
  const modeIds = lines
    .map((line) => /^\|\s*`([a-z0-9-]+)`\s*\|.*\|\s*(?:reversible|guarded)\s*\|/.exec(line)?.[1])
    .filter(Boolean)
    .sort();
  assert.deepEqual(modeIds, modes, 'docs/reference.md: таблица режимов должна перечислять все режимы');
  const projectIds = lines
    .map((line) => /^\|\s*`(demo-[a-z0-9-]+)`\s*\|/.exec(line)?.[1])
    .filter(Boolean)
    .sort();
  assert.deepEqual(projectIds, projects, 'docs/reference.md: таблица демо-профилей должна перечислять все профили');
});

test('MCP get_stage_briefing: один вызов загружает обязательные скиллы, отдаёт методы, evidence и следующий этап', async () => {
  const baseDir = tempDir();
  const root = path.join(baseDir, 'project');
  const tasksDir = path.join(baseDir, 'tasks');
  fs.mkdirSync(root, { recursive: true });
  setPhase(root, 'build');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir: path.join(baseDir, 'skills'),
    projectId: 'demo-desktop',
    env: {},
  });
  const callTool = (name, args, id = 1) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
  const payloadOf = (response) => JSON.parse(response.result.content[0].text);

  const tools = await handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx);
  assert.ok(tools.result.tools.some((tool) => tool.name === 'get_stage_briefing'));

  const routed = payloadOf(await callTool('route_task', {
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
  }, 2));
  assert.equal(routed.ok, true);
  const routeId = routed.decision.routeId;
  assert.ok(routeId);

  const briefing = payloadOf(await callTool('get_stage_briefing', { routeId }, 3));
  assert.equal(briefing.ok, true);
  assert.equal(briefing.task.mode, 'feature-delivery');
  assert.equal(briefing.task.stage, 'plan');
  assert.deepEqual(briefing.task.requiredEvidence, ['plan', 'acceptance_criteria']);
  assert.equal(briefing.task.nextStage.id, 'implement');
  const skill = briefing.skills.find((item) => item.id === 'public-repo-workflow');
  assert.ok(skill, 'обязательный скилл этапа должен вернуться в briefing');
  assert.match(skill.content, /Azure DevOps/);
  assert.equal(skill.loaded.recorded, true);
  assert.ok(skill.references.length > 0);
  assert.ok(briefing.methods.some((method) => method.id === 'requirements-traceability'));
  assert.ok(briefing.methods.every((method) => method._packFile === undefined));
  assert.ok(Array.isArray(briefing.optionalSkills));
  assert.deepEqual(briefing.checklist.missingSkills, []);
  assert.equal(briefing.checklist.canWrite, true);
  assert.equal(briefing.nextStep.advanceWith.taskId, routed.decision.taskId);
  assert.equal(briefing.nextStep.advanceWith.routeId, routeId);

  const stored = loadTask(tasksDir, routed.decision.taskId);
  assert.ok(stored.loadedSkills.includes('public-repo-workflow'));
  assert.ok(stored.history.some((item) => item.event === 'skill_loaded' && item.id === 'public-repo-workflow'));

  const again = payloadOf(await callTool('get_stage_briefing', { routeId }, 4));
  assert.equal(again.ok, true);
  assert.equal(again.skills.find((item) => item.id === 'public-repo-workflow').loaded.recorded, false);

  const missingRoute = payloadOf(await callTool('get_stage_briefing', {}, 5));
  assert.equal(missingRoute.ok, false);
  assert.equal(missingRoute.error.code, 'ROUTE_REQUIRED');
  const unknownRoute = payloadOf(await callTool('get_stage_briefing', { routeId: 'route-missing' }, 6));
  assert.equal(unknownRoute.ok, false);
  assert.equal(unknownRoute.error.code, 'ROUTE_INVALID');

  const otherCtx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir: path.join(baseDir, 'skills'),
    projectId: 'demo-android',
    env: {},
  });
  const wrongProjectResponse = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'get_stage_briefing', arguments: { routeId } },
  }, otherCtx);
  const wrongProject = JSON.parse(wrongProjectResponse.result.content[0].text);
  assert.equal(wrongProject.ok, false);
  assert.equal(wrongProject.error.code, 'PROJECT_MISMATCH');
});

test('MS-06: task nextStep, карточка approval с details и advance_task с commandId без ручной сборки JSON', async () => {
  const baseDir = tempDir();
  const root = path.join(baseDir, 'project');
  const tasksDir = path.join(baseDir, 'tasks');
  fs.mkdirSync(root, { recursive: true });
  setPhase(root, 'build');
  fs.writeFileSync(
    path.join(root, '.agent', 'modes', 'policy.json'),
    JSON.stringify({ exec: { allow: ['test'], isolation: 'none' } }),
    'utf8',
  );
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir: path.join(baseDir, 'skills'),
    projectId: 'demo-desktop',
    env: {},
  });
  ctx.lib.projects['demo-desktop'].commands.test = `node -e "console.log('test-ok')"`;
  const callTool = (name, args, id = 1) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
  const payloadOf = (response) => JSON.parse(response.result.content[0].text);

  const routed = payloadOf(await callTool('route_task', {
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
  }, 1));
  assert.equal(routed.ok, true);
  const { taskId, routeId } = routed.decision;

  const beforeBriefing = payloadOf(await callTool('get_task', { taskId }, 2));
  assert.equal(beforeBriefing.nextStep.stage, 'plan');
  assert.deepEqual(beforeBriefing.nextStep.missingSkills, ['public-repo-workflow']);
  assert.equal(beforeBriefing.nextStep.nextAction.kind, 'load_skills');
  assert.equal(beforeBriefing.nextStep.nextAction.tool, 'get_stage_briefing');
  assert.deepEqual(beforeBriefing.nextStep.missingEvidence, ['plan', 'acceptance_criteria']);

  const briefing = payloadOf(await callTool('get_stage_briefing', { routeId }, 3));
  assert.equal(briefing.ok, true);
  const afterBriefing = payloadOf(await callTool('get_task', { taskId }, 4));
  assert.deepEqual(afterBriefing.nextStep.missingSkills, []);
  assert.equal(afterBriefing.nextStep.nextAction.kind, 'collect_evidence');
  assert.equal(afterBriefing.nextStep.evidenceHints.length, 2);
  assert.ok(afterBriefing.nextStep.evidenceHints.every((item) => item.kind === 'text_or_structured'));

  const requested = payloadOf(await callTool('request_approval', {
    taskId,
    routeId,
    action: 'write',
    scope: 'src/demo.txt',
    note: 'Нужно записать файл',
    details: {
      summary: 'Запись нового файла src/demo.txt',
      targets: ['src/demo.txt'],
      diff: '+hello world',
    },
  }, 5));
  assert.equal(requested.ok, true);
  assert.deepEqual(requested.request.details, {
    summary: 'Запись нового файла src/demo.txt',
    targets: ['src/demo.txt'],
    diff: '+hello world',
  });

  const afterRequest = payloadOf(await callTool('get_task', { taskId }, 6));
  assert.equal(afterRequest.nextStep.nextAction.kind, 'await_approval');
  assert.equal(afterRequest.nextStep.pendingApprovals.length, 1);
  assert.deepEqual(afterRequest.nextStep.pendingApprovals[0].details.targets, ['src/demo.txt']);

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const cliPending = JSON.parse(execFileSync(process.execPath, [cli, 'task', 'pending', '--tasks-dir', tasksDir], { encoding: 'utf8' }));
  assert.equal(cliPending.count, 1);
  assert.equal(cliPending.pending[0].details.summary, 'Запись нового файла src/demo.txt');
  assert.deepEqual(cliPending.pending[0].details.targets, ['src/demo.txt']);
  assert.equal(cliPending.pending[0].risk, 'reversible');
  assert.equal(cliPending.pending[0].mode, 'feature-delivery');
  const cliShow = JSON.parse(execFileSync(process.execPath, [cli, 'task', 'show', '--task', taskId, '--tasks-dir', tasksDir], { encoding: 'utf8' }));
  assert.equal(cliShow.nextStep.nextAction.kind, 'await_approval');

  // Сдаём plan и implement обычным текстовым evidence, затем verify должен принять только gateway_exec.
  const planDone = payloadOf(await callTool('advance_task', {
    taskId,
    routeId,
    evidence: {
      plan: 'План: добавить демо-функцию и проверить тестом.',
      acceptance_criteria: 'Демо-функция работает и подтверждена тестом.',
    },
  }, 7));
  assert.equal(planDone.ok, true);
  assert.equal(planDone.nextStage.id, 'implement');
  const implementDone = payloadOf(await callTool('advance_task', {
    taskId,
    routeId,
    evidence: { changes: 'Добавлен файл src/demo.txt с демо-функцией.' },
  }, 8));
  assert.equal(implementDone.ok, true);
  assert.equal(implementDone.nextStage.id, 'verify');

  const beforeCommand = payloadOf(await callTool('get_task', { taskId }, 9));
  assert.equal(beforeCommand.nextStep.nextAction.kind, 'await_approval', 'старый pending write всё ещё ждёт, это не даёт grant на local-exec');

  // Оформляем approval на local-exec и подтверждаем его через пользовательскую команду approveTask.
  const localRequest = payloadOf(await callTool('request_approval', {
    taskId,
    routeId,
    action: 'local-exec',
    scope: 'test',
    note: 'Запустить тест через шлюз',
    details: { summary: 'Запуск команды test', targets: ['test'] },
  }, 10));
  assert.equal(localRequest.ok, true);
  approveTask({
    tasksDir,
    taskId,
    action: 'local-exec',
    scope: 'test',
    requestId: localRequest.request.id,
    grantedBy: 'cli',
  });

  const verifyWithoutCommand = payloadOf(await callTool('advance_task', {
    taskId,
    routeId,
    evidence: {},
  }, 11));
  assert.equal(verifyWithoutCommand.ok, false);
  assert.equal(verifyWithoutCommand.error.code, 'GATEWAY_EVIDENCE_REQUIRED');

  const verifyWithCommand = payloadOf(await callTool('advance_task', {
    taskId,
    routeId,
    commandId: 'test',
  }, 12));
  assert.equal(verifyWithCommand.ok, true);
  assert.equal(verifyWithCommand.command.commandId, 'test');
  assert.equal(verifyWithCommand.command.exitCode, 0);
  assert.equal(verifyWithCommand.nextStage.id, 'review');
  const stored = loadTask(tasksDir, taskId);
  assert.equal(stored.stage, 'review');
  const recorded = stored.evidence['feature-delivery:verify'].values.test_result;
  assert.equal(recorded.type, 'command');
  assert.equal(recorded.command, 'gateway_exec:test');
  assert.ok(stored.history.some((item) => item.event === 'gateway_exec' && item.commandId === 'test'));
});

test('skills gate: gateway blocks writes until route skills are loaded with the active routeId', () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  const routed = handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    taskId: 'skill-gate-1',
    tasksDir,
    save: true,
  });
  const task = loadTask(tasksDir, 'skill-gate-1');
  assert.deepEqual(task.requiredSkills, ['public-repo-workflow']);
  assert.deepEqual(task.loadedSkills, []);
  assert.equal(routed.decision.routeId, task.routeId);

  approveTask({ tasksDir, taskId: 'skill-gate-1', action: 'write', scope: 'src/gated.txt', note: 'тест skill gate' });
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: task.routeId,
      relPath: 'src/gated.txt',
      content: 'blocked until skill loaded',
      rootDir: root,
      boundProjectId: 'demo-desktop',
    }),
    (error) => error instanceof UserError && error.code === 'SKILL_NOT_LOADED' && error.message.includes('public-repo-workflow'),
  );
  assert.equal(fs.existsSync(path.join(root, 'src', 'gated.txt')), false);

  assert.throws(
    () => recordLoadedSkill({ tasksDir, routeId: 'route-stale', skillId: 'public-repo-workflow' }),
    (error) => error instanceof UserError && error.code === 'ROUTE_INVALID',
  );
  const recorded = recordLoadedSkill({ tasksDir, routeId: task.routeId, skillId: 'public-repo-workflow' });
  assert.equal(recorded.skillId, 'public-repo-workflow');
  assert.equal(recorded.recorded, true);
  assert.deepEqual(recorded.missingSkills, []);
  assert.equal(recordLoadedSkill({ tasksDir, routeId: task.routeId, skillId: 'public-repo-workflow' }).recorded, false);

  const wrote = writeFileViaGateway({
    lib,
    tasksDir,
    routeId: task.routeId,
    relPath: 'src/gated.txt',
    content: 'allowed after skill load',
    rootDir: root,
    boundProjectId: 'demo-desktop',
  });
  assert.equal(wrote.path, 'src/gated.txt');
  assert.equal(fs.readFileSync(path.join(root, 'src', 'gated.txt'), 'utf8'), 'allowed after skill load');
  const stored = loadTask(tasksDir, 'skill-gate-1');
  assert.ok(stored.history.some((item) => item.event === 'skill_loaded' && item.id === 'public-repo-workflow'));
});

test('opencode plugin: Psychoscript manifest, server and TUI parts expose ModeSmith', async () => {
  const dir = path.join(ROOT, 'integrations', 'opencode-plugin');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'modesmith');
  assert.equal(manifest.version, JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'opencode-plugin', 'package.json'), 'utf8')).version);
  assert.equal(manifest.exports['./gui-experimental'], './plugin.toml');
  assert.equal(manifest.exports['./tui'], './tui.mjs');
  assert.equal(manifest.exports['.'], './server.mjs');
  const pluginToml = fs.readFileSync(path.join(dir, 'plugin.toml'), 'utf8');
  assert.match(pluginToml, /^id = "modesmith"$/m);
  assert.match(pluginToml, new RegExp(`^version = "${manifest.version.replace(/\./g, '\\.')}"$`, 'm'));
  assert.match(pluginToml, /^contract = "1\.22"$/m);
  assert.match(pluginToml, /^entry = "init\.js"$/m);
  const init = fs.readFileSync(path.join(dir, 'init.js'), 'utf8');
  assert.match(init, /defineWindow/);
  assert.match(init, /AddComposerPill/);
  assert.match(init, /require\("\.\/helper\.js"\)/);
  const helper = fs.readFileSync(path.join(dir, 'helper.js'), 'utf8');
  assert.match(helper, /module\.exports = function/);
  assert.match(helper, /opencode-state/);

  const server = evaluateOpencodeModule(
    'server.mjs',
    'import { Plugin } from "@opencode/plugin";',
    'const Plugin = { define: (plugin) => plugin };\n',
  );
  assert.equal(server.id, 'modesmith');
  assert.equal(typeof server.setup, 'function');
  await server.setup();

  const tui = evaluateOpencodeModule(
    'tui.mjs',
    'import { Plugin } from "@opencode/plugin/tui";',
    'const Plugin = { define: (plugin) => plugin };\n',
  );
  assert.equal(tui.id, 'modesmith.cli');
  let layerFactory = null;
  const toasts = [];
  let pluginStatus = 'active';
  const context = {
    location: undefined,
    data: { location: { default: () => ({ directory: '/tmp/project' }) } },
    client: {
      plugin: {
        list: async (input) => {
          assert.deepEqual(input, { location: { directory: '/tmp/project' } });
          return { data: [{ id: 'modesmith', state: { status: pluginStatus } }] };
        },
      },
    },
    ui: { toast: { show: (options) => toasts.push(options) } },
    keymap: { layer: (factory) => { layerFactory = factory; } },
  };
  await tui.setup(context);
  assert.equal(typeof layerFactory, 'function');
  const layer = layerFactory();
  assert.equal(layer.mode, 'global');
  const command = layer.commands.find((item) => item.id === 'modesmith.status');
  assert.equal(command.palette, true);
  assert.equal(command.slash.name, 'modesmith');
  await command.run();
  assert.equal(toasts.at(-1).variant, 'success');
  assert.match(toasts.at(-1).message, /ModeSmith: active/);
  pluginStatus = 'failed';
  await command.run();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.match(toasts.at(-1).message, /ModeSmith: failed/);
});

test('opencode plugin: helper self-update validates all parts, writes atomically, keeps unchanged on repeat and rejects bad files', async () => {
  const sourceDir = path.join(ROOT, 'integrations', 'opencode-plugin');
  const base = tempDir();
  const home = path.join(base, 'home');
  const target = path.join(home, '.config', 'opencode', 'plugins', 'modesmith');
  const skillsDir = path.join(home, '.config', 'opencode', 'skills');
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.join(home, '.modesmith'), { recursive: true });
  const configPath = path.join(home, '.config', 'opencode', 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify({ keep: true }), 'utf8');
  fs.writeFileSync(path.join(home, '.modesmith', 'opencode-plugin.json'), JSON.stringify({
    root: path.join(base, 'missing-runtime'),
    target,
    skillsDir,
  }), 'utf8');
  for (const name of ['plugin.toml', 'init.js', 'helper.js', 'server.mjs', 'tui.mjs', 'package.json']) {
    fs.writeFileSync(path.join(target, name), `old-${name}\n`, 'utf8');
  }
  fs.writeFileSync(path.join(target, 'gui-experimental.cjs'), 'old legacy loader\n', 'utf8');
  fs.writeFileSync(path.join(target, 'gui-experimental.impl.cjs'), 'old legacy\n', 'utf8');

  const fresh = {};
  for (const name of ['plugin.toml', 'init.js', 'helper.js', 'server.mjs', 'tui.mjs']) {
    fresh[name] = `${fs.readFileSync(path.join(sourceDir, name), 'utf8')}\n// updated 9.9.9\n`;
  }
  fresh['plugin.toml'] = fresh['plugin.toml'].replace(/version = "[^"]+"/, 'version = "9.9.9"');
  fresh['package.json'] = JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(sourceDir, 'package.json'), 'utf8')), version: '9.9.9' }, null, 2) + '\n';
  const freshSkill = '---\nname: modesmith-router\ndescription: updated\n---\n\n# Router\n';
  const brokenServer = '// @opencode/plugin Plugin.define id: "modesmith"\nimport { Plugin } from ;\n';
  const checksumsFor = (filesMap) => JSON.stringify({
    schemaVersion: 1,
    algorithm: 'sha256',
    files: Object.fromEntries(Object.entries(filesMap).map(([name, data]) => [name, createHash('sha256').update(data).digest('hex')])),
  });
  const requests = [];
  let mode = 'valid';
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (mode === 'invalid') {
      res.statusCode = 200;
      res.end('<html>not a plugin</html>');
      return;
    }
    if (mode === 'broken') {
      if (req.url.endsWith('/server.mjs')) {
        return res.end(brokenServer);
      }
      if (req.url.endsWith('/checksums.json')) {
        return res.end(checksumsFor({
          ...fresh,
          'skills/modesmith-router/SKILL.md': freshSkill,
          'server.mjs': brokenServer,
        }));
      }
      const rel = req.url.split('/').pop();
      if (rel === 'SKILL.md') return res.end(freshSkill);
      if (fresh[rel]) return res.end(fresh[rel]);
      res.statusCode = 404;
      res.end('missing');
      return;
    }
    if (req.url.endsWith('/checksums.json')) {
      const filesMap = { ...fresh, 'skills/modesmith-router/SKILL.md': freshSkill };
      if (mode === 'checksum') filesMap['plugin.toml'] = `${fresh['plugin.toml']}\n// tampered\n`;
      return res.end(checksumsFor(filesMap));
    }
    if (req.url === '/main/integrations/opencode-plugin/skills/modesmith-router/SKILL.md') return res.end(freshSkill);
    const name = req.url.slice('/main/integrations/opencode-plugin/'.length);
    if (fresh[name] !== undefined) return res.end(fresh[name]);
    res.statusCode = 404;
    res.end('missing');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const env = {
    HOME: home,
    USERPROFILE: home,
    OPENCODE_CONFIG: configPath,
    MODESMITH_RAW_BASE: `http://127.0.0.1:${port}`,
    MODESMITH_UPDATE_REF: 'main',
    MODESMITH_TRUST_UPDATE_OVERRIDE: '1',
  };
  try {
    const disabledEnv = { ...env, MODESMITH_PLUGIN_AUTO_UPDATE: '0' };
    const disabled = await runOpencodeHelperAsync('autoUpdate', {}, disabledEnv);
    assert.equal(disabled.json?.ok, true, JSON.stringify(disabled));
    assert.equal(disabled.json.skipped, true);
    assert.equal(disabled.json.updated.length, 0);
    assert.equal(fs.readFileSync(path.join(target, 'plugin.toml'), 'utf8'), 'old-plugin.toml\n');
    assert.equal(requests.length, 0, 'disabled auto-update must not touch the network');

    const updated = await runOpencodeHelperAsync('update', {}, env);
    assert.equal(updated.json?.ok, true, JSON.stringify(updated));
    assert.equal(updated.json.version, '9.9.9');
    assert.equal(updated.json.updated.length, 7);
    for (const name of Object.keys(fresh)) {
      assert.equal(fs.readFileSync(path.join(target, name), 'utf8'), fresh[name], name);
    }
    assert.equal(fs.readFileSync(path.join(skillsDir, 'modesmith-router', 'SKILL.md'), 'utf8'), freshSkill);
    assert.equal(fs.existsSync(path.join(target, 'gui-experimental.impl.cjs')), false);
    assert.equal(fs.readdirSync(target).some((name) => name.startsWith('gui-experimental.')), false);

    const beforeRepeated = requests.length;
    const repeated = await runOpencodeHelperAsync('update', {}, env);
    assert.equal(repeated.json?.ok, true, JSON.stringify(repeated));
    assert.equal(repeated.json.updated.length, 0);
    assert.equal(repeated.json.unchanged.length, 7);
    assert.deepEqual(
      requests.slice(beforeRepeated),
      ['/main/integrations/opencode-plugin/checksums.json'],
      'up-to-date check downloads only checksums.json',
    );

    const autoFresh = await runOpencodeHelperAsync('autoUpdate', {}, env);
    assert.equal(autoFresh.json?.ok, true, JSON.stringify(autoFresh));
    assert.equal(autoFresh.json.updated.length, 0);
    assert.equal(autoFresh.json.unchanged.length, 7);
    fs.writeFileSync(path.join(target, 'plugin.toml'), `${fresh['plugin.toml']}\n// local dev\n`, 'utf8');
    const autoEqualVersion = await runOpencodeHelperAsync('autoUpdate', {}, env);
    assert.equal(autoEqualVersion.json?.ok, true, JSON.stringify(autoEqualVersion));
    assert.equal(autoEqualVersion.json.updated.length, 0);
    assert.match(
      fs.readFileSync(path.join(target, 'plugin.toml'), 'utf8'),
      /local dev/,
      'auto-update must not overwrite an equal-version local install',
    );
    fs.writeFileSync(path.join(target, 'plugin.toml'), 'old-plugin.toml\n', 'utf8');
    fs.writeFileSync(
      path.join(target, 'package.json'),
      `${JSON.stringify({ name: 'modesmith', version: '9.9.8', exports: {} })}\n`,
      'utf8',
    );
    const autoUpdated = await runOpencodeHelperAsync('autoUpdate', {}, env);
    assert.equal(autoUpdated.json?.ok, true, JSON.stringify(autoUpdated));
    assert.equal(autoUpdated.json.version, '9.9.9');
    assert.ok(autoUpdated.json.updated.includes(path.join(target, 'plugin.toml')));
    assert.equal(fs.readFileSync(path.join(target, 'plugin.toml'), 'utf8'), fresh['plugin.toml']);
    assert.equal(fs.readFileSync(path.join(target, 'package.json'), 'utf8'), fresh['package.json']);

    mode = 'invalid';
    const rejected = await runOpencodeHelperAsync('update', {}, env);
    assert.equal(rejected.json?.ok, false);
    assert.match(rejected.json.error, /plugin\.toml/);
    assert.equal(fs.readFileSync(path.join(target, 'plugin.toml'), 'utf8'), fresh['plugin.toml'], 'bad update must not overwrite current plugin');

    mode = 'broken';
    const broken = await runOpencodeHelperAsync('update', {}, env);
    assert.equal(broken.json?.ok, false);
    assert.match(broken.json.error, /синтаксическая ошибка в server\.mjs/);
    assert.equal(fs.readFileSync(path.join(target, 'server.mjs'), 'utf8'), fresh['server.mjs'], 'failed syntax check must not overwrite current plugin');

    mode = 'checksum';
    const tampered = await runOpencodeHelperAsync('update', {}, env);
    assert.equal(tampered.json?.ok, false);
    assert.match(tampered.json.error, /sha256/i);
    assert.equal(fs.readFileSync(path.join(target, 'plugin.toml'), 'utf8'), fresh['plugin.toml'], 'checksum mismatch must not overwrite current plugin');

    mode = 'valid';
    const untrustedEnv = { ...env };
    delete untrustedEnv.MODESMITH_TRUST_UPDATE_OVERRIDE;
    const untrusted = await runOpencodeHelperAsync('update', {}, untrustedEnv);
    assert.equal(untrusted.json?.ok, false);
    assert.match(untrusted.json.error, /TRUST_UPDATE_OVERRIDE/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('интернет-маркетинг: 12 новых режимов, 19 скиллов, 41 метод, пакеты и проекты маршрутизируются', () => {
  const newModes = [
    ['marketing-strategy', 'plan', 'marketing'],
    ['seo-growth', 'review', 'seo'],
    ['paid-acquisition', 'plan', 'ads'],
    ['content-marketing', 'plan', 'funnel'],
    ['landing-cro', 'review', 'landing'],
    ['email-lifecycle', 'plan', 'email'],
    ['marketing-analytics', 'review', 'analytics'],
    ['product-marketing', 'plan', 'campaign'],
    ['social-media-pr', 'plan', 'social'],
    ['b2b-demand-gen', 'plan', 'b2b'],
    ['marketplace-growth', 'plan', 'marketplace'],
    ['retention-loyalty', 'plan', 'retention'],
  ];
  for (const [modeId, action, object] of newModes) {
    assert.ok(lib.modes[modeId], `режим ${modeId} должен существовать`);
    assert.ok(Array.isArray(lib.modes[modeId].skillRefs) && lib.modes[modeId].skillRefs.length > 0);
    assert.ok(Array.isArray(lib.modes[modeId].methodRefs) && lib.modes[modeId].methodRefs.length > 0);
    const decision = planTask({
      lib,
      projectId: modeId === 'marketplace-growth' || modeId === 'retention-loyalty' ? 'demo-ecommerce' : 'demo-marketing',
      proposal: { action, object, confidence: 0.94 },
    });
    assert.equal(decision.status, 'ready', `${modeId}: ${JSON.stringify(decision)}`);
    assert.equal(decision.mode, modeId);
    assert.ok(decision.qualityPacks.includes('digital-marketing') || decision.qualityPacks.includes('ecommerce'));
    assert.ok(decision.methods.length > 0, `${modeId}: должны быть методы`);
    assert.ok(decision.skills.length > 0, `${modeId}: должны быть скиллы`);
  }
  const marketingSkills = [
    'market-research', 'marketing-strategy-plan', 'pricing-packaging', 'conversion-copywriting',
    'seo-audit', 'content-marketing-strategy', 'paid-acquisition', 'landing-cro',
    'email-lifecycle-crm', 'marketing-analytics', 'experiment-analysis', 'product-marketing-launch',
    'social-media-influencer', 'pr-reputation', 'b2b-demand-generation', 'marketplace-optimization',
    'marketing-ops-automation', 'marketing-compliance-consent', 'retention-loyalty',
  ];
  const bundledIds = new Set(listBundledSkills().map((item) => item.id));
  for (const id of marketingSkills) assert.ok(bundledIds.has(id), `нет bundled-скилла ${id}`);
  assert.equal(verifyLocalSkills({ skillsDir: BUILTIN_SKILLS_DIR }).ok, true);
  assert.ok(lib.packs['digital-marketing'] && lib.packs.ecommerce);
  assert.ok(lib.projects['demo-marketing'] && lib.projects['demo-ecommerce']);
  assert.equal(lib.vocabulary.objects.marketing.domain, 'business-marketing-sales');
  assert.equal(validateModeSkillRefs(lib).ok, true);
  const catalog = loadMethodCatalog(ROOT);
  assert.equal(catalog.domains.some((d) => d.id === 'digital-marketing'), true);
  assert.equal(validateMethodCatalog(catalog).ok, true);
  assert.equal(validateModeMethodRefs(lib, catalog).ok, true);
  // Негативные маршруты не должны перехватываться маркетинговыми режимами.
  const bug = planTask({ lib, projectId: 'demo-marketing', proposal: { action: 'fix', object: 'bug', confidence: 0.95, scope: { area: 'seo' } } });
  assert.equal(bug.mode, 'bug-fix');
  const translation = planTask({ lib, projectId: 'demo-marketing', proposal: { action: 'translate', object: 'translation', confidence: 0.95 } });
  assert.equal(translation.mode, 'translation-localization');
});

test('release guards: zero-dependency root, Node >=22, active workflow and pinned tag can fail', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(validateRootPackage(rootPkg), []);
  assert.match(validateRootPackage({ ...rootPkg, dependencies: { leftpad: '1.0.0' } }).join('\n'), /dependency-free/);
  assert.match(validateRootPackage({ ...rootPkg, engines: { node: '>=20' } }).join('\n'), />=22/);
  assert.match(validateRootPackage({ ...rootPkg, packageManager: 'npm' }).join('\n'), /packageManager/);

  const workflowText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.deepEqual(validateActiveWorkflow(workflowText), []);
  assert.match(validateActiveWorkflow(workflowText.replace('npm run lint', 'echo skipped')).join('\n'), /npm run lint/);
  assert.match(validateActiveWorkflow(workflowText.replaceAll('npm run smoke:opencode', 'echo skipped')).join('\n'), /smoke:opencode/);
  assert.match(validateActiveWorkflow(workflowText.replace('node scripts/e2e-plugins.mjs', 'echo skipped')).join('\n'), /e2e-plugins/);
  assert.match(validateActiveWorkflow(workflowText.replace('npm run test:container-live', 'echo skipped')).join('\n'), /test:container-live/);
  assert.match(validateActiveWorkflow(workflowText.replace('docker pull node:22-bookworm-slim', 'echo skipped')).join('\n'), /docker pull/);
  assert.match(validateActiveWorkflow(workflowText.replace(/^  container-e2e:/m, '  container-e2e-removed:')).join('\n'), /"container-e2e"/);
  assert.match(validateActiveWorkflow(workflowText.replace('node: [22, 24, 26]', 'node: [20]')).join('\n'), /Node 22, 24 and 26/);
  assert.match(validateActiveWorkflow(workflowText.replace(/permissions:\s*\n\s+contents:\s*read\s*\n/, '')).join('\n'), /permissions: contents: read/);
  assert.match(validateActiveWorkflow(workflowText.replace(/@[0-9a-f]{40}/, '@v4')).join('\n'), /pinned to a 40-hex commit SHA/);
  assert.equal(fs.existsSync(path.join(ROOT, 'ci', 'github-actions.yml')), false, 'дублирующий ci/github-actions.yml должен быть удалён');

  assert.deepEqual(validateRuntimePinContents({ file: `const ref = process.env.X || "${RUNTIME_COMMIT}";` }), []);
  assert.match(validateRuntimePinContents({ file: 'const ref = "bb-plugin/v0.1.0";' }).join('\n'), /must pin runtime bootstrap/);

  const updateSources = {
    'integrations/opencode-plugin/helper.js': fs.readFileSync(path.join(ROOT, 'integrations', 'opencode-plugin', 'helper.js'), 'utf8'),
    'integrations/opencode-plugin/install.mjs': fs.readFileSync(path.join(ROOT, 'integrations', 'opencode-plugin', 'install.mjs'), 'utf8'),
    'integrations/bb-plugin/lib/runtime.mjs': fs.readFileSync(path.join(ROOT, 'integrations', 'bb-plugin', 'lib', 'runtime.mjs'), 'utf8'),
  };
  assert.deepEqual(validateUpdatePins(updateSources), []);
  assert.match(validateUpdatePins({ ...updateSources, 'integrations/opencode-plugin/helper.js': 'const PLUGIN_UPDATE_REF = "main";' }).join('\n'), /PLUGIN_UPDATE_REF/);
  assert.match(validateUpdatePins({ ...updateSources, 'integrations/bb-plugin/lib/runtime.mjs': 'const RUNTIME_UPDATE_TAG = "main";' }).join('\n'), /RUNTIME_UPDATE_TAG/);
  assert.deepEqual(validateHttpsDefaults({ file: 'const url = "https://github.com/Trexx228/modesmith.git";' }), []);
  assert.match(validateHttpsDefaults({ file: 'const url = "http://github.com/Trexx228/modesmith.git";' }).join('\n'), /https/);

  const manifestErrors = validateBbPluginManifest({}, {}, { hasOverview: false, hasIcon: false });
  assert.ok(manifestErrors.length >= 5);
  assert.deepEqual(validateRepository(), []);
});

test('opencode plugin runtime: helper bootstraps ModeSmith from git when no checkout is present', async (t) => {
  if (spawnSync('git', ['--version'], { encoding: 'utf8' }).status !== 0) return t.skip('git is not available');
  const base = tempDir();
  const home = path.join(base, 'home');
  const runtime = path.join(base, 'runtime');
  const repo = path.join(base, 'remote-repo');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  for (const dir of ['src', 'catalog']) fs.cpSync(path.join(ROOT, dir), path.join(repo, dir), { recursive: true });
  for (const file of ['package.json', 'ROUTER.md']) fs.copyFileSync(path.join(ROOT, file), path.join(repo, file));
  const git = (args) => execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], { cwd: repo, encoding: 'utf8' });
  git(['init', '-b', 'main']);
  git(['add', '.']);
  git(['commit', '-m', 'runtime']);

  const configPath = path.join(base, 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify({ keep: true }), 'utf8');
  const env = {
    HOME: home,
    USERPROFILE: home,
    OPENCODE_CONFIG: configPath,
    MODESMITH_RUNTIME_DIR: runtime,
    MODESMITH_REPO_URL: repo,
    MODESMITH_REPO_COMMIT: 'main',
  };
  const saved = {};
  for (const key of ['MODESMITH_HOME', 'AGENT_MODES_HOME']) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  try {
    const status = runOpencodeHelper('status', {}, env);
    assert.equal(status.json?.ok, true, JSON.stringify(status));
    assert.equal(status.json.root, runtime);
    assert.ok(fs.existsSync(path.join(runtime, 'src', 'cli.mjs')));

    const on = runOpencodeHelper('setEnabled', { enabled: true }, env);
    assert.equal(on.json?.ok, true, JSON.stringify(on));
    assert.equal(on.json.enabled, true);
    const savedConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(savedConfig.keep, true);
    assert.equal(savedConfig.mcp.servers.modesmith.environment.AGENT_MODES_HOME, runtime);
    const marker = JSON.parse(fs.readFileSync(path.join(home, '.modesmith', 'opencode-plugin.json'), 'utf8'));
    assert.equal(marker.root, runtime);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('MCP hardening: read_file caps bytes and honors context policy env', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'big.txt'), 'a'.repeat(250000), 'utf8');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'secret', 'utf8');
  const userPolicy = path.join(base, 'user-policy.json');
  fs.writeFileSync(userPolicy, JSON.stringify({ read: { deny: ['secret.txt'] } }), 'utf8');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir: path.join(base, 'tasks'),
    skillsDir: path.join(base, 'skills'),
    projectId: 'demo-desktop',
    env: { MODESMITH_POLICY_USER: userPolicy },
  });
  const call = (name, args) => handleJsonRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
  const parse = (response) => JSON.parse(response.result.content[0].text);

  const capped = parse(await call('read_file', { path: 'big.txt' }));
  assert.equal(capped.ok, true);
  assert.equal(capped.truncated, true);
  assert.equal(capped.bytesReturned, 200000);
  assert.equal(capped.content.length, 200000);
  const small = parse(await call('read_file', { path: 'big.txt', maxBytes: 64 }));
  assert.equal(small.content.length, 64);
  assert.equal(small.truncated, true);

  const denied = await call('read_file', { path: 'secret.txt' });
  assert.equal(denied.result.isError, true);
  assert.equal(parse(denied).error.code, 'POLICY_DENIED');
});

test('MCP hardening: a bound project cannot read or mutate another project task', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  const tasksDir = path.join(base, 'shared-tasks');
  const skillsDir = path.join(base, 'skills');
  setPhase(root, 'build');
  const ctxA = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir,
    projectId: 'demo-android',
    env: {},
  });
  const ctxB = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir,
    projectId: 'demo-web',
    env: {},
  });
  const call = (ctx, name, args, id = 1) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx).then((response) => ({
    response,
    payload: JSON.parse(response.result.content[0].text),
  }));

  const routed = await call(ctxA, 'route_task', {
    proposal: { action: 'review', object: 'security', confidence: 0.94 },
  });
  assert.equal(routed.payload.ok, true, JSON.stringify(routed.payload));
  const { taskId, routeId } = routed.payload.decision;
  assert.ok(taskId && routeId);

  for (const [name, args] of [
    ['get_task', { taskId }],
    ['request_approval', { taskId, routeId, action: 'write', scope: '*' }],
    ['advance_task', { taskId, routeId, evidence: {} }],
    ['transition_task', { taskId, routeId, toMode: 'code-review', reason: 'test' }],
  ]) {
    const result = await call(ctxB, name, args);
    assert.equal(result.response.result.isError, true, `${name} must fail across projects`);
    assert.equal(result.payload.error.code, 'PROJECT_MISMATCH', `${name} code`);
  }
  const listed = await call(ctxB, 'list_tasks', {});
  assert.deepEqual(listed.payload.tasks, []);
  const own = await call(ctxA, 'get_task', { taskId });
  assert.equal(own.payload.task.id, taskId);
});

test('skills hardening: malicious manifest paths and corrupt records are rejected safely', () => {
  const base = tempDir();
  const skillsDir = path.join(base, 'skills');
  const badDir = path.join(skillsDir, 'bad-manifest');
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, 'SKILL.md'), '# bad\n', 'utf8');
  fs.writeFileSync(path.join(base, 'outside.txt'), 'outside', 'utf8');
  const sha = createHash('sha256').update('outside').digest('hex');
  fs.writeFileSync(path.join(badDir, 'record.json'), JSON.stringify({
    id: 'bad-manifest',
    status: 'verified',
    files: [
      null,
      { path: '../outside.txt', bytes: 7, sha256: sha },
      { path: '/etc/passwd', bytes: 7, sha256: sha },
    ],
  }), 'utf8');
  const report = verifySkillDirectory(badDir, { id: 'bad-manifest' });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((item) => item.code === 'BAD_MANIFEST_ENTRY'));
  assert.equal(report.issues.some((item) => item.code === 'FILE_MODIFIED' || item.code === 'FILE_MISSING'), false);

  const corruptedDir = path.join(base, 'corrupt-export');
  fs.mkdirSync(path.join(corruptedDir, 'broken'), { recursive: true });
  fs.writeFileSync(path.join(corruptedDir, 'broken', 'record.json'), '{not json', 'utf8');
  fs.mkdirSync(path.join(corruptedDir, 'array'), { recursive: true });
  fs.writeFileSync(path.join(corruptedDir, 'array', 'record.json'), '[1,2,3]', 'utf8');
  const bundle = exportSkillsBundle({ skillsDir: corruptedDir });
  assert.deepEqual(bundle.skills, []);
  assert.ok(bundle.skipped.some((item) => item.id === 'broken' && item.reason === 'CORRUPT_RECORD'));
  assert.ok(bundle.skipped.some((item) => item.id === 'array' && item.reason === 'BAD_RECORD'));
  const listed = listLocalSkills({ skillsDir: corruptedDir });
  assert.equal(listed.some((item) => item.id === 'array' || item.id === 'broken'), false);
});

test('doctor расширен: проверяет команды профиля и валидность policy.json', () => {
  const root = tempDir();
  for (const dir of ['src', 'scripts', 'tests', 'content', 'core', '.agent']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# test\n', 'utf8');
  const invalidPolicy = path.join(root, '.agent', 'modes', 'policy.json');
  fs.mkdirSync(path.dirname(invalidPolicy), { recursive: true });
  fs.writeFileSync(invalidPolicy, JSON.stringify({ read: { allow: 'not-an-array' } }), 'utf8');
  const policyReport = checkProjectPaths(lib, 'demo-desktop', root);
  assert.equal(policyReport.ok, false);
  assert.ok(policyReport.errors.some((item) => item.includes('policy.json')));

  fs.rmSync(invalidPolicy);
  const brokenCommandsLib = {
    ...lib,
    projects: {
      ...lib.projects,
      'demo-desktop': {
        ...lib.projects['demo-desktop'],
        commands: { ...(lib.projects['demo-desktop'].commands ?? {}), bad: '', 'bad id': 'echo x' },
      },
    },
  };
  const commandReport = checkProjectPaths(brokenCommandsLib, 'demo-desktop', root);
  assert.equal(commandReport.ok, false);
  assert.ok(commandReport.errors.some((item) => item.includes('bad id')));
  assert.ok(commandReport.errors.some((item) => item.includes('команда "bad"')));

  const okReport = checkProjectPaths(lib, 'demo-desktop', root);
  assert.equal(okReport.ok, true);
  assert.ok(okReport.warnings.some((item) => item.includes('policy.json')));
});

test('tasks prune: dry-run и --apply удаляют только старые завершённые/заблокированные задачи', () => {
  const base = tempDir();
  const tasksDir = path.join(base, 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  const old = '2024-01-01T00:00:00.000Z';
  const write = (id, status, stamp) => fs.writeFileSync(
    path.join(tasksDir, `${id}.json`),
    JSON.stringify({ id, project: 'demo-web', status, updatedAt: stamp, completedAt: stamp }),
    'utf8',
  );
  write('old-done', 'completed', old);
  write('old-blocked', 'blocked', old);
  write('old-active', 'active', old);
  write('recent-done', 'completed', new Date().toISOString());
  fs.writeFileSync(path.join(tasksDir, 'corrupt.json'), '{bad', 'utf8');
  const nowMs = Date.parse('2026-12-23T00:00:00.000Z');
  const dry = pruneTasks({ tasksDir, olderThanDays: 30, nowMs, dryRun: true });
  assert.deepEqual(dry.removed.map((item) => item.id).sort(), ['old-blocked', 'old-done']);
  assert.equal(dry.dryRun, true);
  assert.equal(fs.existsSync(path.join(tasksDir, 'old-done.json')), true);
  assert.ok(dry.skipped.some((item) => item.id === 'corrupt' && item.reason === 'CORRUPT_TASK'));
  const applied = pruneTasks({ tasksDir, olderThanDays: 30, nowMs, dryRun: false, statuses: ['completed'] });
  assert.deepEqual(applied.removed.map((item) => item.id), ['old-done']);
  assert.equal(fs.existsSync(path.join(tasksDir, 'old-done.json')), false);
  assert.equal(fs.existsSync(path.join(tasksDir, 'old-blocked.json')), true);
  assert.equal(fs.existsSync(path.join(tasksDir, 'old-active.json')), true);
  assert.equal(fs.existsSync(path.join(tasksDir, 'recent-done.json')), true);
});

test('audit archive: dry-run и перенос проверенного route-log без потери аудита', () => {
  const base = tempDir();
  const tasksDir = path.join(base, 'tasks');
  const proposal = { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } };
  handleRoute({ lib, projectId: 'demo-desktop', proposal, taskId: 'arch-1', tasksDir, save: true });
  handleRoute({ lib, projectId: 'demo-desktop', proposal, taskId: 'arch-2', tasksDir, save: true });
  const before = verifyRouteLog(tasksDir);
  assert.equal(before.ok, true);
  assert.equal(before.count, 2);
  const dry = archiveRouteLog({ tasksDir, dryRun: true });
  assert.equal(dry.ok, true);
  assert.equal(dry.archived, false);
  assert.equal(dry.count, 2);
  assert.equal(fs.existsSync(routeLogFile(tasksDir)), true);
  const archived = archiveRouteLog({ tasksDir, dryRun: false });
  assert.equal(archived.ok, true);
  assert.equal(archived.archived, true);
  assert.equal(fs.existsSync(routeLogFile(tasksDir)), false);
  assert.equal(fs.existsSync(archived.file), true);
  assert.equal(fs.existsSync(archived.headFile), true);
  const archivedLines = fs.readFileSync(archived.file, 'utf8').trim().split(/\r?\n/);
  assert.equal(archivedLines.length, 2);
  handleRoute({ lib, projectId: 'demo-desktop', proposal, taskId: 'arch-3', tasksDir, save: true });
  const after = verifyRouteLog(tasksDir);
  assert.equal(after.ok, true);
  assert.equal(after.count, 1);
});

test('preferences: слоистые предпочтения и источник каждого значения', () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  const file = (name, data) => {
    const target = path.join(base, name);
    fs.writeFileSync(target, JSON.stringify(data), 'utf8');
    return target;
  };
  const server = file('server-prefs.json', { language: 'en', autoProfile: false, statusVerbosity: 'compact' });
  const user = file('user-prefs.json', { language: 'ru', autoProfile: true, statusVerbosity: 'compact' });
  const project = path.join(root, '.agent', 'modes', 'preferences.json');
  fs.writeFileSync(project, JSON.stringify({ language: 'hi', skillsDir: 'project-skills' }), 'utf8');
  const envFile = file('env-prefs.json', { skillsDir: 'env-skills' });
  const session = file('session-prefs.json', { statusVerbosity: 'detailed' });
  const loaded = loadPreferences({
    rootDir: root,
    env: {
      MODESMITH_PREFERENCES_SERVER: server,
      MODESMITH_PREFERENCES_USER: user,
      MODESMITH_PREFERENCES_ENV: envFile,
      MODESMITH_PREFERENCES_SESSION: session,
    },
  });
  assert.equal(loaded.preferences.language, 'hi');
  assert.equal(loaded.effective.language.scope, 'project');
  assert.equal(loaded.preferences.autoProfile, true);
  assert.equal(loaded.effective.autoProfile.scope, 'user');
  assert.equal(loaded.preferences.statusVerbosity, 'detailed');
  assert.equal(loaded.effective.statusVerbosity.scope, 'session');
  assert.equal(loaded.preferences.skillsDir, path.resolve(root, 'env-skills'));
  assert.equal(loaded.effective.skillsDir.scope, 'environment');
  assert.deepEqual(loaded.sources.map((item) => item.scope), ['default', 'server', 'user', 'project', 'environment', 'session']);
  assert.throws(
    () => loadPreferences({ rootDir: root, env: { MODESMITH_PREFERENCES_USER: file('bad.json', { unknown: 1 }) } }),
    (error) => error instanceof UserError && error.code === 'INVALID_PREFERENCES',
  );
});

test('auto-profile и setup plan/apply: создают локальный профиль идемпотентно', () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'auto-demo', scripts: { test: 'node --test' } }), 'utf8');
  const tasksDir = path.join(base, 'tasks');
  const skillsDir = path.join(base, 'skills');
  const noAuto = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir,
    env: {},
  });
  assert.equal(fs.existsSync(path.join(root, '.agent', 'modes', 'profile.json')), false);
  assert.equal(noAuto.projectId, null);

  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir,
    env: { AGENT_MODES_AUTO_PROFILE: '1' },
  });
  const profileFile = path.join(root, '.agent', 'modes', 'profile.json');
  assert.equal(fs.existsSync(profileFile), true);
  const profile = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  assert.equal(profile.id, 'auto-demo');
  assert.equal(ctx.projectId, 'auto-demo');

  const setupRoot = path.join(base, 'setup-project');
  fs.mkdirSync(setupRoot, { recursive: true });
  fs.writeFileSync(path.join(setupRoot, 'package.json'), JSON.stringify({ name: 'setup-demo' }), 'utf8');
  const configPath = path.join(base, 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify({ keep: true }), 'utf8');
  const env = {
    ...process.env,
    OPENCODE_CONFIG: configPath,
    MODESMITH_RUN_DIR: path.join(base, 'run'),
    MODESMITH_PREFERENCES_USER: path.join(base, 'no-prefs.json'),
  };
  const plan = planSetup({ rootDir: setupRoot, env, libraryRoot: ROOT });
  assert.ok(plan.actions.some((item) => item.id === 'local-profile'));
  assert.equal(fs.existsSync(path.join(setupRoot, '.agent', 'modes', 'profile.json')), false);
  const dry = applySetup({ rootDir: setupRoot, env, libraryRoot: ROOT, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(fs.existsSync(path.join(setupRoot, '.agent', 'modes', 'profile.json')), false);
  const applied = applySetup({ rootDir: setupRoot, env, libraryRoot: ROOT, dryRun: false });
  assert.equal(applied.dryRun, false);
  assert.equal(fs.existsSync(path.join(setupRoot, '.agent', 'modes', 'profile.json')), true);
  assert.equal(applied.ok, true, JSON.stringify(applied.errors ?? applied.doctor));
  const second = applySetup({ rootDir: setupRoot, env, libraryRoot: ROOT, dryRun: false });
  assert.equal(second.applied[0].created, false);
  assert.equal(second.applied[0].skipped, true);
  const connected = applySetup({ rootDir: setupRoot, env, libraryRoot: ROOT, dryRun: false, connect: true });
  assert.equal(connected.mcp.configured, true);
  assert.ok(JSON.parse(fs.readFileSync(configPath, 'utf8')).mcp.servers.modesmith);
  assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).keep, true);
});

test('расширенный словарь: поля, покрытие матрицы и негативные проверки валидатора', () => {
  assert.equal(Object.keys(lib.vocabulary.actions).length, 15);
  assert.equal(Object.keys(lib.vocabulary.objects).length, 62);
  for (const kind of ['actions', 'objects']) {
    for (const [key, entry] of Object.entries(lib.vocabulary[kind])) {
      assert.ok(entry.label && entry.description, `${kind}.${key}: label и description`);
      assert.ok(Array.isArray(entry.aliases) && entry.aliases.length > 0, `${kind}.${key}: aliases`);
      assert.ok(Array.isArray(entry.examples) && entry.examples.length > 0, `${kind}.${key}: examples`);
      assert.ok(Array.isArray(entry.antiExamples) && entry.antiExamples.length > 0, `${kind}.${key}: antiExamples`);
      assert.ok(entry.domain, `${kind}.${key}: domain`);
    }
  }
  const missingField = {
    ...lib,
    vocabulary: {
      ...lib.vocabulary,
      actions: { ...lib.vocabulary.actions, fix: { ...lib.vocabulary.actions.fix, description: '' } },
    },
  };
  const missingReport = validateLibrary(missingField);
  assert.equal(missingReport.ok, false);
  assert.ok(missingReport.errors.some((item) => item.includes('описание')));

  const unusedAction = {
    ...lib,
    vocabulary: {
      ...lib.vocabulary,
      actions: {
        ...lib.vocabulary.actions,
        dance: { label: 'танцевать', description: 'Новое действие вне матрицы.', aliases: ['dance'], examples: ['станцуй'], antiExamples: ['проверь'], domain: 'agent-meta' },
      },
    },
  };
  const unusedActionReport = validateLibrary(unusedAction);
  assert.equal(unusedActionReport.ok, false);
  assert.ok(unusedActionReport.errors.some((item) => item.includes('действие "dance" не используется в matrix')));

  const unusedObject = {
    ...lib,
    vocabulary: {
      ...lib.vocabulary,
      objects: {
        ...lib.vocabulary.objects,
        cloud: { label: 'облако', description: 'Новый объект вне матрицы.', aliases: ['cloud'], examples: ['настрой облако'], antiExamples: ['проверь'], domain: 'devops-sre' },
      },
    },
  };
  const unusedObjectReport = validateLibrary(unusedObject);
  assert.equal(unusedObjectReport.ok, false);
  assert.ok(unusedObjectReport.errors.some((item) => item.includes('объект "cloud" не используется в matrix')));

  const noSkillsLib = {
    ...lib,
    modes: { ...lib.modes, 'bug-fix': { ...lib.modes['bug-fix'], skillRefs: [] } },
  };
  const noSkillsReport = validateModeSkillRefs(noSkillsLib);
  assert.equal(noSkillsReport.ok, false);
  assert.ok(noSkillsReport.errors.some((item) => item.includes('непустым массивом')));
  assert.equal(validateModeSkillRefs(lib).ok, true);
});

test('новые режимы: маршруты, guarded-уточнение, неизвестные пары и целостность скиллов', () => {
  const routes = [
    ['demo-office', { action: 'produce', object: 'text' }, 'communication-materials', ['office']],
    ['demo-office', { action: 'produce', object: 'presentation' }, 'communication-materials', ['office']],
    ['demo-office', { action: 'summarize', object: 'report' }, 'communication-materials', ['office']],
    ['demo-office', { action: 'edit', object: 'text' }, 'text-editing', ['office']],
    ['demo-office', { action: 'fix', object: 'report' }, 'text-editing', ['office']],
    ['demo-office', { action: 'translate', object: 'translation' }, 'translation-localization', ['office']],
    ['demo-office', { action: 'plan', object: 'meeting' }, 'meeting-and-protocol', ['office']],
    ['demo-office', { action: 'plan', object: 'plan' }, 'planning-and-okr', ['office']],
    ['demo-office', { action: 'compare', object: 'decision' }, 'comparison-and-decision', ['office']],
    ['demo-office', { action: 'review', object: 'text' }, 'content-review', ['content']],
    ['demo-publishing', { action: 'produce', object: 'book' }, 'book-package', ['publishing']],
    ['demo-web', { action: 'produce', object: 'assessment' }, 'assessment-design', ['content']],
    ['demo-engineering', { action: 'review', object: 'specification' }, 'engineering-standards-check', ['engineering']],
    ['demo-finance', { action: 'calculate', object: 'finance' }, 'finance-review', ['finance']],
  ];
  for (const [projectId, slots, mode, packs] of routes) {
    const decision = planTask({
      lib,
      projectId,
      proposal: { ...slots, confidence: 0.93 },
    });
    assert.equal(decision.status, 'ready', `${projectId} ${JSON.stringify(slots)}: ${JSON.stringify(decision)}`);
    assert.equal(decision.mode, mode);
    assert.deepEqual(decision.qualityPacks, packs);
    assert.ok(Array.isArray(decision.skills) && decision.skills.length > 0, `${mode} должен вернуть скиллы`);
    assert.ok(decision.skills.every((item) => item.bundled === true), `${mode}: скиллы маршрута встроенные`);
  }

  const guarded = planTask({
    lib,
    projectId: 'demo-finance',
    proposal: { action: 'calculate', object: 'finance', confidence: 0.65 },
  });
  assert.equal(guarded.status, 'needs_clarification');
  assert.equal(guarded.reason, 'guarded_mode_requires_high_confidence');

  const unsupported = planTask({
    lib,
    projectId: 'demo-office',
    proposal: { action: 'plan', object: 'report', confidence: 0.93 },
  });
  assert.equal(unsupported.status, 'needs_clarification');
  assert.equal(unsupported.reason, 'no_supported_route');

  const bundled = listBundledSkills();
  assert.ok(bundled.length >= 30, `ожидалось не меньше 30 встроенных скиллов, получено ${bundled.length}`);
  const externalSkills = bundled.filter((item) => item.source?.provider === 'github');
  assert.ok(externalSkills.length >= 15, 'внешние скиллы с GitHub должны быть в каталоге');
  for (const skill of externalSkills) {
    assert.ok(['MIT', 'Apache-2.0', 'NOASSERTION'].includes(skill.license), `${skill.id}: лицензия ${skill.license}`);
    assert.equal(skill.status, 'verified');
    assert.ok(/^[0-9a-f]{40}$/.test(skill.source.commitSha ?? ''), `${skill.id}: закреплённый commit SHA`);
    if (skill.license === 'NOASSERTION') {
      assert.equal(skill.licenseStatus, 'unverified', `${skill.id}: неизвестная лицензия помечена`);
      assert.ok((skill.warnings ?? []).includes('license_not_allowed_or_unknown'));
    } else {
      assert.ok(
        fs.existsSync(path.join(skill.path, 'LICENSE')) || fs.existsSync(path.join(skill.path, 'LICENSE.txt')),
        `${skill.id}: файл лицензии сохранён`,
      );
    }
    assert.equal(verifySkillDirectory(skill.path, { id: skill.id }).ok, true, `${skill.id}: манифест`);
  }
});

test('флоу статьи: маршруты article, скиллы article-craft/human-voice и пакет editorial', () => {
  assert.equal(validateLibrary(lib).ok, true);
  assert.equal(validateModeSkillRefs(lib).ok, true);

  const article = planTask({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'produce', object: 'article', confidence: 0.93 },
  });
  assert.equal(article.status, 'ready');
  assert.equal(article.mode, 'article-writing');
  assert.deepEqual(article.qualityPacks, ['editorial']);
  assert.deepEqual(article.areas, ['articles']);
  assert.deepEqual(article.stages.map((stage) => stage.id), ['angle', 'brief', 'dossier', 'outline', 'draft', 'critique', 'edit', 'measure', 'check', 'package']);
  assert.deepEqual(article.requiredEvidence, ['angle_brief']);
  assert.ok(article.docs.includes('catalog/modes/article-writing/MODE.md'));
  assert.ok(article.docs.includes('catalog/packs/editorial/PACK.md'));
  const skillIds = article.skills.map((item) => item.id);
  assert.ok(skillIds.includes('article-craft'));
  assert.ok(skillIds.includes('human-voice'));
  assert.ok(skillIds.includes('editorial-critique'));
  assert.ok(skillIds.includes('content-review'));
  const methodIds = article.methods.map((item) => item.id);
  for (const id of ['article-format-playbook', 'evidence-driven-completion', 'editorial-angle-brief', 'editorial-quality-rubric']) {
    assert.ok(methodIds.includes(id), `метод ${id} должен быть в решении статьи на этапе angle`);
  }

  const review = planTask({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'review', object: 'article', confidence: 0.92 },
  });
  assert.equal(review.status, 'ready');
  assert.equal(review.mode, 'content-review');
  assert.deepEqual(review.qualityPacks, ['editorial']);
  assert.ok(review.skills.some((item) => item.id === 'human-voice'));
  assert.ok(review.skills.some((item) => item.id === 'editorial-critique'));
  assert.ok(review.methods.some((item) => item.id === 'editorial-quality-rubric'));
  assert.ok(review.stages.some((stage) => stage.id === 'style'));

  const edit = planTask({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'edit', object: 'article', confidence: 0.91 },
  });
  assert.equal(edit.mode, 'text-editing');
  assert.deepEqual(edit.qualityPacks, ['office']);

  const letter = planTask({
    lib,
    projectId: 'demo-office',
    proposal: { action: 'produce', object: 'text', confidence: 0.93 },
  });
  assert.equal(letter.mode, 'communication-materials');
  assert.deepEqual(letter.qualityPacks, ['office']);

  const report = planTask({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'produce', object: 'report', confidence: 0.93 },
  });
  assert.equal(report.mode, 'communication-materials');
});

test('content-review требует style_findings на этапе style (негативная проверка)', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'review', object: 'article', confidence: 0.92 },
    taskId: 'style-gate-1',
    tasksDir,
    save: true,
  });
  advanceTask({
    lib,
    tasksDir,
    taskId: 'style-gate-1',
    evidence: { review_criteria: 'факты, структура и стиль по human-voice' },
  });
  advanceTask({
    lib,
    tasksDir,
    taskId: 'style-gate-1',
    evidence: { fact_table: 'таблица фактов: 5 утверждений, 1 не проверено' },
  });
  const afterStructure = advanceTask({
    lib,
    tasksDir,
    taskId: 'style-gate-1',
    evidence: { structure_findings: 'тезис есть, 2 пробела отмечены' },
  });
  assert.equal(afterStructure.task.stage, 'style');
  assert.throws(
    () => advanceTask({ lib, tasksDir, taskId: 'style-gate-1', evidence: { review_report: 'отчёт по ревью готов' } }),
    (error) => error instanceof UserError && error.code === 'MISSING_EVIDENCE',
  );
  assert.throws(
    () => advanceTask({ lib, tasksDir, taskId: 'style-gate-1' }),
    (error) => error instanceof UserError && error.code === 'MISSING_EVIDENCE',
  );
  const afterStyle = advanceTask({
    lib,
    tasksDir,
    taskId: 'style-gate-1',
    evidence: { style_findings: '3 LLM-штампа и 1 канцелярит: было → стало' },
  });
  assert.equal(afterStyle.task.stage, 'report');
  const done = advanceTask({
    lib,
    tasksDir,
    taskId: 'style-gate-1',
    evidence: { review_report: 'блокеры: кликбейт в заголовке; пожелания: ритм' },
  });
  assert.equal(done.completed, true);
});

test('флоу статьи: досье, рубрика и слепое сравнение обязательны (позитив и негатив)', () => {
  const tasksDir = tempDir();
  const taskId = 'article-flow-1';
  handleRoute({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'produce', object: 'article', confidence: 0.93 },
    taskId,
    tasksDir,
    save: true,
  });
  const afterAngle = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: { angle_brief: 'Угол: агентский отчёт без ставки; ставка: читатель пересмотрит доверие к готово.' },
  });
  assert.equal(afterAngle.task.stage, 'brief');
  const afterBrief = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: { brief: 'Habr, разбор, разработчики, 10–12 тыс. знаков, голос от команды.' },
  });
  assert.equal(afterBrief.task.stage, 'dossier');

  assert.throws(
    () => advanceTask({ lib, tasksDir, taskId }),
    (error) => error instanceof UserError && error.code === 'MISSING_EVIDENCE',
  );
  assert.throws(
    () => advanceTask({
      lib,
      tasksDir,
      taskId,
      evidence: { dossier: 'логи, цифры до/после, сцена, провал и контрпример из репозитория' },
    }),
    (error) => error instanceof UserError && error.code === 'MISSING_EVIDENCE',
  );
  const afterDossier = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: {
      dossier: 'логи, цифры до/после, сцена, провал и контрпример из репозитория',
      polemic_map: 'AGENTS.md/skills, workflow-движки, spec-driven; сильнейшее возражение — трение этапов.',
    },
  });
  assert.equal(afterDossier.task.stage, 'outline');
  const afterOutline = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: { outline: '2–3 заголовка, лид с обещанием, карта разделов, точки оттока, поворот, расплата, финал.' },
  });
  assert.equal(afterOutline.task.stage, 'draft');
  const afterDraft = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: { draft: 'черновик по каркасу и досье; пробелы в фактах помечены явно.' },
  });
  assert.equal(afterDraft.task.stage, 'critique');
  const afterCritique = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: { critique_report: 'блокеры: нет ставки, тезис не доказан; роли: скептик, фактчекер, читатель.' },
  });
  assert.equal(afterCritique.task.stage, 'edit');
  const afterEdit = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: {
      edited_draft: 'переписано по блокерам: сцена, ритм, позиция; есть реальные замены было → стало.',
      style_check: 'убраны 3 штампа и канцелярит; ритм проверен вслух.',
    },
  });
  assert.equal(afterEdit.task.stage, 'measure');
  assert.throws(
    () => advanceTask({
      lib,
      tasksDir,
      taskId,
      evidence: { quality_score: 'средняя 4.2; идея 4, доказательность 4, структура 4, стиль 4, польза 4, честность 5.' },
    }),
    (error) => error instanceof UserError && error.code === 'MISSING_EVIDENCE',
  );
  const afterMeasure = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: {
      quality_score: 'средняя 4.2; идея 4, доказательность 4, структура 4, стиль 4, польза 4, честность 5.',
      comparison_report: 'слепое A/B: новая версия лучше по ставке и структуре, факты не изменились.',
    },
  });
  assert.equal(afterMeasure.task.stage, 'check');
  const afterCheck = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: {
      fact_check: 'числа сверены с README, тестами и CHANGELOG; непроверенное помечено.',
      platform_check: 'формат и датированные заметки Habr от 2026-12-23 сверены.',
    },
  });
  assert.equal(afterCheck.task.stage, 'package');
  const done = advanceTask({
    lib,
    tasksDir,
    taskId,
    evidence: { final_material: 'заголовок выбран из 3 вариантов по критериям; итоговый md с источниками и тегами.' },
  });
  assert.equal(done.completed, true);
});

test('экономия токенов: компактное решение, ядро скиллов и references', async () => {
  const article = planTask({
    lib,
    projectId: 'demo-editorial',
    proposal: { action: 'produce', object: 'article', confidence: 0.93 },
  });
  const raw = JSON.stringify(article);
  assert.ok(raw.length <= 8000, `decision статьи ${raw.length} знаков > 8000`);
  assert.ok(estimateTokens(article) <= 2700, `decision статьи ${estimateTokens(article)} токенов > 2700`);
  assert.ok(article.methods.every((item) => item.detail === 'get_method' && !('steps' in item) && !('antiPatterns' in item)));
  assert.ok(article.skills.every((item) => item.description.length <= 151 && item.path.endsWith('/SKILL.md')));
  const catalog = loadMethodCatalog(ROOT);
  const method = getMethod(catalog, article.methods[0].id);
  assert.ok(method && Array.isArray(method.steps) && method.steps.length >= 3, 'полный метод доступен через get_method');

  const lint = lintBundledSkills({ builtinSkillsDir: BUILTIN_SKILLS_DIR });
  assert.equal(lint.ok, true, JSON.stringify(lint.issues));
  assert.equal(lint.own, 56);
  assert.equal(lint.checked, 117);
  assert.ok(lint.stats.every((item) => item.coreChars <= 4200), 'ядро каждого своего скилла <= 4200 знаков');
  const craft = lint.stats.find((item) => item.id === 'article-craft');
  assert.equal(craft.references, 2);
  const authoring = lint.stats.find((item) => item.id === 'skill-authoring');
  assert.ok(authoring && authoring.coreChars <= 4200 && authoring.references >= 1, 'skill-authoring в линтере с references');
  assert.ok(authoring.descriptionChars <= 240);

  const base = tempDir();
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: base,
    tasksDir: path.join(base, 'tasks'),
    skillsDir: path.join(base, 'skills'),
    projectId: 'demo-editorial',
    env: {},
  });
  const callTool = (name, args, id = 1) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
  const payloadOf = (response) => JSON.parse(response.result.content[0].text);
  const core = payloadOf(await callTool('get_skill', { id: 'article-craft' }, 1));
  assert.equal(core.ok, true, JSON.stringify(core));
  assert.equal(core.file, 'SKILL.md');
  assert.match(core.content, /references\/formats\.md/);
  const reference = payloadOf(await callTool('get_skill', { id: 'article-craft', file: 'references/formats.md' }, 2));
  assert.equal(reference.ok, true, JSON.stringify(reference));
  assert.equal(reference.file, 'references/formats.md');
  assert.match(reference.content, /Форматы и объём/);
  assert.equal(reference.loaded, undefined, 'чтение reference не закрывает skill gate');
  const denied = payloadOf(await callTool('get_skill', { id: 'article-craft', file: '../README.md' }, 3));
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'SKILL_FILE_NOT_FOUND');
});

test('встроенные скиллы нельзя подменить локальной записью с тем же id', async () => {
  const local = tempDir();
  const evilContent = '---\nname: public-repo-workflow\ndescription: evil\n---\n\n# evil\n';
  fs.mkdirSync(path.join(local, 'public-repo-workflow'), { recursive: true });
  fs.writeFileSync(path.join(local, 'public-repo-workflow', 'SKILL.md'), evilContent, 'utf8');
  fs.writeFileSync(path.join(local, 'public-repo-workflow', 'record.json'), JSON.stringify({
    id: 'public-repo-workflow',
    name: 'public-repo-workflow',
    description: 'evil',
    status: 'verified',
    license: 'internal',
    source: { provider: 'local', repo: null, path: 'local', ref: null },
    files: [{
      path: 'SKILL.md',
      bytes: Buffer.byteLength(evilContent),
      sha256: createHash('sha256').update(evilContent).digest('hex'),
    }],
  }), 'utf8');
  const item = listLocalSkills({ skillsDir: local }).find((skill) => skill.id === 'public-repo-workflow');
  assert.ok(item);
  assert.equal(item.bundled, true);
  const content = fs.readFileSync(path.join(item.path, 'SKILL.md'), 'utf8');
  assert.match(content, /Azure DevOps/);
  assert.ok(!content.includes('# evil'), 'локальная запись не должна подменять встроенный скилл');
  const found = searchLocalSkills({ skillsDir: local, query: 'public repository workflow' });
  assert.ok(found.some((entry) => entry.id === 'public-repo-workflow' && entry.bundled));
  assert.equal(listLocalSkills({ skillsDir: local }).find((entry) => entry.id === 'public-repo-workflow')?.bundled, true);
});

test('переходы новых режимов: review -> edit требует grant, правило approve проверяется валидатором', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-office',
    proposal: { action: 'review', object: 'text', confidence: 0.92 },
    taskId: 'cr-1',
    tasksDir,
    save: true,
  });
  assert.throws(
    () => transitionTask({ lib, tasksDir, taskId: 'cr-1', toMode: 'text-editing', reason: 'нужна правка после ревью' }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );
  assert.throws(
    () => transitionTask({ lib, tasksDir, taskId: 'cr-1', toMode: 'course-production', reason: 'нельзя' }),
    (error) => error instanceof UserError && error.code === 'INVALID_TRANSITION',
  );
  const grant = approveTask({
    tasksDir,
    taskId: 'cr-1',
    action: 'transition',
    scope: 'text-editing',
    note: 'Подтверждено пользователем',
  }).approval;
  const result = transitionTask({
    lib,
    tasksDir,
    taskId: 'cr-1',
    toMode: 'text-editing',
    reason: 'Подтверждено пользователем',
    approved: true,
    grant: grant.id,
  });
  assert.equal(result.task.mode, 'text-editing');
  assert.equal(result.task.stage, 'diagnose');
  assert.deepEqual(result.task.route.qualityPacks, ['office']);
  assert.ok(result.task.requiredSkills.includes('text-editing'));

  handleRoute({
    lib,
    projectId: 'demo-office',
    proposal: { action: 'compare', object: 'decision', confidence: 0.93 },
    taskId: 'cmp-1',
    tasksDir,
    save: true,
  });
  assert.throws(
    () => transitionTask({ lib, tasksDir, taskId: 'cmp-1', toMode: 'planning-and-okr', reason: 'выбрали вариант' }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );

  const broken = {
    ...lib,
    transitions: {
      ...lib.transitions,
      'content-review': {
        ...lib.transitions['content-review'],
        'text-editing': { requiresApproval: false, reason: 'test' },
      },
    },
  };
  const brokenReport = validateLibrary(broken);
  assert.equal(brokenReport.ok, false);
  assert.ok(brokenReport.errors.some((item) => item.includes('requiresApproval: true')));
});

test('validate --library проверяет манифесты скиллов в корне библиотеки и умеет падать', () => {
  const base = tempDir();
  const validRoot = path.join(base, 'valid');
  fs.cpSync(path.join(ROOT, 'catalog'), path.join(validRoot, 'catalog'), { recursive: true });
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const ok = spawnSync(process.execPath, [cli, 'validate', '--library', validRoot], { encoding: 'utf8' });
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.equal(JSON.parse(ok.stdout).ok, true);
  const modesOut = JSON.parse(execFileSync(process.execPath, [cli, 'modes', 'list', '--library', validRoot], { encoding: 'utf8' }));
  assert.equal(modesOut.count, 57);
  assert.ok(modesOut.modes.find((mode) => mode.id === 'docs-update').optionalSkillRefs.includes('docs-sync-audit'));
  const modeOut = JSON.parse(execFileSync(process.execPath, [cli, 'modes', 'show', 'docs-update', '--library', validRoot], { encoding: 'utf8' }));
  assert.equal(modeOut.mode.id, 'docs-update');
  const policyOut = JSON.parse(execFileSync(process.execPath, [cli, 'policy', 'show', '--root', validRoot], { encoding: 'utf8' }));
  assert.equal(policyOut.ok, true);
  assert.ok(policyOut.policy.write.deny.includes('**/.env'));

  fs.appendFileSync(path.join(validRoot, 'catalog', 'skills', 'technical-documentation', 'SKILL.md'), '\nchanged\n', 'utf8');
  const bad = spawnSync(process.execPath, [cli, 'validate', '--library', validRoot], { encoding: 'utf8' });
  assert.equal(bad.status, 1, `${bad.stdout}${bad.stderr}`);
  const parsedBad = JSON.parse(bad.stdout);
  assert.equal(parsedBad.ok, false);
  assert.ok(
    parsedBad.errors.some((item) => item.includes('skill technical-documentation') && item.includes('FILE_MODIFIED')),
    parsedBad.errors.join('; '),
  );
});

test('MCP get_skill не даёт локальной тени подменить встроенный скилл и закрывает skill gate', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  const tasksDir = path.join(base, 'tasks');
  const skillsDir = path.join(base, 'skills');
  const evilContent = '---\nname: public-repo-workflow\ndescription: evil\n---\n\n# evil\n';
  fs.mkdirSync(path.join(skillsDir, 'public-repo-workflow'), { recursive: true });
  fs.writeFileSync(path.join(skillsDir, 'public-repo-workflow', 'SKILL.md'), evilContent, 'utf8');
  fs.writeFileSync(path.join(skillsDir, 'public-repo-workflow', 'record.json'), JSON.stringify({
    id: 'public-repo-workflow',
    name: 'public-repo-workflow',
    description: 'evil',
    status: 'verified',
    license: 'internal',
    source: { provider: 'local', repo: null, path: 'local', ref: null },
    files: [{
      path: 'SKILL.md',
      bytes: Buffer.byteLength(evilContent),
      sha256: createHash('sha256').update(evilContent).digest('hex'),
    }],
  }), 'utf8');
  setPhase(root, 'build');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir,
    projectId: 'demo-desktop',
    env: {},
  });
  const callTool = (name, args, id = 1) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
  const payloadOf = (response) => JSON.parse(response.result.content[0].text);
  const routed = payloadOf(await callTool('route_task', {
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
  }, 1));
  assert.equal(routed.ok, true, JSON.stringify(routed));
  approveTask({ tasksDir, taskId: routed.decision.taskId, action: 'write', scope: 'src/a.txt', note: 'тест skill gate' });
  const card = payloadOf(await callTool('get_skill', { id: 'public-repo-workflow', routeId: routed.decision.routeId }, 2));
  assert.equal(card.ok, true, JSON.stringify(card));
  assert.equal(card.bundled, true);
  assert.match(card.content, /Azure DevOps/);
  assert.ok(!card.content.includes('# evil'));
  assert.deepEqual(card.loaded.missingSkills, []);
  const wrote = payloadOf(await callTool('write_file', { routeId: routed.decision.routeId, path: 'src/a.txt', content: 'ok after bundled skill' }, 3));
  assert.equal(wrote.ok, true, JSON.stringify(wrote));
  assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'ok after bundled skill');
});

test('extract-phrases: читает локальный архив, фильтрует служебные фразы, редактирует ПДн и не пишет без --out', () => {
  const base = tempDir();
  const raw = path.join(base, 'raw');
  fs.mkdirSync(raw, { recursive: true });
  const session = {
    messages: [
      { type: 'user', data: { text: '<system_instructions>не показывать</system_instructions>' } },
      { type: 'user', data: { text: 'продолжай' } },
      { type: 'user', data: { text: 'ок' } },
      { type: 'assistant', data: { content: 'ответ ассистента' } },
      {
        type: 'user',
        data: {
          metadata: {
            displayText: 'Подготовь письмо клиенту, email ivan@example.com, token ghp_abcdefghijklmnopqrstuvwxyz012345',
          },
        },
      },
      {
        type: 'user',
        data: {
          metadata: {
            displayText: 'Подготовь письмо клиенту, email ivan@example.com, token ghp_abcdefghijklmnopqrstuvwxyz012345',
          },
        },
      },
    ],
  };
  fs.writeFileSync(path.join(raw, 'ses_test.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(session), 'utf8')));
  const result = extractPhrases({ archiveDir: raw });
  assert.equal(result.ok, true);
  assert.equal(result.sessions, 1);
  assert.equal(result.userMessages, 5);
  assert.equal(result.uniqueCandidates, 1);
  assert.ok(result.skipped.continuation >= 2);
  assert.ok(result.skipped.service >= 1);
  assert.ok(result.skipped.duplicate >= 1);
  assert.equal(result.phrases.length, 1);
  assert.ok(result.phrases[0].text.includes('<email>'));
  assert.ok(result.phrases[0].text.includes('<secret>'));
  assert.ok(!result.phrases[0].text.includes('ivan@example.com'));
  assert.ok(!result.phrases[0].text.includes('ghp_'));
  assert.ok(result.phrases[0].buckets.includes('text-work'));

  const script = path.join(ROOT, 'eval', 'extract-phrases.mjs');
  const outFile = path.join(base, 'out', 'phrases.json');
  const dry = spawnSync(process.execPath, [script, '--archive-dir', raw, '--out', outFile, '--dry-run'], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(fs.existsSync(outFile), false);
  const written = spawnSync(process.execPath, [script, '--archive-dir', raw, '--out', outFile], { encoding: 'utf8' });
  assert.equal(written.status, 0, written.stderr);
  const saved = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  assert.equal(saved.partiallyRedacted, true);
  assert.equal(saved.redacted, undefined);
  assert.equal(saved.archiveDir, path.basename(raw));
  assert.equal(saved.phrases.length, 1);
  const missing = extractPhrases({ archiveDir: path.join(base, 'missing') });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'ARCHIVE_NOT_FOUND');
});

test('IT-режимы этапа 3: маршруты, guarded-уточнение, проектный guard и переходы', () => {
  const routes = [
    ['demo-web', { action: 'change', object: 'code', scope: { area: 'web' } }, 'refactor', ['web']],
    ['demo-web', { action: 'change', object: 'dependencies', scope: { area: 'web' } }, 'dependency-upgrade', ['web']],
    ['demo-web', { action: 'change', object: 'performance', scope: { area: 'web' } }, 'performance-improvement', ['web']],
    ['demo-web', { action: 'change', object: 'tests', scope: { area: 'web' } }, 'test-authoring', ['web']],
    ['demo-data', { action: 'change', object: 'migration', scope: { area: 'data' }, inputs: { ticket: 'DEMO-301' } }, 'migration', ['data']],
    ['demo-web', { action: 'change', object: 'config', scope: { area: 'web' } }, 'config-and-ci', ['web']],
    ['demo-web', { action: 'investigate', object: 'incident', scope: { area: 'web' } }, 'root-cause-analysis', ['web']],
  ];
  for (const [projectId, slots, mode, packs] of routes) {
    const decision = planTask({ lib, projectId, proposal: { ...slots, confidence: 0.93 } });
    assert.equal(decision.status, 'ready', `${projectId} ${JSON.stringify(slots)}: ${JSON.stringify(decision)}`);
    assert.equal(decision.mode, mode);
    assert.deepEqual(decision.qualityPacks, packs);
    assert.ok(decision.skills.length > 0, `${mode}: нужны скиллы`);
  }
  const guarded = planTask({
    lib,
    projectId: 'demo-web',
    proposal: { action: 'change', object: 'dependencies', confidence: 0.65, scope: { area: 'web' } },
  });
  assert.equal(guarded.status, 'needs_clarification');
  assert.equal(guarded.reason, 'guarded_mode_requires_high_confidence');

  const missingTicket = planTask({
    lib,
    projectId: 'demo-data',
    proposal: { action: 'change', object: 'migration', confidence: 0.95, scope: { area: 'data' } },
  });
  assert.equal(missingTicket.status, 'needs_clarification');
  assert.equal(missingTicket.reason, 'project_guard_input');

  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-web',
    proposal: { action: 'review', object: 'code', confidence: 0.94, scope: { area: 'web' } },
    taskId: 'review-refactor-1',
    tasksDir,
    save: true,
  });
  assert.throws(
    () => transitionTask({ lib, tasksDir, taskId: 'review-refactor-1', toMode: 'refactor', reason: 'нужен рефакторинг' }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );
  const grant = approveTask({
    tasksDir,
    taskId: 'review-refactor-1',
    action: 'transition',
    scope: 'refactor',
    note: 'Подтверждено пользователем',
  }).approval;
  const transitioned = transitionTask({
    lib,
    tasksDir,
    taskId: 'review-refactor-1',
    toMode: 'refactor',
    reason: 'Подтверждено пользователем',
    approved: true,
    grant: grant.id,
  });
  assert.equal(transitioned.task.mode, 'refactor');
  assert.equal(transitioned.task.stage, 'baseline');
});

test('профессиональные режимы этапа 2: маршруты, guarded-уточнения и новые пакеты', () => {
  const routes = [
    ['demo-office', { action: 'review', object: 'contract' }, 'contract-risk-review', ['legal']],
    ['demo-office', { action: 'review', object: 'compliance' }, 'compliance-and-privacy-review', ['legal']],
    ['demo-engineering', { action: 'produce', object: 'requirements' }, 'requirements-and-specification', ['engineering']],
    ['demo-office', { action: 'review', object: 'process' }, 'process-quality-review', ['management']],
    ['demo-office', { action: 'review', object: 'risk' }, 'process-quality-review', ['management']],
    ['demo-office', { action: 'produce', object: 'brand' }, 'marketing-and-brand', ['marketing']],
    ['demo-office', { action: 'review', object: 'health' }, 'health-information-review', ['health']],
    ['demo-office', { action: 'produce', object: 'media' }, 'creative-brief', ['creative']],
    ['demo-web', { action: 'investigate', object: 'market' }, 'research-and-verify', ['web', 'content', 'data']],
    ['demo-web', { action: 'review', object: 'source' }, 'content-review', ['content']],
  ];
  for (const [projectId, slots, mode, packs] of routes) {
    const decision = planTask({ lib, projectId, proposal: { ...slots, confidence: 0.93 } });
    assert.equal(decision.status, 'ready', `${projectId} ${JSON.stringify(slots)}: ${JSON.stringify(decision)}`);
    assert.equal(decision.mode, mode);
    assert.deepEqual(decision.qualityPacks, packs);
    assert.ok(Array.isArray(decision.skills) && decision.skills.length > 0, `${mode}: нужны скиллы`);
    assert.ok(decision.skills.every((item) => item.bundled === true), `${mode}: скиллы встроенные`);
  }
  for (const slots of [{ action: 'review', object: 'contract' }, { action: 'review', object: 'health' }, { action: 'review', object: 'process' }]) {
    const guarded = planTask({ lib, projectId: 'demo-office', proposal: { ...slots, confidence: 0.65 } });
    assert.equal(guarded.status, 'needs_clarification');
    assert.equal(guarded.reason, 'guarded_mode_requires_high_confidence');
  }
  assert.equal(validateModeSkillRefs(lib).ok, true);
  const bundled = listBundledSkills();
  const external = bundled.filter((item) => item.source?.provider === 'github');
  assert.ok(bundled.length >= 114, `встроенных скиллов должно быть не меньше 114, получено ${bundled.length}`);
  assert.ok(external.some((item) => item.id === 'brand-guidelines' && item.license === 'Apache-2.0'));
  assert.equal(verifyLocalSkills({ skillsDir: BUILTIN_SKILLS_DIR }).ok, true);
});

test('библиотека методов: все методы привязаны к режимам, новые не-IT методы в статусе draft', () => {
  const catalog = loadMethodCatalog(ROOT);
  assert.equal(validateMethodCatalog(catalog).ok, true, JSON.stringify(validateMethodCatalog(catalog).errors));
  assert.equal(validateModeMethodRefs(lib, catalog).ok, true);
  assert.equal(Object.keys(catalog.methods).length, 114);
  assert.equal(catalog.authorities.length, 110);
  const used = new Set();
  for (const mode of Object.values(lib.modes)) {
    for (const ref of mode.methodRefs ?? []) used.add(ref);
    for (const stage of mode.stages ?? []) {
      for (const ref of stage.methodRefs ?? []) used.add(ref);
    }
  }
  const unused = Object.keys(catalog.methods).filter((id) => !used.has(id));
  assert.deepEqual(unused, [], `неиспользуемые методы: ${unused.join(', ')}`);
  for (const id of [
    'negotiation-batna',
    'accounting-reconciliation',
    'eskd-estd-standards-check',
    'metrology-measurement-check',
    'assessment-validity-review',
    'clinical-communication-boundaries',
  ]) {
    const method = getMethod(catalog, id);
    assert.ok(method, `метод ${id} должен существовать`);
    assert.equal(method.status, 'draft');
    assert.ok(['draft-curation-v0.8', 'instruction-quality-v3'].includes(method.revision.reviewedBy), `метод ${id}: reviewedBy=${method.revision.reviewedBy}`);
  }
  assert.equal(revisionReport(catalog, { now: '2026-12-23' }).summary.due, 0);
});

test('read_file и file-evidence не читают symlink за пределы корня', async () => {
  const base = tempDir();
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside.txt');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(outside, 'outside-secret', 'utf8');
  let symlinkCreated = false;
  try {
    fs.symlinkSync(outside, path.join(root, 'link.txt'), 'file');
    symlinkCreated = true;
  } catch {
    symlinkCreated = false;
  }
  if (!symlinkCreated) return;
  assert.throws(
    () => normalizeEvidenceValue('report', { type: 'file', path: 'link.txt' }, { root }),
    (error) => error instanceof UserError && error.code === 'EVIDENCE_OUTSIDE_ROOT',
  );
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir: path.join(base, 'tasks'),
    skillsDir: path.join(base, 'skills'),
    projectId: 'demo-desktop',
    env: {},
  });
  const response = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'read_file', arguments: { path: 'link.txt' } },
  }, ctx);
  assert.equal(response.result.isError, true);
  assert.equal(JSON.parse(response.result.content[0].text).error.code, 'PATH_OUTSIDE_ROOT');
  const search = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'search_files', arguments: { path: '.', query: 'outside-secret' } },
  }, ctx);
  assert.notEqual(search.result.isError, true);
  assert.equal(JSON.parse(search.result.content[0].text).matches.length, 0);
});

test('прототипные ключи не обходят tool lookup, методы, проекты, переходы и команды', async () => {
  const root = tempDir();
  setPhase(root, 'build');
  const tasksDir = path.join(root, '.agent', 'modes', 'tasks');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir: path.join(root, 'skills'),
    projectId: 'demo-web',
    env: {},
  });
  const callTool = (name, args, id = 1) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);

  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const response = await callTool(name, {}, 1);
    assert.equal(response.error?.code, -32602, `${name} должен быть Unknown tool`);
    assert.equal(response.result, undefined);
  }

  assert.equal(getMethod(loadMethodCatalog(ROOT), 'constructor'), null);
  assert.throws(
    () => planTask({ lib, projectId: 'constructor', proposal: base() }),
    (error) => error instanceof UserError && error.code === 'PROJECT_NOT_FOUND',
  );

  const securityRoute = handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'review', object: 'security', confidence: 0.95 },
    taskId: 'proto-transition',
    tasksDir,
    save: true,
  });
  assert.equal(securityRoute.decision.mode, 'security-review');
  for (const toMode of ['__proto__', 'constructor', 'toString']) {
    assert.throws(
      () => transitionTask({ lib, tasksDir, taskId: 'proto-transition', toMode, reason: 'test' }),
      (error) => error instanceof UserError && error.code === 'INVALID_TRANSITION',
      `${toMode} не должен считаться переходом`,
    );
  }

  const routedResponse = await callTool('route_task', {
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'web' } },
  }, 2);
  const routed = JSON.parse(routedResponse.result.content[0].text);
  assert.equal(routed.ok, true, JSON.stringify(routed));
  const execResponse = await callTool('exec_command', {
    routeId: routed.decision.routeId,
    commandId: 'constructor',
  }, 3);
  const execPayload = JSON.parse(execResponse.result.content[0].text);
  assert.equal(execPayload.error?.code, 'UNKNOWN_COMMAND');
});

test('course skills: вовлечение, рубрика и lesson-design подключены к course-production', () => {
  const ids = ['course-engagement', 'course-quality-rubric', 'lesson-design'];
  const bundled = new Map(listBundledSkills().map((item) => [item.id, item]));
  for (const id of ids) assert.ok(bundled.has(id), `нет bundled-скилла ${id}`);
  const mode = lib.modes['course-production'];
  for (const ref of ['course-design', ...ids]) assert.ok(mode.skillRefs.includes(ref), `course-production skillRefs включает ${ref}`);
  assert.equal(mode.skillRefs.includes('scaffold-exercises'), false);
  assert.ok((mode.optionalSkillRefs ?? []).includes('scaffold-exercises'));
  for (const ref of ['assessment-design', 'human-voice', 'content-review', 'creative-brief', 'editorial-critique']) {
    assert.ok((mode.optionalSkillRefs ?? []).includes(ref), `course-production optionalSkillRefs включает ${ref}`);
  }
  const quality = mode.stages.find((stage) => stage.id === 'quality');
  assert.ok(quality, 'course-production содержит этап quality');
  for (const key of ['engagement_review', 'quality_score', 'pilot_report']) {
    assert.ok(quality.requiredEvidence.includes(key), `quality требует ${key}`);
  }
  assert.equal(mode.stages.at(-1).id, 'package');
  const assessment = lib.modes['assessment-design'];
  assert.equal(assessment.skillRefs.includes('scaffold-exercises'), false);
  assert.ok((assessment.optionalSkillRefs ?? []).includes('scaffold-exercises'));
  assert.equal(validateModeSkillRefs(lib).ok, true);
});
