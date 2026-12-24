import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { UserError } from './util.mjs';
import { withFileLock } from './file-lock.mjs';

function now() {
  return new Date().toISOString();
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function routeLogFile(tasksDir) {
  return path.join(path.resolve(tasksDir), 'route-log.jsonl');
}

function routeLogHeadFile(tasksDir) {
  return path.join(path.resolve(tasksDir), 'route-log.head');
}

function withLogLock(tasksDir, fn) {
  const dir = path.resolve(tasksDir);
  fs.mkdirSync(dir, { recursive: true });
  return withFileLock(path.join(dir, 'route-log.lock'), (lockedDir) => fn(lockedDir), 'route-log.lock');
}

function hashLogPayload(prevHash, payload) {
  return createHash('sha256').update(`${prevHash}\n${canonicalJson(payload)}`).digest('hex');
}

function readRouteLogTail(file, maxBytes = 64 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size === 0) return { text: '', endedWithNewline: true };
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, stat.size - length);
    return {
      text: buffer.toString('utf8'),
      endedWithNewline: buffer[buffer.length - 1] === 10,
    };
  } finally {
    fs.closeSync(fd);
  }
}

function routeLogRetentionLimits(env = process.env) {
  const parse = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
  };
  return {
    maxBytes: parse(env.MODESMITH_ROUTE_LOG_MAX_BYTES, 5 * 1024 * 1024),
    maxEntries: parse(env.MODESMITH_ROUTE_LOG_MAX_ENTRIES, 5000),
  };
}

