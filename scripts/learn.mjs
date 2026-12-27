#!/usr/bin/env node
/**
 * Local learning store utility.
 *
 * Imports structured history from local OpenCode sessions into
 * ~/.modesmith/learning (mode 0600, never committed):
 * - sessions.jsonl: session metadata, token/cost totals and tool/error counters;
 * - tool-events.jsonl: normalized per-tool metadata (no raw arguments/output);
 * - prompts.jsonl: optional anonymized user phrases (--with-text, local-only);
 * - state.json: import cursors and last-run counters.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendLearningRecords,
  ensureLearningDir,
  evaluateLearning,
  hashKey,
  learningDir,
  learningFile,
  learningPolicyText,
  loadLearningState,
  readJsonlRecords,
  readLearningStateSummary,
  saveLearningState,
  sanitizeLearningText,
  suggestLearning,
  summarizeLearning,
  truncateLearningFile,
} from '../src/learning.mjs';

function parseArgs(argv) {
  const positionals = [];
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      options[key] = next;
      i += 1;
    } else {
      options[key] = true;
    }
  }
  return { positionals, options };
}

function defaultOpenCodeDb(env = process.env) {
  const xdg = env.XDG_DATA_HOME && env.XDG_DATA_HOME.trim()
    ? env.XDG_DATA_HOME.trim()
    : path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, 'opencode', 'opencode.db');
}

function parseSince(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw);
  if (!Number.isFinite(ms)) throw new Error(`--since: некорректная дата "${value}"`);
  return ms;
}

function byteSize(value) {
  if (value === undefined || value === null) return 0;
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8');
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch {
    return 0;
  }
}

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractErrorCode(state) {
  if (!state || state.status !== 'error') return null;
  const err = state.error ?? state.metadata?.error ?? null;
  const knownCode = (text) => {
    const match = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/.exec(String(text ?? ''));
    return match ? match[1].slice(0, 60) : null;
  };
  if (typeof err === 'string') return knownCode(err) ?? 'error';
  if (plainObject(err)) {
    const structured = [err.code, err.type, err.name].find((value) => typeof value === 'string' && value.trim());
    if (structured) return structured.trim().slice(0, 60);
    return knownCode(err.message) ?? 'error';
  }
  if (typeof state.content === 'string') return knownCode(state.content) ?? 'error';
  return 'error';
}

function durationMs(item, state) {
  const time = plainObject(item?.time) ? item.time : plainObject(state?.time) ? state.time : null;
  if (!time) return null;
  const values = Object.values(time).filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (values.length < 2) return null;
  const start = Math.min(...values);
  const end = Math.max(...values);
  return end >= start ? end - start : null;
}

function toolEventFromItem({ item, state, source, sessionKey, messageId, callId, timestamp, agent }) {
  const input = state?.input;
  const output = state?.content ?? state?.output ?? null;
  const inputKeys = plainObject(input) ? Object.keys(input).sort().slice(0, 20) : [];
  return {
    k: hashKey(`${source}:${sessionKey}:${messageId}:${callId}`),
    t: 'tool',
    ts: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    sk: sessionKey,
    n: String(item?.name ?? 'unknown').slice(0, 80),
    s: String(state?.status ?? state?.state ?? 'unknown').slice(0, 30),
    ec: extractErrorCode(state),
    ms: durationMs(item, state),
    ib: byteSize(input),
    ob: byteSize(output),
    ik: inputKeys,
    ...(agent ? { a: String(agent).slice(0, 40) } : {}),
  };
}

function cleanPrompt(raw) {
  let value = String(raw ?? '');
  value = value
    .replace(/<system_instructions>[\s\S]*?<\/system_instructions>/gi, ' ')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ');
  const lines = value.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 1 && /^\s*(?:[A-Za-z]:[\\/]|\/(?:Users|home)\/|~[\\/])/.test(lines[0]) && lines[0].trim().length < 300) {
    lines.shift();
  }
  value = lines.join('\n').trim();
  return sanitizeLearningText(value, { maxLength: 1200 });
}

function loadExistingKeys(file) {
  const keys = new Set();
  if (!fs.existsSync(file)) return keys;
  for (const record of readJsonlRecords(file)) {
    if (typeof record.k === 'string') keys.add(record.k);
  }
  return keys;
}

function chunks(values, size) {
  const result = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}

function placeholders(length) {
  return Array.from({ length }, () => '?').join(',');
}

export async function importOpenCodeHistory({
  dbPath = defaultOpenCodeDb(),
  dir = learningDir(),
  includeText = false,
  full = false,
  since = null,
  limit = null,
  dryRun = false,
  now = new Date(),
} = {}) {
  const resolvedDb = path.resolve(dbPath);
  if (!fs.existsSync(resolvedDb)) {
    throw new Error(`OpenCode DB не найден: ${resolvedDb}`);
  }
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch (error) {
    throw new Error(`node:sqlite недоступен в этой версии Node: ${error.message}`);
  }
  const resolvedDir = path.resolve(dir);
  const state = full ? { version: 1, createdAt: now.toISOString(), sources: {} } : loadLearningState(resolvedDir);
  const sourceState = state.sources?.opencode ?? null;
  const sinceMs = parseSince(since);
  const db = new DatabaseSync(resolvedDb, { readOnly: true });
  try {
    const fullMode = full || !sourceState || sinceMs !== null && !sourceState.lastSessionTimeUpdated;
    const cursor = fullMode ? (sinceMs ?? 0) : Math.max(sinceMs ?? 0, Number(sourceState.lastSessionTimeUpdated ?? 0));
    let sessionSql = 'select id, directory, version, parent_id, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, agent, time_created, time_updated from session_v2';
    const sessionParams = [];
    if (fullMode) {
      if (sinceMs !== null) {
        sessionSql += ' where time_updated > ?';
        sessionParams.push(sinceMs);
      }
    } else {
      sessionSql += ' where time_updated > ?';
      sessionParams.push(cursor);
    }
    sessionSql += ' order by time_updated asc';
    if (Number.isInteger(limit) && limit > 0) {
      sessionSql += ' limit ?';
      sessionParams.push(limit);
    }
    const sessionRows = db.prepare(sessionSql).all(...sessionParams);
    const targets = new Map();
    for (const row of sessionRows) {
      const key = hashKey(`opencode:${row.id}`, 16);
      targets.set(row.id, {
        row,
        key,
        counts: {},
        tools: {},
        errors: {},
        toolCalls: 0,
        toolErrors: 0,
        prompts: 0,
      });
    }
    if (!dryRun && (targets.size > 0 || fullMode)) {
      ensureLearningDir(resolvedDir);
      fs.writeFileSync(path.join(resolvedDir, 'POLICY.md'), learningPolicyText(resolvedDir), { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(path.join(resolvedDir, 'POLICY.md'), 0o600); } catch { /* ignore */ }
      if (fullMode) {
        truncateLearningFile(resolvedDir, 'sessions');
        truncateLearningFile(resolvedDir, 'events');
        truncateLearningFile(resolvedDir, 'prompts');
      }
    }
    if (targets.size === 0) {
      if (!dryRun && fullMode) {
        state.sources = state.sources && typeof state.sources === 'object' ? state.sources : {};
        state.sources.opencode = {
          dbPath: resolvedDb,
          lastSessionTimeUpdated: Number(sinceMs ?? 0),
          lastImportAt: now.toISOString(),
          fullMode: true,
          lastRun: {
            sessions: 0,
            eventsAdded: 0,
            eventsScanned: 0,
            promptsAdded: 0,
            promptsScanned: 0,
            includeText: Boolean(includeText),
          },
        };
        saveLearningState(resolvedDir, state);
      }
      return {
        ok: true,
        dryRun: Boolean(dryRun),
        dbPath: resolvedDb,
        dir: resolvedDir,
        full: fullMode,
        sessions: 0,
        eventsAdded: 0,
        eventsScanned: 0,
        promptsAdded: 0,
        promptsScanned: 0,
      };
    }
    const targetsByKey = new Map([...targets.values()].map((item) => [item.key, item]));
    const existingEventKeys = fullMode || dryRun ? new Set() : loadExistingKeys(learningFile(resolvedDir, 'events'));
    const existingPromptKeys = fullMode || dryRun ? new Set() : loadExistingKeys(learningFile(resolvedDir, 'prompts'));
    const partMessageIds = new Set();
    const eventBatch = [];
    const promptBatch = [];
    let eventsAdded = 0;
    let eventsScanned = 0;
    let promptsAdded = 0;
    let promptsScanned = 0;
    let maxUpdated = fullMode ? 0 : Number(sourceState?.lastSessionTimeUpdated ?? 0);
    for (const row of sessionRows) {
      maxUpdated = Math.max(maxUpdated, Number(row.time_updated ?? 0));
    }

    const flushEvents = () => {
      if (eventBatch.length === 0) return;
      if (!dryRun) appendLearningRecords(resolvedDir, 'events', eventBatch);
      eventBatch.length = 0;
    };
    const flushPrompts = () => {
      if (promptBatch.length === 0) return;
      if (!dryRun) appendLearningRecords(resolvedDir, 'prompts', promptBatch);
      promptBatch.length = 0;
    };
    const pushEvent = (record) => {
      eventsScanned += 1;
      const target = targetsByKey.get(record.sk);
      if (target) {
        target.toolCalls += 1;
        target.tools[record.n] = (target.tools[record.n] ?? 0) + 1;
        if (record.s === 'error') {
          target.toolErrors += 1;
          const code = record.ec ?? 'error';
          target.errors[code] = (target.errors[code] ?? 0) + 1;
        }
      }
      if (existingEventKeys.has(record.k)) return;
      existingEventKeys.add(record.k);
      eventsAdded += 1;
      eventBatch.push(record);
      if (eventBatch.length >= 1000) flushEvents();
    };

    const targetIds = [...targets.keys()];
    for (const idChunk of chunks(targetIds, 400)) {
      const marks = placeholders(idChunk.length);
      const partRows = db.prepare(
        `select session_id, message_id, ordinal, call_id, time_updated, data from session_part where session_id in (${marks}) and type = 'tool' order by time_updated asc`,
      ).all(...idChunk);
      for (const part of partRows) {
        partMessageIds.add(`${part.session_id}\u0000${part.message_id}`);
        const target = targets.get(part.session_id);
        if (!target) continue;
        let data;
        try { data = JSON.parse(part.data); } catch { continue; }
        const statePart = plainObject(data.state) ? data.state : {};
        const record = toolEventFromItem({
          item: data,
          state: statePart,
          source: 'opencode',
          sessionKey: target.key,
          messageId: part.message_id,
          callId: `${part.ordinal}:${part.call_id ?? ''}`,
          timestamp: part.time_updated ?? data.time?.created ?? null,
          agent: null,
        });
        pushEvent(record);
      }

      const userRows = db.prepare(
        `select id, session_id, time_created, data from session_message where session_id in (${marks}) and type = 'user' order by time_created asc`,
      ).all(...idChunk);
      for (const row of userRows) {
        const target = targets.get(row.session_id);
        if (!target) continue;
        target.counts.user = (target.counts.user ?? 0) + 1;
        target.prompts += 1;
        if (!includeText) continue;
        promptsScanned += 1;
        let data;
        try { data = JSON.parse(row.data); } catch { continue; }
        const raw = typeof data?.metadata?.displayText === 'string' && data.metadata.displayText.trim()
          ? data.metadata.displayText
          : data?.text;
        const text = cleanPrompt(raw);
        if (!text || text.length < 4) continue;
        const key = hashKey(`opencode:${target.key}:${row.id}:user`);
        if (existingPromptKeys.has(key)) continue;
        existingPromptKeys.add(key);
        promptsAdded += 1;
        promptBatch.push({
          k: key,
          t: 'prompt',
          ts: Number.isFinite(row.time_created) ? new Date(row.time_created).toISOString() : null,
          sk: target.key,
          pk: hashKey(String(target.row.directory ?? '').toLowerCase(), 12),
          len: text.length,
          text,
        });
        if (promptBatch.length >= 500) flushPrompts();
      }

      const typeRows = db.prepare(
        `select session_id, type, count(*) as c from session_message where session_id in (${marks}) group by session_id, type`,
      ).all(...idChunk);
      for (const row of typeRows) {
        const target = targets.get(row.session_id);
        if (!target) continue;
        target.counts[row.type] = Number(row.c ?? 0);
      }

      const assistantRows = db.prepare(
        `select id, session_id, time_created, data from session_message where session_id in (${marks}) and type = 'assistant' and json_array_length(data, '$.content') > 0 order by time_created asc`,
      ).all(...idChunk);
      for (const row of assistantRows) {
        const target = targets.get(row.session_id);
        if (!target) continue;
        target.counts.assistant = (target.counts.assistant ?? 0) + 1;
        if (partMessageIds.has(`${row.session_id}\u0000${row.id}`)) continue;
        let data;
        try { data = JSON.parse(row.data); } catch { continue; }
        const content = Array.isArray(data.content) ? data.content : [];
        for (let index = 0; index < content.length; index += 1) {
          const item = content[index];
          if (!item || item.type !== 'tool') continue;
          const stateItem = plainObject(item.state) ? item.state : {};
          const record = toolEventFromItem({
            item,
            state: stateItem,
            source: 'opencode',
            sessionKey: target.key,
            messageId: row.id,
            callId: `${index}:${item.id ?? ''}`,
            timestamp: item.time?.created ?? data.time?.created ?? row.time_created ?? null,
            agent: data.agent ?? null,
          });
          pushEvent(record);
        }
      }
    }
    flushEvents();
    flushPrompts();

    if (!dryRun) {
      const sessionRecords = [];
      for (const target of targets.values()) {
        const row = target.row;
        const directory = String(row.directory ?? '');
        sessionRecords.push({
          k: hashKey(`opencode-session:${target.key}`),
          t: 'session',
          sk: target.key,
          source: 'opencode',
          version: row.version ?? null,
          projectKey: hashKey(directory.toLowerCase(), 12),
          projectName: path.basename(directory.replace(/[\\/]+$/, '')) || null,
          parent: Boolean(row.parent_id),
          agent: row.agent ?? null,
          cost: Number(row.cost ?? 0),
          tokensInput: Number(row.tokens_input ?? 0),
          tokensOutput: Number(row.tokens_output ?? 0),
          tokensReasoning: Number(row.tokens_reasoning ?? 0),
          tokensCacheRead: Number(row.tokens_cache_read ?? 0),
          tokensCacheWrite: Number(row.tokens_cache_write ?? 0),
          messages: target.counts,
          prompts: target.prompts,
          toolCalls: target.toolCalls,
          toolErrors: target.toolErrors,
          tools: target.tools,
          errors: target.errors,
          createdAt: Number.isFinite(row.time_created) ? new Date(row.time_created).toISOString() : null,
          updatedAt: Number.isFinite(row.time_updated) ? new Date(row.time_updated).toISOString() : null,
        });
      }
      appendLearningRecords(resolvedDir, 'sessions', sessionRecords);
      state.sources = state.sources && typeof state.sources === 'object' ? state.sources : {};
      state.sources.opencode = {
        dbPath: resolvedDb,
        lastSessionTimeUpdated: maxUpdated,
        lastImportAt: now.toISOString(),
        fullMode,
        lastRun: {
          sessions: targets.size,
          eventsAdded,
          eventsScanned,
          promptsAdded,
          promptsScanned,
          includeText: Boolean(includeText),
        },
      };
      saveLearningState(resolvedDir, state);
    }
    return {
      ok: true,
      dryRun: Boolean(dryRun),
      dbPath: resolvedDb,
      dir: resolvedDir,
      full: fullMode,
      since: sinceMs === null ? null : new Date(sinceMs).toISOString(),
      sessions: targets.size,
      eventsAdded,
      eventsScanned,
      promptsAdded,
      promptsScanned,
      includeText: Boolean(includeText),
      lastSessionTimeUpdated: maxUpdated ? new Date(maxUpdated).toISOString() : null,
    };
  } finally {
    db.close();
  }
}

