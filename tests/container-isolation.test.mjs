import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { buildContainerArgs, detectContainerRuntime, resolveExecutionIsolation, runHostCommand } from '../src/exec.mjs';
import { loadEffectivePolicy } from '../src/policy.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-container-'));
}

test('container isolation: capability detection and host fallback warning', () => {
  const runtime = detectContainerRuntime({
    env: {},
    spawnSyncImpl: (bin, args) => (bin === 'docker' && args[0] === '--version'
      ? { status: 0, stdout: 'Docker version 29.0.0\n', stderr: '' }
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

  const fallback = resolveExecutionIsolation({
    policy: { exec: { isolation: 'docker' } },
    detectRuntime: () => ({ available: false, runtime: null, reason: 'container-runtime-not-found' }),
  });
  assert.equal(fallback.isolation, 'host');
  assert.equal(fallback.container, null);
  assert.equal(fallback.warnings.length, 1);
  assert.match(fallback.warnings[0], /unavailable/);

  const autoPodman = resolveExecutionIsolation({
    policy: { exec: { isolation: 'docker' } },
    detectRuntime: () => ({ available: true, runtime: 'podman', reason: null }),
  });
  assert.equal(autoPodman.isolation, 'host', 'docker policy does not silently use podman');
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
    });
    const line = args.join(' ');
    assert.ok(args.includes('--network'));
    assert.equal(args[args.indexOf('--network') + 1], 'none');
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
