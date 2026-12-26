import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentModesContext, handleJsonRpc } from '../src/mcp.mjs';
import { approveTask, loadTask, trustedApprovals } from '../src/tasks.mjs';
import { initVault, setSecret } from '../src/secrets.mjs';
import { setPhase } from '../src/phase.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const releaseProposal = { action: 'release', object: 'release', confidence: 0.93 };
const featureProposal = { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } };

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-deploy-'));
}

function writePolicy(root, policy) {
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.agent', 'modes', 'policy.json'),
    JSON.stringify(policy),
    'utf8',
  );
}

function basePolicy(overrides = {}) {
  return {
    exec: {
      allow: ['*'],
      timeoutMs: 15000,
      isolation: 'none',
      ...overrides,
    },
  };
}

async function setup({
  policy = basePolicy(),
  proposal = releaseProposal,
  loadSkills = true,
  projectPatch = null,
  phase = 'build',
} = {}) {
  const baseDir = tempDir();
  const root = path.join(baseDir, 'project');
  fs.mkdirSync(root, { recursive: true });
  writePolicy(root, policy);
  if (phase === 'build') setPhase(root, 'build');

  const vaultFile = path.join(baseDir, 'vault.json');
  const passphrase = 'vault-passphrase-deploy';
  initVault({ file: vaultFile, passphrase });
  setSecret({ file: vaultFile, passphrase, name: 'DEPLOY_SECRET', value: 'deploy-secret-123' });
  setSecret({ file: vaultFile, passphrase, name: 'PUBLISH_SECRET', value: 'publish-secret-456' });

  const tasksDir = path.join(baseDir, 'tasks');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir: path.join(baseDir, 'skills'),
    projectId: 'demo-desktop',
    env: { MODESMITH_VAULT_FILE: vaultFile, MODESMITH_VAULT_PASSPHRASE: passphrase },
  });
  const project = ctx.lib.projects['demo-desktop'];
  Object.assign(project.commands, {
    deployEcho: 'node -e "console.log(JSON.stringify(process.argv.slice(1)))"',
    deploySecret: 'node -e "console.log(\'deploy:\' + process.env.DEPLOY_SECRET + \':ok\')"',
    deployFail: 'node -e "console.error(\'deploy fail:\' + process.env.DEPLOY_SECRET); process.exit(3)"',
    publishEcho: 'node -e "console.log(JSON.stringify(process.argv.slice(1)))"',
    publishSecret: 'node -e "console.log(\'publish:\' + process.env.PUBLISH_SECRET + \':ok\')"',
  });
  if (projectPatch) projectPatch(project);

  const state = {
    baseDir,
    root,
    tasksDir,
    ctx,
    vaultFile,
    passphrase,
    cleanup: () => fs.rmSync(baseDir, { recursive: true, force: true }),
    async call(name, args, id = 1) {
      const response = await handleJsonRpc({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args },
      }, ctx);
      return JSON.parse(response.result.content[0].text);
    },
  };

  if (proposal) {
    const routed = await state.call('route_task', { proposal }, 2);
    assert.equal(routed.ok, true, JSON.stringify(routed));
    state.routeId = routed.decision.routeId;
    state.taskId = routed.decision.taskId;
    state.mode = routed.decision.mode;
    if (loadSkills && state.mode === 'release-gate') {
      for (const skillId of ['public-repo-workflow', 'release-publishing']) {
        const loaded = await state.call('get_skill', { id: skillId, routeId: state.routeId }, 3);
        assert.equal(loaded.ok, true, JSON.stringify(loaded));
      }
    }
  }
  return state;
}

async function approve(s, { action, scope }) {
  const requested = await s.call('request_approval', {
    taskId: s.taskId,
    routeId: s.routeId,
    action,
    scope,
  });
  assert.equal(requested.ok, true, JSON.stringify(requested));
  const approved = approveTask({
    tasksDir: s.tasksDir,
    taskId: s.taskId,
    action,
    scope,
    requestId: requested.request.id,
    grantedBy: 'cli',
  });
  assert.ok(approved.approval?.id);
  return approved.approval;
}

