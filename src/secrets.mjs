import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes, scryptSync, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { UserError } from './util.mjs';

const KEYCHAIN_SERVICE = 'modesmith-vault';

function findCommand(name, env) {
  const pathValue = String(env?.PATH ?? '');
  const delimiter = process.platform === 'win32' ? ';' : ':';
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = rawDir.trim();
    if (!dir || dir === '.' || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    try {
      const lstat = fs.lstatSync(candidate);
      if (lstat.isFile()) {
        try {
          fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        } catch {
          // A non-executable file with the right name is not a usable helper.
        }
      }
    } catch {
      // continue
    }
  }
  return null;
}

/**
 * Определяет OS-keychain: macOS `security` или Linux `secret-tool`
 * (libsecret). Возвращает {available, backend, command} без выполнения
 * операций с секретами.
 */
export function detectKeychain({ env = process.env, platform = process.platform, envPath = env?.PATH } = {}) {
  const requested = String(env?.MODESMITH_KEYCHAIN_BACKEND ?? 'auto').trim().toLowerCase();
  if (requested === 'none' || requested === 'vault') return { available: false, backend: 'vault', reason: 'disabled' };
  if (!['auto', 'macos', 'secret-tool'].includes(requested)) {
    return { available: false, backend: 'vault', reason: `unsupported keychain backend: ${requested}` };
  }
  const searchEnv = { ...env, PATH: envPath ?? env?.PATH ?? '' };
  const useMacos = requested === 'macos' || (requested === 'auto' && platform === 'darwin');
  const useSecretTool = requested === 'secret-tool' || (requested === 'auto' && platform === 'linux');
  if (useMacos) {
    const command = findCommand('security', searchEnv);
    if (command) return { available: true, backend: 'macos-keychain', command };
    return { available: false, backend: 'vault', reason: 'security CLI not found' };
  }
  if (useSecretTool) {
    const command = findCommand('secret-tool', searchEnv);
    if (command) return { available: true, backend: 'secret-tool', command };
    return { available: false, backend: 'vault', reason: 'secret-tool not found' };
  }
  return { available: false, backend: 'vault', reason: 'unsupported platform' };
}

function keychainAccount(file) {
  return createHash('sha256').update(path.resolve(file)).digest('hex').slice(0, 16);
}

function keychainRead(file, { env = process.env, platform = process.platform, envPath, spawnSyncImpl = spawnSync } = {}) {
  const kc = detectKeychain({ env, platform, envPath });
  if (!kc.available) return { ok: false, data: null, kc };
  const account = keychainAccount(file);
  const childEnv = { ...process.env, ...env };
  let result;
  const failure = (message) => ({ ok: false, data: null, kc, error: message });
  const stderrText = () => String(result.stderr || result.stdout || '').trim().slice(0, 300);
  if (kc.backend === 'macos-keychain') {
    result = spawnSyncImpl(kc.command, ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'], {
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      env: childEnv,
    });
    if (result.error) return failure(result.error.message);
    if (result.status === 44) return { ok: true, data: {}, kc };
    if (result.status !== 0) return failure(stderrText() || `security exited ${result.status}`);
  } else {
    result = spawnSyncImpl(kc.command, ['lookup', 'service', KEYCHAIN_SERVICE, 'account', account], {
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      env: childEnv,
    });
    if (result.error) return failure(result.error.message);
    if (result.status === 1 && !stderrText()) return { ok: true, data: {}, kc };
    if (result.status !== 0) return failure(stderrText() || `secret-tool exited ${result.status}`);
  }
  const text = String(result.stdout ?? '').trim();
  if (!text) return failure('keychain entry is empty or not valid JSON');
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return failure('keychain entry is not a JSON object');
    }
    return { ok: true, data: parsed, kc };
  } catch {
    return failure('keychain entry is not valid JSON');
  }
}