function statusPayload(dir) {
  const summary = readLearningStateSummary(dir);
  return {
    ...summary,
    state: loadLearningState(dir),
  };
}

function formatSuggestMarkdown(report) {
  const lines = [
    `# ModeSmith learning suggestions`,
    '',
    `- Store: ${report.dir}`,
    `- Read-only: ${report.readOnly}; auto-apply: ${report.autoApply}`,
    `- Inputs: sessions=${report.inputs.sessions}, events=${report.inputs.events}, mcpEvents=${report.inputs.mcpEvents}, prompts=${report.inputs.prompts}`,
    `- Suggestions: ${report.summary.returned} of ${report.summary.total}`,
    '',
    `> ${report.policy}`,
    '',
  ];
  if (report.suggestions.length === 0) {
    lines.push('No suggestions for the current thresholds.', '');
  }
  for (const suggestion of report.suggestions) {
    lines.push(
      `## [${suggestion.severity}] ${suggestion.title}`,
      '',
      `- id: \`${suggestion.id}\``,
      `- kind: \`${suggestion.kind}\``,
      `- ${suggestion.detail}`,
      `- evidence: \`${JSON.stringify(suggestion.evidence)}\``,
      `- action: ${suggestion.action}`,
      '',
    );
  }
  return lines.join('\n');
}

