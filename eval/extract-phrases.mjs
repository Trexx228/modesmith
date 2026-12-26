#!/usr/bin/env node
/**
 * Read-only extractor of user phrases from a local OpenCode session archive.
 *
 * It never modifies the archive. Output is redacted and deduplicated so raw
 * session text does not accidentally end up in the public repository.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const CONTINUATION_RE = /^(?:го+|давай|да|ок|окей|хорошо|продолжай|продолжи|дальше|поехали|спасибо|благодарю|понял|ясно|go|ok|okay|yes|yep|continue|next|proceed)[\s!.?,]*$/i;
const COMMAND_RE = /^(?:\/[a-z0-9_-]+|!|\$)/i;
const SERVICE_RE = /^\[bb (?:system|message)|^<system_instructions>|^<system-reminder>|^\[context-keeper\]/i;
const BUCKETS = [
  ['planning', /(?:план|okr|дорожн|расписан|roadmap|schedule|спланир)/i],
  ['comparison', /(?:сравн|выбер|поставщик|тариф|цен[аыу]|compare|choose|vendor)/i],
  ['finance', /(?:бюджет|смет|юнит-эконом|финанс|расч[её]т|посчита|calculate|budget)/i],
  ['text-work', /(?:письм|стать|отч[её]т|презентац|вычит|отредакт|consistent|proofread|draft|report|letter)/i],
  ['translation', /(?:перевед|перевод|локализ|translate|localiz)/i],
  ['meetings', /(?:встреч|повестк|протокол|meeting|agenda|minutes)/i],
  ['books-content', /(?:книг|рукопис|курс|урок|тест|задани|рубрик|book|manuscript|course|assessment)/i],
  ['engineering', /(?:гост|ескд|естд|номенклатур|черт[её]ж|стандарт|standard|din|gost)/i],
  ['it', /(?:код|баг|ошибк|сборк|тест|рефактор|зависимост|миграц|ci|api|bug|code|refactor|migration)/i],
];

export function redactPhrase(text) {
  return String(text ?? '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '<url>')
    .replace(/\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, '<secret>')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '<secret>')
    .replace(/\b\d{3}-\d{3}-\d{3}[ -]\d{2}\b/g, '<id>')
    .replace(/\b\d{4}[ -]?\d{6}\b/g, '<id>')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '<ssn>')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? '<credit_card>' : match;
    })
    .replace(/(?:\+?\d[\d ()-]{8,}\d)/g, (match) => (match.replace(/\D/g, '').length >= 10 ? '<phone>' : match))
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s]+(?:\\[^\s]*)?/gi, '<path>')
    .replace(/\/(?:home|Users)\/[^/\s]+(?:\/[^\s]*)?/g, '<path>')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripWrappers(text) {
  let value = String(text ?? '');
  for (let i = 0; i < 5; i += 1) {
    const next = value
      .replace(/<system_instructions>[\s\S]*?<\/system_instructions>/gi, ' ')
      .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
      .replace(/<skill_content[\s\S]*?<\/skill_content>/gi, ' ')
      .replace(/```[\s\S]*?```/g, ' ');
    if (next === value) break;
    value = next;
  }
  value = value.replace(/^\[bb system\][\s\S]*$/i, ' ');
  return value.trim();
}

function userText(message) {
  if (!message || typeof message !== 'object' || message.type !== 'user') return null;
  const data = message.data ?? {};
  const display = typeof data.metadata?.displayText === 'string' ? data.metadata.displayText : '';
  const raw = display.trim() || (typeof data.text === 'string' ? data.text : '');
  return raw || null;
}

function classifyPhrase(text) {
  const buckets = [];
  for (const [name, re] of BUCKETS) {
    if (re.test(text)) buckets.push(name);
  }
  return buckets;
}

export function extractPhrases({ archiveDir, minLength = 15, maxLength = 2000, limit = 500 } = {}) {
  const dir = path.resolve(archiveDir ?? path.join(os.homedir(), '.bb', 'opencode-archive', 'sessions', 'raw'));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { ok: false, error: { code: 'ARCHIVE_NOT_FOUND', message: `Архив не найден: ${dir}` }, archiveDir: dir };
  }
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.json.gz')) files.push(full);
    }
  };
  walk(dir);
  files.sort();

  const seen = new Set();
  const phrases = [];
  const bucketCounts = {};
  let sessions = 0;
  let userMessages = 0;
  let skippedContinuation = 0;
  let skippedService = 0;
  let skippedShort = 0;
  let duplicate = 0;

  for (const file of files) {
    let data;
    try {
      data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    } catch {
      continue;
    }
    sessions += 1;
    for (const message of Array.isArray(data.messages) ? data.messages : []) {
      const raw = userText(message);
      if (!raw) continue;
      userMessages += 1;
      const stripped = stripWrappers(raw);
      if (!stripped) {
        skippedService += 1;
        continue;
      }
      if (SERVICE_RE.test(stripped)) {
        skippedService += 1;
        continue;
      }
      if (COMMAND_RE.test(stripped) || CONTINUATION_RE.test(stripped)) {
        skippedContinuation += 1;
        continue;
      }
      if (stripped.length < minLength) {
        skippedShort += 1;
        continue;
      }
      const redacted = redactPhrase(stripped).slice(0, maxLength);
      const key = redacted.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!key || seen.has(key)) {
        duplicate += 1;
        continue;
      }
      seen.add(key);
      const buckets = classifyPhrase(redacted);
      for (const bucket of buckets) bucketCounts[bucket] = (bucketCounts[bucket] ?? 0) + 1;
      phrases.push({
        text: redacted,
        length: redacted.length,
        buckets,
        session: sessions,
      });
    }
  }

  const sorted = phrases.sort((a, b) => b.length - a.length || a.text.localeCompare(b.text));
  const limited = sorted.slice(0, Math.max(0, limit));
  return {
    ok: true,
    archiveDir: path.basename(dir),
    sessions,
    userMessages,
    uniqueCandidates: phrases.length,
    returned: limited.length,
    skipped: { continuation: skippedContinuation, service: skippedService, short: skippedShort, duplicate },
    buckets: bucketCounts,
    partiallyRedacted: true,
    note: 'Выполнено только частичное обезличивание (email, URL, токены, телефоны, IP, пути, ИНН/СНИЛС/паспортные шаблоны); имена, адреса и иные идентификаторы могут остаться. Сырые выгрузки не покидают локальную машину; перед переносом в публичный репозиторий требуется ручная проверка и перефразирование.',
    phrases: limited,
  };
}

function parseArgs(argv) {
  const args = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--archive-dir') args.archiveDir = argv[++i];
    else if (arg === '--out') args.out = argv[++i];
    else if (arg === '--limit') args.limit = Number(argv[++i]);
    else if (arg === '--min-length') args.minLength = Number(argv[++i]);
    else throw new Error(`Неизвестный аргумент: ${arg}`);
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
  const result = extractPhrases({
    archiveDir: args.archiveDir,
    minLength: Number.isFinite(args.minLength) ? args.minLength : undefined,
    limit: Number.isFinite(args.limit) ? args.limit : undefined,
  });
  if (!result.ok) {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = 1;
    return;
  }
  if (args.out) {
    if (args.dryRun) {
      console.log(JSON.stringify({ ok: true, dryRun: true, out: path.resolve(args.out), summary: { ...result, phrases: undefined } }, null, 2));
      return;
    }
    const out = path.resolve(args.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ ok: true, out, summary: { ...result, phrases: undefined } }, null, 2));
    return;
  }
  console.log(JSON.stringify({ ok: true, summary: { ...result, phrases: undefined }, preview: result.phrases.slice(0, 10) }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
