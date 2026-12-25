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

const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

function assertSafeTasksDir(tasksDir) {
  const dir = path.resolve(tasksDir);
  if (fs.existsSync(dir)) {
    const lstat = fs.lstatSync(dir);
    if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
      throw new UserError(`Каталог состояния ${dir} не может быть символической ссылкой или файлом.`, 'CORRUPT_ROUTE_LOG');
    }
    if (fs.realpathSync(dir) !== dir) {
      throw new UserError(`Каталог состояния ${dir} проходит через символическую ссылку.`, 'CORRUPT_ROUTE_LOG');
    }
  } else {
    let ancestor = path.dirname(dir);
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
    if (fs.existsSync(ancestor) && fs.realpathSync(ancestor) !== ancestor) {
      throw new UserError(`Каталог состояния ${dir} проходит через символическую ссылку.`, 'CORRUPT_ROUTE_LOG');
    }
  }
  return dir;
}

function assertRegularFile(file, label) {
  if (!fs.existsSync(file)) return false;
  const lstat = fs.lstatSync(file);
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new UserError(`${label} ${path.basename(file)} должен быть обычным файлом (символические ссылки запрещены).`, 'CORRUPT_ROUTE_LOG');
  }
  return true;
}

const MAX_ROUTE_LOG_BYTES = 64 * 1024 * 1024;

