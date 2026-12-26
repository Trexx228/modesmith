import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { UserError } from './util.mjs';

export const MIN_APPROVAL_SECRET_LENGTH = 8;

export function defaultApprovalFile(env = process.env) {
  return env.MODESMITH_APPROVAL_FILE || path.join(os.homedir(), '.modesmith', 'approval.json');
}

export function defaultApprovalSecretFile(file = defaultApprovalFile(), env = process.env) {
  if (typeof env?.MODESMITH_APPROVAL_SECRET_FILE === 'string' && env.MODESMITH_APPROVAL_SECRET_FILE.trim()) {
    return path.resolve(env.MODESMITH_APPROVAL_SECRET_FILE.trim());
  }
  const resolved = path.resolve(file);
  const dir = path.dirname(resolved);
  const base = path.basename(resolved);
  const stem = base.toLowerCase().endsWith('.json') ? base.slice(0, -5) : base;
  return path.join(dir, `${stem}.secret`);
}

function normalizeSecret(secret) {
  if (typeof secret !== 'string' || !secret.trim()) {
    throw new UserError(
      'Для approve/reject нужен пользовательский секрет в MODESMITH_APPROVAL_SECRET (не храните его в файлах проекта). Один раз в терминале пользователя: задайте MODESMITH_APPROVAL_SECRET (минимум 8 символов) и выполните "node src/cli.mjs approval init".',
      'APPROVAL_SECRET_REQUIRED',
    );
  }
  if (secret.length < MIN_APPROVAL_SECRET_LENGTH) {
    throw new UserError(
      `MODESMITH_APPROVAL_SECRET должен быть не короче ${MIN_APPROVAL_SECRET_LENGTH} символов.`,
      'APPROVAL_SECRET_TOO_SHORT',
    );
  }
  return secret;
}

function derive(secret, salt) {
  return scryptSync(secret, Buffer.from(salt, 'hex'), 32).toString('hex');
}

function readConfig(file) {
  if (!fs.existsSync(file)) return null;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Не удалось прочитать approval-конфиг ${file}: ${error.message}`, 'APPROVAL_CONFIG_CORRUPT');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1
    || typeof data.salt !== 'string' || !/^[0-9a-f]{32}$/i.test(data.salt)
    || typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/i.test(data.hash)) {
    throw new UserError(`approval-конфиг ${file} повреждён или имеет неверный формат.`, 'APPROVAL_CONFIG_CORRUPT');
  }
  return data;
}

function matchesSecret(config, secret) {
  const expected = Buffer.from(config.hash, 'hex');
  const actual = Buffer.from(derive(secret, config.salt), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function readSecretFile(file) {
  if (!file || !fs.existsSync(file)) return null;
  try {
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 4096) return null;
    const value = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    return value.length >= MIN_APPROVAL_SECRET_LENGTH ? value : null;
  } catch {
    return null;
  }
}

function writeSecretFile(file, secret) {
  const resolved = path.resolve(file);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmp = `${resolved}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(
    tmp,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0),
    0o600,
  );
  try {
    fs.writeFileSync(fd, `${secret}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, resolved);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore
    }
    throw error;
  }
  try {
    fs.chmodSync(resolved, 0o600);
  } catch {
    // chmod may be unavailable on some filesystems.
  }
  return resolved;
}

export function approvalStatus({ file = defaultApprovalFile(), env = process.env } = {}) {
  const resolved = path.resolve(file);
  let configured = false;
  let error = null;
  try {
    configured = readConfig(resolved) !== null;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const secretInEnv = typeof env.MODESMITH_APPROVAL_SECRET === 'string' && env.MODESMITH_APPROVAL_SECRET.length > 0;
  const secretFile = defaultApprovalSecretFile(resolved, env);
  const secretInFile = readSecretFile(secretFile) !== null;
  return {
    file: resolved,
    configured,
    valid: configured && !error,
    secretInEnv,
    secretFile,
    secretInFile,
    ...(error ? { error } : {}),
  };
}

export function readApprovalSecret({ file = defaultApprovalFile(), env = process.env } = {}) {
  if (typeof env?.MODESMITH_APPROVAL_SECRET === 'string' && env.MODESMITH_APPROVAL_SECRET.length > 0) {
    return env.MODESMITH_APPROVAL_SECRET;
  }
  return readSecretFile(defaultApprovalSecretFile(file, env)) ?? undefined;
}

/**
 * Инициализирует или проверяет пользовательский approval-секрет.
 * Существующий конфиг нельзя перезаписать без знания старого секрета.
 */
export function initApprovalSecret({ file = defaultApprovalFile(), secret, now = new Date() } = {}) {
  const normalized = normalizeSecret(secret);
  const resolved = path.resolve(file);
  const existing = readConfig(resolved);
  if (existing) {
    if (!matchesSecret(existing, normalized)) {
      throw new UserError(
        'Approval-секрет уже настроен; для изменения нужен текущий MODESMITH_APPROVAL_SECRET.',
        'APPROVAL_SECRET_MISMATCH',
      );
    }
    return { ok: true, file: resolved, configured: true, unchanged: true };
  }
  const salt = randomBytes(16).toString('hex');
  const config = {
    version: 1,
    algorithm: 'scrypt-sha256',
    salt,
    hash: derive(normalized, salt),
    createdAt: now.toISOString(),
  };
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmp = `${resolved}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.renameSync(tmp, resolved);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore
    }
    throw error;
  }
  return { ok: true, file: resolved, configured: true, created: true };
}

