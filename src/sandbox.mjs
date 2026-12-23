import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { UserError } from './util.mjs';

export function redactSecrets(text, secretValues = []) {
  let result = String(text ?? '');
  const values = [...new Set(secretValues.filter((value) => typeof value === 'string' && value.length > 0))]
    .sort((a, b) => b.length - a.length);
  for (const value of values) {
    result = result.split(value).join('***');
  }
  return result;
}

/**
 * Определяет доступный контейнерный backend. Без него запуск возможен только
 * в явно разрешённом host-режиме без изоляции.
 */
export function detectSandboxBackend({ env = process.env } = {}) {
  const forced = String(env.MODESMITH_SANDBOX_BACKEND ?? '').trim().toLowerCase();
  if (['none', 'host', 'off'].includes(forced)) return null;
  const candidates = forced === 'docker' || forced === 'podman' ? [forced] : ['docker', 'podman'];
  for (const name of candidates) {
    const result = spawnSync(name, ['info', '--format', '{{.ServerVersion}}'], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: process.env,
    });
    if (result.status === 0) {
      return { name, version: String(result.stdout ?? '').trim() || 'unknown' };
    }
  }
  return null;
}

export function buildContainerArgs({
  rootDir,
  command,
  image = 'node:20-bookworm-slim',
  network = 'none',
  secretNames = [],
  containerName = null,
  workspaceWritable = false,
}) {
  const args = [
    'run', '--rm',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--tmpfs', '/tmp:rw,noexec,nosuid',
    '-v', `${path.resolve(rootDir)}:/workspace${workspaceWritable ? ':rw' : ':ro'}`,
    '-w', '/workspace',
    '--network', network === 'bridge' ? 'bridge' : 'none',
  ];
  if (containerName) args.push('--name', containerName);
  for (const name of [...new Set(secretNames)].sort()) {
    args.push('-e', name);
  }
  args.push(image, 'sh', '-lc', command);
  return args;
}

const POSIX_KEEP = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'TMP', 'TEMP', 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'PYTHONUTF8'];
const WINDOWS_KEEP = [
  'PATH', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'COMSPEC', 'ComSpec', 'WINDIR',
  'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)',
  'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'PYTHONUTF8',
];

export function minimalEnv({ sourceEnv = process.env, extra = {}, platform = process.platform } = {}) {
  const keep = platform === 'win32' ? WINDOWS_KEEP : POSIX_KEEP;
  const env = {};
  for (const key of keep) {
    if (sourceEnv[key] !== undefined) env[key] = sourceEnv[key];
  }
  return { ...env, ...extra };
}

function cleanupEnv(sourceEnv, platform) {
  const env = minimalEnv({ sourceEnv, platform });
  for (const key of ['DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) {
    if (sourceEnv?.[key] !== undefined) env[key] = sourceEnv[key];
  }
  return env;
}

function killProcessTree(child, { platform, spawnSyncImpl, sourceEnv }) {
  if (!child) return;
  if (platform === 'win32' && child.pid) {
    try {
      const result = spawnSyncImpl('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        stdio: 'ignore',
        env: cleanupEnv(sourceEnv, platform),
      });
      if (result && !result.error && result.status === 0) return;
    } catch {
      // Fallback на kill прямого процесса.
    }
  }
  if (platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      // Процесс не в отдельной группе или уже завершён.
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    try {
      child.kill();
    } catch {
      // Процесс уже завершён.
    }
  }
}

function removeContainer(backend, containerName, { spawnSyncImpl, sourceEnv, platform }) {
  if (!backend?.name || !containerName) return;
  try {
    spawnSyncImpl(backend.name, ['rm', '-f', containerName], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: 'ignore',
      env: cleanupEnv(sourceEnv, platform),
    });
  } catch {
    // Контейнер уже удалён/не создан.
  }
}

/**
 * Запускает команду в контейнере (если backend передан) или на хосте
 * (только при allowedUnsandboxed=true). Возвращает вывод с редактированием секретов.
 */
