import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './util.mjs';

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const lockStats = {
  acquisitions: 0,
  waits: 0,
  retries: 0,
  staleReclaims: 0,
  timeouts: 0,
  totalWaitMs: 0,
  maxWaitMs: 0,
  byLabel: {},
};

function labelStats(label) {
  if (!lockStats.byLabel[label]) {
    lockStats.byLabel[label] = {
      acquisitions: 0,
      waits: 0,
      retries: 0,
      staleReclaims: 0,
      timeouts: 0,
      totalWaitMs: 0,
      maxWaitMs: 0,
    };
  }
  return lockStats.byLabel[label];
}

/** Возвращает копию накопленных метрик захвата блокировок в этом процессе. */
export function lockMetrics() {
  return JSON.parse(JSON.stringify(lockStats));
}

/** Сбрасывает метрики блокировок (для тестов и диагностики). */
export function resetLockMetrics() {
  lockStats.acquisitions = 0;
  lockStats.waits = 0;
  lockStats.retries = 0;
  lockStats.staleReclaims = 0;
  lockStats.timeouts = 0;
  lockStats.totalWaitMs = 0;
  lockStats.maxWaitMs = 0;
  lockStats.byLabel = {};
}

/** Экспоненциальная задержка между попытками захвата lock (5мс..200мс). */
export function lockRetryDelayMs(attempt) {
  const step = Math.max(0, Number.isFinite(attempt) ? Math.floor(attempt) : 0);
  return Math.min(200, 5 * 2 ** Math.min(step, 6));
}

/**
 * На Windows файл lock в состоянии pending-delete может дать EPERM/EACCES/EBUSY
 * при open(..., "wx") вместо EEXIST; это штатная конкурентная ситуация, а не
 * отказ файловой системы.
 */
export function isLockContentionError(error, platform = process.platform) {
  if (!error) return false;
  if (error.code === 'EEXIST') return true;
  return platform === 'win32' && (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'EBUSY');
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function withFileLock(lockFile, fn, label = 'lock', { openSyncImpl = fs.openSync, platform = process.platform } = {}) {
  const dir = path.dirname(lockFile);
  fs.mkdirSync(dir, { recursive: true });
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let fd = null;
  const timeoutEnv = Number(process.env.MODESMITH_LOCK_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutEnv) && timeoutEnv > 0 ? Math.max(10, Math.floor(timeoutEnv)) : 20000;
  const deadline = Date.now() + timeoutMs;
  const startedAt = Date.now();
  let attempt = 0;
  // Ждём дольше stale-timeout (16с), чтобы упавший процесс успел считаться stale.
  while (Date.now() < deadline) {
    try {
      fd = openSyncImpl(lockFile, 'wx');
    } catch (error) {
      if (!isLockContentionError(error, platform)) throw error;
      const metrics = labelStats(label);
      lockStats.waits += 1;
      metrics.waits += 1;
      let expectedRaw = null;
      let stale = false;
      try {
        expectedRaw = fs.readFileSync(lockFile, 'utf8');
        const raw = JSON.parse(expectedRaw);
        const old = Number.isFinite(raw?.at) && Date.now() - raw.at > 15000;
        stale = old && (typeof raw?.pid === 'number' ? !processAlive(raw.pid) || raw.pid === process.pid : false);
      } catch {
        expectedRaw = expectedRaw ?? '';
        try {
          stale = Date.now() - fs.statSync(lockFile).mtimeMs > 15000;
        } catch {
          stale = false;
        }
      }
      const retryDelay = () => {
        attempt += 1;
        lockStats.retries += 1;
        metrics.retries += 1;
        return lockRetryDelayMs(attempt);
      };
      if (stale) {
        try {
          const again = fs.readFileSync(lockFile, 'utf8');
          if (again !== expectedRaw) {
            sleepSync(retryDelay());
            continue;
          }
        } catch {
          sleepSync(retryDelay());
          continue;
        }
        const staleName = `${lockFile}.stale.${process.pid}.${Date.now()}`;
        let reclaimed = false;
        try {
          fs.renameSync(lockFile, staleName);
          let movedRaw = null;
          try {
            movedRaw = fs.readFileSync(staleName, 'utf8');
          } catch {
            movedRaw = null;
          }
          if (movedRaw === expectedRaw) {
            fs.rmSync(staleName, { force: true });
            reclaimed = true;
          } else {
            // Забрали чужой свежий lock — возвращаем, если место ещё свободно.
            try {
              fs.linkSync(staleName, lockFile);
            } catch {
              // Если lockFile уже занят, не перетираем его.
            }
            fs.rmSync(staleName, { force: true });
          }
        } catch {
          // Другой процесс уже забрал stale-lock — пробуем снова.
        }
        if (reclaimed) {
          lockStats.staleReclaims += 1;
          metrics.staleReclaims += 1;
        }
        sleepSync(retryDelay());
        continue;
      }
      sleepSync(retryDelay());
      continue;
    }
    try {
      fs.writeFileSync(fd, `${JSON.stringify({ pid: process.pid, token, at: Date.now() })}\n`, 'utf8');
      break;
    } catch (error) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
      fd = null;
      try {
        fs.rmSync(lockFile, { force: true });
      } catch {
        // ignore
      }
      throw error;
    }
  }
  const waitMs = Date.now() - startedAt;
  const metrics = labelStats(label);
  if (fd === null) {
    lockStats.timeouts += 1;
    metrics.timeouts += 1;
    throw new UserError(
      `Не удалось захватить ${label} (${path.basename(lockFile)}) за ${Math.max(1, Math.round(timeoutMs / 1000))}с; операция не выполнена.`,
      label.startsWith('task lock ') ? 'TASK_LOCKED' : 'AUDIT_LOCK_TIMEOUT',
    );
  }
  lockStats.acquisitions += 1;
  metrics.acquisitions += 1;
  lockStats.totalWaitMs += waitMs;
  metrics.totalWaitMs += waitMs;
  lockStats.maxWaitMs = Math.max(lockStats.maxWaitMs, waitMs);
  metrics.maxWaitMs = Math.max(metrics.maxWaitMs, waitMs);
  try {
    return fn(dir);
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    try {
      const current = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (current?.token === token) fs.rmSync(lockFile, { force: true });
    } catch {
      // lock уже удалён/заменён — чужой lock не трогаем.
    }
  }
}
