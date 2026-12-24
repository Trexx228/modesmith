import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluateReleaseGuard } from '../scripts/release-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(ROOT, 'scripts', 'release-guard.mjs');

function goodFacts(overrides = {}) {
  const headSha = 'a'.repeat(40);
  return {
    branch: 'main',
    headSha,
    clean: true,
    remoteMainSha: headSha,
    runtimeTag: 'bb-plugin/v1.0.0',
    remoteTagSha: headSha,
    workflowRuns: [
      { databaseId: 1, headSha, event: 'push', branch: 'main', status: 'completed', conclusion: 'success' },
    ],
    repositoryErrors: [],
    ...overrides,
  };
}

test('release guard: проходит только при чистом pushed HEAD, теге ровно на HEAD и зелёном CI', () => {
  const ok = evaluateReleaseGuard(goodFacts());
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.errors.length, 0);
  assert.deepEqual(ok.checks.map((check) => check.id), [
    'repository',
    'branch',
    'clean-tree',
    'pushed-main',
    'published-tag',
    'github-actions-green',
  ]);
});

test('release guard: каждая проверка умеет падать, ancestor-тег отклоняется (strict tag == HEAD)', () => {
  const cases = [
    ['repositoryErrors', ['workflow action "actions/checkout@v4" must be pinned'], /repository/],
    ['branch', 'feature', /branch/],
    ['clean', false, /clean-tree/],
    ['remoteMainSha', 'b'.repeat(40), /pushed-main/],
    ['remoteMainSha', null, /pushed-main/],
    ['remoteTagSha', null, /published-tag/],
    ['remoteTagSha', 'c'.repeat(40), /published-tag/],
    ['tagIsAncestor', true, /published-tag/],
    ['workflowRuns', [], /github-actions-green/],
    ['workflowRuns', [{ databaseId: 7, headSha: 'a'.repeat(40), event: 'push', branch: 'main', status: 'completed', conclusion: 'failure' }], /github-actions-green/],
    ['workflowRuns', [{ databaseId: 8, headSha: 'a'.repeat(40), event: 'push', branch: 'main', status: 'in_progress', conclusion: null }], /github-actions-green/],
    ['workflowRuns', [{ databaseId: 9, headSha: 'b'.repeat(40), event: 'push', branch: 'main', status: 'completed', conclusion: 'success' }], /github-actions-green/],
  ];
  for (const [key, value, expected] of cases) {
    const facts = goodFacts({ [key]: value });
    if (key === 'tagIsAncestor') facts.remoteTagSha = 'c'.repeat(40);
    const report = evaluateReleaseGuard(facts);
    assert.equal(report.ok, false, `${key}=${JSON.stringify(value)} должен отклоняться`);
    assert.ok(report.errors.some((item) => expected.test(item)), `${key}: ${report.errors.join('; ')}`);
  }
});

test('release guard: CLI --help и неизвестный аргумент', () => {
  const help = spawnSync(process.execPath, [GUARD, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /ModeSmith release guard/);
  assert.match(help.stdout, /github-actions-green|GitHub Actions/);
  assert.match(help.stdout, /--watch/);
  const bad = spawnSync(process.execPath, [GUARD, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.stdout).error.code, 'BAD_ARGS');
  const badInterval = spawnSync(process.execPath, [GUARD, '--interval-ms'], { encoding: 'utf8' });
  assert.equal(badInterval.status, 2);
  assert.equal(JSON.parse(badInterval.stdout).error.code, 'BAD_ARGS');
});