test('deploy_command: BUILD_PHASE_REQUIRED in plan phase', async () => {
  const s = await setup({ phase: 'plan', proposal: null });
  try {
    const res = await s.call('deploy_command', { routeId: 'route-x', commandId: 'deployEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'BUILD_PHASE_REQUIRED');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: ROUTE_REQUIRED without routeId and PERMISSION_DENIED for non-release mode', async () => {
  const s = await setup();
  try {
    const noRoute = await s.call('deploy_command', { commandId: 'deployEcho' });
    assert.equal(noRoute.ok, false);
    assert.equal(noRoute.error.code, 'ROUTE_REQUIRED');
    const unknownRoute = await s.call('deploy_command', { routeId: 'route-missing', commandId: 'deployEcho' });
    assert.equal(unknownRoute.ok, false);
    assert.equal(unknownRoute.error.code, 'ROUTE_INVALID');

    const feature = await setup({ proposal: featureProposal, loadSkills: false });
    try {
      assert.equal(feature.mode, 'feature-delivery');
      const denied = await feature.call('deploy_command', {
        routeId: feature.routeId,
        commandId: 'deployEcho',
      });
      assert.equal(denied.ok, false);
      assert.equal(denied.error.code, 'PERMISSION_DENIED');
    } finally {
      feature.cleanup();
    }
  } finally {
    s.cleanup();
  }
});

test('deploy_command: UNKNOWN_COMMAND for an undefined commandId', async () => {
  const s = await setup();
  try {
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'nope' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'UNKNOWN_COMMAND');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: BAD_ARGS when args is not an array of strings', async () => {
  const s = await setup();
  try {
    const notArray = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deployEcho',
      args: 'one two',
    });
    assert.equal(notArray.ok, false);
    assert.equal(notArray.error.code, 'BAD_ARGS');
    const notStrings = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deployEcho',
      args: ['ok', 42],
    });
    assert.equal(notStrings.ok, false);
    assert.equal(notStrings.error.code, 'BAD_ARGS');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: BAD_SECRET_NAME for invalid vault secret names', async () => {
  const s = await setup();
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const res = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deployEcho',
      secrets: ['bad-name'],
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'BAD_SECRET_NAME');
    const task = loadTask(s.tasksDir, s.taskId);
    assert.equal(task.approvals.find((item) => item.id === grant.id).consumedAt, null);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: POLICY_DENIED when policy secrets allowlist excludes the secret', async () => {
  const s = await setup({ policy: { ...basePolicy(), secrets: { allow: ['OTHER_*'] } } });
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deploySecret' });
    const res = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deploySecret',
      secrets: ['DEPLOY_SECRET'],
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'POLICY_DENIED');
    const task = loadTask(s.tasksDir, s.taskId);
    assert.equal(task.approvals.find((item) => item.id === grant.id).consumedAt, null);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: POLICY_DENIED when exec.allow does not match command', async () => {
  const s = await setup({ policy: basePolicy({ allow: ['publishEcho'] }) });
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'POLICY_DENIED');
    assert.match(res.error.message, /not_in_allowlist|allow/i);
    const task = loadTask(s.tasksDir, s.taskId);
    const stored = task.approvals.find((item) => item.id === grant.id);
    assert.equal(stored.consumedAt, null, 'policy denial must not consume the grant');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: deny pattern blocks arguments even when allow is *', async () => {
  const s = await setup({ policy: basePolicy({ allow: ['*'], deny: ['*--force*'] }) });
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const denied = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deployEcho',
      args: ['--force'],
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'POLICY_DENIED');
    assert.match(denied.error.message, /deny_pattern/);
    const task = loadTask(s.tasksDir, s.taskId);
    assert.equal(task.approvals.find((item) => item.id === grant.id).consumedAt, null);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: policy evaluates the full command line with args for shell-injection attempts', async () => {
  const s = await setup({ policy: basePolicy({ allow: ['*'], deny: ['*pwned*'] }) });
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    for (const args of [['a; echo pwned'], ['$(echo pwned)'], ["x'; echo pwned; '"]]) {
      const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho', args });
      assert.equal(res.ok, false, JSON.stringify(res));
      assert.equal(res.error.code, 'POLICY_DENIED');
      assert.match(res.error.message, /deny_pattern/);
    }
    const task = loadTask(s.tasksDir, s.taskId);
    assert.equal(task.approvals.find((item) => item.id === grant.id).consumedAt, null);
    assert.equal(fs.existsSync(path.join(s.root, 'pwned')), false);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: allowlist matching commandId permits the deploy command', async () => {
  const s = await setup({ policy: basePolicy({ allow: ['deployEcho'] }) });
  try {
    await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.exitCode, 0);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: mandatory approval even when ownerGate is false and no requiresApprovalFor', async () => {
  const s = await setup({
    projectPatch: (project) => {
      project.approvalPolicy = { ownerGate: false, requiresApprovalFor: [] };
    },
  });
  try {
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'APPROVAL_REQUIRED');
    assert.match(res.error.message, /action="deploy"/);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: local-exec approval grant does not unlock deploy', async () => {
  const s = await setup();
  try {
    await approve(s, { action: 'local-exec', scope: 'deployEcho' });
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'APPROVAL_REQUIRED');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: publish approval grant does not unlock deploy', async () => {
  const s = await setup();
  try {
    await approve(s, { action: 'publish', scope: 'deployEcho' });
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'APPROVAL_REQUIRED');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: approval grant for another command scope does not unlock deploy', async () => {
  const s = await setup();
  try {
    await approve(s, { action: 'deploy', scope: 'publishEcho' });
    const res = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'APPROVAL_REQUIRED');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: unloaded required skills block execution and keep the grant unused', async () => {
  const s = await setup({ loadSkills: false });
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const blocked = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error.code, 'SKILL_NOT_LOADED');
    const task = loadTask(s.tasksDir, s.taskId);
    assert.equal(task.approvals.find((item) => item.id === grant.id).consumedAt, null);

    for (const skillId of ['public-repo-workflow', 'release-publishing']) {
      const loaded = await s.call('get_skill', { id: skillId, routeId: s.routeId });
      assert.equal(loaded.ok, true, JSON.stringify(loaded));
    }
    const ran = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(ran.ok, true, JSON.stringify(ran));
    assert.equal(ran.exitCode, 0);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: success quotes args, consumes grant, audits gateway_deploy and redacts secrets', async () => {
  const s = await setup();
  try {
    const echoGrant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const echoArgs = ['a b', 'c;d', "x'y", '--flag=1', '$(echo pwned)', '`id`', 'a; echo pwned', 'line1\nline2'];
    const echo = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deployEcho',
      args: echoArgs,
    });
    assert.equal(echo.ok, true, JSON.stringify(echo));
    assert.equal(echo.exitCode, 0);
    assert.equal(echo.grantId, echoGrant.id);
    assert.deepEqual(JSON.parse(echo.stdout.trim()), echoArgs);
    assert.equal(fs.existsSync(path.join(s.root, 'pwned')), false);

    const secretGrant = await approve(s, { action: 'deploy', scope: 'deploySecret' });
    const secret = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deploySecret',
      secrets: ['DEPLOY_SECRET'],
    });
    assert.equal(secret.ok, true, JSON.stringify(secret));
    assert.equal(secret.exitCode, 0);
    assert.equal(secret.stdout.trim(), 'deploy:***:ok');
    assert.ok(!JSON.stringify(secret).includes('deploy-secret-123'));
    assert.equal(secret.grantId, secretGrant.id);

    const task = loadTask(s.tasksDir, s.taskId);
    const events = task.history.filter((item) => item.event === 'gateway_deploy');
    assert.equal(events.length, 2);
    assert.equal(events[1].commandId, 'deploySecret');
    assert.equal(events[1].exitCode, 0);
    assert.equal(events[1].permission, 'deploy');
    assert.equal(events[1].grantId, secretGrant.id);
    assert.deepEqual(events[1].secretNames, ['DEPLOY_SECRET']);
    assert.equal(events[1].isolation, 'host');
    assert.ok(!JSON.stringify(task).includes('deploy-secret-123'));
    const stored = task.approvals.find((item) => item.id === secretGrant.id);
    assert.equal(stored.consumedBy, 'deploy:deploySecret');
    assert.ok(stored.consumedAt);
    const trusted = trustedApprovals(s.tasksDir, s.taskId).find((item) => item.id === secretGrant.id);
    assert.equal(trusted.consumedBy, 'deploy:deploySecret');
    assert.ok(trusted.consumedAt);
  } finally {
    s.cleanup();
  }
});

