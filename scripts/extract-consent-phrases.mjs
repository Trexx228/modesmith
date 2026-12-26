#!/usr/bin/env node
/**
 * Consent-gated extraction of local user phrases for eval calibration.
 * Requires an explicit local consent file (scope "eval", retention <= 90 days,
 * not expired), writes only to gitignored *.local.json and anonymizes every
 * phrase before persistence.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { extractPhrases } from '../eval/extract-phrases.mjs';
import { anonymizePhrase } from '../eval/anonymize.mjs';

function normalizeDate(value, field) {
  const text = String(value ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
    throw new Error(`${field} must be YYYY-MM-DD`);
  }
  return text;
}

function addDays(dateString, days) {
  return new Date(Date.parse(`${dateString}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

export function loadConsent({ consentFile, today = new Date() }) {
  if (typeof consentFile !== 'string' || !consentFile.trim()) {
    return { ok: false, error: { code: 'CONSENT_REQUIRED', message: 'нужен --consent-file с явным согласием владельца' } };
  }
  const file = path.resolve(consentFile);
  if (!fs.existsSync(file)) {
    return { ok: false, error: { code: 'CONSENT_REQUIRED', message: `файл согласия не найден: ${file}` } };
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return { ok: false, error: { code: 'CONSENT_INVALID', message: `не удалось прочитать согласие: ${error.message}` } };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: { code: 'CONSENT_INVALID', message: 'согласие должно быть JSON-объектом' } };
  }
  if (data.version !== 1) return { ok: false, error: { code: 'CONSENT_INVALID', message: 'consent.version должен быть 1' } };
  if (data.granted !== true || data.revokedAt) {
    return { ok: false, error: { code: 'CONSENT_REQUIRED', message: 'согласие не выдано или отозвано' } };
  }
  const scopes = Array.isArray(data.scope) ? data.scope : [data.scope];
  if (!scopes.includes('eval')) {
    return { ok: false, error: { code: 'CONSENT_SCOPE', message: 'consent.scope должен включать "eval"' } };
  }
  const retentionDays = Number(data.retentionDays);
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 90) {
    return { ok: false, error: { code: 'CONSENT_INVALID', message: 'consent.retentionDays должен быть целым числом 1..90' } };
  }
  let grantedAt;
  let expiresAt;
  let todayText;
  try {
    todayText = normalizeDate(today instanceof Date ? today.toISOString().slice(0, 10) : today, 'today');
    grantedAt = normalizeDate(data.grantedAt, 'consent.grantedAt');
    expiresAt = normalizeDate(data.expiresAt, 'consent.expiresAt');
  } catch (error) {
    return { ok: false, error: { code: 'CONSENT_INVALID', message: error.message } };
  }
  if (expiresAt < todayText) {
    return { ok: false, error: { code: 'CONSENT_EXPIRED', message: `согласие истекло ${expiresAt}` } };
  }
  return {
    ok: true,
    file,
    consent: {
      version: 1,
      granted: true,
      grantedAt,
      expiresAt,
      retentionDays,
      scope: 'eval',
      subject: typeof data.subject === 'string' ? data.subject : null,
      archiveDir: typeof data.archiveDir === 'string' ? data.archiveDir : null,
    },
    deleteAfter: addDays(todayText, retentionDays),
  };
}

export function runConsentExtraction({
  consentFile,
  archiveDir,
  out,
  limit = 500,
  minLength = 15,
  dryRun = false,
  now = new Date(),
  identifiers = [],
} = {}) {
  const consent = loadConsent({ consentFile, today: now });
  if (!consent.ok) return { ok: false, error: consent.error };
  if (dryRun) {
    if (!out) return { ok: false, error: { code: 'BAD_ARGS', message: 'нужен --out <file.local.json>' } };
  }
  if (typeof out !== 'string' || !/\.local\.json$/i.test(out.trim())) {
    return { ok: false, error: { code: 'OUTPUT_NOT_LOCAL', message: 'результат должен писаться только в *.local.json (gitignored)' } };
  }
  const resolvedArchive = archiveDir ?? consent.consent.archiveDir;
  const extracted = extractPhrases({ archiveDir: resolvedArchive, minLength, limit });
  if (!extracted.ok) return extracted;
  const phrases = extracted.phrases.map((phrase) => {
    const text = anonymizePhrase(phrase.text, { identifiers });
    return { text, length: text.length, buckets: phrase.buckets };
  });
  const payload = {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    consent: {
      grantedAt: consent.consent.grantedAt,
      expiresAt: consent.consent.expiresAt,
      retentionDays: consent.consent.retentionDays,
      scope: consent.consent.scope,
    },
    retention: { deleteAfter: consent.deleteAfter },
    summary: {
      sessions: extracted.sessions,
      userMessages: extracted.userMessages,
      uniqueCandidates: extracted.uniqueCandidates,
      returned: phrases.length,
      partiallyRedacted: true,
    },
    phrases,
  };
  if (dryRun) {
    return { ...payload, dryRun: true, out: path.resolve(out), phrases: undefined, preview: phrases.slice(0, 5) };
  }
  const outFile = path.resolve(out);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return { ...payload, dryRun: false, out: outFile, phrases: undefined };
}

function parseArgs(argv) {
  const args = { dryRun: false, limit: 500, minLength: 15 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--consent-file') args.consentFile = argv[++i];
    else if (arg === '--archive-dir') args.archiveDir = argv[++i];
    else if (arg === '--out') args.out = argv[++i];
    else if (arg === '--limit') args.limit = Number(argv[++i]);
    else if (arg === '--min-length') args.minLength = Number(argv[++i]);
    else if (arg === '--identifier') args.identifiers = [...(args.identifiers ?? []), argv[++i]];
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: { code: 'BAD_ARGS', message: error.message } }, null, 2));
    process.exitCode = 1;
    return;
  }
  const result = runConsentExtraction(args);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
