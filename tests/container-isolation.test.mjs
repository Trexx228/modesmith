import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCommandLine, buildContainerArgs, containerPlatformWarning, detectContainerRuntime, resolveExecutionIsolation, runHostCommand, shellPlatformForExecution } from '../src/exec.mjs';
import { DEFAULT_POLICY, loadEffectivePolicy, migrateProjectIsolation, policyFile } from '../src/policy.mjs';
import { shellQuote } from '../src/util.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';
import { setPhase } from '../src/phase.mjs';
import { approveTask, loadTask, recordLoadedSkill, trustedApprovals } from '../src/tasks.mjs';
import { createAgentModesContext, handleJsonRpc } from '../src/mcp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-container-'));
}

function jsonRpc(ctx, name, args = {}, id = 1) {
  return handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx).then((response) => JSON.parse(response.result.content[0].text));
}

test('container isolation: capability detection and host fallback warning', () => {
  const runtime = detectContainerRuntime({
    env: {},
    spawnSyncImpl: (bin, args) => (bin === 'docker' && ['--version', 'info'].includes(args[0])
      ? { status: 0, stdout: args[0] === '--version' ? 'Docker version 29.0.0\n' : '29.0.0\n', stderr: '' }
      : { status: 1, stdout: '', stderr: 'not found' }),
  });
  assert.equal(runtime.available, true);
  assert.equal(runtime.runtime, 'docker');
  assert.match(runtime.version, /Docker version/);

  const none = resolveExecutionIsolation({ policy: { exec: { isolation: 'none' } } });
  assert.equal(none.isolation, 'host');
  assert.equal(none.container, null);
  assert.deepEqual(none.warnings, []);

  const docker = resolveExecutionIsolation({
    policy: { exec: { isolation: 'auto', containerImage: 'node:22-bookworm-slim' } },
    detectRuntime: () => ({ available: true, runtime: 'docker', reason: null }),
  });
  assert.equal(docker.isolation, 'container');
  assert.equal(docker.container.runtime, 'docker');
  assert.equal(docker.container.network, 'none');

  const unavailable = () => ({ available: false, runtime: null, reason: 'container-runtime-not-found' });
  assert.throws(
    () => resolveExecutionIsolation({ policy: { exec: { isolation: 'docker' } }, detectRuntime: unavailable }),
    (error) => error.code === 'CONTAINER_REQUIRED' && /docker/i.test(error.message),
    'explicit docker isolation must fail closed when no runtime is available',
  );
  assert.throws(
    () => resolveExecutionIsolation({
      policy: { exec: { isolation: 'docker' } },
      detectRuntime: () => ({ available: true, runtime: 'podman', reason: null }),
    }),
    (error) => error.code === 'CONTAINER_REQUIRED',
    'docker policy does not silently use podman or fall back to the host',
  );
  assert.throws(
    () => resolveExecutionIsolation({ policy: { exec: { isolation: 'podman-only' } }, detectRuntime: unavailable }),
    (error) => error.code === 'BAD_POLICY',
    'invalid isolation mode must be rejected instead of running on the host',
  );
});

