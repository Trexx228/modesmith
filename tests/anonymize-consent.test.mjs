import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { anonymizePhrase, anonymizePhrases, hashIdentifier } from '../eval/anonymize.mjs';
import { loadConsent, runConsentExtraction } from '../scripts/extract-consent-phrases.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'extract-consent-phrases.mjs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-anon-'));
}

function writeArchive(base) {
  const raw = path.join(base, 'archive', 'sessions', 'raw');
  fs.mkdirSync(raw, { recursive: true });
  const payload = {
    messages: [
      {
        type: 'user',
        data: {
          text: 'Проверь релиз Project-X для user@example.com, SSN 123-45-6789, карта 4111 1111 1111 1111, password=hunter2, api_key=sk-abcdef1234567890 и идентификатор alice-42',
        },
      },
      {
        type: 'user',
        data: {
          text: 'Гостевой текст: phone +7 999 123 45 67, https://internal.example.test/path и /home/alice/project',
        },
      },
    ],
  };
  fs.writeFileSync(path.join(raw, 'session-1.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')));
  return path.join(base, 'archive');
}

function writeConsent(file, overrides = {}) {
  const consent = {
    version: 1,
    granted: true,
    grantedAt: '2026-12-01',
    expiresAt: '2027-03-01',
    retentionDays: 90,
    scope: 'eval',
    subject: 'owner',
    ...overrides,
  };
  fs.writeFileSync(file, `${JSON.stringify(consent, null, 2)}\n`, 'utf8');
}

test('anonymize: redacts PII, credentials, private keys and explicit identifiers', () => {
  const text = [
    'Почта user@example.com',
    'SSN 123-45-6789',
    'card 4111 1111 1111 1111',
    'password=hunter2',
    'api_key=abc123secret',
    'Bearer abcdefghijklmnop1234',
    'Project-X и alice-42',
    'https://example.test/secret-path',
    '+7 999 123 45 67',
    '-----BEGIN PRIVATE KEY-----',
    'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC',
    '-----END PRIVATE KEY-----',
  ].join('\n');
  const result = anonymizePhrase(text, { identifiers: ['Project-X', 'alice-42'] });
  for (const raw of ['user@example.com', '123-45-6789', '4111 1111 1111 1111', 'hunter2', 'abc123secret', 'abcdefghijklmnop1234', 'Project-X', 'alice-42', 'example.test', '999 123 45 67', 'MIIEvQ']) {
    assert.equal(result.includes(raw), false, `raw value leaked: ${raw}`);
  }
  assert.match(result, /<email>/);
  assert.match(result, /<ssn>/);
  assert.match(result, /<credit_card>/);
  assert.match(result, /<secret>/);
  assert.match(result, /<private_key>/);
  assert.match(result, /<id:[0-9a-f]{12}>/);
  assert.equal(result.includes(hashIdentifier('alice-42')), true);
  const batch = anonymizePhrases([{ text: 'email a@b.co', buckets: ['it'] }, 'mail c@d.co']);
  assert.equal(batch[0].text.includes('a@b.co'), false);
  assert.equal(batch[0].buckets[0], 'it');
  assert.equal(batch[1].includes('c@d.co'), false);
});

test('consent: valid consent produces anonymized *.local.json and enforces retention metadata', () => {
  const base = tempDir();
  try {
    const archiveDir = writeArchive(base);
    const consentFile = path.join(base, 'consent.json');
    writeConsent(consentFile);
    const out = path.join(base, 'eval', 'consent-phrases.local.json');
    const result = runConsentExtraction({
      consentFile,
      archiveDir,
      out,
      now: '2026-12-26',
      identifiers: ['Project-X', 'alice-42'],
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.dryRun, false);
    assert.equal(result.consent.retentionDays, 90);
    assert.equal(result.retention.deleteAfter, '2027-03-26');
    assert.ok(result.summary.returned >= 1);
    assert.equal(fs.existsSync(out), true);
    const raw = fs.readFileSync(out, 'utf8');
    for (const forbidden of ['user@example.com', '123-45-6789', '4111 1111 1111 1111', 'hunter2', 'abc123secret', 'Project-X', 'alice-42', '+7 999 123 45 67']) {
      assert.equal(raw.includes(forbidden), false, `consent output leaked: ${forbidden}`);
    }
    assert.match(raw, /<email>/);
    assert.match(raw, /<ssn>/);
    assert.match(raw, /<credit_card>/);
    assert.match(raw, /<secret>/);
    assert.match(raw, /<id:[0-9a-f]{12}>/);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.consent.scope, 'eval');
    assert.equal(parsed.retention.deleteAfter, '2027-03-26');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('consent: missing, revoked, expired, wrong-scope and long-retention consents fail closed', () => {
  const base = tempDir();
  try {
    const archiveDir = writeArchive(base);
    const consentFile = path.join(base, 'consent.json');
    const out = path.join(base, 'out.local.json');
    const missing = loadConsent({ consentFile: path.join(base, 'missing.json'), today: '2026-12-26' });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'CONSENT_REQUIRED');

    writeConsent(consentFile, { granted: false });
    assert.equal(loadConsent({ consentFile, today: '2026-12-26' }).error.code, 'CONSENT_REQUIRED');
    writeConsent(consentFile, { revokedAt: '2026-12-20T00:00:00Z' });
    assert.equal(loadConsent({ consentFile, today: '2026-12-26' }).error.code, 'CONSENT_REQUIRED');
    writeConsent(consentFile, { expiresAt: '2026-12-25' });
    assert.equal(loadConsent({ consentFile, today: '2026-12-26' }).error.code, 'CONSENT_EXPIRED');
    writeConsent(consentFile, { scope: ['other'] });
    assert.equal(loadConsent({ consentFile, today: '2026-12-26' }).error.code, 'CONSENT_SCOPE');
    writeConsent(consentFile, { retentionDays: 120 });
    assert.equal(loadConsent({ consentFile, today: '2026-12-26' }).error.code, 'CONSENT_INVALID');
    writeConsent(consentFile, { version: 2 });
    assert.equal(loadConsent({ consentFile, today: '2026-12-26' }).error.code, 'CONSENT_INVALID');

    writeConsent(consentFile);
    const wrongOut = runConsentExtraction({ consentFile, archiveDir, out: path.join(base, 'out.json'), now: '2026-12-26' });
    assert.equal(wrongOut.ok, false);
    assert.equal(wrongOut.error.code, 'OUTPUT_NOT_LOCAL');
    assert.equal(fs.existsSync(path.join(base, 'out.json')), false);

    const dry = runConsentExtraction({ consentFile, archiveDir, out, now: '2026-12-26', dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.phrases, undefined);
    assert.equal(dry.preview.length >= 1, true);
    assert.equal(fs.existsSync(out), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('consent: CLI dry-run succeeds and fails closed without consent file', () => {
  const base = tempDir();
  try {
    const archiveDir = writeArchive(base);
    const consentFile = path.join(base, 'consent.json');
    writeConsent(consentFile);
    const out = path.join(base, 'out.local.json');
    const ok = spawnSync(process.execPath, [
      SCRIPT, '--consent-file', consentFile, '--archive-dir', archiveDir, '--out', out, '--dry-run',
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).ok, true);
    const denied = spawnSync(process.execPath, [
      SCRIPT, '--archive-dir', archiveDir, '--out', out,
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.notEqual(denied.status, 0);
    assert.equal(JSON.parse(denied.stdout).error.code, 'CONSENT_REQUIRED');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