function formatDelta(value) {
  if (!value) return '-';
  const relative = value.relativePct === null ? 'n/a' : `${value.relativePct}%`;
  return `${value.before} -> ${value.current} (delta ${value.delta}, ${relative})`;
}

export function formatEvaluateMarkdown(report) {
  const lines = [
    `# ModeSmith learning evaluation`,
    '',
    `- Store: ${report.dir}`,
    `- Read-only: ${report.readOnly}`,
    `- Generated: ${report.generatedAt}`,
    `- Filters: since=${report.filters.since ?? '-'}, until=${report.filters.until ?? '-'}`,
    `- Inputs: sessions=${report.inputs.sessions}, events=${report.inputs.events}, prompts=${report.inputs.prompts}, currentEvents=${report.inputs.currentEvents}, baselineEvents=${report.inputs.baselineEvents}`,
    '',
    `> ${report.note}`,
    '',
    `## Current metrics`,
    '',
    `- events=${report.current.events}, errors=${report.current.errors}, errorRate=${report.current.errorRate}`,
    `- permissionErrors=${report.current.permissionErrors}, permissionShare=${report.current.permissionShare}, mcpEvents=${report.current.mcpEvents}`,
    `- read: calls=${report.current.read.calls}, avgOutBytes=${report.current.read.avgOutBytes ?? '-'}, totalOutBytes=${report.current.read.totalOutBytes}, largeCalls=${report.current.read.largeCalls}`,
    `- search: calls=${report.current.search.calls}, avgOutBytes=${report.current.search.avgOutBytes ?? '-'}, totalOutBytes=${report.current.search.totalOutBytes}, largeCalls=${report.current.search.largeCalls}`,
    `- edit: calls=${report.current.edit.calls}, errors=${report.current.edit.errors}, errorRate=${report.current.edit.errorRate}, executionErrors=${report.current.edit.executionErrors}`,
    '',
  ];
  const toolRows = Object.entries(report.current.tools).slice(0, 15);
  if (toolRows.length > 0) {
    lines.push('| tool | calls | errors | errorRate | avgOutBytes |', '| --- | ---: | ---: | ---: | ---: |');
    for (const [name, stat] of toolRows) {
      lines.push(`| ${name} | ${stat.calls} | ${stat.errors} | ${stat.errorRate} | ${stat.avgOutBytes ?? '-'} |`);
    }
    lines.push('');
  }
  if (report.baseline && report.deltas) {
    lines.push(`## A/B comparison (baseline before since vs current since)` , '');
    for (const [key, value] of Object.entries(report.deltas)) {
      lines.push(`- ${key}: ${formatDelta(value)}`);
    }
    lines.push('');
  }
  lines.push('## Opportunities (estimates)', '');
  if (report.opportunities.length === 0) {
    lines.push('No opportunities for the current window.', '');
  }
  for (const item of report.opportunities) {
    lines.push(
      `### ${item.kind}`,
      '',
      `- evidence: \`${JSON.stringify(item.evidence)}\``,
      ...(item.estimatedSavingBytes !== undefined ? [`- estimatedSavingBytes: ${item.estimatedSavingBytes} (${item.estimatedSavingPct}% of total)`] : []),
      ...(item.potentialAvoidedEvents !== undefined ? [`- potentialAvoidedEvents: ${item.potentialAvoidedEvents}`] : []),
      `- assumption: ${item.assumption}`,
      '',
    );
  }
  return lines.join('\n');
}

