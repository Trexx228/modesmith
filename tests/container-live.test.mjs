import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveExecutionIsolation, runHostCommand, detectContainerRuntime } from '../src/exec.mjs';
import { shellQuote } from '../src/util.mjs';

const LIVE = process.env.MODESMITH_CONTAINER_LIVE === '1';
const IMAGE = process.env.MODESMITH_CONTAINER_IMAGE || 'node:22-bookworm-slim';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-container-live-'));
}

function liveOptions() {
  return { skip: LIVE ? false : 'MODESMITH_CONTAINER_LIVE != 1 (live Docker scenarios skipped)' };
}

function containerPolicy(overrides = {}) {
  return {
    exec: {
      isolation: 'auto',
      containerImage: IMAGE,
      containerNetwork: 'none',
      timeoutMs: 20000,
      ...overrides,
    },
  };
}

async function runLive({
  command,
  rootDir,
  secretEnv = {},
  sourceEnv = process.env,
  policy = containerPolicy(),
}) {
  const isolation = resolveExecutionIsolation({ policy, env: process.env, secretNames: Object.keys(secretEnv) });
  assert.equal(isolation.isolation, 'container', `expected live container, got ${isolation.isolation}: ${isolation.warnings.join('; ')}`);
  assert.equal(isolation.container.runtime, 'docker');
  const result = await runHostCommand({
    command,
    rootDir,
    secretEnv,
    timeoutMs: policy.exec.timeoutMs,
    maxOutputBytes: policy.exec.maxOutputBytes ?? 200000,
    sourceEnv,
    container: isolation.container,
  });
  return { result, isolation };
}

async function waitForContainerRuntime(timeoutMs = 30000) {
  const startedAt = Date.now();
  let runtime = detectContainerRuntime({ env: process.env });
  while (!runtime.available && Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    runtime = detectContainerRuntime({ env: process.env });
  }
  return runtime;
}

test('container live: docker runtime is detected and exec.isolation=auto resolves to container', liveOptions(), async () => {
  // Docker daemon on fresh CI runners can take a few seconds after the job starts.
  const runtime = await waitForContainerRuntime();
  assert.equal(runtime.available, true, `docker is required for live container tests: ${runtime.reason}`);
  const isolation = resolveExecutionIsolation({ policy: containerPolicy(), env: process.env });
  assert.equal(isolation.isolation, 'container');
  assert.equal(isolation.container.runtime, 'docker');
  assert.equal(isolation.container.image, IMAGE);
  assert.deepEqual(isolation.warnings, []);
});

