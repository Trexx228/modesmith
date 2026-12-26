import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendLearningRecords,
  loadLearningState,
  recordLearningEvent,
  resolveLearningConfig,
  sanitizeLearningText,
  saveLearningState,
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
