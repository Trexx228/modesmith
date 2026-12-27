import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareScenario, formatMarkdown } from '../scripts/ab-benchmark.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('ab-benchmark: self-comparison запускает сценарий и выдаёт json/md', () => {
  const jsonOut = execFileSync(
    process.execPath,
    ['scripts/ab-benchmark.mjs', '--baseline', ROOT, '--only', 'read_window', '--format', 'json'],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 },
  );
  const report = JSON.parse(jsonOut);
  assert.equal(report.ok, true);
  assert.equal(report.scenarios.length, 1);
  const read = report.scenarios[0];
  assert.equal(read.id, 'read_window');
  assert.equal(read.baseline.ok, true);
  assert.equal(read.current.ok, true);
  assert.equal(read.baseline.details.tool, 'read_file');
  assert.equal(read.current.details.tool, 'read_range');
  assert.ok(read.comparison.returnedBytesSavedPct > 90);
  const md = formatMarkdown(report);
  assert.match(md, /ModeSmith A\/B tool benchmark/);
  assert.match(md, /read_window/);
});

test('ab-benchmark: search_parity — одинаковая задача и сопоставимые байты', () => {
  const jsonOut = execFileSync(
    process.execPath,
    ['scripts/ab-benchmark.mjs', '--baseline', ROOT, '--only', 'search_parity', '--format', 'json'],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 },
  );
  const report = JSON.parse(jsonOut);
  assert.equal(report.scenarios.length, 1);
  const search = report.scenarios[0];
  assert.equal(search.id, 'search_parity');
  assert.equal(search.baseline.ok, true, JSON.stringify(search.baseline));
  assert.equal(search.current.ok, true, JSON.stringify(search));
  assert.equal(search.baseline.details.tool, 'search_files');
  assert.equal(search.current.details.tool, 'search_regex');
  assert.equal(search.baseline.details.matches, 1);
  assert.equal(search.current.details.matches, 1);
  assert.equal(search.comparison.matchesSavedPct, 0);
  const ratio = Math.max(search.baseline.responseBytes, search.current.responseBytes)
    / Math.min(search.baseline.responseBytes, search.current.responseBytes);
  assert.ok(ratio < 2, 'ответы должны быть сопоставимы по байтам');
});

test('ab-benchmark: failed scenario не даёт фиктивную экономию', () => {
  const failedCurrent = compareScenario(
    { ok: true, responseBytes: 1000, details: {} },
    { ok: false, responseBytes: 0, details: { error: 'boom' } },
  );
  assert.equal(failedCurrent.incomparable, true);
  assert.equal(failedCurrent.currentOk, false);
  assert.equal('responseBytesSavedPct' in failedCurrent, false);
  const failedBaseline = compareScenario(
    { ok: false, responseBytes: 0, details: { error: 'boom' } },
    { ok: true, responseBytes: 1000, details: {} },
  );
  assert.equal(failedBaseline.incomparable, true);
  assert.equal(failedBaseline.baselineOk, false);
  assert.equal('responseBytesSavedPct' in failedBaseline, false);
});
