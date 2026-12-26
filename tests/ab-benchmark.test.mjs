import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatMarkdown } from '../scripts/ab-benchmark.mjs';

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
