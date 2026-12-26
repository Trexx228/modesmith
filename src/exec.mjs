import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { UserError, shellQuote } from './util.mjs';

export function redactSecrets(text, secretValues = []) {
  let result = String(text ?? '');
  const values = [...new Set(secretValues.filter((value) => typeof value === 'string' && value.length > 0))]
    .sort((a, b) => b.length - a.length);
  for (const value of values) {
    result = result.split(value).join('***');
  }
  return result;
}

const POSIX_KEEP = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'TMP', 'TEMP', 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'PYTHONUTF8', 'DOCKER_HOST', 'DOCKER_CONTEXT'];
const WINDOWS_KEEP = [
  'PATH', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'COMSPEC', 'ComSpec', 'WINDIR',
  'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)',
  'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'PYTHONUTF8', 'DOCKER_HOST', 'DOCKER_CONTEXT',
];

/**
 * Detect Docker/Podman for optional exec_command container isolation.
 * The capability probe never throws: a missing runtime becomes available:false.
 */
export function detectContainerRuntime({ env = process.env, spawnSyncImpl = spawnSync } = {}) {
  const candidates = [];
  if (typeof env?.MODESMITH_CONTAINER_RUNTIME === 'string' && env.MODESMITH_CONTAINER_RUNTIME.trim()) {
    candidates.push(env.MODESMITH_CONTAINER_RUNTIME.trim());
  }
  candidates.push('docker', 'podman');
  let cliFound = false;
  for (const runtime of [...new Set(candidates)]) {
    try {
      const probe = (args) => spawnSyncImpl(runtime, args, {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
        cwd: os.tmpdir(),
        env: minimalEnv({ sourceEnv: env, platform: process.platform }),
      });
      const versionResult = probe(['--version']);
      if (versionResult?.error || versionResult?.status !== 0) continue;
      cliFound = true;
      const infoResult = probe(['info']);
      if (infoResult?.error || infoResult?.status !== 0) continue;
      const version = `${versionResult.stdout ?? ''}${versionResult.stderr ?? ''}`.trim().split(/\r?\n/)[0] || null;
      return { available: true, runtime, version, reason: null };
    } catch {
      // try the next runtime
    }
  }
  return {
    available: false,
    runtime: null,
    version: null,
    reason: cliFound ? 'container-daemon-unavailable' : 'container-runtime-not-found',
  };
}

export function buildContainerArgs({ runtime, image, command, rootDir, secretNames = [], network = 'none', name = null, user = null }) {
  const mount = `${path.resolve(rootDir).replace(/\\/g, '/')}:/workspace`;
  const args = [
    'run', '--rm',
    ...(name ? ['--name', name] : []),
    ...(user ? ['--user', user] : []),
    '--network', network,
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '256',
    '--memory', '512m',
    '--cpus', '1',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
    '-v', mount,
    '-w', '/workspace',
  ];
  for (const secretName of secretNames) args.push('-e', secretName);
  args.push(image, '/bin/sh', '-lc', command);
  return args;
}