test('container live: basic command runs inside the container and reports isolation', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({ command: 'node -e "console.log(\'live-ok\')"', rootDir: root });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.timedOut, false);
    assert.equal(result.stdout.trim(), 'live-ok');
    assert.equal(result.isolation, 'container');
    assert.equal(result.containerRuntime, 'docker');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: non-zero exit code is propagated from the container', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({ command: 'node -e "process.exit(5)"', rootDir: root });
    assert.equal(result.exitCode, 5);
    assert.equal(result.timedOut, false);
    assert.equal(result.isolation, 'container');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: stdout and stderr are captured separately', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({
      command: 'node -e "console.log(\'out-line\'); console.error(\'err-line\')"',
      rootDir: root,
    });
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /out-line/);
    assert.match(result.stderr, /err-line/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: secret env values are not on the command line and are redacted in output', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({
      command: 'node -e "console.log(\'env:\' + process.env.LOCK_SECRET + \':args:\' + process.argv.slice(1).join(\',\'))"',
      rootDir: root,
      secretEnv: { LOCK_SECRET: 'live-secret-xyz-123' },
    });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.stdout.includes('live-secret-xyz-123'), false, 'secret must be redacted in stdout');
    assert.match(result.stdout, /env:\*\*\*:args:/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: minimal environment does not leak host secrets into the container', liveOptions(), async () => {
  const root = tempDir();
  try {
    const sourceEnv = {
      ...process.env,
      MODESMITH_APPROVAL_SECRET: 'host-approval-secret-xyz',
      MODESMITH_VAULT_PASSPHRASE: 'host-vault-passphrase-xyz',
      OPENAI_API_KEY: 'host-provider-token-xyz',
    };
    const { result } = await runLive({
      command: 'node -e "console.log([process.env.MODESMITH_APPROVAL_SECRET, process.env.MODESMITH_VAULT_PASSPHRASE, process.env.OPENAI_API_KEY].every((v) => v === undefined) ? \'clean-env\' : \'leaked-env\')"',
      rootDir: root,
      sourceEnv,
    });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.stdout.trim(), 'clean-env');
    assert.equal(JSON.stringify(result).includes('host-approval-secret-xyz'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: POSIX-quoted args with apostrophe and $var survive inside the container', liveOptions(), async () => {
  const root = tempDir();
  try {
    const values = ["x'y", '$HOME', 'a b', '$(echo injected)', '`id`'];
    const quoted = values.map((value) => shellQuote(value, 'linux')).join(' ');
    const { result } = await runLive({
      command: `node -e "console.log(JSON.stringify(process.argv.slice(1)))" ${quoted}`,
      rootDir: root,
    });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.deepEqual(JSON.parse(result.stdout.trim()), values);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: --network none blocks outbound IPv4 connections', liveOptions(), async () => {
  const root = tempDir();
  try {
    const code = "const http=require('http');const req=http.get('http://1.1.1.1:80/',()=>process.exit(0));req.on('error',()=>process.exit(7));setTimeout(()=>process.exit(8),6000);";
    const { result } = await runLive({
      command: `node -e ${JSON.stringify(code)}`,
      rootDir: root,
    });
    assert.equal(result.exitCode, 7, `expected network error, got exit=${result.exitCode} stdout=${result.stdout} stderr=${result.stderr}`);
    assert.equal(result.timedOut, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: project root is mounted at /workspace and files written there persist on the host', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({
      command: 'node -e "console.log(process.cwd()); require(\'fs\').writeFileSync(\'live-marker.txt\', \'from-container\')"',
      rootDir: root,
    });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.stdout.trim(), '/workspace');
    const marker = path.join(root, 'live-marker.txt');
    assert.equal(fs.existsSync(marker), true);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'from-container');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: files outside the project root are not mounted into the container', liveOptions(), async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  const outside = path.join(base, 'outside-host-secret.txt');
  fs.writeFileSync(outside, 'outside-data', 'utf8');
  try {
    const { result } = await runLive({
      command: `node -e "console.log(require('fs').existsSync(process.argv[1]))" ${shellQuote(outside)}`,
      rootDir: root,
    });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.stdout.trim(), 'false', 'host file outside the project root must not be visible in the container');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('container live: symlink inside the project cannot escape the mounted root', liveOptions(), async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  const outside = path.join(base, 'outside-target.txt');
  fs.writeFileSync(outside, 'outside-target-data', 'utf8');
  let created = false;
  try {
    try {
      fs.symlinkSync(outside, path.join(root, 'escape-link.txt'));
      created = true;
    } catch {
      created = false;
    }
    if (!created) return;
    const { result } = await runLive({
      command: 'node -e "console.log(require(\'fs\').existsSync(\'escape-link.txt\'))"',
      rootDir: root,
    });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.stdout.trim(), 'false', 'symlink target outside the mount must not resolve inside the container');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('container live: timeout kills the container command and reports timedOut', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({
      command: 'node -e "setTimeout(() => {}, 30000)"',
      rootDir: root,
      policy: containerPolicy({ timeoutMs: 2000 }),
    });
    assert.equal(result.timedOut, true);
    assert.equal(result.exitCode, null);
    assert.equal(result.isolation, 'container');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: output truncation limit still applies inside the container', liveOptions(), async () => {
  const root = tempDir();
  try {
    const { result } = await runLive({
      command: 'node -e "console.log(\'x\'.repeat(5000))"',
      rootDir: root,
      policy: containerPolicy({ maxOutputBytes: 100 }),
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.truncated, true);
    assert.ok(result.stdout.length <= 100, `stdout should be capped, got ${result.stdout.length}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container live: explicit isolation=none runs on the host instead of a container', liveOptions(), async () => {
  const root = tempDir();
  try {
    const isolation = resolveExecutionIsolation({ policy: { exec: { isolation: 'none' } }, env: process.env });
    assert.equal(isolation.isolation, 'host');
    assert.equal(isolation.container, null);
    const result = await runHostCommand({
      command: 'node -e "console.log(process.platform)"',
      rootDir: root,
      timeoutMs: 15000,
      sourceEnv: process.env,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.isolation, 'host');
    assert.equal(result.containerRuntime, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
