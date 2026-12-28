import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLibrary, initLocalProfile } from '../src/registry.mjs';
import { advanceTask, approveTask, loadTask, recordLoadedSkill, trustedApprovals, saveTask, taskBackupsDir } from '../src/tasks.mjs';
import { setPhase, resolvePhase, phaseAllowsBuild } from '../src/phase.mjs';
import { loadEffectivePolicy, policyFile, evaluateCommand } from '../src/policy.mjs';
import { createAgentModesContext, handleJsonRpc } from '../src/mcp.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';
import { loadMethodCatalog, revisionReport, searchMethods } from '../src/methods.mjs';
import { decideRoute } from '../src/router.mjs';
import { connectOpencode } from '../src/ops.mjs';
import { approvalStatus, initApprovalSecret, readApprovalSecret, verifyApprovalSecret } from '../src/approval-auth.mjs';
import { rollbackLastWrite, rollbackChangeSet } from '../src/gateway.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = loadLibrary(ROOT);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-workflow-'));
}

function jsonRpc(ctx, name, args = {}, id = 1) {
  return handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx).then((response) => JSON.parse(response.result.content[0].text));
}

test('workflow fixes: explicit AGENT_MODES_PHASE works without client detection', () => {
  const root = tempDir();
  try {
    const caps = detectCapabilities({
      rootDir: root,
      env: { AGENT_MODES_PHASE: 'build' },
      probe: () => ({ available: false, configured: false }),
    });
    assert.equal(caps.external, true);
    assert.equal(caps.capabilities.phase.external, true);
    assert.equal(caps.capabilities.phase.owner, 'env');
    assert.equal(caps.capabilities.phase.phase, 'build');
    assert.equal(caps.capabilities.phase.source, 'env:AGENT_MODES_PHASE');
    assert.equal(phaseAllowsBuild(resolvePhase(root, caps)), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workflow fixes: init-profile creates policy exec.allow for auto-profile commands and publish alias', () => {
  const root = tempDir();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      name: 'workflow-demo',
      scripts: { test: 'node --test', build: 'node build.js', 'publish:release': 'node publish.js' },
    }), 'utf8');
    const created = initLocalProfile({ rootDir: root });
    assert.equal(created.created, true);
    assert.equal(created.profile.commands.publish, 'npm run publish:release');
    assert.equal(created.policy.created, true);
    assert.equal(created.profile.approvalPolicy.ownerGate, true);
    assert.ok(created.profile.approvalPolicy.requiresApprovalFor.includes('write'));
    for (const id of ['test', 'build', 'local-exec']) {
      assert.equal(created.profile.approvalPolicy.requiresApprovalFor.includes(id), false, `auto-profile does not gate ${id} by default`);
    }
    const policy = JSON.parse(fs.readFileSync(policyFile(root), 'utf8'));
    for (const id of ['test', 'build', 'publish']) {
      assert.ok(policy.exec.allow.includes(id), `exec.allow includes ${id}`);
      assert.equal(evaluateCommand(loadEffectivePolicy(root).policy, {
        commandId: id,
        command: created.profile.commands[id],
      }).allowed, true, `command ${id} allowed by auto policy`);
    }
    const caps = detectCapabilities({
      rootDir: root,
      env: { MODESMITH_APPROVAL_FILE: path.join(root, 'missing-approval.json') },
      probe: () => ({ available: false, configured: false }),
    });
    assert.equal(caps.capabilities.policy.exists, true);
    assert.ok(caps.capabilities.policy.execAllow.includes('test'));
    assert.equal(caps.capabilities.approvals.secret.configured, false);
    assert.match(caps.capabilities.approvals.secret.setupCommand, /approval init/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workflow fixes: write scope list grants multiple exact files and burns each scope once', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    assert.equal(routed.ok, true, JSON.stringify(routed));
    const { taskId, routeId } = routed.decision;
    for (const id of ['public-repo-workflow']) {
      recordLoadedSkill({ tasksDir, routeId, skillId: id });
    }
    const requested = await jsonRpc(ctx, 'request_approval', {
      taskId,
      routeId,
      action: 'write',
      scope: 'src/a.txt, src/b.txt',
    }, 2);
    assert.equal(requested.ok, true, JSON.stringify(requested));
    assert.equal(requested.request.scope, 'src/a.txt, src/b.txt');
    assert.equal(requested.approvalSetupRequired, true);
    assert.match(requested.instruction, /approval['\s]+init/);
    assert.match(requested.scopeHint, /список|точн/i);
    approveTask({
      tasksDir,
      taskId,
      action: 'write',
      scope: requested.request.scope,
      requestId: requested.request.id,
      grantedBy: 'cli',
    });
    const first = await jsonRpc(ctx, 'write_file', { routeId, path: 'src/a.txt', content: 'a' }, 3);
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await jsonRpc(ctx, 'write_file', { routeId, path: 'src/b.txt', content: 'b' }, 4);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.grantId, first.grantId);
    const third = await jsonRpc(ctx, 'write_file', { routeId, path: 'src/c.txt', content: 'c' }, 5);
    assert.equal(third.ok, false);
    assert.equal(third.error.code, 'APPROVAL_REQUIRED');
    assert.equal(third.error.details.action, 'write');
    assert.equal(third.error.details.scope, 'src/c.txt');
    const grants = trustedApprovals(tasksDir, taskId);
    assert.ok(grants[0].consumedAt, 'grant is consumed after all exact paths are used');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: test action alias, verify reuse and briefing commandId', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['test'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.test = `node -e "console.log('ok')"`;
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки описаны.' },
    }, 2)).ok, true);
    // Этап implement: запускаем тест с действием test (алиас local-exec), затем сдаём implement.
    const requested = await jsonRpc(ctx, 'request_approval', {
      taskId, routeId, action: 'test', scope: 'test',
    }, 4);
    assert.equal(requested.ok, true, JSON.stringify(requested));
    approveTask({
      tasksDir, taskId, action: 'test', scope: 'test', requestId: requested.request.id, grantedBy: 'cli',
    });
    const testRun = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 5);
    assert.equal(testRun.ok, true, JSON.stringify(testRun));
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { changes: 'Изменения внесены в src/demo.js.' },
    }, 3)).ok, true);
    // Этап verify: брифинг предлагает один вызов advance_task с commandId, а advance_task переиспользует тест implement-этапа.
    const brief = await jsonRpc(ctx, 'get_stage_briefing', { routeId }, 6);
    assert.equal(brief.ok, true, JSON.stringify(brief));
    assert.equal(brief.nextStep.evidenceCommands[0].suggestedCommandId, 'test');
    assert.equal(brief.nextStep.advanceWith.commandId, 'test');
    const done = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence: {} }, 7);
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.nextStage.id, 'review');
    const stored = loadTask(tasksDir, taskId);
    assert.equal(stored.evidence['feature-delivery:verify'].values.test_result.command, 'gateway_exec:test');
    assert.equal(stored.history.filter((item) => item.event === 'gateway_exec').length, 1);
    assert.equal(stored.history.some((item) => item.event === 'gateway_write'), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: exec_command publish routes to publish_command and gateway_publish', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['publish'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.publish = `node -e "console.log('published')"`;
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'release', object: 'release', confidence: 0.93 },
    }, 1);
    assert.equal(routed.ok, true, JSON.stringify(routed));
    const { taskId, routeId } = routed.decision;
    for (const id of ['public-repo-workflow', 'release-publishing']) {
      recordLoadedSkill({ tasksDir, routeId, skillId: id });
    }
    const requested = await jsonRpc(ctx, 'request_approval', {
      taskId, routeId, action: 'publish', scope: 'publish',
    }, 2);
    assert.equal(requested.ok, true, JSON.stringify(requested));
    const grant = approveTask({
      tasksDir, taskId, action: 'publish', scope: 'publish', requestId: requested.request.id, grantedBy: 'cli',
    }).approval;
    const published = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'publish' }, 3);
    assert.equal(published.ok, true, JSON.stringify(published));
    assert.equal(published.grantId, grant.id);
    const task = loadTask(tasksDir, taskId);
    assert.equal(task.history.some((item) => item.event === 'gateway_publish'), true);
    assert.equal(task.history.some((item) => item.event === 'gateway_exec'), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: advance_task does not reuse test evidence before a gateway_rollback', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки описаны.' },
    }, 2)).ok, true);
    const task = loadTask(tasksDir, taskId);
    task.history.push(
      { at: new Date(Date.now() - 3000).toISOString(), event: 'gateway_exec', routeId, commandId: 'test', exitCode: 0, timedOut: false, outputPreview: 'ok' },
      { at: new Date(Date.now() - 2000).toISOString(), event: 'gateway_write', routeId, writeId: 'w-1', path: 'src/a.js' },
      { at: new Date(Date.now() - 1000).toISOString(), event: 'gateway_rollback', routeId, writeId: 'w-1', path: 'src/a.js' },
    );
    // Завершаем implement и переходим на verify; тест был до rollback и не должен переиспользоваться.
    saveTask(tasksDir, task);
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { changes: 'Изменения внесены в src/a.js.' },
    }, 3)).ok, true);
    const denied = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence: {} }, 4);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'GATEWAY_EVIDENCE_REQUIRED');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: a write approval action is not reused as a commandId alias', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['write'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.write = `node -e "console.log('command-ran')"`;
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    approveTask({ tasksDir, taskId, action: 'write', scope: '*', grantedBy: 'cli' });
    const denied = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'write' }, 2);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'APPROVAL_REQUIRED');
    assert.equal(trustedApprovals(tasksDir, taskId)[0].consumedAt, null, 'write grant stays intact');
    approveTask({ tasksDir, taskId, action: 'local-exec', scope: 'write', grantedBy: 'cli' });
    const ok = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'write' }, 3);
    assert.equal(ok.ok, true, JSON.stringify(ok));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: edit_file патчит файл через шлюз, не жжёт грант при ошибке и откатывается', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    const file = path.join(root, 'src', 'a.txt');
    fs.writeFileSync(file, 'alpha\nbeta\nbeta\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const noGrant = await jsonRpc(ctx, 'edit_file', {
      routeId, path: 'src/a.txt', edits: [{ oldText: 'alpha', newText: 'gamma' }],
    }, 2);
    assert.equal(noGrant.ok, false);
    assert.equal(noGrant.error.code, 'APPROVAL_REQUIRED');
    assert.equal(noGrant.error.details.action, 'write');
    assert.equal(fs.readFileSync(file, 'utf8'), 'alpha\nbeta\nbeta\n');
    const grant = approveTask({
      tasksDir, taskId, action: 'write', scope: 'src/a.txt', grantedBy: 'cli',
    }).approval;
    const ambiguous = await jsonRpc(ctx, 'edit_file', {
      routeId, path: 'src/a.txt', edits: [{ oldText: 'beta', newText: 'B' }],
    }, 3);
    assert.equal(ambiguous.ok, false);
    assert.equal(ambiguous.error.code, 'EDIT_AMBIGUOUS');
    assert.equal(fs.readFileSync(file, 'utf8'), 'alpha\nbeta\nbeta\n');
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null, 'ошибка правки не сжигает грант');
    const edited = await jsonRpc(ctx, 'edit_file', {
      routeId,
      path: 'src/a.txt',
      edits: [
        { oldText: 'alpha', newText: 'gamma' },
        { oldText: 'beta', newText: 'B', all: true },
      ],
    }, 4);
    assert.equal(edited.ok, true, JSON.stringify(edited));
    assert.equal(edited.editsCount, 2);
    assert.equal(fs.readFileSync(file, 'utf8'), 'gamma\nB\nB\n');
    const stored = loadTask(tasksDir, taskId);
    assert.ok(stored.history.some((item) => item.event === 'gateway_edit' && item.editsCount === 2));
    const rolled = rollbackLastWrite({
      lib: ctx.lib,
      tasksDir,
      taskId,
      rootDir: root,
      boundProjectId: 'demo-desktop',
      policy: loadEffectivePolicy(root).policy,
      writeId: edited.writeId,
    });
    assert.equal(rolled.restored, true);
    assert.equal(fs.readFileSync(file, 'utf8'), 'alpha\nbeta\nbeta\n');
    const missing = await jsonRpc(ctx, 'edit_file', {
      routeId, path: 'src/missing.txt', edits: [{ oldText: 'a', newText: 'b' }],
    }, 5);
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'NOT_FOUND');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: повторный get_stage_briefing не пересылает контент уже загруженных скиллов', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  try {
    fs.mkdirSync(root, { recursive: true });
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const first = await jsonRpc(ctx, 'get_stage_briefing', { routeId: routed.decision.routeId }, 2);
    assert.equal(first.ok, true, JSON.stringify(first));
    const firstSkill = first.skills.find((item) => item.id === 'public-repo-workflow');
    assert.match(firstSkill.content, /Azure DevOps/);
    const second = await jsonRpc(ctx, 'get_stage_briefing', { routeId: routed.decision.routeId }, 3);
    assert.equal(second.ok, true, JSON.stringify(second));
    const secondSkill = second.skills.find((item) => item.id === 'public-repo-workflow');
    assert.equal(secondSkill.content, undefined);
    assert.equal(secondSkill.contentOmitted, true);
    assert.equal(secondSkill.loaded.alreadyLoaded, true);
    assert.equal(secondSkill.loaded.recorded, false);
    assert.equal(second.checklist.canWrite, true);
    assert.ok(JSON.stringify(second).length < JSON.stringify(first).length);
    const reloaded = await jsonRpc(ctx, 'get_skill', { id: 'public-repo-workflow', routeId: routed.decision.routeId }, 4);
    assert.match(reloaded.content, /Azure DevOps/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: read_range и search_regex читают только разрешённый диапазон и ищут с контекстом/glob', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'sample.txt'), 'one\ntwo\nThree\nfour\nfive\n', 'utf8');
    fs.writeFileSync(path.join(root, 'src', 'other.js'), 'const Three = 1;\n', 'utf8');
    const bigLines = Array.from({ length: 6000 }, (_, index) => `line-${index + 1}-${'x'.repeat(40)}`);
    fs.writeFileSync(path.join(root, 'src', 'big.txt'), `${bigLines.join('\n')}\n`, 'utf8');
    fs.writeFileSync(path.join(root, 'src', 'empty.txt'), '', 'utf8');
    fs.writeFileSync(path.join(root, '.env'), 'TOP_SECRET_VALUE\n', 'utf8');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const range = await jsonRpc(ctx, 'read_range', { path: 'src/sample.txt', startLine: 2, endLine: 4, numbers: true }, 1);
    assert.equal(range.ok, true, JSON.stringify(range));
    assert.equal(range.linesReturned, 3);
    assert.equal(range.totalLines, 5);
    assert.equal(range.endLine, 4);
    assert.match(range.content, /^3: Three\n4: four$/m);
    const overflow = await jsonRpc(ctx, 'read_range', { path: 'src/sample.txt', startLine: 10, endLine: 12 }, 2);
    assert.equal(overflow.ok, true);
    assert.equal(overflow.linesReturned, 0);
    assert.equal(overflow.content, '');
    const denied = await jsonRpc(ctx, 'read_range', { path: '.env', startLine: 1, endLine: 1 }, 3);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'POLICY_DENIED');
    const regex = await jsonRpc(ctx, 'search_regex', { query: 'three', contextLines: 1, glob: 'src/*' }, 4);
    assert.equal(regex.ok, true, JSON.stringify(regex));
    assert.equal(regex.regex, true);
    assert.equal(regex.caseSensitive, false);
    assert.ok(regex.matches.length >= 2);
    const first = regex.matches.find((item) => item.path === 'src/sample.txt');
    assert.equal(first.line, 3);
    assert.deepEqual(first.before, ['two']);
    assert.deepEqual(first.after, ['four']);
    assert.ok(regex.matches.every((item) => item.path.startsWith('src/')));
    assert.ok(!regex.matches.some((item) => item.path === '.env'));
    const caseSensitive = await jsonRpc(ctx, 'search_regex', { query: 'Three', caseSensitive: true, glob: '*.txt' }, 5);
    assert.equal(caseSensitive.ok, true);
    assert.equal(caseSensitive.matches.length, 1);
    assert.equal(caseSensitive.matches[0].path, 'src/sample.txt');
    const badRegex = await jsonRpc(ctx, 'search_regex', { query: '[' }, 6);
    assert.equal(badRegex.ok, false);
    assert.equal(badRegex.error.code, 'BAD_ARGS');
    // Диапазон в конце файла больше maxBytes: читаем потоково, не только префикс.
    const tail = await jsonRpc(ctx, 'read_range', {
      path: 'src/big.txt', startLine: 5998, endLine: 6000, maxBytes: 1000,
    }, 7);
    assert.equal(tail.ok, true, JSON.stringify(tail));
    assert.equal(tail.totalLines, 6000, 'totalLines считается по всему файлу, а не по maxBytes-префиксу');
    assert.equal(tail.linesReturned, 3);
    assert.equal(tail.endLine, 6000);
    assert.match(tail.content, /line-5998-/);
    assert.match(tail.content, /line-6000-/);
    assert.equal(tail.truncated, false, 'после 6000 реальных строк нет');
    const tooSmall = await jsonRpc(ctx, 'read_range', {
      path: 'src/big.txt', startLine: 5998, endLine: 6000, maxBytes: 20,
    }, 8);
    assert.equal(tooSmall.ok, true, JSON.stringify(tooSmall));
    assert.equal(tooSmall.totalLines, 6000);
    assert.equal(tooSmall.linesReturned, 0);
    assert.equal(tooSmall.bytesTruncated, true);
    assert.equal(tooSmall.truncated, true);
    const empty = await jsonRpc(ctx, 'read_range', { path: 'src/empty.txt', startLine: 1, endLine: 1 }, 9);
    assert.equal(empty.ok, true, JSON.stringify(empty));
    assert.equal(empty.totalLines, 0);
    assert.equal(empty.linesReturned, 0);
    const badRange = await jsonRpc(ctx, 'read_range', { path: 'src/sample.txt', startLine: 1, maxBytes: 1.5 }, 10);
    assert.equal(badRange.ok, false);
    assert.equal(badRange.error.code, 'BAD_ARGS');
    const badLines = await jsonRpc(ctx, 'read_range', { path: 'src/sample.txt', startLine: 1, maxLines: 1.5 }, 11);
    assert.equal(badLines.ok, false);
    assert.equal(badLines.error.code, 'BAD_ARGS');
    const badReadFile = await jsonRpc(ctx, 'read_file', { path: 'src/sample.txt', maxBytes: 1.5 }, 12);
    assert.equal(badReadFile.ok, false);
    assert.equal(badReadFile.error.code, 'BAD_ARGS');
    const badMaxResults = await jsonRpc(ctx, 'search_regex', { query: 'three', maxResults: 1.5 }, 13);
    assert.equal(badMaxResults.ok, false);
    assert.equal(badMaxResults.error.code, 'BAD_ARGS');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: advance_task preflight не запускает команду и не жжёт грант при ошибке evidence', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['test'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.test = `node -e "console.log('should-not-run')"`;
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки описаны.' },
    }, 2)).ok, true);
    const requested = await jsonRpc(ctx, 'request_approval', { taskId, routeId, action: 'test', scope: 'test' }, 3);
    assert.equal(requested.ok, true);
    const grant = approveTask({ tasksDir, taskId, action: 'test', scope: 'test', requestId: requested.request.id, grantedBy: 'cli' }).approval;
    const denied = await jsonRpc(ctx, 'advance_task', {
      taskId, routeId, commandId: 'test', evidence: {},
    }, 4);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'MISSING_EVIDENCE', JSON.stringify(denied));
    const stored = loadTask(tasksDir, taskId);
    assert.equal(stored.history.some((item) => item.event === 'gateway_exec'), false, 'команда не должна запускаться до проверки evidence');
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null, 'грант не расходуется');
    const ok = await jsonRpc(ctx, 'advance_task', {
      taskId, routeId, commandId: 'test', evidence: { changes: 'Изменения внесены в src/demo.js.' },
    }, 5);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.nextStage.id, 'verify');
    assert.equal(ok.command.commandId, 'test');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: reusableCommands из approvalPolicy переиспользует lint-грант в пределах этапа', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['lint'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.lint = `node -e "console.log('lint-ok')"`;
    ctx.lib.projects['demo-desktop'].approvalPolicy = {
      ownerGate: true,
      requiresApprovalFor: ['write', 'test', 'local-exec'],
      reusableCommands: ['lint'],
      notes: 'lint можно переиспользовать в рамках этапа',
    };
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { plan: 'План: добавить функцию и проверить линтером.', acceptance_criteria: 'Критерии приёмки описаны.' },
    }, 2)).ok, true);
    const requested = await jsonRpc(ctx, 'request_approval', { taskId, routeId, action: 'local-exec', scope: 'lint' }, 3);
    assert.equal(requested.ok, true);
    const grant = approveTask({ tasksDir, taskId, action: 'local-exec', scope: 'lint', requestId: requested.request.id, grantedBy: 'cli' }).approval;
    for (const id of [4, 5]) {
      const run = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'lint' }, id);
      assert.equal(run.ok, true, JSON.stringify(run));
      assert.equal(run.grantId, grant.id);
    }
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null);
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId, evidence: { changes: 'Изменения внесены в src/demo.js.' },
    }, 6)).ok, true);
    const denied = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'lint' }, 7);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'APPROVAL_REQUIRED');
    assert.equal(denied.error.details.reusableGrantScope.grantId, grant.id);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: BUILD_PHASE_REQUIRED returns structured operator action and retryable=false', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  try {
    fs.mkdirSync(root, { recursive: true });
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const denied = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'BUILD_PHASE_REQUIRED');
    assert.equal(denied.error.details.blocked, true);
    assert.equal(denied.error.details.retryable, false);
    assert.match(denied.error.details.operatorCommand, /phase.*set.*build/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: feature-delivery и авто-профиль дают publish/deploy команды', () => {
  const feature = lib.modes['feature-delivery'];
  assert.ok(feature.permissions.includes('publish'));
  assert.ok(feature.permissions.includes('deploy'));
  assert.ok(feature.approvals.includes('publish'));
  assert.ok(feature.approvals.includes('deploy'));
  const root = tempDir();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'no-release-scripts', scripts: { test: 'node --test' } }), 'utf8');
    const created = initLocalProfile({ rootDir: root });
    assert.equal(created.profile.commands.publish, 'npm run publish');
    assert.equal(created.profile.commands.deploy, 'npm run deploy');
    const policy = JSON.parse(fs.readFileSync(policyFile(root), 'utf8'));
    assert.ok(policy.exec.allow.includes('publish'));
    assert.ok(policy.exec.allow.includes('deploy'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workflow fixes: HIGH_RISK_DRAFT выдаётся один раз на метод и компактный MCP вывод меньше', async () => {
  const catalog = loadMethodCatalog(ROOT);
  const report = revisionReport(catalog, { now: '2026-12-23' });
  const warningIds = report.policyWarnings.map((item) => item.id);
  assert.equal(new Set(warningIds).size, warningIds.length, 'policyWarnings не должен повторять один метод');
  for (const row of report.items) {
    if (row.policy) {
      assert.equal(row.policy.warning, undefined, 'items[].policy не дублирует полный текст предупреждения');
      assert.equal(typeof row.policy.code, 'string');
    }
  }
  const base = tempDir();
  const root = path.join(base, 'project');
  try {
    fs.mkdirSync(root, { recursive: true });
    const rootCtx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const listed = await jsonRpc(rootCtx, 'list_methods', {}, 1);
    assert.equal(listed.ok, true);
    assert.ok(listed.methods.length > 20);
    assert.ok(listed.methods.every((method) => method.summary === undefined && method.detail === 'get_method'));
    const methodIds = listed.methods.map((method) => method.id);
    assert.equal(new Set(methodIds).size, methodIds.length);
    for (const method of listed.methods) {
      if (method.warning) assert.match(method.warning, /draft/);
    }
    const searched = await jsonRpc(rootCtx, 'search_methods', { query: 'threat model' }, 2);
    assert.equal(searched.ok, true);
    const threat = searched.methods.find((method) => method.id === 'threat-modeling');
    assert.ok(threat);
    assert.equal(threat.detail, 'get_method');
    assert.equal(threat.steps, undefined);
    assert.equal(typeof threat.score, 'number');
    const due = await jsonRpc(rootCtx, 'methods_due', { now: '2026-12-23' }, 3);
    assert.equal(due.ok, true);
    assert.ok(due.items.length < due.summary.total);
    assert.ok(due.itemsOmitted > 0);
    const fullBytes = Buffer.byteLength(JSON.stringify(report));
    const compactBytes = Buffer.byteLength(JSON.stringify(due));
    assert.ok(compactBytes < fullBytes * 0.75, `methods_due compact (${compactBytes}) должен быть меньше полного (${fullBytes})`);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: INVALID_PROPOSAL перечисляет допустимые action/object/areas и отдаёт details', () => {
  const project = lib.projects['demo-desktop'];
  assert.throws(
    () => decideRoute({ lib, project, proposal: { action: 'fly', object: 'bug', confidence: 0.9 } }),
    (error) => {
      assert.equal(error.code, 'INVALID_PROPOSAL');
      assert.match(error.message, /Допустимые action:/);
      assert.match(error.message, /Допустимые object:/);
      assert.match(error.message, /Допустимые области проекта demo-desktop:/);
      assert.ok(Array.isArray(error.details.allowedActions) && error.details.allowedActions.includes('fix'));
      assert.ok(Array.isArray(error.details.allowedObjects) && error.details.allowedObjects.includes('bug'));
      assert.ok(Array.isArray(error.details.allowedAreas) && error.details.allowedAreas.includes('app'));
      return true;
    },
  );
  assert.throws(
    () => decideRoute({ lib, project, proposal: { action: 'fix', object: 'bug', confidence: 0.9, scope: { area: 'nope' } } }),
    (error) => {
      assert.equal(error.code, 'INVALID_PROPOSAL');
      assert.match(error.message, /Неизвестная область "nope"/);
      assert.match(error.message, /Допустимые области проекта demo-desktop:.*app/);
      assert.ok(error.details.allowedAreas.includes('app'));
      return true;
    },
  );
});

test('workflow fixes: OpenCode server plugin скрывает denied native tools и даёт headless question stub', async () => {
  const source = fs.readFileSync(path.join(ROOT, 'integrations', 'opencode-plugin', 'server.mjs'), 'utf8');
  const body = source
    .replace('import { Plugin } from "@opencode/plugin";', 'const Plugin = { define: (plugin) => plugin };')
    .replace(/export\s+default\s+/, 'module.exports = ');
  const module = { exports: {} };
  new Function('module', 'exports', body)(module, module.exports);
  const plugin = module.exports;
  assert.equal(plugin.id, 'modesmith');
  const agentTransform = [];
  const toolTransform = [];
  const sessionHooks = new Map();
  const agents = [{ id: 'build', permissions: [
    { action: '*', resource: '*', effect: 'allow' },
    { action: 'shell', resource: '*', effect: 'deny' },
    { action: 'read', resource: '*', effect: 'deny' },
    { action: 'edit', resource: '*', effect: 'deny' },
    { action: 'edit', resource: '*', effect: 'allow' },
  ] }];
  const tools = new Map([
    ['shell', { id: 'shell', name: 'shell', options: { permission: 'shell' }, execute: async () => ({ content: 'ok' }) }],
    ['read', { id: 'read', name: 'read', options: { permission: 'read' }, execute: async () => ({ content: 'ok' }) }],
    ['edit', { id: 'edit', name: 'edit', options: { permission: 'edit' }, execute: async () => ({ content: 'ok' }) }],
    ['webfetch', { id: 'webfetch', name: 'webfetch', options: { permission: 'webfetch' }, execute: async () => ({ content: 'ok' }) }],
    ['mcp__modesmith__read_file', { id: 'mcp__modesmith__read_file', name: 'mcp__modesmith__read_file', options: { permission: 'tool.use' }, execute: async () => ({ content: 'ok' }) }],
    ['question', { id: 'question', name: 'question', options: { permission: 'question' }, execute: async () => { throw new Error('no interactive UI'); } }],
  ]);
  const context = {
    agent: {
      transform: async (cb) => { agentTransform.push(cb); cb({ list: () => agents, get: (id) => agents.find((item) => item.id === id) }); },
    },
    tool: {
      transform: async (cb) => {
        toolTransform.push(cb);
        cb({
          list: () => [...tools.values()],
          get: (id) => tools.get(id),
          update: (id, mutate) => { const tool = tools.get(id); if (tool) mutate(tool); },
        });
      },
      list: async () => [...tools.values()],
    },
    session: {
      hook: async (name, cb) => { sessionHooks.set(name, cb); },
    },
  };
  await plugin.setup(context);
  assert.equal(agentTransform.length, 1);
  assert.equal(toolTransform.length, 1);
  const hook = sessionHooks.get('context');
  assert.equal(typeof hook, 'function');
  const event = {
    agent: 'build',
    tools: {
      shell: { description: '' },
      read: { description: '' },
      edit: { description: '' },
      webfetch: { description: '' },
      mcp__modesmith__read_file: { description: '' },
      question: { description: '' },
    },
  };
  await hook(event);
  assert.equal('shell' in event.tools, false);
  assert.equal('read' in event.tools, false);
  assert.equal('edit' in event.tools, true, 'последнее allow-правило должно сохранять инструмент');
  assert.equal('webfetch' in event.tools, true);
  assert.equal('mcp__modesmith__read_file' in event.tools, true);
  assert.equal('question' in event.tools, true);
  const stubbed = await tools.get('question').execute({ questions: [] }, {});
  assert.equal(stubbed.metadata.modesmithQuestionStub, true);
  assert.match(stubbed.content, /headless|вопрос/i);
});

test('workflow fixes: connect --strict автоинициализирует approval-секрет, dry-run ничего не пишет', () => {
  const base = tempDir();
  try {
    const configPath = path.join(base, 'opencode', 'opencode.json');
    const localSkills = path.join(base, 'local-skills');
    const opencodeSkills = path.join(base, 'opencode-skills');
    fs.mkdirSync(localSkills, { recursive: true });
    const approvalFile = path.join(base, 'state', 'approval.json');
    const env = { MODESMITH_APPROVAL_FILE: approvalFile };
    const dry = connectOpencode({ rootDir: ROOT, configPath, dryRun: true, strict: true, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, env });
    assert.equal(dry.approval.wouldInitialize, true);
    assert.equal(fs.existsSync(approvalFile), false);
    assert.equal(fs.existsSync(path.join(base, 'state', 'approval.secret')), false);

    const connected = connectOpencode({ rootDir: ROOT, configPath, strict: true, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, env });
    assert.equal(connected.approval.initialized, true);
    assert.equal(connected.approval.secretSource, 'file');
    assert.equal(approvalStatus({ file: approvalFile, env }).valid, true);
    const secret = readApprovalSecret({ file: approvalFile, env });
    assert.ok(secret && secret.length >= 8);
    assert.equal(verifyApprovalSecret({ file: approvalFile, secret }).ok, true);
    assert.ok(fs.existsSync(connected.approval.secretFile));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(connected.approval.secretFile).mode & 0o777, 0o600);
    }

    const existing = connectOpencode({ rootDir: ROOT, configPath, strict: true, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, env });
    assert.equal(existing.approval.initialized, false);
    assert.equal(existing.approval.configured, true);

    const envSecretFile = path.join(base, 'env-secret', 'approval.json');
    const envWithSecret = { MODESMITH_APPROVAL_FILE: envSecretFile, MODESMITH_APPROVAL_SECRET: 'manual-approval-secret' };
    const createdWithSecret = connectOpencode({ rootDir: ROOT, configPath, strict: true, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, env: envWithSecret });
    assert.equal(createdWithSecret.approval.initialized, true);
    assert.equal(createdWithSecret.approval.secretSource, 'env');
    assert.equal(fs.existsSync(path.join(base, 'env-secret', 'approval.secret')), false);
    assert.equal(readApprovalSecret({ file: envSecretFile, env: envWithSecret }), 'manual-approval-secret');

    const nonStrictFile = path.join(base, 'non-strict', 'approval.json');
    const nonStrict = connectOpencode({ rootDir: ROOT, configPath, strict: false, skillsDir: localSkills, opencodeSkillsDir: opencodeSkills, env: { MODESMITH_APPROVAL_FILE: nonStrictFile } });
    assert.equal(nonStrict.approval.skipped, true);
    assert.equal(fs.existsSync(nonStrictFile), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: allowed local command runs without approval unless project explicitly requires local-exec', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['test'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.test = `node -e "console.log('dev-ok')"`;
    ctx.lib.projects['demo-desktop'].approvalPolicy = {
      ownerGate: true,
      requiresApprovalFor: ['write', 'delete', 'git', 'network', 'publish', 'secrets', 'test', 'build'],
    };
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const run = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 2);
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.grantId, undefined);
    assert.match(run.stdout, /dev-ok/);
    assert.equal(trustedApprovals(tasksDir, taskId).length, 0);
    assert.equal(loadTask(tasksDir, taskId).history.some((item) => item.event === 'gateway_exec' && item.commandId === 'test'), true);
    ctx.lib.projects['demo-desktop'].commands.other = `node -e "console.log('must-not-run')"`;
    const notAllowed = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'other' }, 3);
    assert.equal(notAllowed.ok, false);
    assert.equal(notAllowed.error.code, 'POLICY_DENIED');
    assert.equal(loadTask(tasksDir, taskId).history.some((item) => item.commandId === 'other'), false);
    ctx.lib.projects['demo-desktop'].approvalPolicy = { ownerGate: false, requiresApprovalFor: ['local-exec'] };
    const denied = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 4);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'APPROVAL_REQUIRED');
    assert.equal(denied.error.details.action, 'local-exec');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: test grant переиспользуется в пределах этапа и сбрасывается после смены этапа', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({ exec: { allow: ['test'], isolation: 'none' } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    ctx.lib.projects['demo-desktop'].commands.test = `node -e "console.log('test-ok')"`;
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { plan: 'План: добавить функцию и прогнать тест.', acceptance_criteria: 'Критерии приёмки описаны.' },
    }, 2)).ok, true);
    const requested = await jsonRpc(ctx, 'request_approval', { taskId, routeId, action: 'local-exec', scope: 'test' }, 3);
    assert.equal(requested.ok, true, JSON.stringify(requested));
    assert.match(requested.scopeHint, /переиспользуется/);
    const grant = approveTask({
      tasksDir, taskId, action: 'local-exec', scope: 'test', requestId: requested.request.id, grantedBy: 'cli',
    }).approval;
    assert.equal(grant.reusable, true);
    assert.equal(grant.routeId, routeId);
    assert.equal(grant.stage, 'implement');
    const first = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 4);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.grantId, grant.id);
    const second = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 5);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.grantId, grant.id);
    const stored = loadTask(tasksDir, taskId);
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null);
    assert.equal(stored.history.filter((item) => item.event === 'gateway_exec' && item.commandId === 'test').length, 2);
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId, routeId,
      evidence: { changes: 'Изменения внесены в src/demo.js.' },
    }, 6)).ok, true);
    const afterStageChange = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 7);
    assert.equal(afterStageChange.ok, false);
    assert.equal(afterStageChange.error.code, 'APPROVAL_REQUIRED');
    assert.equal(afterStageChange.error.details.reusableGrantScope.grantId, grant.id);
    const nextRequest = await jsonRpc(ctx, 'request_approval', { taskId, routeId, action: 'test', scope: 'test' }, 8);
    assert.equal(nextRequest.ok, true, JSON.stringify(nextRequest));
    approveTask({ tasksDir, taskId, action: 'test', scope: 'test', requestId: nextRequest.request.id, grantedBy: 'cli' });
    const verifyRun = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'test' }, 9);
    assert.equal(verifyRun.ok, true, JSON.stringify(verifyRun));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: динамические подсказки read_file/search_files и project_map/search_snippets', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'app.js'), [
      'export function startServer(port) {',
      '  return port;',
      '}',
      'export class Cleaner {}',
      'const needle = "startServer";',
    ].join('\n') + '\n', 'utf8');
    fs.writeFileSync(path.join(root, 'docs', 'guide.md'), '# Guide\n\nStartServer mention in docs\n', 'utf8');
    fs.writeFileSync(path.join(root, 'src', 'big.txt'), 'x'.repeat(9000) + '\n', 'utf8');
    fs.writeFileSync(path.join(root, '.env'), 'SECRET_INDEX_MARKER=1\n', 'utf8');
    const manyLines = Array.from({ length: 25 }, (_, i) => `match-${i} needle`).join('\n') + '\n';
    fs.writeFileSync(path.join(root, 'src', 'many.txt'), manyLines, 'utf8');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const small = await jsonRpc(ctx, 'read_file', { path: 'src/app.js' }, 1);
    assert.equal(small.ok, true);
    assert.equal(small.hint, undefined);
    const big = await jsonRpc(ctx, 'read_file', { path: 'src/big.txt' }, 2);
    assert.equal(big.ok, true);
    assert.equal(big.hint.code, 'USE_READ_RANGE');
    assert.equal(big.hint.tool, 'read_range');
    assert.match(big.hint.message, /read_range/);
    const few = await jsonRpc(ctx, 'search_files', { query: 'startServer' }, 3);
    assert.equal(few.ok, true);
    assert.equal(few.hint, undefined);
    const many = await jsonRpc(ctx, 'search_files', { query: 'needle' }, 4);
    assert.equal(many.ok, true);
    assert.equal(many.hint.code, 'USE_SEARCH_REGEX');
    assert.equal(many.hint.tool, 'search_regex');
    const map = await jsonRpc(ctx, 'project_map', { path: 'src' }, 5);
    assert.equal(map.ok, true, JSON.stringify(map));
    const appEntry = map.files.find((item) => item.path === 'src/app.js');
    assert.ok(appEntry, 'project_map содержит src/app.js');
    assert.ok(appEntry.outline.some((item) => item.kind === 'function' && item.name === 'startServer'));
    assert.ok(appEntry.outline.some((item) => item.kind === 'class' && item.name === 'Cleaner'));
    assert.equal(map.files.some((item) => item.path.includes('.env')), false);
    const mapDocs = await jsonRpc(ctx, 'project_map', { path: 'docs', includeSymbols: true }, 6);
    assert.equal(mapDocs.ok, true);
    assert.equal(mapDocs.files[0].outline[0].kind, 'heading');
    assert.equal(mapDocs.files[0].outline[0].name, 'Guide');
    const snippet = await jsonRpc(ctx, 'search_snippets', { query: 'startServer', path: 'src', contextLines: 1 }, 7);
    assert.equal(snippet.ok, true, JSON.stringify(snippet));
    const match = snippet.matches.find((item) => item.path === 'src/app.js');
    assert.ok(match, 'search_snippets находит startServer');
    assert.equal(match.line, 1);
    assert.equal(match.symbol.kind, 'function');
    assert.equal(match.symbol.name, 'startServer');
    assert.equal(match.startLine, 1);
    assert.ok(match.endLine >= 2);
    assert.ok(Array.isArray(match.after) && match.after.length >= 1);
    const globbed = await jsonRpc(ctx, 'search_snippets', { query: 'StartServer', glob: '*.md', contextLines: 0 }, 8);
    assert.equal(globbed.ok, true);
    assert.equal(globbed.matches.length, 1);
    assert.equal(globbed.matches[0].path, 'docs/guide.md');
    assert.equal(globbed.matches[0].heading.name, 'Guide');
    const secret = await jsonRpc(ctx, 'search_snippets', { query: 'SECRET_INDEX_MARKER' }, 9);
    assert.equal(secret.ok, true);
    assert.equal(secret.matches.length, 0, '.env не индексируется');
    fs.appendFileSync(path.join(root, 'src', 'app.js'), 'export function newlyAdded() {}\n', 'utf8');
    const fresh = await jsonRpc(ctx, 'search_snippets', { query: 'newlyAdded', path: 'src' }, 10);
    assert.equal(fresh.ok, true, JSON.stringify(fresh));
    assert.equal(fresh.matches.length, 1);
    assert.equal(fresh.matches[0].symbol.name, 'newlyAdded');
    const badArgs = await jsonRpc(ctx, 'search_snippets', { query: '' }, 11);
    assert.equal(badArgs.ok, false);
    assert.equal(badArgs.error.code, 'BAD_ARGS');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: project index не приписывает неверный symbol после усечения outline', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    const lines = Array.from({ length: 70 }, (_, i) => `export function fn${i}() {}`);
    fs.writeFileSync(path.join(root, 'src', 'many-symbols.js'), lines.join('\n') + '\n', 'utf8');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const map = await jsonRpc(ctx, 'project_map', { path: 'src' }, 1);
    assert.equal(map.ok, true, JSON.stringify(map));
    const entry = map.files.find((item) => item.path === 'src/many-symbols.js');
    assert.equal(entry.outline.length, 60);
    assert.equal(entry.outlineTruncated, true);
    const late = await jsonRpc(ctx, 'search_snippets', { query: 'fn69', path: 'src', contextLines: 0 }, 2);
    assert.equal(late.ok, true, JSON.stringify(late));
    assert.equal(late.matches.length, 1);
    assert.equal(late.matches[0].symbol, undefined, 'после усечения outline нельзя приписывать чужой symbol');
    const early = await jsonRpc(ctx, 'search_snippets', { query: 'fn10', path: 'src', contextLines: 0 }, 3);
    assert.equal(early.ok, true);
    assert.equal(early.matches[0].symbol.name, 'fn10');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: preview_changes/apply_changes — dry-run, общий changeSetId, один approval и откат', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.txt'), 'alpha\nbeta\n', 'utf8');
    fs.writeFileSync(path.join(root, 'src', 'b.txt'), 'one\ntwo\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', { proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } } }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const changes = [
      { path: 'src/a.txt', edits: [{ oldText: 'beta', newText: 'BETA' }] },
      { path: 'src/b.txt', edits: [{ oldText: 'two', newText: 'TWO' }] },
      { path: 'src/c.txt', content: 'new file\n' },
    ];
    const previewNoGrant = await jsonRpc(ctx, 'preview_changes', { routeId, changes }, 2);
    assert.equal(previewNoGrant.ok, true, JSON.stringify(previewNoGrant));
    assert.equal(previewNoGrant.dryRun, true);
    assert.equal(previewNoGrant.summary.ready, false);
    assert.equal(previewNoGrant.approvals.required, true);
    assert.deepEqual(previewNoGrant.approvals.missingPaths, ['src/a.txt', 'src/b.txt', 'src/c.txt']);
    assert.equal(previewNoGrant.approvals.scopeHint, 'src/a.txt, src/b.txt, src/c.txt');
    assert.match(previewNoGrant.changes[0].diff, /-beta/);
    assert.match(previewNoGrant.changes[0].diff, /\+BETA/);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'alpha\nbeta\n');
    assert.equal(fs.existsSync(path.join(root, 'src', 'c.txt')), false);
    const noGrant = await jsonRpc(ctx, 'apply_changes', { routeId, changes }, 3);
    assert.equal(noGrant.ok, false);
    assert.equal(noGrant.error.code, 'APPROVAL_REQUIRED');
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'alpha\nbeta\n');
    assert.equal(fs.existsSync(path.join(root, 'src', 'c.txt')), false);
    const grant = approveTask({ tasksDir, taskId, action: 'write', scope: 'src/a.txt, src/b.txt, src/c.txt', grantedBy: 'cli' }).approval;
    const preview = await jsonRpc(ctx, 'preview_changes', { routeId, changes }, 4);
    assert.equal(preview.summary.ready, true, JSON.stringify(preview));
    assert.equal(preview.approvals.covered, true);
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null);
    const applied = await jsonRpc(ctx, 'apply_changes', { routeId, changes }, 5);
    assert.equal(applied.ok, true, JSON.stringify(applied));
    assert.match(applied.changeSetId, /^cs-/);
    assert.equal(applied.changes.length, 3);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'alpha\nBETA\n');
    assert.equal(fs.readFileSync(path.join(root, 'src', 'b.txt'), 'utf8'), 'one\nTWO\n');
    assert.equal(fs.readFileSync(path.join(root, 'src', 'c.txt'), 'utf8'), 'new file\n');
    const stored = loadTask(tasksDir, taskId);
    assert.equal(stored.writes.filter((item) => item.changeSetId === applied.changeSetId).length, 3);
    assert.ok(stored.history.some((item) => item.event === 'gateway_changes' && item.changeSetId === applied.changeSetId && item.files.length === 3));
    assert.notEqual(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null);
    const failedAttempt = await jsonRpc(ctx, 'apply_changes', {
      routeId,
      changes: [
        { path: 'src/a.txt', edits: [{ oldText: 'BETA', newText: 'BETA2' }] },
        { path: 'src/d.txt', edits: [{ oldText: 'missing', newText: 'x' }] },
      ],
    }, 6);
    assert.equal(failedAttempt.ok, false);
    assert.equal(failedAttempt.error.code, 'NOT_FOUND');
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'alpha\nBETA\n');
    assert.equal(fs.existsSync(path.join(root, 'src', 'd.txt')), false);
    const rolled = rollbackChangeSet({ lib, tasksDir, taskId, rootDir: root, policy: loadEffectivePolicy(root).policy, changeSetId: applied.changeSetId });
    assert.equal(rolled.rolledBack, 3);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'alpha\nbeta\n');
    assert.equal(fs.readFileSync(path.join(root, 'src', 'b.txt'), 'utf8'), 'one\ntwo\n');
    assert.equal(fs.existsSync(path.join(root, 'src', 'c.txt')), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: apply_changes восстанавливает уже записанные файлы при сбое записи следующего', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    const aFile = path.join(root, 'src', 'a.txt');
    fs.writeFileSync(aFile, 'original\n', 'utf8');
    fs.writeFileSync(path.join(root, 'src', 'blocker'), 'not a directory\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', { proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } } }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const grant = approveTask({ tasksDir, taskId, action: 'write', scope: 'src/a.txt, src/blocker/child.txt', grantedBy: 'cli' }).approval;
    const result = await jsonRpc(ctx, 'apply_changes', {
      routeId,
      changes: [
        { path: 'src/a.txt', edits: [{ oldText: 'original', newText: 'changed' }] },
        { path: 'src/blocker/child.txt', content: 'x\n' },
      ],
    }, 2);
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.error.code, 'WRITE_FAILED');
    assert.equal(fs.readFileSync(aFile, 'utf8'), 'original\n', 'первый файл восстановлен');
    assert.equal(fs.existsSync(path.join(root, 'src', 'blocker', 'child.txt')), false);
    const stored = loadTask(tasksDir, taskId);
    assert.equal((stored.writes ?? []).length, 0, 'неуспешный change set не попал в writes');
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null, 'грант не израсходован');
    const backupsDir = taskBackupsDir(tasksDir, taskId);
    const backupFiles = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).filter((name) => name.endsWith('.bak')) : [];
    assert.deepEqual(backupFiles, [], 'после успешного restore резервные копии удалены');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: verify_evidence проверяет evidence, файлы, свежесть, секреты и opt-in preflight', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
    const artifact = path.join(root, 'reports', 'result.txt');
    fs.writeFileSync(artifact, 'artifact v1\n', 'utf8');
    fs.utimesSync(artifact, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', { proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } } }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const planEvidence = { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки: тест и ручная проверка.' };
    const good = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: planEvidence }, 2);
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.equal(good.verified, true, JSON.stringify(good.blockers));
    assert.equal(good.blockers.length, 0);
    assert.equal(good.checks.find((item) => item.id === 'evidence').ok, true);
    const missing = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: {} }, 3);
    assert.equal(missing.ok, true);
    assert.equal(missing.verified, false);
    assert.ok(missing.blockers.some((item) => item.code === 'MISSING_EVIDENCE'));
    const secret = await jsonRpc(ctx, 'verify_evidence', {
      routeId,
      scanSecretPatterns: true,
      evidence: { ...planEvidence, plan: 'План: токен ghp_abcdefghijklmnop1234 использовать нельзя.' },
    }, 4);
    assert.equal(secret.verified, false);
    assert.ok(secret.blockers.some((item) => item.code === 'SECRET_PATTERN_DETECTED'), JSON.stringify(secret.blockers));
    const task = loadTask(tasksDir, taskId);
    task.history.push({ at: new Date().toISOString(), event: 'gateway_write', routeId, path: 'reports/result.txt', writeId: 'w-test' });
    saveTask(tasksDir, task);
    const withArtifact = { ...planEvidence, artifact: { type: 'file', path: 'reports/result.txt' } };
    const stale = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: withArtifact, requireFreshAfterWrite: true }, 5);
    assert.equal(stale.verified, false, JSON.stringify(stale));
    assert.ok(stale.blockers.some((item) => item.code === 'STALE_EVIDENCE_FILE'));
    assert.equal(stale.files.length, 1);
    assert.match(stale.files[0].sha256, /^[0-9a-f]{64}$/);
    const now = new Date();
    fs.utimesSync(artifact, now, now);
    const fresh = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: withArtifact, requireFreshAfterWrite: true }, 6);
    assert.equal(fresh.verified, true, JSON.stringify(fresh.blockers));
    ctx.lib.projects['demo-desktop'].evidencePolicy = { requireFreshAfterWrite: true, scanSecretPatterns: true };
    fs.utimesSync(artifact, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
    const policyStale = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: withArtifact }, 10);
    assert.equal(policyStale.verified, false, JSON.stringify(policyStale));
    assert.ok(policyStale.blockers.some((item) => item.code === 'STALE_EVIDENCE_FILE'));
    const policySecret = await jsonRpc(ctx, 'verify_evidence', {
      routeId,
      evidence: { ...planEvidence, plan: 'План: ghp_abcdefghijklmnop1234 в тексте.' },
    }, 11);
    assert.equal(policySecret.verified, false);
    assert.ok(policySecret.blockers.some((item) => item.code === 'SECRET_PATTERN_DETECTED'));
    const preflightStale = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence: withArtifact }, 7);
    assert.equal(preflightStale.ok, false);
    assert.equal(preflightStale.error.code, 'STALE_EVIDENCE_FILE');
    assert.equal(loadTask(tasksDir, taskId).stage, 'plan');
    fs.utimesSync(artifact, now, now);
    const preflightSecret = await jsonRpc(ctx, 'advance_task', {
      taskId,
      routeId,
      evidence: { ...withArtifact, plan: 'План: ghp_abcdefghijklmnop1234 в тексте.' },
    }, 8);
    assert.equal(preflightSecret.ok, false);
    assert.equal(preflightSecret.error.code, 'SECRET_PATTERN_DETECTED');
    const advanced = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence: withArtifact }, 9);
    assert.equal(advanced.ok, true, JSON.stringify(advanced));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: machine evidence is invalidated by a write in the same stage', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId,
      routeId,
      evidence: { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки: тест и проверка.' },
    }, 2)).ok, true);
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId,
      routeId,
      evidence: { changes: 'Изменения внесены в src/a.js.' },
    }, 3)).ok, true);
    const task = loadTask(tasksDir, taskId);
    task.history.push(
      { at: new Date().toISOString(), event: 'gateway_exec', routeId, commandId: 'test', exitCode: 0, timedOut: false, outputPreview: 'ok' },
      { at: new Date(Date.now() + 1000).toISOString(), event: 'gateway_write', routeId, writeId: 'w-after-test', path: 'src/a.js', bytes: 1, sha256: 'deadbeef' },
    );
    saveTask(tasksDir, task);
    const check = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: {} }, 4);
    assert.equal(check.ok, true, JSON.stringify(check));
    assert.equal(check.verified, false);
    assert.ok(check.blockers.some((item) => item.code === 'GATEWAY_EVIDENCE_REQUIRED'), JSON.stringify(check.blockers));
    const denied = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence: {} }, 5);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'GATEWAY_EVIDENCE_REQUIRED');
    assert.equal(loadTask(tasksDir, taskId).stage, 'verify');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: real rollback records routeId and invalidates earlier machine evidence', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.txt'), 'v1\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId,
      routeId,
      evidence: { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки: тест и проверка.' },
    }, 2)).ok, true);
    approveTask({ tasksDir, taskId, action: 'write', scope: 'src/a.txt', grantedBy: 'cli' });
    const written = await jsonRpc(ctx, 'write_file', { routeId, path: 'src/a.txt', content: 'v2\n' }, 3);
    assert.equal(written.ok, true, JSON.stringify(written));
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'v2\n');
    assert.equal((await jsonRpc(ctx, 'advance_task', {
      taskId,
      routeId,
      evidence: { changes: 'Изменения внесены в src/a.txt.' },
    }, 4)).ok, true);
    const task = loadTask(tasksDir, taskId);
    task.history.push({ at: new Date().toISOString(), event: 'gateway_exec', routeId, commandId: 'test', exitCode: 0, timedOut: false, outputPreview: 'ok' });
    saveTask(tasksDir, task);
    const rolled = rollbackLastWrite({
      lib,
      tasksDir,
      taskId,
      rootDir: root,
      boundProjectId: 'demo-desktop',
      policy: loadEffectivePolicy(root).policy,
    });
    assert.equal(rolled.restored, true);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'v1\n');
    const after = loadTask(tasksDir, taskId);
    const rollbackEvent = [...after.history].reverse().find((item) => item.event === 'gateway_rollback');
    assert.equal(rollbackEvent?.routeId, routeId);
    const check = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: {} }, 5);
    assert.equal(check.ok, true);
    assert.equal(check.verified, false);
    assert.ok(check.blockers.some((item) => item.code === 'GATEWAY_EVIDENCE_REQUIRED'), JSON.stringify(check.blockers));
    const denied = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence: {} }, 6);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'GATEWAY_EVIDENCE_REQUIRED');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: verify_evidence respects Build phase and project binding', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    setPhase(root, 'plan');
    const planCall = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: {} }, 2);
    assert.equal(planCall.ok, false);
    assert.equal(planCall.error.code, 'BUILD_PHASE_REQUIRED');
    setPhase(root, 'build');
    const foreign = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-web',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const cross = await jsonRpc(foreign, 'verify_evidence', { routeId, evidence: {} }, 3);
    assert.equal(cross.ok, false);
    assert.equal(cross.error.code, 'PROJECT_MISMATCH');
    const mismatch = await jsonRpc(ctx, 'verify_evidence', { routeId, taskId: 'task-other', evidence: {} }, 4);
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.error.code, 'ROUTE_TASK_MISMATCH');
    const valid = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence: {} }, 5);
    assert.equal(valid.ok, true, JSON.stringify(valid));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: verify_evidence cannot disable project evidencePolicy with false flags', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
    const artifact = path.join(root, 'reports', 'result.txt');
    fs.writeFileSync(artifact, 'artifact v1\n', 'utf8');
    fs.utimesSync(artifact, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    ctx.lib.projects['demo-desktop'].evidencePolicy = { requireFreshAfterWrite: true, scanSecretPatterns: true };
    const task = loadTask(tasksDir, taskId);
    task.history.push({ at: new Date().toISOString(), event: 'gateway_write', routeId, writeId: 'w-policy', path: 'reports/result.txt' });
    saveTask(tasksDir, task);
    const planEvidence = { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки: тест и проверка.' };
    const withArtifact = { ...planEvidence, artifact: { type: 'file', path: 'reports/result.txt' } };
    const stale = await jsonRpc(ctx, 'verify_evidence', {
      routeId,
      evidence: withArtifact,
      requireFreshAfterWrite: false,
      scanSecretPatterns: false,
    }, 2);
    assert.equal(stale.ok, true, JSON.stringify(stale));
    assert.equal(stale.verified, false);
    assert.ok(stale.blockers.some((item) => item.code === 'STALE_EVIDENCE_FILE'), JSON.stringify(stale.blockers));
    const secret = await jsonRpc(ctx, 'verify_evidence', {
      routeId,
      evidence: { ...planEvidence, plan: 'План: ghp_abcdefghijklmnop1234 использовать нельзя.' },
      requireFreshAfterWrite: false,
      scanSecretPatterns: false,
    }, 3);
    assert.equal(secret.ok, true);
    assert.equal(secret.verified, false);
    assert.ok(secret.blockers.some((item) => item.code === 'SECRET_PATTERN_DETECTED'), JSON.stringify(secret.blockers));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: MCP runtimeEnv policy layers apply in verify_evidence and advance_task', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
    fs.writeFileSync(path.join(root, 'reports', 'result.txt'), 'artifact\n', 'utf8');
    const envPolicy = path.join(base, 'session-policy.json');
    fs.writeFileSync(envPolicy, JSON.stringify({ read: { deny: ['reports/result.txt'] } }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: {
        MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json'),
        MODESMITH_POLICY_ENV: envPolicy,
      },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const evidence = {
      plan: 'План: добавить функцию и проверить тестом.',
      acceptance_criteria: 'Критерии приёмки: тест и проверка.',
      artifact: { type: 'file', path: 'reports/result.txt' },
    };
    const read = await jsonRpc(ctx, 'read_file', { path: 'reports/result.txt' }, 2);
    assert.equal(read.ok, false);
    assert.equal(read.error.code, 'POLICY_DENIED');
    const verified = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence }, 3);
    assert.equal(verified.ok, true, JSON.stringify(verified));
    assert.equal(verified.verified, false);
    assert.ok(verified.blockers.some((item) => item.code === 'POLICY_DENIED'), JSON.stringify(verified.blockers));
    const denied = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence }, 4);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'POLICY_DENIED');
    assert.equal(loadTask(tasksDir, taskId).stage, 'plan');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: core advanceTask enforces project evidencePolicy for direct/CLI callers', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
    const artifact = path.join(root, 'reports', 'result.txt');
    fs.writeFileSync(artifact, 'artifact v1\n', 'utf8');
    fs.utimesSync(artifact, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    ctx.lib.projects['demo-desktop'].evidencePolicy = { requireFreshAfterWrite: true, scanSecretPatterns: true };
    const task = loadTask(tasksDir, taskId);
    task.history.push({ at: new Date().toISOString(), event: 'gateway_write', routeId, writeId: 'w-core', path: 'reports/result.txt' });
    saveTask(tasksDir, task);
    const baseEvidence = { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки: тест и проверка.' };
    assert.throws(
      () => advanceTask({
        lib: ctx.lib,
        tasksDir,
        taskId,
        root,
        evidence: { ...baseEvidence, plan: 'План: ghp_abcdefghijklmnop1234 использовать нельзя.' },
        forbiddenValues: [],
      }),
      (error) => error.code === 'SECRET_PATTERN_DETECTED',
    );
    assert.throws(
      () => advanceTask({
        lib: ctx.lib,
        tasksDir,
        taskId,
        root,
        evidence: { ...baseEvidence, artifact: { type: 'file', path: 'reports/result.txt' } },
        forbiddenValues: [],
      }),
      (error) => error.code === 'STALE_EVIDENCE_FILE',
    );
    assert.equal(loadTask(tasksDir, taskId).stage, 'plan');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: write_file восстанавливает файл при ошибке записи и сохраняет backup при сбое restore', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  const originalWriteSync = fs.writeSync;
  const originalFtruncateSync = fs.ftruncateSync;
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    const file = path.join(root, 'src', 'a.txt');
    fs.writeFileSync(file, 'original\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const grant = approveTask({ tasksDir, taskId, action: 'write', scope: 'src/a.txt', grantedBy: 'cli' }).approval;
    let failNextWrite = false;
    fs.ftruncateSync = (...args) => {
      const result = originalFtruncateSync.apply(fs, args);
      failNextWrite = true;
      return result;
    };
    fs.writeSync = (...args) => {
      if (failNextWrite) {
        failNextWrite = false;
        const error = new Error('simulated disk full');
        error.code = 'ENOSPC';
        throw error;
      }
      return originalWriteSync.apply(fs, args);
    };
    const failed = await jsonRpc(ctx, 'write_file', { routeId, path: 'src/a.txt', content: 'changed\n' }, 2);
    assert.equal(failed.ok, false, JSON.stringify(failed));
    assert.equal(failed.error.code, 'WRITE_FAILED');
    assert.equal(fs.readFileSync(file, 'utf8'), 'original\n');
    assert.equal((loadTask(tasksDir, taskId).writes ?? []).length, 0);
    assert.equal(trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.id).consumedAt, null);
    const backupsDir = taskBackupsDir(tasksDir, taskId);
    const backupFiles = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).filter((name) => name.endsWith('.bak')) : [];
    assert.deepEqual(backupFiles, []);
    let failAllWrites = false;
    fs.writeSync = (...args) => {
      if (failAllWrites) {
        const error = new Error('simulated restore failure');
        error.code = 'ENOSPC';
        throw error;
      }
      return originalWriteSync.apply(fs, args);
    };
    fs.ftruncateSync = (...args) => {
      const result = originalFtruncateSync.apply(fs, args);
      failAllWrites = true;
      return result;
    };
    const restoreFailed = await jsonRpc(ctx, 'write_file', { routeId, path: 'src/a.txt', content: 'changed2\n' }, 3);
    failAllWrites = false;
    assert.equal(restoreFailed.ok, false, JSON.stringify(restoreFailed));
    assert.equal(restoreFailed.error.code, 'RESTORE_FAILED', JSON.stringify(restoreFailed));
    const keptBackups = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).filter((name) => name.endsWith('.bak')) : [];
    assert.equal(keptBackups.length, 1);
    assert.equal(fs.readFileSync(path.join(backupsDir, keptBackups[0]), 'utf8'), 'original\n');
    assert.equal((loadTask(tasksDir, taskId).writes ?? []).length, 0);
  } finally {
    fs.writeSync = originalWriteSync;
    fs.ftruncateSync = originalFtruncateSync;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: preview_changes flags duplicate canonical paths', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.txt'), 'original\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    approveTask({ tasksDir, taskId, action: 'write', scope: 'src/a.txt', grantedBy: 'cli' });
    const preview = await jsonRpc(ctx, 'preview_changes', {
      routeId,
      changes: [
        { path: 'src/a.txt', content: 'one\n' },
        { path: './src/a.txt', content: 'two\n' },
      ],
    }, 2);
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.summary.ready, false);
    assert.ok(preview.changes[1].blockers.some((item) => item.code === 'DUPLICATE_PATH'), JSON.stringify(preview.changes));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: search_regex не блокирует MCP при catastrophic backtracking', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'slow.txt'), `${'a'.repeat(12000)}X\n`, 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: {
        MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json'),
        MODESMITH_SEARCH_REGEX_TIMEOUT_MS: '300',
      },
    });
    const started = Date.now();
    const slow = await jsonRpc(ctx, 'search_regex', { query: '(a+)+$', path: 'src', maxResults: 10 }, 1);
    assert.equal(slow.ok, false, JSON.stringify(slow));
    assert.equal(slow.error.code, 'SEARCH_TIMEOUT');
    assert.ok(Date.now() - started < 3000, `timeout took ${Date.now() - started}ms`);
    const normal = await jsonRpc(ctx, 'search_regex', { query: 'aX', path: 'src' }, 2);
    assert.equal(normal.ok, true, JSON.stringify(normal));
    assert.equal(normal.matches.length, 1);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: verify_evidence не требует загруженных скиллов и совпадает с advance_task', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(root, { recursive: true });
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    const { taskId, routeId } = routed.decision;
    const evidence = {
      plan: 'План: добавить функцию и проверить тестом.',
      acceptance_criteria: 'Критерии приёмки: тест и проверка.',
    };
    const verified = await jsonRpc(ctx, 'verify_evidence', { routeId, evidence }, 2);
    assert.equal(verified.ok, true, JSON.stringify(verified));
    assert.equal(verified.verified, true, JSON.stringify(verified.blockers));
    assert.equal(verified.checks.some((item) => item.id === 'skills'), false);
    const advanced = await jsonRpc(ctx, 'advance_task', { taskId, routeId, evidence }, 3);
    assert.equal(advanced.ok, true, JSON.stringify(advanced));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workflow fixes: поиск и project_map не видят фантомную строку после завершающего перевода строки', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'trailing.txt'), 'first\nsecond\n', 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: { MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json') },
    });
    const map = await jsonRpc(ctx, 'project_map', { path: 'src', includeSymbols: false }, 1);
    assert.equal(map.ok, true, JSON.stringify(map));
    const entry = map.files.find((item) => item.path === 'src/trailing.txt');
    assert.ok(entry);
    assert.equal(entry.lines, 2);
    const snippets = await jsonRpc(ctx, 'search_snippets', { query: 'second', path: 'src', contextLines: 1 }, 2);
    assert.equal(snippets.ok, true, JSON.stringify(snippets));
    const match = snippets.matches.find((item) => item.path === 'src/trailing.txt' && item.line === 2);
    assert.ok(match);
    assert.equal(Object.hasOwn(match, 'after'), false);
    const emptyRegex = await jsonRpc(ctx, 'search_regex', { query: '^$', path: 'src' }, 3);
    assert.equal(emptyRegex.ok, true, JSON.stringify(emptyRegex));
    assert.equal(emptyRegex.matches.length, 0);
    const linesRegex = await jsonRpc(ctx, 'search_regex', { query: 'second', path: 'src' }, 4);
    assert.equal(linesRegex.ok, true, JSON.stringify(linesRegex));
    assert.equal(linesRegex.matches.length, 1);
    assert.equal(linesRegex.matches[0].line, 2);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
