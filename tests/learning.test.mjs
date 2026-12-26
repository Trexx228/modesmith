import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendLearningRecords,
  learningFile,
  loadLearningState,
  recordLearningEvent,
  resolveLearningConfig,
  sanitizeLearningText,
  saveLearningState,
  suggestLearning,
  summarizeLearning,
} from '../src/learning.mjs';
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