test('deploy_command: consumed grant cannot be reused', async () => {
  const s = await setup();
  try {
    const grant = await approve(s, { action: 'deploy', scope: 'deployEcho' });
    const first = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.grantId, grant.id);
    const second = await s.call('deploy_command', { routeId: s.routeId, commandId: 'deployEcho' });
    assert.equal(second.ok, false);
    assert.equal(second.error.code, 'APPROVAL_REQUIRED');
    const task = loadTask(s.tasksDir, s.taskId);
    const stored = task.approvals.find((item) => item.id === grant.id);
    assert.equal(stored.consumedBy, 'deploy:deployEcho');
  } finally {
    s.cleanup();
  }
});

test('deploy_command: failing command records exit code and redacts secret in output preview', async () => {
  const s = await setup();
  try {
    await approve(s, { action: 'deploy', scope: 'deployFail' });
    const res = await s.call('deploy_command', {
      routeId: s.routeId,
      commandId: 'deployFail',
      secrets: ['DEPLOY_SECRET'],
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.notEqual(res.exitCode, 0);
    assert.ok(!JSON.stringify(res).includes('deploy-secret-123'));
    assert.match(`${res.stdout}${res.stderr}`, /deploy fail:\*\*\*/);
    const task = loadTask(s.tasksDir, s.taskId);
    const event = task.history.find((item) => item.event === 'gateway_deploy' && item.commandId === 'deployFail');
    assert.ok(event);
    assert.equal(event.exitCode, res.exitCode);
    assert.equal(event.timedOut, false);
    assert.match(event.outputPreview, /deploy fail:\*\*\*/);
    assert.ok(!JSON.stringify(task).includes('deploy-secret-123'));
  } finally {
    s.cleanup();
  }
});

test('publish_command: PERMISSION_DENIED for a mode without publish permission', async () => {
  const s = await setup({ proposal: featureProposal, loadSkills: false });
  try {
    const denied = await s.call('publish_command', {
      routeId: s.routeId,
      commandId: 'publishEcho',
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'PERMISSION_DENIED');
  } finally {
    s.cleanup();
  }
});

test('publish_command: deploy approval grant does not unlock publish', async () => {
  const s = await setup();
  try {
    await approve(s, { action: 'deploy', scope: 'publishEcho' });
    const res = await s.call('publish_command', { routeId: s.routeId, commandId: 'publishEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'APPROVAL_REQUIRED');
    assert.match(res.error.message, /action="publish"/);
  } finally {
    s.cleanup();
  }
});

test('publish_command: mandatory approval when ownerGate is false', async () => {
  const s = await setup({
    projectPatch: (project) => {
      project.approvalPolicy = { ownerGate: false, requiresApprovalFor: [] };
    },
  });
  try {
    const res = await s.call('publish_command', { routeId: s.routeId, commandId: 'publishEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'APPROVAL_REQUIRED');
  } finally {
    s.cleanup();
  }
});

test('publish_command: policy deny blocks publish arguments before approval consumption', async () => {
  const s = await setup({ policy: basePolicy({ allow: ['*'], deny: ['*--tag=stable*'] }) });
  try {
    const grant = await approve(s, { action: 'publish', scope: 'publishEcho' });
    const denied = await s.call('publish_command', {
      routeId: s.routeId,
      commandId: 'publishEcho',
      args: ['--tag=stable'],
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'POLICY_DENIED');
    const task = loadTask(s.tasksDir, s.taskId);
    assert.equal(task.approvals.find((item) => item.id === grant.id).consumedAt, null);
  } finally {
    s.cleanup();
  }
});

test('publish_command: success quotes args, redacts secrets and audits gateway_publish', async () => {
  const s = await setup();
  try {
    const echoGrant = await approve(s, { action: 'publish', scope: 'publishEcho' });
    const echo = await s.call('publish_command', {
      routeId: s.routeId,
      commandId: 'publishEcho',
      args: ['release 1.1.1', '--channel beta'],
    });
    assert.equal(echo.ok, true, JSON.stringify(echo));
    assert.equal(echo.exitCode, 0);
    assert.equal(echo.grantId, echoGrant.id);
    assert.deepEqual(JSON.parse(echo.stdout.trim()), ['release 1.1.1', '--channel beta']);

    const secretGrant = await approve(s, { action: 'publish', scope: 'publishSecret' });
    const secret = await s.call('publish_command', {
      routeId: s.routeId,
      commandId: 'publishSecret',
      secrets: ['PUBLISH_SECRET'],
    });
    assert.equal(secret.ok, true, JSON.stringify(secret));
    assert.equal(secret.stdout.trim(), 'publish:***:ok');
    assert.ok(!JSON.stringify(secret).includes('publish-secret-456'));

    const task = loadTask(s.tasksDir, s.taskId);
    const events = task.history.filter((item) => item.event === 'gateway_publish');
    assert.equal(events.length, 2);
    assert.equal(events[1].commandId, 'publishSecret');
    assert.equal(events[1].exitCode, 0);
    assert.equal(events[1].permission, 'publish');
    assert.equal(events[1].grantId, secretGrant.id);
    assert.deepEqual(events[1].secretNames, ['PUBLISH_SECRET']);
    assert.ok(!JSON.stringify(task).includes('publish-secret-456'));
    const stored = task.approvals.find((item) => item.id === secretGrant.id);
    assert.equal(stored.consumedBy, 'publish:publishSecret');
    assert.equal(task.history.some((item) => item.event === 'gateway_exec'), false);
  } finally {
    s.cleanup();
  }
});

test('publish_command: consumed grant cannot be reused', async () => {
  const s = await setup();
  try {
    const grant = await approve(s, { action: 'publish', scope: 'publishEcho' });
    const first = await s.call('publish_command', { routeId: s.routeId, commandId: 'publishEcho' });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.grantId, grant.id);
    const second = await s.call('publish_command', { routeId: s.routeId, commandId: 'publishEcho' });
    assert.equal(second.ok, false);
    assert.equal(second.error.code, 'APPROVAL_REQUIRED');
  } finally {
    s.cleanup();
  }
});

test('publish_command: POLICY_DENIED when exec.allow does not match the publish command', async () => {
  const s = await setup({ policy: basePolicy({ allow: ['deployEcho'] }) });
  try {
    await approve(s, { action: 'publish', scope: 'publishEcho' });
    const res = await s.call('publish_command', { routeId: s.routeId, commandId: 'publishEcho' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'POLICY_DENIED');
  } finally {
    s.cleanup();
  }
});

test('deploy/publish: tools are discoverable and schemas expose args', async () => {
  const s = await setup({ proposal: null });
  try {
    const response = await handleJsonRpc({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/list',
      params: {},
    }, s.ctx);
    const tools = response.result.tools;
    for (const name of ['deploy_command', 'publish_command']) {
      const tool = tools.find((item) => item.name === name);
      assert.ok(tool, `missing tool ${name}`);
      assert.equal(tool.inputSchema.type, 'object');
      assert.deepEqual(tool.inputSchema.required, ['routeId', 'commandId']);
      assert.equal(tool.inputSchema.properties.args.type, 'array');
      assert.equal(tool.inputSchema.properties.args.items.type, 'string');
      assert.match(tool.inputSchema.properties.secrets.description, /секрет/i);
    }
  } finally {
    s.cleanup();
  }
});
