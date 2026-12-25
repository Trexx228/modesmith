import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './util.mjs';

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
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

export function withFileLock(lockFile, fn, label = 'lock') {
  const dir = path.dirname(lockFile);
  fs.mkdirSync(dir, { recursive: true });
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let fd = null;
  const timeoutEnv = Number(process.env.MODESMITH_LOCK_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutEnv) && timeoutEnv > 0 ? Math.max(10, Math.floor(timeoutEnv)) : 20000;
  const deadline = Date.now() + timeoutMs;
  // Ждём дольше stale-timeout (16с), чтобы упавший процесс успел считаться stale.
  while (Date.now() < deadline) {
    try {
      fd = fs.openSync(lockFile, 'wx');
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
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
      if (stale) {
        try {
          const again = fs.readFileSync(lockFile, 'utf8');
          if (again !== expectedRaw) {
            sleepSync(10);
            continue;
          }
        } catch {
          sleepSync(10);
          continue;
        }
        const staleName = `${lockFile}.stale.${process.pid}.${Date.now()}`;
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
        sleepSync(10);
        continue;
      }
      sleepSync(25);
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
  if (fd === null) {
    throw new UserError(
      `Не удалось захватить ${label} (${path.basename(lockFile)}) за ${Math.max(1, Math.round(timeoutMs / 1000))}с; операция не выполнена.`,
      label.startsWith('task lock ') ? 'TASK_LOCKED' : 'AUDIT_LOCK_TIMEOUT',
    );
  }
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