function keychainWrite(file, data, { env = process.env, platform = process.platform, envPath, spawnSyncImpl = spawnSync } = {}) {
  const kc = detectKeychain({ env, platform, envPath });
  if (!kc.available) return { ok: false, kc };
  const account = keychainAccount(file);
  const text = JSON.stringify(data ?? {});
  const childEnv = { ...process.env, ...env };
  const result = kc.backend === 'macos-keychain'
    ? spawnSyncImpl(kc.command, ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', account, '-w', text], {
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      env: childEnv,
    })
    : spawnSyncImpl(kc.command, ['store', '--label', `ModeSmith vault ${account}`, 'service', KEYCHAIN_SERVICE, 'account', account], {
      input: text,
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      env: childEnv,
    });
  if (result.error || result.status !== 0) {
    throw new UserError(`OS keychain не сохранил секреты: ${result.error ? result.error.message : String(result.stderr || result.stdout || '').trim().slice(0, 300)}`, 'KEYCHAIN_WRITE_FAILED');
  }
  return { ok: true, kc };
}

/** Использовать ли keychain для операций с секретами (по умолчанию auto). */
function secretsBackend(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const requested = String(env.MODESMITH_SECRETS_BACKEND ?? 'auto').trim().toLowerCase();
  if (['none', 'disabled', 'off'].includes(requested)) return { mode: 'unavailable', reason: 'disabled' };
  if (requested === 'vault') return { mode: 'vault' };
  const kc = detectKeychain({ env, platform, envPath: options.envPath });
  if (kc.available) return { mode: 'keychain', kc };
  if (requested === 'keychain') return { mode: 'unavailable', reason: kc.reason ?? 'keychain not found' };
  return { mode: 'vault' };
}

function requireSecretsBackend(options) {
  const backend = secretsBackend(options);
  if (backend.mode === 'unavailable') {
    if (backend.reason === 'disabled') {
      throw new UserError(
        'Бэкенд секретов отключён (MODESMITH_SECRETS_BACKEND=none). Используйте секреты ADE/окружения или верните auto/keychain.',
        'SECRETS_BACKEND_DISABLED',
      );
    }
    throw new UserError(
      `MODESMITH_SECRETS_BACKEND=keychain, но OS keychain недоступен (${backend.reason}). Операция отменена, чтобы не записать секреты в fallback vault.`,
      'KEYCHAIN_UNAVAILABLE',
    );
  }
  return backend;
}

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

export function vaultStatus({
  file = defaultVaultFile(),
  lang = 'ru',
  env = process.env,
  platform = process.platform,
  envPath = undefined,
} = {}) {
  const backend = secretsBackend({ env, platform, envPath });
  if (backend.mode === 'unavailable') {
    const disabled = backend.reason === 'disabled';
    return {
      exists: false,
      file,
      mode: disabled ? 'disabled' : 'keychain',
      backend: null,
      experimental: false,
      warning: disabled
        ? (lang === 'en'
          ? 'Secrets backend disabled (MODESMITH_SECRETS_BACKEND=none); provide secrets via ADE/environment.'
          : 'Бэкенд секретов отключён (MODESMITH_SECRETS_BACKEND=none); используйте секреты ADE/окружения.')
        : (lang === 'en'
          ? `MODESMITH_SECRETS_BACKEND=keychain, but the OS keychain is unavailable (${backend.reason}).`
          : `MODESMITH_SECRETS_BACKEND=keychain, но OS keychain недоступен (${backend.reason}).`),
    };
  }
  if (backend.mode === 'keychain') {
    return {
      exists: true,
      file,
      mode: 'keychain',
      backend: backend.kc.backend,
      experimental: false,
      item: keychainAccount(file),
      warning: null,
    };
  }
  const warning = lang === 'en'
    ? 'Experimental local vault (own crypto, no OS keychain); use only as a fallback, prefer ADE/environment secrets.'
    : 'Экспериментальный локальный vault (своя криптография, без OS keychain); используйте только как fallback, предпочтительно секреты ADE/окружения.';
  if (!fs.existsSync(file)) return { exists: false, file, experimental: true, warning, mode: 'vault' };
  const stat = fs.statSync(file);
  return { exists: true, file, bytes: stat.size, experimental: true, warning, mode: 'vault' };
}

