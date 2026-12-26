import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildMetricsSnapshot, renderPrometheus } from '../src/metrics.mjs';
import { withFileLock, resetLockMetrics } from '../src/file-lock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-metrics-'));
}

function writeTask(tasksDir, id, task) {
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.writeFileSync(path.join(tasksDir, `${id}.json`), `${JSON.stringify({ version: 2, id, ...task }, null, 2)}\n`, 'utf8');
}

function seedTasks(tasksDir) {
  writeTask(tasksDir, 'm-1', {
    project: 'demo-web',
    mode: 'feature-delivery',
    status: 'completed',
    updatedAt: '2026-12-26T00:00:00.000Z',
    history: [
      { at: '2026-12-26T00:01:00.000Z', event: 'gateway_exec', commandId: 'test', exitCode: 0 },
      { at: '2026-12-26T00:02:00.000Z', event: 'gateway_exec', commandId: 'build', exitCode: 1 },
      { at: '2026-12-26T00:03:00.000Z', event: 'gateway_exec', commandId: 'slow', exitCode: null, timedOut: true },
      { at: '2026-12-26T00:04:00.000Z', event: 'gateway_deploy', commandId: 'deploy', exitCode: 0, permission: 'deploy' },
      { at: '2026-12-26T00:05:00.000Z', event: 'gateway_network', method: 'GET', status: 204 },
      { at: '2026-12-26T00:06:00.000Z', event: 'gateway_network', method: 'GET', status: 404 },
      { at: '2026-12-26T00:07:00.000Z', event: 'gateway_write', path: 'src/a.txt' },
    ],
  });
  writeTask(tasksDir, 'm-2', {
    project: 'demo-android',
    mode: 'bug-fix',
    status: 'active',
    updatedAt: '2026-12-26T00:00:00.000Z',
    history: [],
  });
}

test('metrics: snapshot aggregates tasks, gateway outcomes, audit and lock metrics', () => {
  const base = tempDir();
  try {
    const tasksDir = path.join(base, 'tasks');
    seedTasks(tasksDir);
    resetLockMetrics();
    const lockFile = path.join(base, 'route-log.lock');
    withFileLock(lockFile, () => 'ok', 'audit');
    const snapshot = buildMetricsSnapshot({ tasksDir, now: '2026-12-26T12:00:00.000Z' });
    assert.equal(snapshot.generatedAt, '2026-12-26T12:00:00.000Z');
    assert.equal(snapshot.build.version, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
    assert.equal(snapshot.tasks.total, 2);
    assert.deepEqual(snapshot.tasks.byStatus, { completed: 1, active: 1 });
    assert.deepEqual(snapshot.tasks.byMode, { 'feature-delivery': 1, 'bug-fix': 1 });
    assert.deepEqual(snapshot.tasks.byProject, { 'demo-web': 1, 'demo-android': 1 });
    const events = Object.fromEntries(snapshot.gatewayEvents.map((item) => [`${item.event}:${item.outcome}`, item.count]));
    assert.equal(events['gateway_exec:success'], 1);
    assert.equal(events['gateway_exec:error'], 1);
    assert.equal(events['gateway_exec:timeout'], 1);
    assert.equal(events['gateway_deploy:success'], 1);
    assert.equal(events['gateway_network:success'], 1);
    assert.equal(events['gateway_network:error'], 1);
    assert.equal(events['gateway_write:success'], 1);
    assert.equal(typeof snapshot.audit.ok, 'boolean');
    assert.equal(snapshot.locks.acquisitions, 1);
    assert.equal(snapshot.locks.byLabel.audit.acquisitions, 1);
    resetLockMetrics();
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('metrics: Prometheus rendering has families, labels and escaping', () => {
  const base = tempDir();
  try {
    const tasksDir = path.join(base, 'tasks');
    seedTasks(tasksDir);
    writeTask(tasksDir, 'm-3', {
      project: 'demo-"quoted"',
      mode: 'docs-update',
      status: 'completed',
      updatedAt: '2026-12-26T00:00:00.000Z',
      history: [],
    });
    resetLockMetrics();
    withFileLock(path.join(base, 'route-log.lock'), () => 'ok', 'route-log.lock');
    const snapshot = buildMetricsSnapshot({ tasksDir });
    const text = renderPrometheus(snapshot);
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version.replace(/\./g, '\\.');
    assert.match(text, /# HELP modesmith_build_info/);
    assert.match(text, /# TYPE modesmith_gateway_events_total counter/);
    assert.match(text, new RegExp(`modesmith_build_info\\{version="${version}",build="[0-9a-f]+"\\} 1`));
    assert.match(text, /modesmith_tasks_total\{status="all"\} 3/);
    assert.match(text, /modesmith_tasks_by_mode_total\{mode="feature-delivery"\} 1/);
    assert.match(text, /modesmith_gateway_events_total\{event="gateway_exec",outcome="timeout"\} 1/);
    assert.match(text, /modesmith_audit_ok 0/);
    assert.match(text, /modesmith_lock_acquisitions_total\{label="all"\} 1/);
    assert.match(text, /modesmith_lock_acquisitions_total\{label="route-log\.lock"\} 1/);
    assert.match(text, /modesmith_tasks_by_project_total\{project="demo-\\"quoted\\""\} 1/);
    assert.equal(text.endsWith('\n'), true);
    resetLockMetrics();
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('metrics: CLI exposes Prometheus by default and JSON with --format json', () => {
  const base = tempDir();
  try {
    const tasksDir = path.join(base, 'tasks');
    seedTasks(tasksDir);
    const env = { ...process.env, HOME: base, USERPROFILE: base };
    const prom = spawnSync(process.execPath, [CLI, 'metrics', '--tasks-dir', tasksDir], { cwd: ROOT, env, encoding: 'utf8' });
    assert.equal(prom.status, 0, prom.stderr);
    assert.match(prom.stdout, /^# HELP modesmith_build_info/m);
    assert.match(prom.stdout, /modesmith_tasks_total\{status="all"\} 2/);
    assert.equal(prom.stdout.trimStart().startsWith('{'), false);

    const json = spawnSync(process.execPath, [CLI, 'metrics', '--tasks-dir', tasksDir, '--format', 'json'], { cwd: ROOT, env, encoding: 'utf8' });
    assert.equal(json.status, 0, json.stderr);
    const payload = JSON.parse(json.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.tasks.total, 2);
    assert.ok(Array.isArray(payload.gatewayEvents));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
