import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { validateChangelog, validateTagPinConsistency } from '../ci/release-check.mjs';

const TAG = 'bb-plugin/v9.9.9';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-release-check-'));
}

function createRepo() {
  const repo = path.join(tempDir(), 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (args) => execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  git(['init', '-b', 'main']);
  return { repo, git };
}

function commitA({ repo, git }) {
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'cli.mjs'), 'process.exit(0);\n', 'utf8');
  git(['add', '-A']);
  git(['commit', '-m', 'A: code']);
  return git(['rev-parse', 'HEAD']).trim();
}

function writePinTree(repo, { tag = TAG, commit }) {
  const files = {
    'integrations/opencode-plugin/helper.js': `const PLUGIN_UPDATE_REF = "${tag}";\nconst commit = process.env.MODESMITH_REPO_COMMIT || "${commit}";\n`,
    'integrations/opencode-plugin/install.mjs': `const PLUGIN_UPDATE_REF = "${tag}";\nconst commit = process.env.MODESMITH_REPO_COMMIT || process.env.MODESMITH_REPO_REF || "${commit}";\n`,
    'integrations/bb-plugin/server.ts': `const commit = process.env.MODESMITH_REPO_COMMIT || process.env.MODESMITH_REPO_REF || "${commit}";\n`,
    'integrations/universal-plugin/install.mjs': `const commit = env.MODESMITH_REPO_COMMIT || env.MODESMITH_REPO_REF || "${commit}";\n`,
    'integrations/bb-plugin/lib/runtime.mjs': `export const RUNTIME_UPDATE_TAG = "${tag}";\nexport const RUNTIME_UPDATE_COMMIT = "${commit}";\n`,
    'ci/release-check.mjs': `export const RUNTIME_TAG = "${tag}";\nexport const RUNTIME_COMMIT = "${commit}";\n`,
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text, 'utf8');
  }
}

test('release-check: two-step pin — commit пина предок тега и константы в дереве тега совпадают', (t) => {
  if (spawnSync('git', ['--version'], { encoding: 'utf8' }).status !== 0) return t.skip('git is not available');
  const fixture = createRepo();
  const a = commitA(fixture);
  writePinTree(fixture.repo, { commit: a });
  fixture.git(['add', '-A']);
  fixture.git(['commit', '-m', 'B: docs and pin bump']);
  const b = fixture.git(['rev-parse', 'HEAD']).trim();
  fixture.git(['tag', TAG]);
  assert.notEqual(a, b);

  const errors = validateTagPinConsistency({ root: fixture.repo, tag: TAG, expectedTag: TAG, expectedCommit: a });
  assert.deepEqual(errors, []);
});

test('release-check: ловит рассинхрон констант пина в дереве тега', (t) => {
  if (spawnSync('git', ['--version'], { encoding: 'utf8' }).status !== 0) return t.skip('git is not available');
  const fixture = createRepo();
  const a = commitA(fixture);
  writePinTree(fixture.repo, { commit: 'f'.repeat(40) });
  fixture.git(['add', '-A']);
  fixture.git(['commit', '-m', 'B: wrong pin in tag tree']);
  fixture.git(['tag', TAG]);

  const errors = validateTagPinConsistency({ root: fixture.repo, tag: TAG, expectedTag: TAG, expectedCommit: a });
  assert.ok(errors.some((item) => item.includes(`runtime tag ${TAG} tree:`) && item.includes(a)), errors.join('; '));
});

test('release-check: ловит пин, не являющийся предком тега', (t) => {
  if (spawnSync('git', ['--version'], { encoding: 'utf8' }).status !== 0) return t.skip('git is not available');
  const fixture = createRepo();
  commitA(fixture);
  fixture.git(['checkout', '-b', 'side']);
  fs.writeFileSync(path.join(fixture.repo, 'src', 'side.txt'), 'side\n', 'utf8');
  fixture.git(['add', '-A']);
  fixture.git(['commit', '-m', 'C: unrelated commit']);
  const c = fixture.git(['rev-parse', 'HEAD']).trim();
  fixture.git(['checkout', 'main']);
  writePinTree(fixture.repo, { commit: c });
  fixture.git(['add', '-A']);
  fixture.git(['commit', '-m', 'B: pin points to unrelated commit']);
  fixture.git(['tag', TAG]);

  const errors = validateTagPinConsistency({ root: fixture.repo, tag: TAG, expectedTag: TAG, expectedCommit: c });
  assert.ok(errors.some((item) => item.includes(`must be an ancestor of runtime tag ${TAG}`)), errors.join('; '));
  assert.equal(errors.some((item) => item.includes(`runtime tag ${TAG} tree:`)), false, 'константы в дереве тега должны совпадать');
});

test('release-check: отсутствие тега локально — fail-closed по умолчанию и допустимо только для pre-release проверки', (t) => {
  if (spawnSync('git', ['--version'], { encoding: 'utf8' }).status !== 0) return t.skip('git is not available');
  const fixture = createRepo();
  const a = commitA(fixture);
  writePinTree(fixture.repo, { commit: a });
  fixture.git(['add', '-A']);
  fixture.git(['commit', '-m', 'B: pin bump without tag']);

  const strict = validateTagPinConsistency({ root: fixture.repo, tag: TAG, expectedTag: TAG, expectedCommit: a });
  assert.ok(strict.some((item) => item.includes(`runtime tag ${TAG} must exist locally`)), strict.join('; '));
  const preRelease = validateTagPinConsistency({ root: fixture.repo, tag: TAG, expectedTag: TAG, expectedCommit: a, requireTag: false });
  assert.deepEqual(preRelease, []);
});


test('release-check: changelog guard rejects duplicates, embedded headings and missing current version', () => {
  const good = '# Changelog\n\n## [Unreleased]\n\n### Исправлено\n\n- pending\n\n## [2.0.0] - 2026-01-01\n\n- release\n\n## [1.9.0] - 2025-12-01\n\n- older\n';
  assert.deepEqual(validateChangelog(good, '2.0.0'), []);
  assert.ok(validateChangelog(good.replace('## [2.0.0]', '## [Unreleased]\n\n## [2.0.0]'), '2.0.0').some((item) => item.includes('duplicate version heading')));
  const corrupted = good.replace('- pending', '- pending (\n# Changelog\n\nФормат');
  assert.ok(validateChangelog(corrupted, '2.0.0').some((item) => item.includes('exactly one "# Changelog"')));
  assert.ok(validateChangelog(corrupted, '2.0.0').some((item) => item.includes('embedded')));
  assert.ok(validateChangelog(good, '3.0.0').some((item) => item.includes('current version')));
  assert.ok(validateChangelog(good.replace('## [2.0.0] - 2026-01-01', '## [2.0.0] broken'), '2.0.0').some((item) => item.includes('malformed version heading')));
  assert.ok(validateChangelog(good.replace('## [2.0.0] - 2026-01-01\n\n- release\n\n## [1.9.0] - 2025-12-01', '## [1.9.0] - 2025-12-01\n\n- older\n\n## [2.0.0] - 2026-01-01'), '2.0.0').some((item) => item.includes('descending semver order')));
});