function archiveActiveRouteLog(dir, file, headFile) {
  const archiveDir = path.join(dir, 'archive');
  fs.mkdirSync(archiveDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let base = `route-log-${stamp}`;
  for (let index = 1; fs.existsSync(path.join(archiveDir, `${base}.jsonl`)) || fs.existsSync(path.join(archiveDir, `${base}.head.json`)); index += 1) {
    base = `route-log-${stamp}-${index}`;
  }
  fs.renameSync(file, path.join(archiveDir, `${base}.jsonl`));
  if (fs.existsSync(headFile)) fs.renameSync(headFile, path.join(archiveDir, `${base}.head.json`));
  return base;
}

export function appendRouteLog(tasksDir, entry) {
  withLogLock(tasksDir, (dir) => {
    const file = routeLogFile(dir);
    const headFile = routeLogHeadFile(dir);
    const limits = routeLogRetentionLimits();
    let head = fs.existsSync(headFile) ? JSON.parse(fs.readFileSync(headFile, 'utf8')) : null;
    if (fs.existsSync(file)) {
      const size = fs.statSync(file).size;
      const count = head?.version === 2 && Number.isInteger(head.count) ? head.count : null;
      if (size >= limits.maxBytes || (count !== null && count >= limits.maxEntries)) {
        archiveActiveRouteLog(dir, file, headFile);
        head = null;
      }
    }

    // Быстрый путь O(1): anchor содержит count/hash/size, проверяем размер файла
    // и последнюю строку; полный пересчёт нужен только для миграции/восстановления.
    let prevHash = null;
    let count = 0;
    if (
      head
      && head.version === 2
      && Number.isInteger(head.count)
      && typeof head.hash === 'string'
      && Number.isInteger(head.size)
      && fs.existsSync(file)
      && fs.statSync(file).size === head.size
    ) {
      try {
        const tail = readRouteLogTail(file);
        const tailLines = tail.text.split(/\r?\n/).filter((line) => line.trim());
        const last = JSON.parse(tailLines[tailLines.length - 1] ?? '');
        if (tail.endedWithNewline && last?.hash === head.hash && typeof last.prevHash === 'string') {
          prevHash = head.hash;
          count = head.count;
        }
      } catch {
        // Падаем в полный путь ниже.
      }
    }

    if (prevHash === null) {
      let lines = [];
      if (fs.existsSync(file)) {
        lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim());
      }
      const parsed = lines.map((line) => JSON.parse(line));
      const headExists = fs.existsSync(headFile);
      const legacyRecords = parsed.filter((record) => typeof record.hash !== 'string' || typeof record.prevHash !== 'string');
      prevHash = 'GENESIS';
      if (legacyRecords.length > 0) {
        const cleanLegacy = !headExists && legacyRecords.length === parsed.length;
        if (!cleanLegacy) {
          throw new UserError(
            'Журнал route-log повреждён: найдены строки без hash/prevHash при существующем anchor или смешанном формате. Миграция запрещена.',
            'CORRUPT_ROUTE_LOG',
          );
        }
        // Миграция чистого старого журнала без anchor: сохраняем записи, добавляем цепочку.
        const rebuilt = [];
        let chain = 'GENESIS';
        for (const record of parsed) {
          const { prevHash: oldPrev, hash: oldHash, ...payload } = record;
          const hash = hashLogPayload(chain, payload);
          rebuilt.push({ ...payload, prevHash: chain, hash });
          chain = hash;
        }
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, `${rebuilt.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
        fs.renameSync(tmp, file);
        prevHash = chain;
      } else if (parsed.length > 0) {
        prevHash = parsed[parsed.length - 1].hash ?? prevHash;
      }
      count = parsed.length;
    }

    const payload = { at: now(), ...entry };
    const hash = hashLogPayload(prevHash, payload);
    const line = `${JSON.stringify({ ...payload, prevHash, hash })}\n`;
    fs.appendFileSync(file, line, 'utf8');
    const nextCount = count + 1;
    const size = fs.statSync(file).size;
    const headTmp = `${headFile}.${process.pid}.tmp`;
    fs.writeFileSync(headTmp, `${JSON.stringify({ version: 2, count: nextCount, hash, size, updatedAt: now() }, null, 2)}\n`, 'utf8');
    fs.renameSync(headTmp, headFile);
  });
}

function verifyRouteLogFiles(file, headFile) {
  if (!fs.existsSync(file)) return { ok: false, count: 0, error: 'ROUTE_LOG_NOT_FOUND', file };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return { ok: false, count: 0, file, errors: [{ line: 0, code: 'EMPTY_ROUTE_LOG' }] };
  const parsed = [];
  for (let i = 0; i < lines.length; i += 1) {
    try {
      parsed.push(JSON.parse(lines[i]));
    } catch {
      return { ok: false, count: lines.length, file, errors: [{ line: i + 1, code: 'CORRUPT_JSON' }] };
    }
  }
  if (parsed.some((record) => typeof record.hash !== 'string' || typeof record.prevHash !== 'string')) {
    return { ok: false, count: lines.length, file, legacy: true, errors: [{ line: 1, code: 'LEGACY_ROUTE_LOG' }] };
  }
  let prevHash = 'GENESIS';
  for (let i = 0; i < parsed.length; i += 1) {
    const { prevHash: recordedPrev, hash: recordedHash, ...payload } = parsed[i];
    const expected = hashLogPayload(prevHash, payload);
    if (recordedPrev !== prevHash) {
      return { ok: false, count: lines.length, file, errors: [{ line: i + 1, code: 'PREV_HASH_MISMATCH' }] };
    }
    if (recordedHash !== expected) {
      return { ok: false, count: lines.length, file, errors: [{ line: i + 1, code: 'HASH_MISMATCH' }] };
    }
    prevHash = recordedHash;
  }
  if (!fs.existsSync(headFile)) {
    return { ok: false, count: lines.length, file, errors: [{ line: 0, code: 'ANCHOR_MISSING' }] };
  }
  let head;
  try {
    head = JSON.parse(fs.readFileSync(headFile, 'utf8'));
  } catch {
    return { ok: false, count: lines.length, file, errors: [{ line: 0, code: 'ANCHOR_CORRUPT' }] };
  }
  if (head.count !== lines.length || head.hash !== prevHash) {
    return { ok: false, count: lines.length, file, errors: [{ line: 0, code: 'ANCHOR_MISMATCH' }] };
  }
  return { ok: true, count: lines.length, file, head };
}

export function verifyRouteLog(tasksDir) {
  const file = routeLogFile(tasksDir);
  const headFile = routeLogHeadFile(tasksDir);
  return withLogLock(tasksDir, () => verifyRouteLogFiles(file, headFile));
}

/**
 * Read-only сводка по проверенному route-log: только метаданные маршрутов,
 * без текста фраз и значений полей ввода.
 */
export function routeLogInsights({ tasksDir } = {}) {
  const file = routeLogFile(tasksDir);
  const headFile = routeLogHeadFile(tasksDir);
  const verification = verifyRouteLogFiles(file, headFile);
  if (!verification.ok) {
    const codes = [...new Set((verification.errors ?? []).map((item) => item.code))].join(',') || verification.error || 'UNKNOWN';
    throw new UserError(`route-log не прошёл проверку (${codes}); insights не построен.`, 'CORRUPT_ROUTE_LOG');
  }
  const records = fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  const byEvent = {};
  const byStatus = {};
  const byReason = {};
  const byMode = {};
  const byProject = {};
  const byClarificationKind = {};
  const confidences = [];
  const taskIds = new Set();
  const bump = (map, value) => {
    const key = value === null || value === undefined ? '(none)' : String(value);
    map[key] = (map[key] ?? 0) + 1;
  };
  for (const record of records) {
    if (typeof record.taskId === 'string') taskIds.add(record.taskId);
    bump(byEvent, record.event ?? 'routed');
    bump(byStatus, record.status);
    bump(byReason, record.reason);
    bump(byMode, record.mode);
    bump(byProject, record.project);
    bump(byClarificationKind, record.clarificationKind);
    if (typeof record.confidence === 'number' && Number.isFinite(record.confidence)) {
      confidences.push(record.confidence);
    }
  }
  const total = records.length;
  const count = (map, key) => map[key] ?? 0;
  const rate = (value) => (total === 0 ? 0 : Number((value / total).toFixed(4)));
  const ready = count(byStatus, 'ready') + count(byStatus, 'ready_with_assumption');
  const clarification = count(byStatus, 'needs_clarification');
  const blocked = count(byStatus, 'blocked');
  return {
    ok: true,
    file,
    total,
    uniqueTasks: taskIds.size,
    byEvent,
    byStatus,
    byReason,
    byMode,
    byProject,
    byClarificationKind,
    confidence: confidences.length > 0
      ? {
          count: confidences.length,
          min: Math.min(...confidences),
          max: Math.max(...confidences),
          avg: Number((confidences.reduce((sum, value) => sum + value, 0) / confidences.length).toFixed(4)),
        }
      : { count: 0, min: null, max: null, avg: null },
    rates: {
      ready: rate(ready),
      clarification: rate(clarification),
      blocked: rate(blocked),
      noSupportedRoute: rate(count(byReason, 'no_supported_route')),
    },
  };
}

/**
 * Переносит текущий проверенный route-log в tasksDir/archive/ и начинает новый
 * журнал с GENESIS при следующей записи. Dry-run по умолчанию; аудит не удаляется.
 */
export function archiveRouteLog({ tasksDir, dryRun = true } = {}) {
  return withLogLock(tasksDir, (dir) => {
    const file = routeLogFile(dir);
    const headFile = routeLogHeadFile(dir);
    if (!fs.existsSync(file)) return { ok: true, archived: false, dryRun: Boolean(dryRun), reason: 'ROUTE_LOG_NOT_FOUND' };
    const report = verifyRouteLogFiles(file, headFile);
    if (!report.ok) {
      throw new UserError(
        `Нельзя архивировать повреждённый route-log: ${JSON.stringify(report.errors ?? report.error)}`,
        'CORRUPT_ROUTE_LOG',
      );
    }
    const archiveDir = path.join(dir, 'archive');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let base = `route-log-${stamp}`;
    for (let index = 1; fs.existsSync(path.join(archiveDir, `${base}.jsonl`)) || fs.existsSync(path.join(archiveDir, `${base}.head.json`)); index += 1) {
      base = `route-log-${stamp}-${index}`;
    }
    const archiveFile = path.join(archiveDir, `${base}.jsonl`);
    const archiveHead = path.join(archiveDir, `${base}.head.json`);
    const result = {
      ok: true,
      archived: !dryRun,
      dryRun: Boolean(dryRun),
      count: report.count,
      hash: report.head.hash,
      file: archiveFile,
      headFile: archiveHead,
      active: file,
    };
    if (dryRun) return result;
    fs.mkdirSync(archiveDir, { recursive: true });
    fs.renameSync(file, archiveFile);
    fs.renameSync(headFile, archiveHead);
    return result;
  });
}
