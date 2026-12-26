import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { UserError } from './util.mjs';

export const MIN_APPROVAL_SECRET_LENGTH = 8;

export function defaultApprovalFile(env = process.env) {
  return env.MODESMITH_APPROVAL_FILE || path.join(os.homedir(), '.modesmith', 'approval.json');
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

export function approvalStatus({ file = defaultApprovalFile(), env = process.env } = {}) {
  const resolved = path.resolve(file);
  let configured = false;
  let error = null;
  try {
    configured = readConfig(resolved) !== null;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  return {
    file: resolved,
    configured,
    valid: configured && !error,
    secretInEnv: typeof env.MODESMITH_APPROVAL_SECRET === 'string' && env.MODESMITH_APPROVAL_SECRET.length > 0,
    ...(error ? { error } : {}),
  };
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
