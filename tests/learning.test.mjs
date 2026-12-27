import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendLearningRecords,
  evaluateLearning,
  learningFile,
  loadLearningState,
  readJsonlRecords,
  recordLearningEvent,
  resolveLearningConfig,
  sanitizeLearningText,
  saveLearningState,
  suggestLearning,
  summarizeLearning,
} from '../src/learning.mjs';
import { importOpenCodeHistory } from '../scripts/learn.mjs';
import { createAgentModesContext, handleJsonRpc } from '../src/mcp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-learning-'));
}

test('learning: sanitizer скрывает секреты, email, телефон и абсолютные пути', () => {
  const text = sanitizeLearningText('token=ghp_abcdefghijklmnop1234, mail user@example.com, +7 999 123-45-67, path C:\\Users\\User\\project\\file.txt');
  assert.doesNotMatch(text, /ghp_/);
  assert.doesNotMatch(text, /user@example\.com/);
  assert.doesNotMatch(text, /999/);
  assert.match(text, /<secret>/);
  assert.match(text, /<email>|<credential>/);
  assert.match(text, /<path>/);
  const cloud = sanitizeLearningText('AKIAIOSFODNN7EXAMPLE sk_live_abcdefghijklmnop github_pat_abcdefghijklmnopqrstuvwxyz eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop');
  assert.doesNotMatch(cloud, /AKIA|sk_live_|github_pat_|eyJhbGci/);
  assert.equal((cloud.match(/<secret>/g) ?? []).length >= 4, true);
  const spacedPaths = sanitizeLearningText('C:\\Users\\User\\My Documents\\secret.txt\n/home/user/My Projects/plan.txt');
  assert.doesNotMatch(spacedPaths, /My Documents|secret\.txt|My Projects|plan\.txt/);
  assert.equal((spacedPaths.match(/<path>/g) ?? []).length, 2);
  const quotedPaths = sanitizeLearningText("C:\\Users\\O'Brien\\My Documents\\secret.txt\n/home/o'connor/My Projects/plan.txt\n\"C:\\My Files\\a.txt\" is here");
  assert.doesNotMatch(quotedPaths, /O'Brien|o'connor|My Documents|secret\.txt|My Projects|plan\.txt|My Files|a\.txt/);
  assert.match(quotedPaths, /is here/);
  const singleQuoted = sanitizeLearningText("'/home/o'connor/My Projects/plan.txt' is here\n'C:\\Users\\O'Brien\\My Documents\\secret.txt' is here");
  assert.doesNotMatch(singleQuoted, /o'connor|O'Brien|My Projects|plan\.txt|My Documents|secret\.txt/);
  assert.equal((singleQuoted.match(/is here/g) ?? []).length, 2);
});