export function runSandboxedCommand({
  command,
  rootDir = process.cwd(),
  backend = null,
  allowedUnsandboxed = false,
  secretEnv = {},
  secretNames = Object.keys(secretEnv),
  image = 'node:20-bookworm-slim',
  network = 'none',
  timeoutMs = 120000,
  maxOutputBytes = 200000,
  workspaceWritable = false,
  spawnImpl = spawn,
  spawnSyncImpl = spawnSync,
  platform = process.platform,
  sourceEnv = process.env,
}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new UserError('exec_command требует непустую команду', 'BAD_ARGS');
  }
  if (!backend && !allowedUnsandboxed) {
    throw new UserError(
      'Sandbox backend (docker/podman) не найден. Запуск без изоляции запрещён политикой; установите контейнерный runtime или явно включите exec.allowUnsandboxed в проектной политике.',
      'SANDBOX_UNAVAILABLE',
    );
  }
  const env = minimalEnv({ sourceEnv, extra: secretEnv, platform });
  let bin;
  let args;
  const cwd = path.resolve(rootDir);
  const containerName = backend
    ? `modesmith-${process.pid}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
    : null;
  if (backend) {
    bin = backend.name;
    args = buildContainerArgs({ rootDir: cwd, command, image, network, secretNames, containerName, workspaceWritable });
  } else if (platform === 'win32') {
    bin = 'powershell.exe';
    args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command];
  } else {
    bin = '/bin/sh';
    args = ['-lc', command];
  }

  const secretValues = Object.values(secretEnv);
  return new Promise((resolve, reject) => {
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let finished = false;
    let child;
    const limitBytes = Math.max(1, Number(maxOutputBytes) || 200000);
    try {
      child = spawnImpl(bin, args, {
        cwd,
        env,
        windowsHide: true,
        detached: platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      if (backend) removeContainer(backend, containerName, { spawnSyncImpl, sourceEnv, platform });
      reject(new UserError(`Не удалось запустить команду: ${error.message}`, 'EXEC_SPAWN_FAILED'));
      return;
    }

    const append = (stream, chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? ''), 'utf8');
      if (buffer.length === 0) return;
      const current = stream === 'stdout' ? stdoutBytes : stderrBytes;
      const remaining = Math.max(0, limitBytes - current);
      if (remaining === 0) {
        truncated = true;
        return;
      }
      const take = buffer.length > remaining ? buffer.subarray(0, remaining) : buffer;
      if (take.length < buffer.length) truncated = true;
      if (stream === 'stdout') {
        stdoutChunks.push(take);
        stdoutBytes += take.length;
      } else {
        stderrChunks.push(take);
        stderrBytes += take.length;
      }
    };
    child.stdout?.on('data', (chunk) => append('stdout', chunk));
    child.stderr?.on('data', (chunk) => append('stderr', chunk));

    const timer = setTimeout(() => {
      timedOut = true;
      if (backend) removeContainer(backend, containerName, { spawnSyncImpl, sourceEnv, platform });
      killProcessTree(child, { platform, spawnSyncImpl, sourceEnv });
    }, timeoutMs);

    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (backend) removeContainer(backend, containerName, { spawnSyncImpl, sourceEnv, platform });
      reject(new UserError(`Не удалось запустить команду "${bin}": ${error.message}`, 'EXEC_SPAWN_FAILED'));
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (backend && timedOut) removeContainer(backend, containerName, { spawnSyncImpl, sourceEnv, platform });
      const stdoutText = Buffer.concat(stdoutChunks).toString('utf8');
      const stderrText = Buffer.concat(stderrChunks).toString('utf8');
      resolve({
        exitCode: timedOut ? null : code,
        timedOut,
        stdout: redactSecrets(stdoutText, secretValues),
        stderr: redactSecrets(stderrText, secretValues),
        truncated,
        isolation: backend ? 'container' : 'none',
        sandbox: backend ? backend.name : 'host',
      });
    });
  });
}
