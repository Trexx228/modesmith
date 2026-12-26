import { createHash } from 'node:crypto';
import { redactPhrase } from './extract-phrases.mjs';

/**
 * Deterministic pseudonymous identifier for eval metadata. Not reversible;
 * include a salt locally via MODESMITH_ANON_SALT if cross-run correlation must
 * be limited.
 */
export function hashIdentifier(value, { salt = process.env.MODESMITH_ANON_SALT ?? '' } = {}) {
  return createHash('sha256').update(`${salt}\0${String(value ?? '')}`, 'utf8').digest('hex').slice(0, 12);
}

/**
 * Anonymize a user phrase for local eval calibration. Extends the extractor
 * redaction with private keys, SSN, credit-card numbers, credential
 * assignments and explicit identifier replacements.
 */
export function anonymizePhrase(text, { identifiers = [] } = {}) {
  let value = String(text ?? '');
  for (const identifier of Array.isArray(identifiers) ? identifiers : []) {
    if (typeof identifier !== 'string' || identifier.length < 3) continue;
    value = value.split(identifier).join(`<id:${hashIdentifier(identifier)}>`);
  }
  value = value
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<private_key>')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '<ssn>')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? '<credit_card>' : match;
    })
    .replace(/(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd|pwd)\s*[:=]\s*\S+/gi, '<secret>')
    .replace(/\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd)\b/gi, '<credential>');
  return redactPhrase(value);
}

export function anonymizePhrases(phrases, options = {}) {
  return (Array.isArray(phrases) ? phrases : []).map((phrase) => {
    if (typeof phrase === 'string') return anonymizePhrase(phrase, options);
    if (!phrase || typeof phrase !== 'object') return phrase;
    return {
      ...phrase,
      text: anonymizePhrase(phrase.text ?? '', options),
      ...(Array.isArray(phrase.identifiers) ? { identifiers: undefined } : {}),
    };
  });
}