function readTextNoFollow(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
  try {
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) throw new UserError(`Файл ${path.basename(file)} должен быть обычным файлом.`, 'CORRUPT_ROUTE_LOG');
    if (fstat.size > MAX_ROUTE_LOG_BYTES) {
      throw new UserError(`Файл ${path.basename(file)} превышает ${MAX_ROUTE_LOG_BYTES} байт.`, 'CORRUPT_ROUTE_LOG');
    }
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function writeTextNoFollow(file, text) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | NOFOLLOW, 0o600);
  try {
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) throw new UserError(`Файл ${path.basename(file)} должен быть обычным файлом.`, 'CORRUPT_ROUTE_LOG');
    fs.writeSync(fd, text, null, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function withLogLock(tasksDir, fn) {
  const dir = assertSafeTasksDir(tasksDir);
  fs.mkdirSync(dir, { recursive: true });
  return withFileLock(path.join(dir, 'route-log.lock'), (lockedDir) => fn(lockedDir), 'route-log.lock');
}

function hashLogPayload(prevHash, payload) {
  return createHash('sha256').update(`${prevHash}\n${canonicalJson(payload)}`).digest('hex');
}

function verifyChainRecords(parsed) {
  let prevHash = 'GENESIS';
  for (let i = 0; i < parsed.length; i += 1) {
    const { prevHash: recordedPrev, hash: recordedHash, ...payload } = parsed[i];
    if (recordedPrev !== prevHash) return { ok: false, code: 'PREV_HASH_MISMATCH', line: i + 1 };
    if (recordedHash !== hashLogPayload(prevHash, payload)) return { ok: false, code: 'HASH_MISMATCH', line: i + 1 };
    prevHash = recordedHash;
  }
  return { ok: true, prevHash, count: parsed.length };
}

function readRouteLogTail(file, maxBytes = 64 * 1024) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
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

function archiveDirStats(dir, { dryRun = true, now = Date.now(), env = process.env } = {}) {
  const archiveDir = path.join(dir, 'archive');
  if (!fs.existsSync(archiveDir)) return { ok: true, dryRun, removed: [], kept: 0, archiveDir };
  const lstat = fs.lstatSync(archiveDir);
  if (lstat.isSymbolicLink() || !lstat.isDirectory() || fs.realpathSync(archiveDir) !== archiveDir) {
    throw new UserError('Каталог archive route-log не может быть символической ссылкой или файлом.', 'CORRUPT_ROUTE_LOG');
  }
  const maxAgeRaw = Number(env.MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS);
  const keepRaw = Number(env.MODESMITH_ROUTE_LOG_ARCHIVE_KEEP);
  const maxAgeDays = Number.isFinite(maxAgeRaw) && maxAgeRaw > 0 ? Math.floor(maxAgeRaw) : 180;
  const keep = Number.isFinite(keepRaw) && keepRaw > 0 ? Math.floor(keepRaw) : 50;
  const bases = new Map();
  for (const name of fs.readdirSync(archiveDir)) {
    const match = /^(route-log-.*?)(?:\.head\.json|\.jsonl)$/.exec(name);
    if (!match) continue;
    const file = path.join(archiveDir, name);
    let stat;
    try {
      const ls = fs.lstatSync(file);
      if (ls.isSymbolicLink() || !ls.isFile()) continue;
      stat = ls;
    } catch {
      continue;
    }
    const entry = bases.get(match[1]) ?? { base: match[1], files: [], mtimeMs: 0 };
    entry.files.push(name);
    entry.mtimeMs = Math.max(entry.mtimeMs, stat.mtimeMs);
    bases.set(match[1], entry);
  }
  const ordered = [...bases.values()].sort((a, b) => b.mtimeMs - a.mtimeMs || b.base.localeCompare(a.base));
  const removed = [];
  let kept = 0;
  const cutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
  for (let index = 0; index < ordered.length; index += 1) {
    const item = ordered[index];
    const expired = item.mtimeMs < cutoff;
    if (index < keep && !expired) {
      kept += 1;
      continue;
    }
    if (!dryRun) {
      for (const name of item.files) {
        const file = path.join(archiveDir, name);
        try {
          const ls = fs.lstatSync(file);
          if (!ls.isSymbolicLink() && ls.isFile()) fs.rmSync(file, { force: true });
        } catch {
          // ignore missing
        }
      }
    }
    removed.push(item.base);
  }
  return { ok: true, dryRun, removed, kept, maxAgeDays, keep, archiveDir };
}

export function pruneRouteLogArchives(tasksDir, { dryRun = false, now = Date.now(), env = process.env } = {}) {
  const dir = assertSafeTasksDir(tasksDir);
  return archiveDirStats(dir, { dryRun, now, env });
}

function archiveActiveRouteLog(dir, file, headFile) {
  const archiveDir = path.join(dir, 'archive');
  if (fs.existsSync(archiveDir)) {
    const lstat = fs.lstatSync(archiveDir);
    if (lstat.isSymbolicLink() || !lstat.isDirectory() || fs.realpathSync(archiveDir) !== archiveDir) {
      throw new UserError('Каталог archive route-log не может быть символической ссылкой или файлом.', 'CORRUPT_ROUTE_LOG');
    }
  }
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
    assertRegularFile(file, 'route-log');
    let headExists = assertRegularFile(headFile, 'route-log anchor');
    let head = null;
    if (headExists) {
      try {
        head = JSON.parse(readTextNoFollow(headFile));
        if (!isPlainRecord(head)) throw new Error('anchor is not an object');
      } catch (error) {
        throw new UserError(
          `Журнал route-log повреждён: anchor не читается (${error instanceof Error ? error.message : String(error)}).`,
          'CORRUPT_ROUTE_LOG',
        );
      }
    }
    if (fs.existsSync(file)) {
      const size = fs.statSync(file).size;
      const count = head?.version === 2 && Number.isInteger(head.count) ? head.count : null;
      if (size >= limits.maxBytes || (count !== null && count >= limits.maxEntries)) {
        archiveActiveRouteLog(dir, file, headFile);
        head = null;
        headExists = false;
      }
    }
    archiveDirStats(dir, { dryRun: false });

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
        lines = readTextNoFollow(file).split(/\r?\n/).filter((line) => line.trim());
      }
      let parsed;
      try {
        parsed = lines.map((line, index) => {
          const record = JSON.parse(line);
          if (!isPlainRecord(record)) {
            throw new UserError(`Журнал route-log повреждён: строка ${index + 1} не является объектом.`, 'CORRUPT_ROUTE_LOG');
          }
          return record;
        });
      } catch (error) {
        if (error instanceof UserError) throw error;
        throw new UserError(`Журнал route-log повреждён: ${error instanceof Error ? error.message : String(error)}.`, 'CORRUPT_ROUTE_LOG');
      }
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
        const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
        fs.writeFileSync(tmp, `${rebuilt.map((item) => JSON.stringify(item)).join('\n')}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        fs.renameSync(tmp, file);
        prevHash = chain;
        count = parsed.length;
      } else if (parsed.length > 0) {
        if (!headExists) {
          throw new UserError(
            'Журнал route-log повреждён: hash-цепочка есть, но anchor отсутствует; append остановлен.',
            'CORRUPT_ROUTE_LOG',
          );
        }
        const chain = verifyChainRecords(parsed);
        if (!chain.ok) {
          throw new UserError(
            `Журнал route-log повреждён: ${chain.code} в строке ${chain.line}; append остановлен.`,
            'CORRUPT_ROUTE_LOG',
          );
        }
        if (!head || head.count !== parsed.length || head.hash !== chain.prevHash) {
          throw new UserError(
            'Журнал route-log повреждён: anchor не соответствует файлу; append остановлен.',
            'CORRUPT_ROUTE_LOG',
          );
        }
        prevHash = chain.prevHash;
        count = parsed.length;
      } else {
        if (headExists) {
          throw new UserError(
            'Журнал route-log повреждён: anchor есть, а журнал пуст или отсутствует; append остановлен.',
            'CORRUPT_ROUTE_LOG',
          );
        }
        prevHash = 'GENESIS';
        count = 0;
      }
    }

    const payload = { at: now(), ...entry };
    const hash = hashLogPayload(prevHash, payload);
    const line = `${JSON.stringify({ ...payload, prevHash, hash })}\n`;
    writeTextNoFollow(file, line);
    const nextCount = count + 1;
    const size = fs.statSync(file).size;
    const headTmp = `${headFile}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    const headFd = fs.openSync(headTmp, 'wx', 0o600);
    try {
      fs.writeFileSync(headFd, `${JSON.stringify({ version: 2, count: nextCount, hash, size, updatedAt: now() }, null, 2)}\n`, 'utf8');
    } finally {
      fs.closeSync(headFd);
    }
    fs.renameSync(headTmp, headFile);
  });
}