export function initVault({
  file = defaultVaultFile(),
  passphrase,
  env = process.env,
  platform = process.platform,
  envPath = undefined,
  spawnSyncImpl = spawnSync,
} = {}) {
  const options = { env, platform, envPath, spawnSyncImpl };
  if (requireSecretsBackend(options).mode === 'keychain') {
    const existing = keychainRead(file, options);
    if (!existing.ok) throw new UserError(`OS keychain недоступен: ${existing.error ?? 'ошибка чтения'}`, 'KEYCHAIN_READ_FAILED');
    if (Object.keys(existing.data).length > 0) throw new UserError(`Хранилище секретов уже существует в OS keychain: ${file}`, 'VAULT_EXISTS');
    keychainWrite(file, {}, options);
    return vaultStatus({ file, env, platform, envPath });
  }
  requirePassphrase(passphrase);
  if (fs.existsSync(file)) throw new UserError(`Vault уже существует: ${file}`, 'VAULT_EXISTS');
  const envelope = encryptData({}, passphrase);
  writeVaultEnvelope(file, envelope);
  return vaultStatus({ file, env, platform, envPath });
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

export function setSecret({
  file = defaultVaultFile(),
  passphrase,
  name,
  value,
  env = process.env,
  platform = process.platform,
  envPath = undefined,
  spawnSyncImpl = spawnSync,
}) {
  validateSecretName(name);
  if (typeof value !== 'string' || value.length === 0) {
    throw new UserError('Значение секрета не может быть пустым', 'BAD_SECRET_VALUE');
  }
  const options = { env, platform, envPath, spawnSyncImpl };
  if (requireSecretsBackend(options).mode === 'keychain') {
    const current = keychainRead(file, options);
    if (!current.ok) throw new UserError(`OS keychain недоступен: ${current.error ?? 'ошибка чтения'}`, 'KEYCHAIN_READ_FAILED');
    current.data[name] = value;
    keychainWrite(file, current.data, options);
    return { name, stored: true, backend: 'keychain' };
  }
  const data = readSecrets(file, passphrase);
  data[name] = value;
  writeSecrets(file, passphrase, data);
  return { name, stored: true, backend: 'vault' };
}

export function listSecretNames({
  file = defaultVaultFile(),
  passphrase,
  env = process.env,
  platform = process.platform,
  envPath = undefined,
  spawnSyncImpl = spawnSync,
}) {
  const options = { env, platform, envPath, spawnSyncImpl };
  if (requireSecretsBackend(options).mode === 'keychain') {
    const current = keychainRead(file, options);
    if (!current.ok) throw new UserError(`OS keychain недоступен: ${current.error ?? 'ошибка чтения'}`, 'KEYCHAIN_READ_FAILED');
    return Object.keys(current.data).sort();
  }
  return Object.keys(readSecrets(file, passphrase)).sort();
}

export function removeSecret({
  file = defaultVaultFile(),
  passphrase,
  name,
  env = process.env,
  platform = process.platform,
  envPath = undefined,
  spawnSyncImpl = spawnSync,
}) {
  validateSecretName(name);
  const options = { env, platform, envPath, spawnSyncImpl };
  if (requireSecretsBackend(options).mode === 'keychain') {
    const current = keychainRead(file, options);
    if (!current.ok) throw new UserError(`OS keychain недоступен: ${current.error ?? 'ошибка чтения'}`, 'KEYCHAIN_READ_FAILED');
    if (!Object.hasOwn(current.data, name)) throw new UserError(`Секрет "${name}" не найден`, 'SECRET_NOT_FOUND');
    delete current.data[name];
    keychainWrite(file, current.data, options);
    return { name, removed: true, backend: 'keychain' };
  }
  const data = readSecrets(file, passphrase);
  if (!Object.hasOwn(data, name)) throw new UserError(`Секрет "${name}" не найден`, 'SECRET_NOT_FOUND');
  delete data[name];
  writeSecrets(file, passphrase, data);
  return { name, removed: true, backend: 'vault' };
}

export function getSecrets({
  file = defaultVaultFile(),
  passphrase,
  names,
  env = process.env,
  platform = process.platform,
  envPath = undefined,
  spawnSyncImpl = spawnSync,
}) {
  if (!Array.isArray(names)) throw new UserError('names должен быть массивом имён секретов', 'BAD_ARGS');
  for (const name of names) validateSecretName(name);
  const options = { env, platform, envPath, spawnSyncImpl };
  if (requireSecretsBackend(options).mode === 'keychain') {
    const current = keychainRead(file, options);
    if (!current.ok) throw new UserError(`OS keychain недоступен: ${current.error ?? 'ошибка чтения'}`, 'KEYCHAIN_READ_FAILED');
    const result = {};
    for (const name of names) {
      if (!Object.hasOwn(current.data, name)) throw new UserError(`Секрет "${name}" не найден в OS keychain`, 'SECRET_NOT_FOUND');
      result[name] = current.data[name];
    }
    return result;
  }
  requirePassphrase(passphrase);
  const data = readSecrets(file, passphrase);
  const result = {};
  for (const name of names) {
    if (!Object.hasOwn(data, name)) throw new UserError(`Секрет "${name}" не найден в vault`, 'SECRET_NOT_FOUND');
    result[name] = data[name];
  }
  return result;
}

/**
 * Собирает значения секретов для проверки утечек в evidence/approvals/файлах.
 * Отсутствие настроенного vault допустимо (возвращает []), но ошибки keychain,
 * повреждённый vault или неверная мастер-фраза не должны молча отключать проверку.
 */
export function collectSecretValues({
  file = defaultVaultFile(),
  passphrase,
  env = process.env,
  platform = process.platform,
  envPath = undefined,
  spawnSyncImpl = spawnSync,
  nameFilter = null,
} = {}) {
  try {
    const names = listSecretNames({ file, passphrase, env, platform, envPath, spawnSyncImpl });
    const selected = typeof nameFilter === 'function' ? names.filter(nameFilter) : names;
    if (selected.length === 0) return [];
    const values = getSecrets({ file, passphrase, names: selected, env, platform, envPath, spawnSyncImpl });
    return Object.values(values).filter((value) => typeof value === 'string' && value.length > 0);
  } catch (error) {
    if (error?.code === 'VAULT_NOT_INITIALIZED') return [];
    if (error?.code === 'VAULT_PASSPHRASE_REQUIRED' && !fs.existsSync(file)) return [];
    throw error;
  }
}

export function vaultWarningAckFile(env = process.env) {
  if (typeof env.MODESMITH_VAULT_WARNING_ACK_FILE === 'string' && env.MODESMITH_VAULT_WARNING_ACK_FILE.trim()) {
    return path.resolve(env.MODESMITH_VAULT_WARNING_ACK_FILE.trim());
  }
  return path.join(os.homedir(), '.modesmith', 'vault-warning.json');
}

export function vaultWarningText(lang = 'ru') {
  return lang === 'en'
    ? [
      'WARNING: Using experimental AES-256-GCM vault (no OS keychain available).',
      'This vault has NOT undergone external cryptographic audit. For production use:',
      '- use OS keychain (Linux: secret-tool, macOS: security CLI);',
      '- use ADE/environment secrets;',
      '- set MODESMITH_VAULT_ACCEPT=1 to skip this prompt or accept once interactively.',
    ].join('\n')
    : [
      'ВНИМАНИЕ: используется экспериментальный AES-256-GCM vault (OS keychain недоступен).',
      'Vault не проходил внешний криптографический аудит. Для production:',
      '- используйте OS keychain (Linux: secret-tool, macOS: security CLI);',
      '- используйте секреты ADE/окружения;',
      '- задайте MODESMITH_VAULT_ACCEPT=1 или подтвердите один раз интерактивно.',
    ].join('\n');
}

export function isVaultWarningAcknowledged(env = process.env) {
  if (!env) return false;
  if (String(env.MODESMITH_VAULT_ACCEPT ?? '') === '1') return true;
  return fs.existsSync(vaultWarningAckFile(env));
}

export function acknowledgeVaultWarning(env = process.env) {
  const file = vaultWarningAckFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ acknowledgedAt: new Date().toISOString() })}\n`, { encoding: 'utf8', mode: 0o600 });
  return file;
}
