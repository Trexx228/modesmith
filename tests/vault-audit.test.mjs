import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initVault, setSecret, getSecrets, vaultStatus } from '../src/secrets.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';
import { benchmarkVault } from '../scripts/vault-benchmark.mjs';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-vault-audit-'));
}

const VAULT_ENV = { ...process.env, MODESMITH_SECRETS_BACKEND: 'vault', MODESMITH_KEYCHAIN_BACKEND: 'none' };

test('vault audit: envelope layout, round-trip and file permissions', () => {
  const base = tempDir();
  try {
    const file = path.join(base, 'vault.json');
    const passphrase = 'audit-passphrase-123';
    initVault({ file, passphrase, env: VAULT_ENV });
    setSecret({ file, passphrase, name: 'ALPHA', value: 'alpha-value', env: VAULT_ENV });
    setSecret({ file, passphrase, name: 'BETA', value: 'b'.repeat(2048), env: VAULT_ENV });

    const envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(envelope.version, 1);
    assert.equal(envelope.kdf, 'scrypt');
    assert.equal(Buffer.from(envelope.salt, 'base64').length, 16);
    assert.equal(Buffer.from(envelope.iv, 'base64').length, 12);
    assert.equal(Buffer.from(envelope.tag, 'base64').length, 16);
    assert.ok(envelope.ciphertext.length > 0);
    assert.equal(JSON.stringify(envelope).includes('alpha-value'), false);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }

    const loaded = getSecrets({ file, passphrase, names: ['ALPHA', 'BETA'], env: VAULT_ENV });
    assert.equal(loaded.ALPHA, 'alpha-value');
    assert.equal(loaded.BETA, 'b'.repeat(2048));
    assert.throws(
      () => getSecrets({ file, passphrase, names: ['MISSING'], env: VAULT_ENV }),
      (error) => error.code === 'SECRET_NOT_FOUND',
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vault audit: wrong passphrase and tampered fields fail closed', () => {
  const base = tempDir();
  try {
    const file = path.join(base, 'vault.json');
    const passphrase = 'audit-passphrase-123';
    initVault({ file, passphrase, env: VAULT_ENV });
    setSecret({ file, passphrase, name: 'ALPHA', value: 'alpha-value', env: VAULT_ENV });
    const original = JSON.parse(fs.readFileSync(file, 'utf8'));

    assert.throws(
      () => getSecrets({ file, passphrase: 'wrong-passphrase', names: ['ALPHA'], env: VAULT_ENV }),
      (error) => error.code === 'VAULT_DECRYPT_FAILED',
    );

    const tamperCases = [
      { field: 'ciphertext', mutate: (value) => Buffer.from(Buffer.from(value, 'base64').map((byte, i) => (i === 0 ? byte ^ 0xff : byte))).toString('base64') },
      { field: 'tag', mutate: (value) => Buffer.from(Buffer.from(value, 'base64').map((byte, i) => (i === 0 ? byte ^ 0xff : byte))).toString('base64') },
      { field: 'iv', mutate: (value) => Buffer.from(Buffer.from(value, 'base64').map((byte, i) => (i === 0 ? byte ^ 0xff : byte))).toString('base64') },
      { field: 'salt', mutate: (value) => Buffer.from(Buffer.from(value, 'base64').map((byte, i) => (i === 0 ? byte ^ 0xff : byte))).toString('base64') },
    ];
    for (const { field, mutate } of tamperCases) {
      const tampered = { ...original, [field]: mutate(original[field]) };
      fs.writeFileSync(file, `${JSON.stringify(tampered)}\n`, 'utf8');
      assert.throws(
        () => getSecrets({ file, passphrase, names: ['ALPHA'], env: VAULT_ENV }),
        (error) => error.code === 'VAULT_DECRYPT_FAILED',
        `tampered ${field} must fail authentication`,
      );
    }

    fs.writeFileSync(file, `${JSON.stringify({ ...original, version: 2 })}\n`, 'utf8');
    assert.throws(
      () => getSecrets({ file, passphrase, names: ['ALPHA'], env: VAULT_ENV }),
      (error) => error.code === 'VAULT_CORRUPT',
    );
    fs.writeFileSync(file, `${JSON.stringify({ ...original, kdf: 'pbkdf2' })}\n`, 'utf8');
    assert.throws(
      () => getSecrets({ file, passphrase, names: ['ALPHA'], env: VAULT_ENV }),
      (error) => error.code === 'VAULT_CORRUPT',
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vault audit: MODESMITH_SECRETS_BACKEND=none disables fallback vault and keychain', () => {
  const base = tempDir();
  try {
    const file = path.join(base, 'vault.json');
    const env = { ...process.env, MODESMITH_SECRETS_BACKEND: 'none', MODESMITH_KEYCHAIN_BACKEND: 'none' };
    const status = vaultStatus({ file, env, platform: 'win32', lang: 'en' });
    assert.equal(status.mode, 'disabled');
    assert.equal(status.experimental, false);
    assert.match(status.warning, /disabled/i);
    assert.throws(
      () => initVault({ file, passphrase: 'audit-passphrase-123', env, platform: 'win32' }),
      (error) => error.code === 'SECRETS_BACKEND_DISABLED',
    );
    assert.throws(
      () => setSecret({ file, passphrase: 'audit-passphrase-123', name: 'ALPHA', value: 'x', env, platform: 'win32' }),
      (error) => error.code === 'SECRETS_BACKEND_DISABLED',
    );
    assert.equal(fs.existsSync(file), false);
    const caps = detectCapabilities({
      rootDir: base,
      env,
      probe: () => ({ available: false, configured: false, reason: 'not-in-bb' }),
      containerProbe: () => ({ available: false, runtime: null, reason: 'none' }),
      vault: vaultStatus({ file, env, platform: 'win32', lang: 'en' }),
      lang: 'en',
    });
    assert.equal(caps.capabilities.secrets.available, false);
    assert.equal(caps.capabilities.secrets.experimental, false);
    assert.match(caps.capabilities.secrets.warning, /disabled/i);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vault audit: benchmark script measures write/read and never prints secret values', () => {
  const result = benchmarkVault({ iterations: 3, secretBytes: 64 });
  assert.equal(result.ok, true);
  assert.equal(result.iterations, 3);
  assert.equal(result.secretBytes, 64);
  assert.equal(result.envelope.version, 1);
  assert.equal(result.envelope.kdf, 'scrypt');
  assert.equal(result.envelope.saltBytes, 16);
  assert.equal(result.envelope.ivBytes, 12);
  assert.equal(result.envelope.tagBytes, 16);
  assert.equal(result.writeMs.count, 3);
  assert.equal(result.readMs.count, 3);
  assert.ok(result.writeMs.p95Ms >= 0);
  assert.ok(result.readMs.p95Ms >= 0);
  assert.equal(JSON.stringify(result).includes('benchmark-passphrase-only'), false);
  assert.equal(JSON.stringify(result).includes('v'.repeat(64)), false);
});
