import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentModesContext, handleJsonRpc } from '../src/mcp.mjs';
import { networkRequestViaGateway } from '../src/gateway.mjs';
import { approveTask, loadTask, requestApproval } from '../src/tasks.mjs';
import { initVault, setSecret } from '../src/secrets.mjs';
import { setPhase } from '../src/phase.mjs';
import { evaluateNetwork, isPrivateNetworkHost, loadEffectivePolicy } from '../src/policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-network-'));
}

function setupContext(baseDir, policy, projectMutator = null) {
  const root = path.join(baseDir, 'project');
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  if (policy) {
    fs.writeFileSync(path.join(root, '.agent', 'modes', 'policy.json'), JSON.stringify(policy), 'utf8');
  }
  setPhase(root, 'build');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir: path.join(baseDir, 'tasks'),
    skillsDir: path.join(baseDir, 'skills'),
    projectId: 'demo-desktop',
    env: {},
  });
  if (projectMutator) projectMutator(ctx.lib.projects['demo-desktop']);
  return { root, ctx };
}

function callTool(ctx, name, args, id = 1) {
  return handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
}

function payloadOf(response) {
  return JSON.parse(response.result.content[0].text);
}

async function routeAndBrief(ctx, proposal) {
  const routed = payloadOf(await callTool(ctx, 'route_task', { proposal }, 1));
  assert.equal(routed.ok, true, JSON.stringify(routed));
  const routeId = routed.decision.routeId;
  const taskId = routed.decision.taskId;
  const briefing = payloadOf(await callTool(ctx, 'get_stage_briefing', { routeId }, 2));
  assert.equal(briefing.ok, true, JSON.stringify(briefing));
  return { routeId, taskId };
}

const configProposal = { action: 'change', object: 'config', confidence: 0.92, scope: { area: 'app' } };
const bugProposal = { action: 'fix', object: 'bug', confidence: 0.92, scope: { area: 'app' } };