export function resolveExecutionIsolation({
  policy,
  env = process.env,
  detectRuntime = detectContainerRuntime,
  secretNames = [],
} = {}) {
  const mode = policy?.exec?.isolation ?? 'auto';
  if (mode === 'none') return { isolation: 'host', container: null, warnings: [] };
  if (!['docker', 'auto'].includes(mode)) {
    throw new UserError(`Некорректный режим изоляции exec.isolation: "${mode}" (ожидается none|docker|auto).`, 'BAD_POLICY');
  }
  const detected = detectRuntime({ env });
  if (mode === 'docker' && !(detected?.available === true && detected.runtime === 'docker')) {
    const detail = detected?.available === true
      ? `runtime "${detected.runtime}" не подходит для режима docker`
      : (detected?.reason ?? detected?.runtime ?? 'runtime не найден');
    throw new UserError(
      `exec.isolation="docker" требует доступный Docker (${detail}); команда не запущена. Используйте isolation="auto" для fallback на хост.`,
      'CONTAINER_REQUIRED',
    );
  }
  if (detected?.available !== true) {
    const detail = detected?.reason ?? detected?.runtime ?? 'not found';
    return {
      isolation: 'host',
      container: null,
      warnings: [`Container isolation "${mode}" unavailable (${detail}); running command on host.`],
    };
  }
  const user = typeof process.getuid === 'function' && typeof process.getgid === 'function'
    ? `${process.getuid()}:${process.getgid()}`
    : null;
  return {
    isolation: 'container',
    container: {
      runtime: detected.runtime,
      image: policy?.exec?.containerImage || 'node:22-bookworm-slim',
      network: policy?.exec?.containerNetwork === 'bridge' ? 'bridge' : 'none',
      secretNames,
      name: `modesmith-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      ...(user ? { user } : {}),
    },
    warnings: [],
  };
}

export function minimalEnv({ sourceEnv = process.env, extra = {}, platform = process.platform } = {}) {
  const keep = platform === 'win32' ? WINDOWS_KEEP : POSIX_KEEP;
  const env = {};
  for (const key of keep) {
    if (sourceEnv[key] !== undefined) env[key] = sourceEnv[key];
  }
  return { ...env, ...extra };
}

export function shellPlatformForExecution(isolation, platform = process.platform) {
  const kind = typeof isolation === 'string' ? isolation : isolation?.isolation;
  return kind === 'container' ? 'linux' : platform;
}

/**
 * Build the full command line from a named profile command and its args.
 * Container commands always run through Linux `/bin/sh -lc`, so their args
 * must use POSIX quoting even when ModeSmith itself runs on Windows.
 */
export function buildCommandLine(command, args = [], { isolation = 'host', platform = process.platform } = {}) {
  if (!Array.isArray(args) || args.length === 0) return command;
  const quotePlatform = shellPlatformForExecution(isolation, platform);
  return `${command} ${args.map((item) => shellQuote(item, quotePlatform)).join(' ')}`;
}

export function containerPlatformWarning(isolation, platform = process.platform) {
  const kind = typeof isolation === 'string' ? isolation : isolation?.isolation;
  if (kind !== 'container' || platform !== 'win32') return null;
  return 'Windows host with Linux container: project command must be POSIX-compatible (/bin/sh -lc); args are POSIX-quoted.';
}

function killProcessTree(child, { platform, spawnSyncImpl }) {
  if (!child) return;
  if (platform === 'win32' && child.pid) {
    try {
      const result = spawnSyncImpl('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        stdio: 'ignore',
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

/**
 * Запускает именованную команду профиля на хосте. Возвращает вывод с
 * редактированием секретов.
 */
export function runHostCommand({
  command,
  rootDir = process.cwd(),
  secretEnv = {},
  timeoutMs = 120000,
  maxOutputBytes = 200000,
  spawnImpl = spawn,
  spawnSyncImpl = spawnSync,
  platform = process.platform,
  sourceEnv = process.env,
  container = null,
}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new UserError('exec_command требует непустую команду', 'BAD_ARGS');
  }
  const env = minimalEnv({ sourceEnv, extra: secretEnv, platform });
  const cwd = path.resolve(rootDir);
  const bin = container ? container.runtime : (platform === 'win32' ? 'powershell.exe' : '/bin/sh');
  const args = container
    ? buildContainerArgs({
      runtime: container.runtime,
      image: container.image,
      command,
      rootDir: cwd,
      secretNames: container.secretNames ?? Object.keys(secretEnv),
      network: container.network ?? 'none',
      name: container.name ?? null,
      user: container.user ?? null,
    })
    : (platform === 'win32'
      ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command]
      : ['-lc', command]);

  const secretValues = Object.values(secretEnv);
  return new Promise((resolve, reject) => {
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let finished = false;
    let containerCleanupWarning = null;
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
      killProcessTree(child, { platform, spawnSyncImpl });
      if (container?.name && container.runtime) {
        const cleanup = (args) => {
          try {
            const result = spawnSyncImpl(container.runtime, args, {
              encoding: 'utf8',
              timeout: 5000,
              windowsHide: true,
              stdio: 'ignore',
            });
            return !result?.error && result?.status === 0;
          } catch {
            return false;
          }
        };
        let cleaned = cleanup(['kill', container.name]);
        if (!cleaned) cleaned = cleanup(['rm', '-f', container.name]);
        if (!cleaned) {
          containerCleanupWarning = `Container ${container.name} may still be running: docker kill and rm -f both failed.`;
        }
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
      const stdoutText = Buffer.concat(stdoutChunks).toString('utf8');
      const stderrText = Buffer.concat(stderrChunks).toString('utf8');
      resolve({
        exitCode: timedOut ? null : code,
        timedOut,
        stdout: redactSecrets(stdoutText, secretValues),
        stderr: redactSecrets(stderrText, secretValues),
        truncated,
        isolation: container ? 'container' : 'host',
        containerRuntime: container?.runtime ?? null,
        ...(containerCleanupWarning ? { warnings: [containerCleanupWarning] } : {}),
      });
    });
  });
}
