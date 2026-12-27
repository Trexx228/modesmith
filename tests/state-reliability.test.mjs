import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruneTasks, withTaskLock } from '../src/tasks.mjs';
import { withFileLock, lockMetrics, resetLockMetrics, lockRetryDelayMs, isLockContentionError } from '../src/file-lock.mjs';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-state-'));
}

test('state: lock contention returns TASK_LOCKED and releases its own lock afterwards', () => {
  const base = tempDir();
  const tasksDir = path.join(base, 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  const lockFile = path.join(tasksDir, 'locked-1.lock');
  fs.writeFileSync(lockFile, `${JSON.stringify({ pid: process.pid, token: 'other', at: Date.now() })}\n`, 'utf8');
  const previous = process.env.MODESMITH_LOCK_TIMEOUT_MS;
  process.env.MODESMITH_LOCK_TIMEOUT_MS = '60';
  try {
    assert.throws(
      () => withTaskLock(tasksDir, 'locked-1', () => 'never'),
      (error) => error?.code === 'TASK_LOCKED',
    );
    fs.rmSync(lockFile, { force: true });
    const value = withTaskLock(tasksDir, 'locked-1', () => 'ok');
    assert.equal(value, 'ok');
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    if (previous === undefined) delete process.env.MODESMITH_LOCK_TIMEOUT_MS;
    else process.env.MODESMITH_LOCK_TIMEOUT_MS = previous;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('state: file lock timeout keeps AUDIT_LOCK_TIMEOUT for non-task locks', () => {
  const base = tempDir();
  const lockFile = path.join(base, 'route-log.lock');
  const old = Date.now();
  fs.writeFileSync(lockFile, `${JSON.stringify({ pid: process.pid, token: 'other', at: old })}\n`, 'utf8');
  const previous = process.env.MODESMITH_LOCK_TIMEOUT_MS;
  process.env.MODESMITH_LOCK_TIMEOUT_MS = '50';
  try {
    assert.throws(
      () => withFileLock(lockFile, () => 'never', 'audit'),
      (error) => error?.code === 'AUDIT_LOCK_TIMEOUT',
    );
  } finally {
    if (previous === undefined) delete process.env.MODESMITH_LOCK_TIMEOUT_MS;
    else process.env.MODESMITH_LOCK_TIMEOUT_MS = previous;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('state: lock retry backoff and metrics record waits, timeouts, stale reclaims and acquisitions', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((item) => lockRetryDelayMs(item)), [5, 10, 20, 40, 80, 160, 200, 200]);
  assert.equal(lockRetryDelayMs(-5), 5);
  assert.equal(lockRetryDelayMs('nonsense'), 5);

  const base = tempDir();
  const previous = process.env.MODESMITH_LOCK_TIMEOUT_MS;
  try {
    resetLockMetrics();
    const contested = path.join(base, 'contested.lock');
    fs.writeFileSync(contested, `${JSON.stringify({ pid: process.pid, token: 'other', at: Date.now() })}\n`, 'utf8');
    process.env.MODESMITH_LOCK_TIMEOUT_MS = '60';
    assert.throws(() => withFileLock(contested, () => 'never', 'audit'), (error) => error.code === 'AUDIT_LOCK_TIMEOUT');
    const timeoutMetrics = lockMetrics();
    assert.equal(timeoutMetrics.timeouts, 1);
    assert.ok(timeoutMetrics.waits >= 2, 'lock contention должен логировать попытки ожидания');
    assert.ok(timeoutMetrics.retries >= 2, 'lock должен повторять попытки с backoff');
    assert.equal(timeoutMetrics.acquisitions, 0);
    assert.equal(timeoutMetrics.byLabel.audit.timeouts, 1);
    fs.rmSync(contested, { force: true });

    resetLockMetrics();
    const stale = path.join(base, 'stale.lock');
    fs.writeFileSync(stale, `${JSON.stringify({ pid: process.pid, token: 'old', at: Date.now() - 60000 })}\n`, 'utf8');
    process.env.MODESMITH_LOCK_TIMEOUT_MS = '2000';
    assert.equal(withFileLock(stale, () => 'reclaimed', 'stale-lock'), 'reclaimed');
    const staleMetrics = lockMetrics();
    assert.equal(staleMetrics.acquisitions, 1);
    assert.equal(staleMetrics.staleReclaims, 1);
    assert.ok(staleMetrics.waits >= 1);
    assert.ok(staleMetrics.retries >= 1);
    assert.ok(staleMetrics.totalWaitMs >= 0);
    assert.ok(staleMetrics.maxWaitMs >= staleMetrics.totalWaitMs / Math.max(1, staleMetrics.acquisitions));
    assert.equal(staleMetrics.byLabel['stale-lock'].staleReclaims, 1);

    resetLockMetrics();
    const free = path.join(base, 'free.lock');
    assert.equal(withFileLock(free, () => 'free-ok', 'free-lock'), 'free-ok');
    const freeMetrics = lockMetrics();
    assert.equal(freeMetrics.acquisitions, 1);
    assert.equal(freeMetrics.waits, 0);
    assert.equal(freeMetrics.retries, 0);
    assert.equal(freeMetrics.timeouts, 0);
    assert.equal(freeMetrics.byLabel['free-lock'].acquisitions, 1);
  } finally {
    resetLockMetrics();
    if (previous === undefined) delete process.env.MODESMITH_LOCK_TIMEOUT_MS;
    else process.env.MODESMITH_LOCK_TIMEOUT_MS = previous;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('state: pruneTasks moves old tasks and backups into archive/tasks by default (90 days)', () => {
  const base = tempDir();
  const tasksDir = path.join(base, 'tasks');
  fs.mkdirSync(path.join(tasksDir, 'backups', 'old-done'), { recursive: true });
  fs.writeFileSync(path.join(tasksDir, 'backups', 'old-done', 'w.bak'), 'backup', 'utf8');
  const oldStamp = '2024-01-01T00:00:00.000Z';
  const writeTask = (id, status, stamp) => fs.writeFileSync(
    path.join(tasksDir, `${id}.json`),
    JSON.stringify({ id, project: 'demo-web', status, updatedAt: stamp, completedAt: stamp }),
    'utf8',
  );
  writeTask('old-done', 'completed', oldStamp);
  writeTask('recent-done', 'completed', new Date().toISOString());
  const nowMs = Date.parse('2026-12-26T00:00:00.000Z');

  const dry = pruneTasks({ tasksDir, nowMs, dryRun: true });
  assert.equal(dry.olderThanDays, 90);
  assert.deepEqual(dry.removed.map((item) => item.id), ['old-done']);
  assert.equal(dry.archiveDir, null);
  assert.equal(fs.existsSync(path.join(tasksDir, 'archive')), false);

  const applied = pruneTasks({ tasksDir, nowMs, dryRun: false });
  assert.deepEqual(applied.removed.map((item) => item.id), ['old-done']);
  assert.equal(fs.existsSync(path.join(tasksDir, 'old-done.json')), false);
  assert.equal(fs.existsSync(path.join(tasksDir, 'archive', 'tasks', 'old-done.json')), true);
  assert.equal(fs.existsSync(path.join(tasksDir, 'archive', 'tasks', 'backups', 'old-done', 'w.bak')), true);
  assert.equal(fs.existsSync(path.join(tasksDir, 'recent-done.json')), true);
  assert.equal(applied.archiveDir, path.join(tasksDir, 'archive', 'tasks'));
  fs.rmSync(base, { recursive: true, force: true });
});


test('state: Windows pending-delete lock errors EPERM/EACCES/EBUSY are retried as contention', () => {
  assert.equal(isLockContentionError({ code: 'EEXIST' }, 'linux'), true);
  assert.equal(isLockContentionError({ code: 'EPERM' }, 'win32'), true);
  assert.equal(isLockContentionError({ code: 'EACCES' }, 'win32'), true);
  assert.equal(isLockContentionError({ code: 'EBUSY' }, 'win32'), true);
  assert.equal(isLockContentionError({ code: 'EPERM' }, 'linux'), false);
  assert.equal(isLockContentionError({ code: 'ENOENT' }, 'win32'), false);
  const base = tempDir();
  const lockFile = path.join(base, 'race.lock');
  let calls = 0;
  const openSyncImpl = (file, flags) => {
    calls += 1;
    if (calls === 1) {
      const error = new Error('EPERM: operation not permitted');
      error.code = 'EPERM';
      throw error;
    }
    return fs.openSync(file, flags);
  };
  try {
    resetLockMetrics();
    assert.equal(withFileLock(lockFile, () => 'ok', 'win-race', { openSyncImpl, platform: 'win32' }), 'ok');
    const metrics = lockMetrics();
    assert.equal(metrics.acquisitions, 1);
    assert.equal(metrics.waits, 1);
    assert.equal(metrics.retries, 1);
    assert.equal(metrics.timeouts, 0);
    assert.equal(calls, 2);
  } finally {
    resetLockMetrics();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