test('container isolation: daemon probe failure falls back to host in auto and fails closed in docker', () => {
  const calls = [];
  const runtime = detectContainerRuntime({
    env: {},
    spawnSyncImpl: (bin, args) => {
      calls.push(`${bin} ${args.join(' ')}`);
      if (bin === 'docker' && args[0] === '--version') return { status: 0, stdout: 'Docker version 29.0.0\n', stderr: '' };
      if (bin === 'docker' && args[0] === 'info') return { status: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' };
      return { status: 1, stdout: '', stderr: 'not found' };
    },
  });
  assert.equal(runtime.available, false);
  assert.equal(runtime.runtime, null);
  assert.match(runtime.reason, /daemon/i);
  assert.ok(calls.includes('docker info'), 'probe must check daemon availability, not only --version');

  const auto = resolveExecutionIsolation({
    policy: { exec: { isolation: 'auto' } },
    detectRuntime: () => runtime,
  });
  assert.equal(auto.isolation, 'host');
  assert.equal(auto.container, null);
  assert.equal(auto.warnings.length, 1);
  assert.match(auto.warnings[0], /daemon/i);

  assert.throws(
    () => resolveExecutionIsolation({
      policy: { exec: { isolation: 'docker' } },
      detectRuntime: () => runtime,
    }),
    (error) => error.code === 'CONTAINER_REQUIRED',
  );
});

test('container isolation: docker args keep secrets off the command line and restrict the container', () => {
  const root = tempDir();
  try {
    const args = buildContainerArgs({
      runtime: 'docker',
      image: 'node:22-bookworm-slim',
      command: 'node -e "console.log(process.env.SECRET)"',
      rootDir: root,
      secretNames: ['SECRET'],
      network: 'none',
      name: 'modesmith-test',
      user: '1001:1001',
    });
    const line = args.join(' ');
    assert.ok(args.includes('--network'));
    assert.equal(args[args.indexOf('--network') + 1], 'none');
    assert.equal(args[args.indexOf('--user') + 1], '1001:1001');
    assert.equal(args[args.indexOf('--cap-drop') + 1], 'ALL');
    assert.equal(args[args.indexOf('--security-opt') + 1], 'no-new-privileges');
    assert.ok(args.includes('--pids-limit'));
    assert.ok(args.includes('--memory'));
    assert.ok(args.includes('--cpus'));
    assert.equal(args[args.indexOf('--name') + 1], 'modesmith-test');
    assert.ok(args.includes('-e'));
    assert.equal(args[args.indexOf('-e') + 1], 'SECRET');
    assert.ok(args.includes('-v'));
    assert.match(args[args.indexOf('-v') + 1], /:\/workspace$/);
    assert.ok(args.includes('/bin/sh'));
    assert.ok(!line.includes('secret-value'), 'значение секрета не должно попадать в args');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container isolation: container args use POSIX quoting even on a Windows host', () => {
  const command = 'node -e "console.log(process.argv.slice(1))"';
  const args = ["x'y", '$HOME', 'a b', '$(id)'];
  assert.equal(shellPlatformForExecution({ isolation: 'container' }, 'win32'), 'linux');
  assert.equal(shellPlatformForExecution({ isolation: 'host' }, 'win32'), 'win32');
  assert.equal(shellPlatformForExecution('container', 'linux'), 'linux');

  assert.equal(shellQuote("a'b", 'linux'), "'a'\\''b'", 'POSIX single-quote escape must be backslash-escaped apostrophe');
  assert.equal(shellQuote("a'b", 'win32'), "'a''b'", 'PowerShell doubles apostrophes');
  const hostLine = buildCommandLine(command, args, { isolation: 'host', platform: 'win32' });
  const containerLine = buildCommandLine(command, args, { isolation: 'container', platform: 'win32' });
  assert.equal(hostLine, `${command} 'x''y' '$HOME' 'a b' '$(id)'`);
  assert.equal(containerLine, `${command} 'x'\\''y' '$HOME' 'a b' '$(id)'`);
  assert.notEqual(hostLine, containerLine, 'Windows host quoting must not be used inside the Linux container shell');

  assert.equal(buildCommandLine(command, [], { isolation: 'container', platform: 'win32' }), command);
  const warning = containerPlatformWarning({ isolation: 'container' }, 'win32');
  assert.match(warning, /POSIX-compatible/i);
  assert.match(warning, /POSIX-quoted/i);
  assert.equal(containerPlatformWarning({ isolation: 'host' }, 'win32'), null);
  assert.equal(containerPlatformWarning({ isolation: 'container' }, 'linux'), null);
  assert.equal(containerPlatformWarning('container', 'win32'), warning);
});

test('container isolation: runHostCommand runs the runtime and passes secrets via env only', async () => {
  const root = tempDir();
  try {
    const spawnCalls = [];
    class FakeChild extends EventEmitter {
      constructor() {
        super();
        this.pid = 777;
        this.stdout = new EventEmitter();
        this.stderr = new EventEmitter();
      }
    }
    const spawnImpl = (bin, args, options) => {
      spawnCalls.push({ bin, args, options });
      const child = new FakeChild();
      setImmediate(() => {
        child.stdout.emit('data', 'container-output');
        child.emit('close', 0);
      });
      return child;
    };
    const result = await runHostCommand({
      command: 'node -e "console.log(process.env.SECRET)"',
      rootDir: root,
      secretEnv: { SECRET: 'secret-value' },
      timeoutMs: 15000,
      spawnImpl,
      spawnSyncImpl: () => ({ status: 0 }),
      sourceEnv: { PATH: 'C:/bin' },
      container: {
        runtime: 'docker',
        image: 'node:22-bookworm-slim',
        network: 'none',
        secretNames: ['SECRET'],
        name: 'modesmith-test',
      },
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.isolation, 'container');
    assert.equal(result.containerRuntime, 'docker');
    assert.equal(result.stdout, 'container-output');
    assert.equal(spawnCalls.length, 1);
    assert.equal(spawnCalls[0].bin, 'docker');
    assert.equal(spawnCalls[0].args[0], 'run');
    assert.ok(spawnCalls[0].args.includes('-e'));
    assert.equal(spawnCalls[0].args[spawnCalls[0].args.indexOf('-e') + 1], 'SECRET');
    assert.ok(!spawnCalls[0].args.join(' ').includes('secret-value'));
    assert.equal(spawnCalls[0].options.env.SECRET, 'secret-value');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

async function timeoutContainerScenario({ killStatus, rmStatus }) {
  const root = tempDir();
  const syncCalls = [];
  class FakeChild extends EventEmitter {
    constructor() {
      super();
      this.pid = 424243;
      this.stdout = new EventEmitter();
      this.stderr = new EventEmitter();
      this.killed = false;
    }
    kill() {
      if (this.killed) return true;
      this.killed = true;
      setImmediate(() => this.emit('close', null));
      return true;
    }
  }
  try {
    const result = await runHostCommand({
      command: 'sleep forever',
      rootDir: root,
      timeoutMs: 25,
      spawnImpl: () => new FakeChild(),
      spawnSyncImpl: (bin, args, options) => {
        syncCalls.push({ bin, args, options });
        if (args[0] === 'kill') return { status: killStatus, stdout: '', stderr: 'kill failed' };
        if (args[0] === 'rm') return { status: rmStatus, stdout: '', stderr: 'rm failed' };
        return { status: 0, stdout: '', stderr: '' };
      },
      platform: 'linux',
      sourceEnv: { PATH: '/bin' },
      container: {
        runtime: 'docker',
        image: 'node:22-bookworm-slim',
        network: 'none',
        secretNames: [],
        name: 'modesmith-test-timeout',
      },
    });
    return { result, syncCalls };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('container isolation: timeout falls back to rm -f and warns when docker kill fails', async () => {
  const { result, syncCalls } = await timeoutContainerScenario({ killStatus: 1, rmStatus: 0 });
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
  assert.ok(syncCalls.some((call) => call.bin === 'docker' && call.args[0] === 'kill' && call.args[1] === 'modesmith-test-timeout'));
  assert.ok(syncCalls.some((call) => call.bin === 'docker' && call.args[0] === 'rm' && call.args[1] === '-f' && call.args[2] === 'modesmith-test-timeout'));
  assert.equal(result.warnings, undefined, 'rm -f succeeded, no leftover warning expected');
});

test('container isolation: timeout cleanup warns with container name when both kill and rm fail', async () => {
  const { result, syncCalls } = await timeoutContainerScenario({ killStatus: 1, rmStatus: 1 });
  assert.equal(result.timedOut, true);
  assert.ok(syncCalls.some((call) => call.args[0] === 'kill'));
  assert.ok(syncCalls.some((call) => call.args[0] === 'rm' && call.args[1] === '-f'));
  assert.ok(Array.isArray(result.warnings));
  assert.equal(result.warnings.some((item) => item.includes('modesmith-test-timeout')), true);
  assert.match(result.warnings.join('\n'), /kill|rm/i);
});

test('container isolation: timeout does not call rm when docker kill succeeds', async () => {
  const { result, syncCalls } = await timeoutContainerScenario({ killStatus: 0, rmStatus: 0 });
  assert.equal(result.timedOut, true);
  assert.ok(syncCalls.some((call) => call.args[0] === 'kill'));
  assert.equal(syncCalls.some((call) => call.args[0] === 'rm'), false);
  assert.equal(result.warnings, undefined);
});

test('container isolation: policy validation and capability matrix expose container availability', () => {
  const base = tempDir();
  try {
    const root = path.join(base, 'project');
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(path.join(root, '.agent', 'modes', 'policy.json'), JSON.stringify({
      exec: { isolation: 'auto', containerImage: 'node:22-bookworm-slim', containerNetwork: 'none' },
    }), 'utf8');
    const { policy } = loadEffectivePolicy(root, { HOME: base, USERPROFILE: base });
    assert.equal(policy.exec.isolation, 'auto');
    assert.equal(policy.exec.containerImage, 'node:22-bookworm-slim');

    fs.writeFileSync(path.join(root, '.agent', 'modes', 'policy.json'), JSON.stringify({
      exec: { isolation: 'podman-only' },
    }), 'utf8');
    assert.throws(() => loadEffectivePolicy(root, { HOME: base, USERPROFILE: base }), (error) => error.code === 'INVALID_POLICY');

    const caps = detectCapabilities({
      rootDir: root,
      env: {},
      probe: () => ({ available: false, configured: false, reason: 'not-in-bb' }),
      containerProbe: () => ({ available: true, runtime: 'docker', version: 'Docker 29' }),
    });
    assert.equal(caps.capabilities.container.available, true);
    assert.equal(caps.capabilities.container.runtime, 'docker');
    assert.equal(caps.capabilities.container.mode, 'adapter');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('container isolation: default policy uses auto and selects the container when a runtime exists', () => {
  assert.equal(DEFAULT_POLICY.exec.isolation, 'auto');
  const base = tempDir();
  try {
    const root = path.join(base, 'project');
    fs.mkdirSync(root, { recursive: true });
    const { policy } = loadEffectivePolicy(root, { HOME: base, USERPROFILE: base });
    assert.equal(policy.exec.isolation, 'auto');
    const resolved = resolveExecutionIsolation({
      policy,
      detectRuntime: () => ({ available: true, runtime: 'docker', reason: null }),
    });
    assert.equal(resolved.isolation, 'container');
    assert.equal(resolved.container.runtime, 'docker');
    assert.deepEqual(resolved.warnings, []);
    const fallback = resolveExecutionIsolation({
      policy,
      detectRuntime: () => ({ available: false, runtime: null, reason: 'container-runtime-not-found' }),
    });
    assert.equal(fallback.isolation, 'host');
    assert.equal(fallback.warnings.length, 1);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('container isolation: migrateProjectIsolation dry-run, apply, already-set and missing-policy cases', () => {
  const base = tempDir();
  try {
    const root = path.join(base, 'project');
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    const file = policyFile(root);

    const noPolicy = migrateProjectIsolation({ rootDir: root });
    assert.equal(noPolicy.ok, true);
    assert.equal(noPolicy.changed, false);
    assert.equal(noPolicy.reason, 'NO_PROJECT_POLICY');
    assert.equal(noPolicy.dryRun, true);
    assert.equal(fs.existsSync(file), false);

    fs.writeFileSync(file, `${JSON.stringify({ exec: { allow: ['npm test'] } }, null, 2)}\n`, 'utf8');
    const dry = migrateProjectIsolation({ rootDir: root });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.wouldChange, true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).exec.isolation, undefined);

    const applied = migrateProjectIsolation({ rootDir: root, dryRun: false });
    assert.equal(applied.ok, true);
    assert.equal(applied.changed, true);
    const content = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(content.exec.isolation, 'auto');
    assert.deepEqual(content.exec.allow, ['npm test']);

    const again = migrateProjectIsolation({ rootDir: root, mode: 'docker', dryRun: false });
    assert.equal(again.changed, false);
    assert.equal(again.reason, 'ALREADY_SET');
    assert.equal(again.currentIsolation, 'auto');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).exec.isolation, 'auto');

    assert.throws(
      () => migrateProjectIsolation({ rootDir: root, mode: 'podman' }),
      (error) => error.code === 'BAD_ARGS',
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('container isolation: CLI migrate-isolation is dry-run by default and --apply writes policy', () => {
  const base = tempDir();
  try {
    const root = path.join(base, 'project');
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    const file = policyFile(root);
    fs.writeFileSync(file, `${JSON.stringify({ exec: { allow: ['npm run deploy'] } }, null, 2)}\n`, 'utf8');
    const env = { ...process.env, HOME: base, USERPROFILE: base };

    const dry = spawnSync(process.execPath, [CLI, 'migrate-isolation', '--root', root], { cwd: ROOT, env, encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr);
    const dryPayload = JSON.parse(dry.stdout);
    assert.equal(dryPayload.dryRun, true);
    assert.equal(dryPayload.wouldChange, true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).exec.isolation, undefined);

    const applied = spawnSync(process.execPath, [CLI, 'migrate-isolation', '--root', root, '--apply'], { cwd: ROOT, env, encoding: 'utf8' });
    assert.equal(applied.status, 0, applied.stderr);
    const appliedPayload = JSON.parse(applied.stdout);
    assert.equal(appliedPayload.changed, true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).exec.isolation, 'auto');

    const docker = spawnSync(process.execPath, [CLI, 'migrate-isolation', '--root', root, '--mode', 'docker'], { cwd: ROOT, env, encoding: 'utf8' });
    assert.equal(docker.status, 0, docker.stderr);
    const dockerPayload = JSON.parse(docker.stdout);
    assert.equal(dockerPayload.reason, 'ALREADY_SET');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});


test('container isolation: gateway exec_command with isolation=docker fails closed when Docker daemon is unreachable', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  try {
    fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
    fs.writeFileSync(policyFile(root), JSON.stringify({
      exec: { allow: ['marker'], isolation: 'docker', timeoutMs: 5000 },
    }), 'utf8');
    setPhase(root, 'build');
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir,
      projectId: 'demo-desktop',
      env: {
        DOCKER_HOST: 'tcp://127.0.0.1:1',
        DOCKER_CONTEXT: undefined,
        MODESMITH_CONTAINER_RUNTIME: 'docker',
        MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json'),
      },
    });
    ctx.lib.projects['demo-desktop'].commands.marker = `node -e "require('fs').writeFileSync('marker-ran.txt','ran')"`;
    const routed = await jsonRpc(ctx, 'route_task', {
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    }, 1);
    assert.equal(routed.ok, true, JSON.stringify(routed));
    const { taskId, routeId } = routed.decision;
    recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
    const requested = await jsonRpc(ctx, 'request_approval', {
      taskId, routeId, action: 'local-exec', scope: 'marker',
    }, 2);
    assert.equal(requested.ok, true, JSON.stringify(requested));
    approveTask({
      tasksDir, taskId, action: 'local-exec', scope: requested.request.scope, requestId: requested.request.id, grantedBy: 'cli',
    });
    const denied = await jsonRpc(ctx, 'exec_command', { routeId, commandId: 'marker' }, 3);
    assert.equal(denied.ok, false, JSON.stringify(denied));
    assert.equal(denied.error.code, 'CONTAINER_REQUIRED');
    assert.match(denied.error.message, /docker/i);
    assert.equal(fs.existsSync(path.join(root, 'marker-ran.txt')), false, 'host command must never run when docker isolation is required');
    const grants = trustedApprovals(tasksDir, taskId);
    assert.equal(Boolean(grants[0]?.consumedAt), false, 'failed isolation preflight must not burn the approval grant');
    const task = loadTask(tasksDir, taskId);
    assert.equal(task.status, 'active');
    assert.equal(task.history.some((item) => item.event === 'gateway_exec'), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
