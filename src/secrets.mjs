import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { UserError } from './util.mjs';

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_NAMES = new Set(['__proto__', 'prototype', 'constructor']);

function validateSecretName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name) || RESERVED_NAMES.has(name)) {
    throw new UserError(
      'Имя секрета должно быть именем переменной окружения: [A-Za-z_][A-Za-z0-9_]* и не может быть __proto__, prototype или constructor',
      'BAD_SECRET_NAME',
    );
  }
  return name;
}

export function defaultVaultFile(env = process.env) {
  return env.MODESMITH_VAULT_FILE || path.join(os.homedir(), '.modesmith', 'vault.json');
}

export function passphraseFromEnv(env = process.env) {
  if (typeof env.MODESMITH_VAULT_PASSPHRASE === 'string' && env.MODESMITH_VAULT_PASSPHRASE) {
    return env.MODESMITH_VAULT_PASSPHRASE;
  }
  const file = env.MODESMITH_VAULT_PASSPHRASE_FILE;
  if (typeof file === 'string' && file.trim()) {
    try {
      const value = fs.readFileSync(file.trim(), 'utf8').replace(/\r?\n$/, '');
      return value.length > 0 ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

function requirePassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 8) {
    throw new UserError(
      'Нужна мастер-парольная фраза (минимум 8 символов) в MODESMITH_VAULT_PASSPHRASE, MODESMITH_VAULT_PASSPHRASE_FILE или переданная явно.',
      'VAULT_PASSPHRASE_REQUIRED',
    );
  }
}

function encryptData(data, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    version: 1,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptData(envelope, passphrase) {
  try {
    const key = scryptSync(passphrase, Buffer.from(envelope.salt, 'base64'), 32);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    throw new UserError('Не удалось расшифровать vault: неверная парольная фраза или повреждённый файл.', 'VAULT_DECRYPT_FAILED');
  }
}

function writeVaultEnvelope(file, envelope) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(2).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(envelope, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // На Windows chmod может быть ограничен; файл всё равно зашифрован.
  }
}

function readEnvelope(file) {
  if (!fs.existsSync(file)) {
    throw new UserError(`Vault не найден: ${file}. Выполните secrets init.`, 'VAULT_NOT_INITIALIZED');
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new UserError(`Файл vault повреждён: ${error.message}`, 'VAULT_CORRUPT');
  }
}

export function vaultStatus({ file = defaultVaultFile(), lang = 'ru' } = {}) {
  const warning = lang === 'en'
    ? 'Experimental local vault (own crypto, no OS keychain); use only as a fallback, prefer ADE/environment secrets.'
    : 'Экспериментальный локальный vault (своя криптография, без OS keychain); используйте только как fallback, предпочтительно секреты ADE/окружения.';
  if (!fs.existsSync(file)) return { exists: false, file, experimental: true, warning };
  const stat = fs.statSync(file);
  return { exists: true, file, bytes: stat.size, experimental: true, warning };
}

export function initVault({ file = defaultVaultFile(), passphrase }) {
  requirePassphrase(passphrase);
  if (fs.existsSync(file)) throw new UserError(`Vault уже существует: ${file}`, 'VAULT_EXISTS');
  const envelope = encryptData({}, passphrase);
  writeVaultEnvelope(file, envelope);
  return vaultStatus({ file });
}

function readSecrets(file, passphrase) {
  requirePassphrase(passphrase);
  const envelope = readEnvelope(file);
  if (envelope.version !== 1 || envelope.kdf !== 'scrypt') {
    throw new UserError('Неподдерживаемый формат vault.', 'VAULT_CORRUPT');
  }
  return decryptData(envelope, passphrase);
}

function writeSecrets(file, passphrase, data) {
  writeVaultEnvelope(file, encryptData(data, passphrase));
}

export function setSecret({ file = defaultVaultFile(), passphrase, name, value }) {
  validateSecretName(name);
  if (typeof value !== 'string' || value.length === 0) {
    throw new UserError('Значение секрета не может быть пустым', 'BAD_SECRET_VALUE');
  }
  const data = readSecrets(file, passphrase);
  data[name] = value;
  writeSecrets(file, passphrase, data);
  return { name, stored: true };
}

export function listSecretNames({ file = defaultVaultFile(), passphrase }) {
  return Object.keys(readSecrets(file, passphrase)).sort();
}

export function removeSecret({ file = defaultVaultFile(), passphrase, name }) {
  validateSecretName(name);
  const data = readSecrets(file, passphrase);
  if (!Object.hasOwn(data, name)) throw new UserError(`Секрет "${name}" не найден`, 'SECRET_NOT_FOUND');
  delete data[name];
  writeSecrets(file, passphrase, data);
  return { name, removed: true };
}

export function getSecrets({ file = defaultVaultFile(), passphrase, names }) {
  requirePassphrase(passphrase);
  if (!Array.isArray(names)) throw new UserError('names должен быть массивом имён секретов', 'BAD_ARGS');
  for (const name of names) validateSecretName(name);
  const data = readSecrets(file, passphrase);
  const result = {};
  for (const name of names) {
    if (!Object.hasOwn(data, name)) throw new UserError(`Секрет "${name}" не найден в vault`, 'SECRET_NOT_FOUND');
    result[name] = data[name];
  }
  return result;
}
