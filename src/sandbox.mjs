import path from 'node:path';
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
}) {
  const args = [
    'run', '--rm',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--tmpfs', '/tmp:rw,noexec,nosuid',
    '-v', `${path.resolve(rootDir)}:/workspace`,
    '-w', '/workspace',
    '--network', network === 'bridge' ? 'bridge' : 'none',
  ];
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
  spawnImpl = spawn,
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
  if (backend) {
    bin = backend.name;
    args = buildContainerArgs({ rootDir: cwd, command, image, network, secretNames });
  } else if (platform === 'win32') {
    bin = 'powershell.exe';
    args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command];
  } else {
    bin = '/bin/sh';
    args = ['-lc', command];
  }

  const secretValues = Object.values(secretEnv);
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let finished = false;
    let child;
    try {
      child = spawnImpl(bin, args, {
        cwd,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(new UserError(`Не удалось запустить команду: ${error.message}`, 'EXEC_SPAWN_FAILED'));
      return;
    }

    const append = (stream, chunk) => {
      const text = chunk.toString('utf8');
      const current = stream === 'stdout' ? stdout : stderr;
      const limit = maxOutputBytes;
      if (current.length + text.length > limit) {
        truncated = true;
        const remaining = Math.max(0, limit - current.length);
        if (stream === 'stdout') stdout += text.slice(0, remaining);
        else stderr += text.slice(0, remaining);
      } else if (stream === 'stdout') stdout += text;
      else stderr += text;
    };
    child.stdout?.on('data', (chunk) => append('stdout', chunk));
    child.stderr?.on('data', (chunk) => append('stderr', chunk));

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // Процесс уже завершён.
      }
    }, timeoutMs);

    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(new UserError(`Не удалось запустить команду "${bin}": ${error.message}`, 'EXEC_SPAWN_FAILED'));
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        exitCode: timedOut ? null : code,
        timedOut,
        stdout: redactSecrets(stdout, secretValues),
        stderr: redactSecrets(stderr, secretValues),
        truncated,
        isolation: backend ? 'container' : 'none',
        sandbox: backend ? backend.name : 'host',
      });
    });
  });
}
