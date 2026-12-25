import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectCapabilities } from '../src/capabilities.mjs';
import { vaultStatus } from '../src/secrets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-vault-warning-'));
}

test('vault: first CLI use prints warning once and capabilities returns warning', () => {
  const base = tempDir();
  const home = path.join(base, 'home');
  const vaultFile = path.join(base, 'vault.json');
  const ackFile = path.join(home, '.modesmith', 'vault-warning.json');
  fs.mkdirSync(home, { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    MODESMITH_VAULT_FILE: vaultFile,
    MODESMITH_VAULT_PASSPHRASE: 'vault-warning-passphrase',
    MODESMITH_VAULT_WARNING_ACK_FILE: ackFile,
  };
  delete env.MODESMITH_VAULT_ACCEPT;
  try {
    const init = spawnSync(process.execPath, [CLI, 'secrets', 'init'], { cwd: ROOT, env, encoding: 'utf8', input: '' });
    assert.equal(init.status, 0, init.stderr || init.stdout);
    assert.match(init.stderr, /vault/i);
    assert.equal(fs.existsSync(ackFile), true);

    const list = spawnSync(process.execPath, [CLI, 'secrets', 'list'], { cwd: ROOT, env, encoding: 'utf8', input: '' });
    assert.equal(list.status, 0, list.stderr || list.stdout);
    assert.equal(list.stderr.includes('ВНИМАНИЕ'), false, 'повторный вызов не показывает предупреждение');

    const status = vaultStatus({ file: vaultFile, env: { ...env, MODESMITH_SECRETS_BACKEND: 'vault' } });
    const caps = detectCapabilities({
      rootDir: base,
      env: { ...env, MODESMITH_SECRETS_BACKEND: 'vault' },
      probe: () => ({ available: false, configured: false, reason: 'not-in-bb' }),
      vault: status,
      lang: 'en',
    });
    assert.equal(caps.capabilities.secrets.experimental, true);
    assert.equal(typeof caps.capabilities.secrets.warning, 'string');
    assert.match(caps.capabilities.secrets.warning, /Experimental vault|vault/i);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('vault: MODESMITH_VAULT_ACCEPT=1 suppresses first-use warning', () => {
  const base = tempDir();
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    MODESMITH_VAULT_FILE: path.join(base, 'vault.json'),
    MODESMITH_VAULT_PASSPHRASE: 'vault-warning-passphrase',
    MODESMITH_VAULT_WARNING_ACK_FILE: path.join(home, '.modesmith', 'vault-warning.json'),
    MODESMITH_VAULT_ACCEPT: '1',
  };
  try {
    const init = spawnSync(process.execPath, [CLI, 'secrets', 'init'], { cwd: ROOT, env, encoding: 'utf8', input: '' });
    assert.equal(init.status, 0, init.stderr || init.stdout);
    assert.equal(init.stderr.includes('ВНИМАНИЕ'), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
