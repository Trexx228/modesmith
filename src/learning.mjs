import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const LEARNING_VERSION = 1;
export const LEARNING_FILES = {
  sessions: 'sessions.jsonl',
  events: 'tool-events.jsonl',
  prompts: 'prompts.jsonl',
  state: 'state.json',
  config: 'config.json',
};

export function learningDir(env = process.env) {
  const configured = typeof env?.MODESMITH_LEARNING_DIR === 'string' ? env.MODESMITH_LEARNING_DIR.trim() : '';
  return path.resolve(configured || path.join(os.homedir(), '.modesmith', 'learning'));
}

export function ensureLearningDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // chmod may be unavailable on some filesystems.
  }
  return dir;
}

export function learningFile(dir, kind) {
  if (!Object.hasOwn(LEARNING_FILES, kind)) throw new Error(`Unknown learning file kind: ${kind}`);
  return path.join(dir, LEARNING_FILES[kind]);
}

export function hashKey(value, length = 16) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex').slice(0, length);
}

/**
 * Anonymizes local text before persistence: credentials, URLs, e-mail, phones,
 * identifiers and absolute user paths are replaced with placeholders.
 */
export function sanitizeLearningText(text, { maxLength = 1500 } = {}) {
  let value = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<private_key>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '<url>')
    .replace(/\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, '<secret>')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '<secret>')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '<ssn>')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? '<credit_card>' : match;
    })
    .replace(/(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd|pwd)\s*[:=]\s*\S+/gi, '<secret>')
    .replace(/\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd)\b/gi, '<credential>')
    .replace(/\b\d{3}-\d{3}-\d{3}[ -]\d{2}\b/g, '<id>')
    .replace(/(?:\+?\d[\d ()-]{8,}\d)/g, (match) => (match.replace(/\D/g, '').length >= 10 ? '<phone>' : match))
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/[A-Za-z]:\\[^\s]+/g, '<path>')
    .replace(/\b[A-Za-z]:\/[^\s]+/g, '<path>')
    .replace(/\/(?:home|Users|root)\/[^/\s]+(?:\/[^\s]*)?/g, '<path>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (value.length > maxLength) value = `${value.slice(0, maxLength)}…`;
  return value;
}

export function loadLearningState(dir) {
  const file = learningFile(dir, 'state');
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Missing or corrupt state is treated as empty; JSONL remains append-only.
  }
  return {
    version: LEARNING_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    sources: {},
  };
}