test('network_request: BUILD_PHASE_REQUIRED, ROUTE_REQUIRED and PERMISSION_DENIED', async () => {
  const baseDir = tempDir();
  try {
    const { root, ctx } = setupContext(baseDir, {
      network: { allow: ['127.0.0.1'], allowPrivateNetworks: true },
    });
    const noRoute = payloadOf(await callTool(ctx, 'network_request', {
      url: 'http://127.0.0.1/',
      method: 'GET',
    }, 1));
    assert.equal(noRoute.error.code, 'ROUTE_REQUIRED');

    const routedBug = await routeAndBrief(ctx, bugProposal);
    const deniedPermission = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routedBug.routeId,
      url: 'http://127.0.0.1/',
      method: 'GET',
    }, 2));
    assert.equal(deniedPermission.error.code, 'PERMISSION_DENIED');

    setPhase(root, 'plan');
    const planCtx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(baseDir, 'tasks'),
      skillsDir: path.join(baseDir, 'skills'),
      projectId: 'demo-desktop',
      env: {},
    });
    const planDenied = payloadOf(await callTool(planCtx, 'network_request', {
      url: 'http://127.0.0.1/',
      method: 'GET',
    }, 3));
    assert.equal(planDenied.error.code, 'BUILD_PHASE_REQUIRED');
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('network_request: POLICY_DENIED for allowlist, deny list and private networks', async () => {
  const baseDir = tempDir();
  try {
    const { ctx } = setupContext(baseDir, {
      network: { allow: ['example.com'], deny: ['*.internal.example.com'], allowPrivateNetworks: false },
    });
    const routed = await routeAndBrief(ctx, configProposal);
    const denied = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: 'http://127.0.0.1/',
      method: 'GET',
    }, 3));
    assert.equal(denied.error.code, 'POLICY_DENIED');

    const basePolicy = {
      network: {
        allow: ['*.example.com'],
        deny: ['*.internal.example.com'],
        allowPrivateNetworks: false,
      },
    };
    assert.equal(evaluateNetwork(basePolicy, 'https://api.example.com/v1').allowed, true);
    assert.equal(evaluateNetwork(basePolicy, 'https://x.internal.example.com/').reason, 'deny_pattern');
    assert.equal(
      evaluateNetwork({ network: { allow: ['127.0.0.1'], allowPrivateNetworks: false } }, 'http://127.0.0.1:8080/').reason,
      'private_network_denied',
    );
    assert.equal(
      evaluateNetwork({ network: { allow: ['127.0.0.1'], allowPrivateNetworks: true } }, 'http://127.0.0.1:8080/').allowed,
      true,
    );
    assert.equal(evaluateNetwork(basePolicy, 'file:///etc/passwd').allowed, false);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('network_request: APPROVAL_REQUIRED, one-time grant, success and redaction in task history', async () => {
  const baseDir = tempDir();
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, authorization: req.headers.authorization ?? null, body });
      res.statusCode = 201;
      res.setHeader('content-type', 'application/json');
      res.setHeader('x-echo-secret', req.headers.authorization ?? '');
      res.end(JSON.stringify({ ok: true, authorization: req.headers.authorization ?? null, echo: body }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const root = path.join(baseDir, 'project');
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(path.join(root, '.agent', 'modes', 'policy.json'), JSON.stringify({
      network: { allow: ['127.0.0.1'], allowPrivateNetworks: true, timeoutMs: 5000 },
    }), 'utf8');
    setPhase(root, 'build');
    const vaultFile = path.join(baseDir, 'vault.json');
    const passphrase = 'vault-passphrase-test';
    initVault({ file: vaultFile, passphrase });
    setSecret({ file: vaultFile, passphrase, name: 'API_TOKEN', value: 'net-secret-123' });
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(baseDir, 'tasks'),
      skillsDir: path.join(baseDir, 'skills'),
      projectId: 'demo-desktop',
      env: { MODESMITH_VAULT_FILE: vaultFile, MODESMITH_VAULT_PASSPHRASE: passphrase },
    });
    const routed = await routeAndBrief(ctx, configProposal);

    const noGrant = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/echo`,
      method: 'POST',
      headers: { authorization: 'Bearer net-secret-123' },
      body: { message: 'hello', token: 'net-secret-123' },
    }, 3));
    assert.equal(noGrant.error.code, 'APPROVAL_REQUIRED');

    const requested = requestApproval({
      tasksDir: path.join(baseDir, 'tasks'),
      taskId: routed.taskId,
      action: 'network-request',
      scope: '127.0.0.1',
      note: 'network test',
    });
    const approval = approveTask({
      tasksDir: path.join(baseDir, 'tasks'),
      taskId: routed.taskId,
      action: 'network-request',
      scope: '127.0.0.1',
      requestId: requested.request.id,
      grantedBy: 'cli',
    }).approval;
    assert.ok(approval.id);

    const response = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/echo?x=1&token=net-secret-123`,
      method: 'POST',
      headers: { authorization: 'Bearer net-secret-123' },
      body: { message: 'hello', token: 'net-secret-123' },
    }, 4));
    assert.equal(response.ok, true, JSON.stringify(response));
    assert.equal(response.response.status, 201);
    assert.equal(response.response.ok, true);
    assert.equal(response.grantId, approval.id);
    assert.ok(!JSON.stringify(response).includes('net-secret-123'), 'ответ не должен раскрывать секрет');
    assert.match(response.url, /\*\*\*/);
    assert.equal(received.length, 1);
    assert.equal(received[0].method, 'POST');
    assert.equal(received[0].authorization, 'Bearer net-secret-123');
    assert.equal(received[0].body, JSON.stringify({ message: 'hello', token: 'net-secret-123' }));

    const task = loadTask(path.join(baseDir, 'tasks'), routed.taskId);
    assert.ok(!JSON.stringify(task).includes('net-secret-123'), 'история задачи не должна содержать секрет');
    const event = task.history.find((item) => item.event === 'gateway_network');
    assert.ok(event);
    assert.equal(event.method, 'POST');
    assert.equal(event.status, 201);
    assert.equal(event.grantId, approval.id);
    assert.match(event.url, /\*\*\*/);
    assert.match(event.requestPreview.headers.authorization, /\*\*\*/);
    assert.match(event.requestPreview.body, /\*\*\*/);
    assert.match(event.responsePreview, /\*\*\*/);

    const reused = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/echo`,
      method: 'GET',
    }, 5));
    assert.equal(reused.error.code, 'APPROVAL_REQUIRED', 'одноразовый grant не переиспользуется');
  } finally {
    server.close();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('network_request: DNS hostname resolving to private IP is blocked and public hostname is pinned', async () => {
  const baseDir = tempDir();
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ host: req.headers.host, url: req.url });
    res.statusCode = 200;
    res.setHeader('content-type', 'text/plain');
    res.end('pinned-ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const { root, ctx } = setupContext(baseDir, {
      network: { allow: ['*.example.test'], allowPrivateNetworks: false },
    });
    ctx.lib.projects['demo-desktop'].approvalPolicy = { ownerGate: false, requiresApprovalFor: [] };
    const routed = await routeAndBrief(ctx, configProposal);
    const { policy } = loadEffectivePolicy(root, { HOME: baseDir, USERPROFILE: baseDir });
    let lookups = 0;
    await assert.rejects(
      () => networkRequestViaGateway({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        routeId: routed.routeId,
        url: 'http://localtest.example.test/',
        method: 'GET',
        rootDir: root,
        boundProjectId: ctx.projectId,
        policy,
        dnsLookupImpl: async (hostname) => {
          lookups += 1;
          assert.equal(hostname, 'localtest.example.test');
          return [{ address: '127.0.0.1', family: 4 }];
        },
      }),
      (error) => error?.code === 'POLICY_DENIED' && /127\.0\.0\.1/.test(error.message),
    );
    assert.equal(lookups, 1, 'DNS lookup must run before the request and block private answers');
    assert.equal(seen.length, 0, 'private-resolving hostname must not reach the server');

    assert.equal(isPrivateNetworkHost('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateNetworkHost('::ffff:7f00:1'), true);
    assert.equal(isPrivateNetworkHost('::ffff:169.254.169.254'), true);
    assert.equal(isPrivateNetworkHost('::ffff:a9fe:a9fe'), true);
    assert.equal(isPrivateNetworkHost('fd00::1'), true);
    assert.equal(
      evaluateNetwork({ network: { allow: ['*'], allowPrivateNetworks: false } }, 'http://[::ffff:127.0.0.1]/').reason,
      'private_network_denied',
    );

    const pinnedPolicy = {
      ...policy,
      network: { ...policy.network, allow: ['pin.example.test'], allowPrivateNetworks: true },
    };
    const pinned = await networkRequestViaGateway({
      lib: ctx.lib,
      tasksDir: ctx.tasksDir,
      routeId: routed.routeId,
      url: `http://pin.example.test:${port}/pinned`,
      method: 'GET',
      rootDir: root,
      boundProjectId: ctx.projectId,
      policy: pinnedPolicy,
      dnsLookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    assert.equal(pinned.response.ok, true, JSON.stringify(pinned));
    assert.equal(pinned.response.body, 'pinned-ok');
    assert.equal(seen.length, 1);
    assert.match(seen[0].host, /^pin\.example\.test:/);
    const task = loadTask(path.join(baseDir, 'tasks'), routed.taskId);
    const event = task.history.find((item) => item.event === 'gateway_network');
    assert.equal(event.resolvedAddress, '127.0.0.1');
  } finally {
    server.close();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('network_request: IPv6 transition prefixes with embedded private IPv4 are blocked', () => {
  const denied = [
    '2002:7f00:1::',
    '2002:0a00:0001::1',
    '2002:a9fe:a9fe::1',
    '64:ff9b::127.0.0.1',
    '64:ff9b::10.0.0.1',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b:1::127.0.0.1',
    '64:ff9b:1::10.0.0.1',
    '64:ff9b:1::8.8.8.8',
    '64:ff9b:1:2:3:4:7f00:1',
    '2001:0:4136:e378:8000:63bf:f5ff:fffe',
    '2001:0:0a00:0001:0000:0000:f5ff:fffe',
  ];
  for (const host of denied) {
    assert.equal(isPrivateNetworkHost(host), true, `${host} embeds private IPv4 and must be blocked`);
  }
  const allowed = [
    '2002:0808:0808::1',
    '64:ff9b::8.8.8.8',
    '64:ff9b::808:808',
    '2606:4700:4700::1111',
    '2001:0:4136:e378:8000:63bf:c000:022d',
  ];
  for (const host of allowed) {
    assert.equal(isPrivateNetworkHost(host), false, `${host} has only public embedded IPv4`);
  }
  assert.equal(
    evaluateNetwork({ network: { allow: ['*'], allowPrivateNetworks: false } }, 'http://[64:ff9b::127.0.0.1]/').reason,
    'private_network_denied',
  );
  assert.equal(
    evaluateNetwork({ network: { allow: ['*'], allowPrivateNetworks: false } }, 'http://[2002:7f00:1::]/').reason,
    'private_network_denied',
  );
  assert.equal(
    evaluateNetwork({ network: { allow: ['*'], allowPrivateNetworks: false } }, 'http://[64:ff9b:1::127.0.0.1]/').reason,
    'private_network_denied',
  );
  assert.equal(
    evaluateNetwork({ network: { allow: ['*'], allowPrivateNetworks: false } }, 'http://[64:ff9b:1::8.8.8.8]/').reason,
    'private_network_denied',
    'local-use NAT64 prefix /48 is not globally routable and is blocked entirely',
  );
});

test('network_request: validation errors for method, URL, headers, body and response truncation', async () => {
  const baseDir = tempDir();
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/plain');
    res.end('x'.repeat(2048));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const { ctx } = setupContext(baseDir, {
      network: { allow: ['127.0.0.1'], allowPrivateNetworks: true, maxResponseBytes: 1024 },
    });
    ctx.lib.projects['demo-desktop'].approvalPolicy = { ownerGate: false, requiresApprovalFor: [] };
    const routed = await routeAndBrief(ctx, configProposal);

    const badMethod = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/`,
      method: 'PATCH',
    }, 3));
    assert.equal(badMethod.error.code, 'BAD_ARGS');

    const badUrl = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: 'file:///etc/passwd',
      method: 'GET',
    }, 4));
    assert.equal(badUrl.error.code, 'BAD_ARGS');

    const badHeader = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/`,
      method: 'GET',
      headers: { authorization: 'line\nbreak' },
    }, 5));
    assert.equal(badHeader.error.code, 'BAD_ARGS');

    const badBody = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/`,
      method: 'GET',
      body: 'not allowed for GET',
    }, 6));
    assert.equal(badBody.error.code, 'BAD_ARGS');

    const truncated = payloadOf(await callTool(ctx, 'network_request', {
      routeId: routed.routeId,
      url: `http://127.0.0.1:${port}/`,
      method: 'GET',
    }, 7));
    assert.equal(truncated.ok, true, JSON.stringify(truncated));
    assert.equal(truncated.response.truncated, true);
    assert.equal(truncated.response.body.length, 1024);
  } finally {
    server.close();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});