function printHelp() {
  console.log(`ModeSmith local learning store

Usage:
  node scripts/learn.mjs import opencode [--db <path>] [--dir <dir>] [--with-text] [--full] [--since <date>] [--limit <n>] [--dry-run]
  node scripts/learn.mjs status [--dir <dir>]
  node scripts/learn.mjs summary [--dir <dir>]
  node scripts/learn.mjs suggest [--dir <dir>] [--format json|md] [--min-calls <n>] [--limit <n>]
  node scripts/learn.mjs evaluate [--dir <dir>] [--since <date>] [--until <date>] [--format json|md]
  node scripts/learn.mjs reset [--dir <dir>] --yes

Notes:
  - Default store: ~/.modesmith/learning (override MODESMITH_LEARNING_DIR or --dir).
  - Metadata-only by default; --with-text stores anonymized local user phrases in prompts.jsonl.
  - Imports are incremental via state.json; --full rebuilds the local store.
  - suggest is read-only and advisory: it never edits policy, approvals, strict mode, permissions or skills.
  - evaluate is read-only: metrics snapshot, optional A/B window split (--since/--until) and counterfactual estimates.
`);
}

export async function main(argv = process.argv.slice(2)) {
  const { positionals, options } = parseArgs(argv);
  const command = positionals[0] ?? 'help';
  const dir = path.resolve(options.dir || learningDir());
  if (command === 'help' || options.help || options.h) {
    printHelp();
    return 0;
  }
  if (command === 'status') {
    console.log(JSON.stringify(statusPayload(dir), null, 2));
    return 0;
  }
  if (command === 'summary') {
    console.log(JSON.stringify(summarizeLearning(dir), null, 2));
    return 0;
  }
  if (command === 'suggest') {
    const format = typeof options.format === 'string' ? options.format : 'json';
    if (format !== 'json' && format !== 'md') {
      console.error(`--format поддерживает только json или md (получено "${format}")`);
      return 2;
    }
    const report = suggestLearning(dir, {
      minToolCalls: options['min-calls'] !== undefined ? Number(options['min-calls']) : undefined,
      limit: options.limit !== undefined ? Number(options.limit) : undefined,
    });
    console.log(format === 'md' ? formatSuggestMarkdown(report) : JSON.stringify(report, null, 2));
    return 0;
  }
  if (command === 'evaluate') {
    const format = typeof options.format === 'string' ? options.format : 'json';
    if (format !== 'json' && format !== 'md') {
      console.error(`--format поддерживает только json или md (получено "${format}")`);
      return 2;
    }
    const report = evaluateLearning(dir, {
      since: typeof options.since === 'string' ? options.since : undefined,
      until: typeof options.until === 'string' ? options.until : undefined,
    });
    console.log(format === 'md' ? formatEvaluateMarkdown(report) : JSON.stringify(report, null, 2));
    return 0;
  }
  if (command === 'reset') {
    if (options.yes !== true) {
      console.error('reset требует --yes (удаляет локальные файлы обучения в ' + dir + ')');
      return 2;
    }
    for (const kind of ['sessions', 'events', 'prompts', 'state']) {
      try { fs.rmSync(learningFile(dir, kind), { force: true }); } catch { /* ignore */ }
    }
    console.log(JSON.stringify({ ok: true, dir, reset: true }, null, 2));
    return 0;
  }
  if (command === 'import') {
    const target = positionals[1] ?? 'opencode';
    if (target !== 'opencode') {
      console.error(`Неизвестный источник "${target}". Доступно: opencode`);
      return 2;
    }
    const result = await importOpenCodeHistory({
      dbPath: typeof options.db === 'string' ? options.db : defaultOpenCodeDb(),
      dir,
      includeText: options['with-text'] === true || options.text === true,
      full: options.full === true,
      since: typeof options.since === 'string' ? options.since : null,
      limit: options.limit !== undefined ? Number(options.limit) : null,
      dryRun: options['dry-run'] === true,
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  console.error(`Неизвестная команда "${command}". Используйте --help.`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => {
    if (code) process.exitCode = code;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