/**
 * Идемпотентная авто-настройка approval для `connect opencode --strict`:
 * - уже настроенный конфиг не меняется;
 * - из MODESMITH_APPROVAL_SECRET берётся пользовательский секрет, если задан;
 * - иначе генерируется случайный секрет и сохраняется в файл рядом с
 *   approval.json (0600, вне проекта), чтобы CLI/UI approve могли проверить
 *   подтверждение без ручного `approval init`.
 */
export function autoInitApprovalSecret({ file = defaultApprovalFile(), env = process.env, dryRun = false, now = new Date() } = {}) {
  const resolved = path.resolve(file);
  const status = approvalStatus({ file: resolved, env });
  if (status.valid) {
    return {
      configured: true,
      initialized: false,
      valid: true,
      dryRun: Boolean(dryRun),
      file: resolved,
      secretSource: status.secretInEnv ? 'env' : status.secretInFile ? 'file' : 'none',
      ...(status.secretInFile ? { secretFile: status.secretFile } : {}),
    };
  }
  if (status.error) {
    return {
      configured: false,
      initialized: false,
      valid: false,
      dryRun: Boolean(dryRun),
      file: resolved,
      error: status.error,
    };
  }
  const envSecret = typeof env?.MODESMITH_APPROVAL_SECRET === 'string' && env.MODESMITH_APPROVAL_SECRET.length > 0
    ? env.MODESMITH_APPROVAL_SECRET
    : null;
  if (envSecret) {
    normalizeSecret(envSecret);
    if (!dryRun) initApprovalSecret({ file: resolved, secret: envSecret, now });
    return {
      configured: !dryRun,
      initialized: !dryRun,
      wouldInitialize: true,
      dryRun: Boolean(dryRun),
      file: resolved,
      secretSource: 'env',
    };
  }
  const secretFile = defaultApprovalSecretFile(resolved, env);
  const existingFileSecret = readSecretFile(secretFile);
  const generated = !existingFileSecret;
  const secret = existingFileSecret ?? randomBytes(24).toString('base64url');
  if (dryRun) {
    return {
      configured: false,
      initialized: false,
      wouldInitialize: true,
      dryRun: true,
      file: resolved,
      secretSource: 'file',
      secretFile,
    };
  }
  if (generated) writeSecretFile(secretFile, secret);
  try {
    initApprovalSecret({ file: resolved, secret, now });
  } catch (error) {
    if (generated) {
      try {
        fs.rmSync(secretFile, { force: true });
      } catch {
        // ignore
      }
    }
    throw error;
  }
  return {
    configured: true,
    initialized: true,
    created: true,
    dryRun: false,
    file: resolved,
    secretSource: 'file',
    secretFile,
  };
}

export function verifyApprovalSecret({ file = defaultApprovalFile(), secret } = {}) {
  const normalized = normalizeSecret(secret);
  const resolved = path.resolve(file);
  const config = readConfig(resolved);
  if (!config) {
    throw new UserError(
      `Approval-секрет не настроен (${resolved}). Пользователь должен выполнить "node src/cli.mjs approval init" в своём терминале с MODESMITH_APPROVAL_SECRET.`,
      'APPROVAL_NOT_CONFIGURED',
    );
  }
  if (!matchesSecret(config, normalized)) {
    throw new UserError('Неверный пользовательский approval-секрет.', 'APPROVAL_SECRET_INVALID');
  }
  return { ok: true, file: resolved };
}
