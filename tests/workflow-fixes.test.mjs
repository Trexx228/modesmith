import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLibrary, initLocalProfile } from '../src/registry.mjs';
import { approveTask, loadTask, recordLoadedSkill, trustedApprovals, saveTask } from '../src/tasks.mjs';
import { setPhase, resolvePhase, phaseAllowsBuild } from '../src/phase.mjs';
import { loadEffectivePolicy, policyFile, evaluateCommand } from '../src/policy.mjs';
import { createAgentModesContext, handleJsonRpc } from '../src/mcp.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';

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
