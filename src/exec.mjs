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
}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new UserError('exec_command требует непустую команду', 'BAD_ARGS');
  }
  const env = minimalEnv({ sourceEnv, extra: secretEnv, platform });
  const cwd = path.resolve(rootDir);
  const bin = platform === 'win32' ? 'powershell.exe' : '/bin/sh';
  const args = platform === 'win32'
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command]
    : ['-lc', command];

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
      });
    });
  });
}