export function saveLearningState(dir, state) {
  ensureLearningDir(dir);
  const file = learningFile(dir, 'state');
  const payload = {
    ...state,
    version: LEARNING_VERSION,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return payload;
}

export function appendLearningRecords(dir, kind, records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  ensureLearningDir(dir);
  const file = learningFile(dir, kind);
  const text = `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND, 0o600);
  try {
    fs.writeFileSync(fd, text, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  return records.length;
}

export function truncateLearningFile(dir, kind) {
  ensureLearningDir(dir);
  const file = learningFile(dir, kind);
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC, 0o600);
  fs.closeSync(fd);
}

export function readJsonlRecords(file) {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const records = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record === 'object' && !Array.isArray(record)) records.push(record);
    } catch {
      // Ignore a corrupt tail line; the rest stays usable for diagnostics.
    }
  }
  return records;
}

export function readLearningStateSummary(dir) {
  const state = loadLearningState(dir);
  const countLines = (kind) => {
    const file = learningFile(dir, kind);
    if (!fs.existsSync(file)) return 0;
    let count = 0;
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split(/\r?\n/)) if (line.trim()) count += 1;
    return count;
  };
  return {
    ok: true,
    dir,
    version: state.version ?? LEARNING_VERSION,
    enabledByEnv: null,
    sources: state.sources ?? {},
    files: {
      sessions: countLines('sessions'),
      toolEvents: countLines('events'),
      prompts: countLines('prompts'),
    },
    stateUpdatedAt: state.updatedAt ?? null,
  };
}

export function resolveLearningConfig({ env = process.env, rootDir = process.cwd() } = {}) {
  const enabled = env?.MODESMITH_LEARNING === '1';
  return {
    enabled,
    dir: learningDir(env),
    collectText: env?.MODESMITH_LEARNING_TEXT === '1',
    projectKey: hashKey(path.resolve(rootDir), 12),
    projectName: path.basename(path.resolve(rootDir)),
    source: 'mcp',
  };
}

export function recordLearningEvent(config, event) {
  if (!config?.enabled) return false;
  try {
    const record = {
      k: hashKey(`${Date.now()}:${process.pid}:${Math.random()}`),
      t: 'mcp',
      ts: new Date().toISOString(),
      pk: config.projectKey,
      pn: config.projectName,
      n: String(event?.tool ?? 'unknown').slice(0, 80),
      s: event?.ok ? 'ok' : 'error',
      ec: event?.errorCode ? String(event.errorCode).slice(0, 60) : null,
      ms: Number.isFinite(event?.ms) ? event.ms : null,
      ob: Number.isFinite(event?.outBytes) ? event.outBytes : null,
    };
    appendLearningRecords(config.dir, 'events', [record]);
    return true;
  } catch {
    // Learning telemetry must never fail a tool call.
    return false;
  }
}

function bump(map, key) {
  if (key === null || key === undefined || key === '') return;
  map[key] = (map[key] ?? 0) + 1;
}

/**
 * Local read-only summary of collected history. No raw prompt text is emitted.
 */
export function summarizeLearning(dir) {
  const sessions = new Map();
  for (const record of readJsonlRecords(learningFile(dir, 'sessions'))) {
    if (typeof record.sk !== 'string') continue;
    const previous = sessions.get(record.sk);
    if (!previous || String(record.updatedAt ?? '') >= String(previous.updatedAt ?? '')) sessions.set(record.sk, record);
  }
  const byVersion = {};
  const byTool = {};
  const byError = {};
  const byProject = {};
  let tokensInput = 0;
  let tokensOutput = 0;
  let tokensReasoning = 0;
  let tokensCacheRead = 0;
  let tokensCacheWrite = 0;
  let cost = 0;
  let sessionsWithErrors = 0;
  let toolCallsInSessions = 0;
  const tokenSamples = [];
  for (const session of sessions.values()) {
    bump(byVersion, session.version ?? 'unknown');
    bump(byProject, session.projectName ?? session.pk ?? 'unknown');
    tokensInput += Number(session.tokensInput ?? 0);
    tokensOutput += Number(session.tokensOutput ?? 0);
    tokensReasoning += Number(session.tokensReasoning ?? 0);
    tokensCacheRead += Number(session.tokensCacheRead ?? 0);
    tokensCacheWrite += Number(session.tokensCacheWrite ?? 0);
    cost += Number(session.cost ?? 0);
    toolCallsInSessions += Number(session.toolCalls ?? 0);
    if (Number(session.toolErrors ?? 0) > 0) sessionsWithErrors += 1;
    if (Number(session.toolCalls ?? 0) > 0) tokenSamples.push(Number(session.tokensReasoning ?? 0) / Number(session.toolCalls));
  }
  let eventCount = 0;
  let eventErrors = 0;
  let eventMs = 0;
  let eventOutBytes = 0;
  let eventInBytes = 0;
  for (const record of readJsonlRecords(learningFile(dir, 'events'))) {
    eventCount += 1;
    const name = String(record.n ?? 'unknown');
    if (!byTool[name]) byTool[name] = { calls: 0, errors: 0, totalMs: 0, outBytes: 0 };
    byTool[name].calls += 1;
    if (record.s === 'error') {
      byTool[name].errors += 1;
      eventErrors += 1;
      bump(byError, record.ec ?? 'error');
    }
    if (Number.isFinite(record.ms)) {
      byTool[name].totalMs += record.ms;
      eventMs += record.ms;
    }
    if (Number.isFinite(record.ob)) {
      byTool[name].outBytes += record.ob;
      eventOutBytes += record.ob;
    }
    if (Number.isFinite(record.ib)) eventInBytes += record.ib;
  }
  const promptRecords = readJsonlRecords(learningFile(dir, 'prompts'));
  const reasoningPerCall = tokenSamples.length > 0
    ? Number((tokenSamples.reduce((sum, value) => sum + value, 0) / tokenSamples.length).toFixed(1))
    : null;
  return {
    ok: true,
    dir,
    sessions: sessions.size,
    byVersion,
    byProject: Object.fromEntries(Object.entries(byProject).sort((a, b) => b[1] - a[1]).slice(0, 20)),
    tokens: {
      input: tokensInput,
      output: tokensOutput,
      reasoning: tokensReasoning,
      cacheRead: tokensCacheRead,
      cacheWrite: tokensCacheWrite,
      cost: Number(cost.toFixed(4)),
      reasoningPerToolCallAvg: reasoningPerCall,
    },
    sessionsWithErrors,
    toolCallsInSessions,
    events: {
      total: eventCount,
      errors: eventErrors,
      errorRate: eventCount === 0 ? 0 : Number((eventErrors / eventCount).toFixed(4)),
      totalMs: eventMs,
      inputBytes: eventInBytes,
      outputBytes: eventOutBytes,
      byTool: Object.fromEntries(Object.entries(byTool).sort((a, b) => b[1].calls - a[1].calls)),
      byError: Object.fromEntries(Object.entries(byError).sort((a, b) => b[1] - a[1])),
    },
    prompts: {
      total: promptRecords.length,
      uniqueSessions: new Set(promptRecords.map((item) => item.sk).filter(Boolean)).size,
    },
  };
}

export function learningPolicyText(dir) {
  return [
    `# ModeSmith local learning store`,
    '',
    `Directory: ${dir}`,
    '',
    'Contents: local-only JSONL files written with mode 0600.',
    '- sessions.jsonl: session metadata and aggregate counters (no raw prompts/file contents).',
    '- tool-events.jsonl: normalized tool call metadata (name, status, error code, duration, sizes).',
    '- prompts.jsonl: only with explicit text collection; anonymized local task phrases.',
    '- state.json: import cursors and counters.',
    '',
    'Never commit this directory or copy it into the repository. Reset with: node scripts/learn.mjs reset --yes',
    '',
  ].join('\n');
}