test('learning: recordLearningEvent пишет локальные события только при opt-in', () => {
  const dir = tempDir();
  try {
    const disabled = resolveLearningConfig({ env: { MODESMITH_LEARNING_DIR: dir, MODESMITH_LEARNING: '0' }, rootDir: ROOT });
    assert.equal(disabled.enabled, false);
    assert.equal(recordLearningEvent(disabled, { tool: 'plan_task', ok: true, outBytes: 10 }), false);
    const enabled = resolveLearningConfig({ env: { MODESMITH_LEARNING_DIR: dir, MODESMITH_LEARNING: '1' }, rootDir: ROOT });
    assert.equal(enabled.enabled, true);
    assert.equal(recordLearningEvent(enabled, { tool: 'plan_task', ok: true, ms: 12, outBytes: 100 }), true);
    assert.equal(recordLearningEvent(enabled, { tool: 'route_task', ok: false, errorCode: 'INVALID_PROPOSAL', ms: 5, outBytes: 30 }), true);
    const summary = summarizeLearning(dir);
    assert.equal(summary.events.total, 2);
    assert.equal(summary.events.errors, 1);
    assert.equal(summary.events.byTool.plan_task.calls, 1);
    assert.equal(summary.events.byError.INVALID_PROPOSAL, 1);
    assert.equal(summary.events.byTool.plan_task.outBytes > 0, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: MCP tools/call пишет метаданные вызова без аргументов и секретов', async () => {
  const base = tempDir();
  const root = path.join(base, 'project');
  const learningDir = path.join(base, 'learning');
  try {
    fs.mkdirSync(root, { recursive: true });
    const ctx = createAgentModesContext({
      libraryRoot: ROOT,
      rootDir: root,
      tasksDir: path.join(base, 'tasks'),
      projectId: 'demo-desktop',
      env: {
        MODESMITH_LEARNING: '1',
        MODESMITH_LEARNING_DIR: learningDir,
        MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json'),
      },
    });
    const ok = await handleJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_capabilities', arguments: {} },
    }, ctx);
    assert.notEqual(ok.result.isError, true);
    const bad = await handleJsonRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'plan_task', arguments: { proposal: { action: 'fly', object: 'bug', confidence: 0.9 } } },
    }, ctx);
    assert.equal(bad.result.isError, true);
    const raw = fs.readFileSync(path.join(learningDir, 'tool-events.jsonl'), 'utf8');
    assert.doesNotMatch(raw, /"proposal"|"fly"|invalid-secret/);
    const summary = summarizeLearning(learningDir);
    assert.equal(summary.events.total, 2);
    assert.equal(summary.events.byError.INVALID_PROPOSAL, 1);
    assert.equal(summary.events.byTool.get_capabilities.calls, 1);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('learning: состояние и сводка читаются после записи, reset-файлы не смешиваются', () => {
  const dir = tempDir();
  try {
    appendLearningRecords(dir, 'sessions', [
      { k: 's1', sk: 'sk1', version: '2.6.7', projectName: 'p1', tokensInput: 10, tokensOutput: 5, tokensReasoning: 8, toolCalls: 2, toolErrors: 1, updatedAt: '2026-12-26T10:00:00.000Z' },
      { k: 's1', sk: 'sk1', version: '2.6.7', projectName: 'p1', tokensInput: 20, tokensOutput: 7, tokensReasoning: 10, toolCalls: 3, toolErrors: 0, updatedAt: '2026-12-26T11:00:00.000Z' },
    ]);
    saveLearningState(dir, { version: 1, createdAt: '2026-12-26T00:00:00.000Z', sources: { opencode: { sessions: 1 } } });
    const state = loadLearningState(dir);
    assert.equal(state.sources.opencode.sessions, 1);
    const summary = summarizeLearning(dir);
    assert.equal(summary.sessions, 1);
    assert.equal(summary.tokens.input, 20, 'используется последняя запись сессии');
    assert.equal(summary.events.total, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: suggestLearning даёт детерминированные read-only подсказки без автоизменений', () => {
  const dir = tempDir();
  try {
    const sessions = Array.from({ length: 4 }, (_, index) => ({
      k: `s${index}`,
      sk: `sk${index}`,
      projectName: 'projA',
      updatedAt: '2026-12-26T10:00:00.000Z',
    }));
    const events = [];
    for (let index = 0; index < 30; index += 1) {
      events.push({ k: `r${index}`, t: 'tool', sk: 'sk0', n: 'read', s: 'ok', ob: 20000 });
    }
    for (let index = 0; index < 30; index += 1) {
      const isError = index < 12;
      events.push({
        k: `e${index}`,
        t: 'tool',
        sk: 'sk0',
        n: 'edit',
        s: isError ? 'error' : 'ok',
        ec: isError ? (index < 10 ? 'EDIT_MISMATCH' : 'BAD_ARGS') : null,
        ob: 100,
      });
    }
    for (let index = 0; index < 12; index += 1) {
      events.push({ k: `p${index}`, t: 'tool', sk: 'sk1', n: 'shell', s: 'error', ec: 'permission.rejected', ob: 10 });
    }
    for (let index = 0; index < 6; index += 1) {
      events.push({ k: `m${index}`, t: 'mcp', pk: 'pk1', pn: 'projA', n: 'write_file', s: 'ok', ms: 3, ob: 10 });
    }
    appendLearningRecords(dir, 'sessions', sessions);
    appendLearningRecords(dir, 'events', events);
    appendLearningRecords(dir, 'prompts', [{ k: 'pr1', t: 'prompt', sk: 'sk0', text: 'RAW_PROMPT_SECRET_TEXT_SHOULD_NOT_LEAK' }]);
    const eventsBefore = fs.readFileSync(learningFile(dir, 'events'), 'utf8');
    const filesBefore = fs.readdirSync(dir).sort();
    const now = new Date('2026-12-26T12:00:00.000Z');
    const first = suggestLearning(dir, { now });
    const second = suggestLearning(dir, { now });
    assert.equal(first.ok, true);
    assert.equal(first.readOnly, true);
    assert.equal(first.autoApply, false);
    assert.match(first.policy, /never changed/);
    assert.deepEqual(first.suggestions, second.suggestions);
    assert.deepEqual(first.suggestions.map((item) => item.id), second.suggestions.map((item) => item.id));
    const kinds = new Set(first.suggestions.map((item) => item.kind));
    assert.equal(kinds.has('tool-reliability'), true);
    assert.equal(kinds.has('context-economy'), true);
    assert.equal(kinds.has('permissions'), true);
    assert.equal(kinds.has('adoption'), true);
    const editSuggestion = first.suggestions.find((item) => item.kind === 'tool-reliability' && item.evidence.tool === 'edit');
    assert.equal(editSuggestion.severity, 'high');
    assert.equal(editSuggestion.evidence.errors, 12);
    assert.equal(editSuggestion.evidence.topErrorCodes[0].code, 'EDIT_MISMATCH');
    assert.equal(editSuggestion.evidence.topErrorCodes[0].count, 10);
    const readSuggestion = first.suggestions.find((item) => item.kind === 'context-economy' && item.evidence.tool === 'read');
    assert.equal(readSuggestion.evidence.averageOutputBytes, 20000);
    const permissionSuggestion = first.suggestions.find((item) => item.kind === 'permissions');
    assert.equal(permissionSuggestion.evidence.count, 12);
    assert.match(permissionSuggestion.action, /reusableCommands/);
    assert.match(permissionSuggestion.action, /вручную|автоматически не меняются/);
    const adoptionSuggestion = first.suggestions.find((item) => item.kind === 'adoption');
    assert.equal(adoptionSuggestion.evidence.olderTool, 'write_file');
    assert.equal(adoptionSuggestion.evidence.newerTool, 'edit_file');
    assert.doesNotMatch(JSON.stringify(first), /RAW_PROMPT_SECRET_TEXT/);
    assert.equal(fs.readFileSync(learningFile(dir, 'events'), 'utf8'), eventsBefore, 'suggest не меняет файлы хранилища');
    assert.deepEqual(fs.readdirSync(dir).sort(), filesBefore, 'suggest не создаёт файлы');
    assert.equal(fs.existsSync(learningFile(dir, 'config')), false);
    assert.equal(fs.existsSync(learningFile(dir, 'state')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: suggestLearning уважает пороги и пустое хранилище', () => {
  const dir = tempDir();
  try {
    const empty = suggestLearning(dir, { now: new Date('2026-12-26T12:00:00.000Z') });
    assert.equal(empty.ok, true);
    assert.equal(empty.inputs.sessions, 0);
    assert.equal(empty.suggestions.length, 1);
    assert.equal(empty.suggestions[0].kind, 'telemetry');
    assert.equal(empty.suggestions[0].severity, 'info');
    const events = Array.from({ length: 5 }, (_, index) => ({
      k: `x${index}`,
      t: 'tool',
      sk: 's',
      n: 'edit',
      s: 'error',
      ec: 'SOME_ERROR',
    }));
    appendLearningRecords(dir, 'events', events);
    const small = suggestLearning(dir, { now: new Date('2026-12-26T12:00:00.000Z'), minToolCalls: 50 });
    assert.equal(small.suggestions.some((item) => item.kind === 'tool-reliability'), false);
    assert.equal(small.suggestions.some((item) => item.kind === 'error-codes'), false);
    assert.equal(small.readOnly, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: CLI learn suggest выдаёт json/md и не изменяет хранилище', () => {
  const dir = tempDir();
  try {
    appendLearningRecords(dir, 'events', [
      { k: 'e1', t: 'tool', sk: 's1', n: 'read', s: 'ok', ob: 50000 },
    ]);
    const before = fs.readFileSync(learningFile(dir, 'events'), 'utf8');
    const jsonOut = execFileSync(
      process.execPath,
      ['scripts/learn.mjs', 'suggest', '--dir', dir, '--min-calls', '1'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const parsed = JSON.parse(jsonOut);
    assert.equal(parsed.readOnly, true);
    assert.equal(parsed.autoApply, false);
    assert.equal(parsed.suggestions.some((item) => item.kind === 'context-economy'), true);
    const md = execFileSync(
      process.execPath,
      ['scripts/learn.mjs', 'suggest', '--dir', dir, '--format', 'md', '--min-calls', '1'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    assert.match(md, /ModeSmith learning suggestions/);
    assert.match(md, /read/);
    assert.equal(fs.readFileSync(learningFile(dir, 'events'), 'utf8'), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: evaluateLearning считает снимок, A/B-окно и оценки без записи файлов', () => {
  const dir = tempDir();
  try {
    const baselineTs = '2026-12-25T10:00:00.000Z';
    const currentTs = '2026-12-26T10:00:00.000Z';
    const events = [];
    for (let index = 0; index < 10; index += 1) {
      events.push({ k: `bs${index}`, t: 'tool', ts: baselineTs, sk: 's1', n: 'shell', s: 'ok', ob: 10 });
      events.push({ k: `cs${index}`, t: 'tool', ts: currentTs, sk: 's2', n: 'shell', s: 'ok', ob: 10 });
    }
    events.push({ k: 'be1', t: 'tool', ts: baselineTs, sk: 's1', n: 'edit', s: 'error', ec: 'tool.execution', ob: 100 });
    events.push({ k: 'be2', t: 'tool', ts: baselineTs, sk: 's1', n: 'edit', s: 'error', ec: 'tool.execution', ob: 100 });
    events.push({ k: 'bp1', t: 'tool', ts: baselineTs, sk: 's1', n: 'shell', s: 'error', ec: 'permission.rejected', ob: 10 });
    events.push({ k: 'br1', t: 'tool', ts: baselineTs, sk: 's1', n: 'read', s: 'ok', ob: 10000 });
    events.push({ k: 'br2', t: 'tool', ts: baselineTs, sk: 's1', n: 'read', s: 'ok', ob: 10000 });
    events.push({ k: 'cr1', t: 'tool', ts: currentTs, sk: 's2', n: 'read', s: 'ok', ob: 1000 });
    events.push({ k: 'cr2', t: 'tool', ts: currentTs, sk: 's2', n: 'read', s: 'ok', ob: 1000 });
    events.push({ k: 'cg1', t: 'tool', ts: currentTs, sk: 's2', n: 'grep', s: 'ok', ob: 4096 });
    events.push({ k: 'ce1', t: 'tool', ts: currentTs, sk: 's2', n: 'edit', s: 'ok', ob: 100 });
    events.push({ k: 'ce2', t: 'tool', ts: currentTs, sk: 's2', n: 'edit', s: 'ok', ob: 100 });
    events.push({ k: 'cm1', t: 'mcp', ts: currentTs, pk: 'p1', n: 'read_range', s: 'ok', ob: 50 });
    events.push({ k: 'cm2', t: 'mcp', ts: currentTs, pk: 'p1', n: 'read_range', s: 'ok', ob: 50 });
    appendLearningRecords(dir, 'events', events);
    appendLearningRecords(dir, 'sessions', [{ k: 's1', sk: 's1' }, { k: 's2', sk: 's2' }]);
    const eventsBefore = fs.readFileSync(learningFile(dir, 'events'), 'utf8');
    const filesBefore = fs.readdirSync(dir).sort();
    const now = new Date('2026-12-26T12:00:00.000Z');
    const report = evaluateLearning(dir, { since: '2026-12-26T00:00:00.000Z', now });
    const second = evaluateLearning(dir, { since: '2026-12-26T00:00:00.000Z', now });
    assert.deepEqual(report, second);
    assert.equal(report.ok, true);
    assert.equal(report.readOnly, true);
    assert.equal(report.inputs.events, events.length);
    assert.equal(report.inputs.currentEvents, 17);
    assert.equal(report.inputs.baselineEvents, 15);
    assert.equal(report.baseline.events, 15);
    assert.equal(report.baseline.errorRate, 0.2);
    assert.equal(report.baseline.permissionErrors, 1);
    assert.equal(report.baseline.read.avgOutBytes, 10000);
    assert.equal(report.baseline.read.estimatedSavingBytes, 3616);
    assert.equal(report.baseline.edit.executionErrors, 2);
    assert.equal(report.current.events, 17);
    assert.equal(report.current.errorRate, 0);
    assert.equal(report.current.read.avgOutBytes, 525);
    assert.equal(report.current.mcpEvents, 2);
    assert.equal(report.deltas.errorRate.before, 0.2);
    assert.equal(report.deltas.errorRate.current, 0);
    assert.equal(report.deltas.errorRate.relativePct, -100);
    assert.equal(report.deltas.mcpEvents.before, 0);
    assert.equal(report.deltas.mcpEvents.current, 2);
    assert.equal(report.deltas.readAvgOutBytes.relativePct, -94.75);
    const searchOpportunity = report.opportunities.find((item) => item.kind === 'search-context');
    assert.ok(searchOpportunity);
    assert.equal(searchOpportunity.estimatedSavingBytes, 2048);
    assert.equal(searchOpportunity.evidence.largeCalls, 1);
    assert.equal(report.opportunities.some((item) => item.kind === 'read-context'), false);
    assert.equal(report.opportunities.some((item) => item.kind === 'permission-friction'), false);
    assert.equal(fs.readFileSync(learningFile(dir, 'events'), 'utf8'), eventsBefore);
    assert.deepEqual(fs.readdirSync(dir).sort(), filesBefore);
    assert.throws(() => evaluateLearning(dir, { since: 'not-a-date' }), /since/);
    assert.throws(() => evaluateLearning(dir, { since: '2026-12-27', until: '2026-12-26' }), /until/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: CLI learn evaluate выдаёт json/md и A/B-сравнение', () => {
  const dir = tempDir();
  try {
    appendLearningRecords(dir, 'events', [
      { k: 'e1', t: 'tool', ts: '2026-12-25T10:00:00.000Z', sk: 's1', n: 'read', s: 'ok', ob: 20000 },
      { k: 'e2', t: 'tool', ts: '2026-12-26T10:00:00.000Z', sk: 's1', n: 'read', s: 'ok', ob: 2000 },
    ]);
    const jsonOut = execFileSync(
      process.execPath,
      ['scripts/learn.mjs', 'evaluate', '--dir', dir, '--since', '2026-12-26'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const parsed = JSON.parse(jsonOut);
    assert.equal(parsed.readOnly, true);
    assert.equal(parsed.baseline.events, 1);
    assert.equal(parsed.current.events, 1);
    assert.equal(parsed.deltas.readAvgOutBytes.relativePct, -90);
    const md = execFileSync(
      process.execPath,
      ['scripts/learn.mjs', 'evaluate', '--dir', dir, '--since', '2026-12-26', '--format', 'md'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    assert.match(md, /ModeSmith learning evaluation/);
    assert.match(md, /A\/B comparison/);
    assert.match(md, /readAvgOutBytes/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('learning: import opencode --full очищает store даже при пустой выборке сессий', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const base = tempDir();
  const dir = path.join(base, 'learning');
  const dbPath = path.join(base, 'opencode.db');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, version TEXT, parent_id TEXT, cost REAL, tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER, agent TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE session_part (session_id TEXT, message_id TEXT, ordinal INTEGER, call_id TEXT, time_updated INTEGER, data TEXT, type TEXT);
      CREATE TABLE session_message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT, type TEXT);
    `);
    db.close();
    appendLearningRecords(dir, 'events', [{ k: 'old', t: 'tool', ts: '2026-12-26T00:00:00.000Z', sk: 's', n: 'read', s: 'ok', ob: 10 }]);
    appendLearningRecords(dir, 'sessions', [{ k: 'old', sk: 'old', updatedAt: '2026-12-26T00:00:00.000Z' }]);
    appendLearningRecords(dir, 'prompts', [{ k: 'old', t: 'prompt', sk: 'old', text: 'old' }]);
    const result = await importOpenCodeHistory({ dbPath, dir, full: true, since: '2030-01-01', now: new Date('2026-12-27T00:00:00.000Z') });
    assert.equal(result.ok, true);
    assert.equal(result.full, true);
    assert.equal(result.sessions, 0);
    assert.equal(readJsonlRecords(learningFile(dir, 'events')).length, 0);
    assert.equal(readJsonlRecords(learningFile(dir, 'sessions')).length, 0);
    assert.equal(readJsonlRecords(learningFile(dir, 'prompts')).length, 0);
    const state = loadLearningState(dir);
    assert.equal(state.sources.opencode.lastImportAt, '2026-12-27T00:00:00.000Z');
    assert.equal(state.sources.opencode.lastRun.sessions, 0);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('learning: import opencode пишет метаданные, дедуплицирует и анонимизирует --with-text', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const base = tempDir();
  const dir = path.join(base, 'learning');
  const dbPath = path.join(base, 'opencode.db');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, version TEXT, parent_id TEXT, cost REAL, tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER, agent TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE session_part (session_id TEXT, message_id TEXT, ordinal INTEGER, call_id TEXT, time_updated INTEGER, data TEXT, type TEXT);
      CREATE TABLE session_message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT, type TEXT);
    `);
    db.prepare('insert into session_v2 (id, directory, version, parent_id, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, agent, time_created, time_updated) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('s1', 'E:/Projects/demo', '2.6.7', null, 0, 10, 20, 5, 0, 0, 'build', 1000, 2000);
    db.prepare('insert into session_part (session_id, message_id, ordinal, call_id, time_updated, data, type) values (?, ?, ?, ?, ?, ?, ?)').run(
      's1',
      'm1',
      0,
      'call1',
      2000,
      JSON.stringify({ name: 'read_file', state: { status: 'ok', time: { start: 1000, end: 1500 }, input: { path: 'src/a.txt' }, content: 'x'.repeat(100) } }),
      'tool',
    );
    db.prepare('insert into session_message (id, session_id, time_created, data, type) values (?, ?, ?, ?, ?)').run(
      'u1',
      's1',
      900,
      JSON.stringify({ text: 'Please fix user@example.com and /home/user/My Documents/secret.txt' }),
      'user',
    );
    db.close();
    const first = await importOpenCodeHistory({ dbPath, dir, includeText: true, now: new Date('2026-12-27T00:00:00.000Z') });
    assert.equal(first.sessions, 1);
    assert.equal(first.eventsAdded, 1);
    assert.equal(first.promptsAdded, 1);
    const events = readJsonlRecords(learningFile(dir, 'events'));
    assert.equal(events.length, 1);
    assert.equal(events[0].n, 'read_file');
    assert.equal(events[0].s, 'ok');
    assert.deepEqual(events[0].ik, ['path']);
    const prompts = readJsonlRecords(learningFile(dir, 'prompts'));
    assert.equal(prompts.length, 1);
    assert.doesNotMatch(prompts[0].text, /user@example\.com|My Documents|secret\.txt/);
    assert.match(prompts[0].text, /<email>|<path>/);
    const sessions = readJsonlRecords(learningFile(dir, 'sessions'));
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].projectName, 'demo');
    const second = await importOpenCodeHistory({ dbPath, dir, includeText: true, now: new Date('2026-12-27T01:00:00.000Z') });
    assert.equal(second.sessions, 0);
    assert.equal(readJsonlRecords(learningFile(dir, 'events')).length, 1);
    assert.equal(readJsonlRecords(learningFile(dir, 'prompts')).length, 1);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