function verifyRouteLogFiles(file, headFile) {
  assertRegularFile(file, 'route-log');
  assertRegularFile(headFile, 'route-log anchor');
  if (!fs.existsSync(file)) return { ok: false, count: 0, error: 'ROUTE_LOG_NOT_FOUND', file };
  const lines = readTextNoFollow(file).split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return { ok: false, count: 0, file, errors: [{ line: 0, code: 'EMPTY_ROUTE_LOG' }] };
  const parsed = [];
  for (let i = 0; i < lines.length; i += 1) {
    try {
      const record = JSON.parse(lines[i]);
      if (!isPlainRecord(record)) {
        return { ok: false, count: lines.length, file, errors: [{ line: i + 1, code: 'CORRUPT_JSON' }] };
      }
      parsed.push(record);
    } catch {
      return { ok: false, count: lines.length, file, errors: [{ line: i + 1, code: 'CORRUPT_JSON' }] };
    }
  }
  if (parsed.some((record) => typeof record.hash !== 'string' || typeof record.prevHash !== 'string')) {
    return { ok: false, count: lines.length, file, legacy: true, errors: [{ line: 1, code: 'LEGACY_ROUTE_LOG' }] };
  }
  const chain = verifyChainRecords(parsed);
  if (!chain.ok) {
    return { ok: false, count: lines.length, file, errors: [{ line: chain.line, code: chain.code }] };
  }
  const prevHash = chain.prevHash;
  if (!fs.existsSync(headFile)) {
    return { ok: false, count: lines.length, file, errors: [{ line: 0, code: 'ANCHOR_MISSING' }] };
  }
  let head;
  try {
    head = JSON.parse(readTextNoFollow(headFile));
    if (!isPlainRecord(head)) throw new Error('anchor is not an object');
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
  const records = readTextNoFollow(file)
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
    if (dryRun) {
      result.retention = archiveDirStats(dir, { dryRun: true });
      return result;
    }
    if (fs.existsSync(archiveDir)) {
      const lstat = fs.lstatSync(archiveDir);
      if (lstat.isSymbolicLink() || !lstat.isDirectory() || fs.realpathSync(archiveDir) !== archiveDir) {
        throw new UserError('Каталог archive route-log не может быть символической ссылкой или файлом.', 'CORRUPT_ROUTE_LOG');
      }
    }
    fs.mkdirSync(archiveDir, { recursive: true });
    fs.renameSync(file, archiveFile);
    fs.renameSync(headFile, archiveHead);
    result.retention = archiveDirStats(dir, { dryRun: false });
    return result;
  });
}
