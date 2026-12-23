import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { decideRoute, selectQualityPacks } from './router.mjs';
import { validateEvidence } from './evidence.mjs';
import { loadMethodCatalog, methodsForMode, compactMethods, searchMethods } from './methods.mjs';
import { searchLocalSkills, listBundledSkills } from './skills.mjs';
import { UserError, hasValue } from './util.mjs';

const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function defaultTasksDir(cwd) {
  return path.join(cwd, '.agent', 'modes', 'tasks');
}

function now() {
  return new Date().toISOString();
}

export function validateTaskId(taskId) {
  if (typeof taskId !== 'string' || !TASK_ID_RE.test(taskId)) {
    throw new UserError(
      `Недопустимый id задачи "${String(taskId)}". Используйте буквы, цифры, точку, дефис и подчёркивание (до 81 символа).`,
      'INVALID_TASK_ID',
    );
  }
  return taskId;
}

export function generateTaskId() {
  return `task-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

function taskFile(tasksDir, taskId) {
  return path.join(path.resolve(tasksDir), `${validateTaskId(taskId)}.json`);
}

function saveTaskFile(tasksDir, task) {
  const dir = path.resolve(tasksDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = taskFile(dir, task.id);
  const suffix = `${process.pid}.${randomBytes(3).toString('hex')}`;
  const tmp = `${file}.${suffix}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(task, null, 2)}\n`, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    // На Windows rename поверх существующего файла может быть запрещён:
    // убираем старый файл в резервную копию и восстанавливаем её при сбое,
    // чтобы не оставить частично записанный JSON.
    const backup = `${file}.${suffix}.bak`;
    let movedOld = false;
    try {
      if (fs.existsSync(file)) {
        fs.renameSync(file, backup);
        movedOld = true;
      }
      fs.renameSync(tmp, file);
      if (movedOld) fs.rmSync(backup, { force: true });
    } catch (retryError) {
      if (movedOld && !fs.existsSync(file)) {
        try {
          fs.renameSync(backup, file);
        } catch {
          // Исходный файл уже нельзя восстановить автоматически.
        }
      }
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // ignore
      }
      throw retryError;
    }
  }
}

export function loadTaskIfExists(tasksDir, taskId) {
  const file = taskFile(tasksDir, taskId);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new UserError(`Файл задачи ${taskId} повреждён: ${error.message}`, 'CORRUPT_TASK');
  }
}

export function loadTask(tasksDir, taskId) {
  const task = loadTaskIfExists(tasksDir, taskId);
  if (!task) throw new UserError(`Задача "${taskId}" не найдена в ${path.resolve(tasksDir)}`, 'TASK_NOT_FOUND');
  return task;
}

export function listTasks(tasksDir) {
  const dir = path.resolve(tasksDir);
  if (!fs.existsSync(dir)) return [];
  const tasks = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      tasks.push(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    } catch {
      // Повреждённый файл не должен ломать список; о нём сообщит loadTask.
    }
  }
  return tasks.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
}

function pushHistory(task, event, details = {}) {
  task.history.push({ at: now(), event, ...details });
}

function stageEvidenceKey(modeId, stageId) {
  return `${modeId}:${stageId}`;
}

function newRouteId() {
  return `route-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

export function saveTask(tasksDir, task) {
  task.updatedAt = now();
  saveTaskFile(tasksDir, task);
}

/**
 * Удаляет старые завершённые/заблокированные задачи; route-log остаётся аудитом.
 * По умолчанию dry-run безопасен и только показывает кандидатов.
 */
export function pruneTasks({ tasksDir, olderThanDays = 30, statuses = ['completed', 'blocked'], dryRun = true, nowMs = Date.now() }) {
  if (!Number.isFinite(olderThanDays) || olderThanDays < 0) {
    throw new UserError('prune требует --older-than-days >= 0', 'BAD_ARGS');
  }
  if (!Array.isArray(statuses) || statuses.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new UserError('statuses для prune должны быть массивом непустых строк', 'BAD_ARGS');
  }
  const allowedStatuses = new Set(statuses.map((item) => item.trim()));
  const dir = path.resolve(tasksDir);
  if (!fs.existsSync(dir)) {
    return { ok: true, dryRun: Boolean(dryRun), olderThanDays, cutoff: new Date(nowMs - olderThanDays * 86400000).toISOString(), statuses: [...allowedStatuses], removed: [], kept: 0, skipped: [] };
  }
  const cutoffMs = nowMs - olderThanDays * 86400000;
  const removed = [];
  const skipped = [];
  let kept = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const id = name.slice(0, -5);
    if (!TASK_ID_RE.test(id)) continue;
    let task;
    try {
      task = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      skipped.push({ id, reason: 'CORRUPT_TASK' });
      continue;
    }
    if (!task || typeof task !== 'object' || task.id !== id) {
      skipped.push({ id, reason: 'BAD_TASK' });
      continue;
    }
    if (!allowedStatuses.has(task.status)) {
      kept += 1;
      continue;
    }
    const stamp = task.status === 'completed' ? task.completedAt ?? task.updatedAt : task.updatedAt;
    const time = Date.parse(stamp ?? '');
    if (!Number.isFinite(time) || time > cutoffMs) {
      kept += 1;
      continue;
    }
    if (!dryRun) fs.rmSync(file, { force: true });
    removed.push({ id, status: task.status, at: new Date(time).toISOString() });
  }
  return {
    ok: true,
    dryRun: Boolean(dryRun),
    olderThanDays,
    cutoff: new Date(cutoffMs).toISOString(),
    statuses: [...allowedStatuses],
    removed,
    kept,
    skipped,
  };
}

function stageMethods(lib, modeId, stageId) {
  try {
    const mode = lib.modes?.[modeId];
    if (!mode) return [];
    const catalog = loadMethodCatalog(lib.root);
    return compactMethods(methodsForMode(catalog, mode, stageId));
  } catch {
    return [];
  }
}

function skillContextQuery(decision, proposal) {
  const values = [
    proposal?.action,
    proposal?.object,
    proposal?.capability,
    proposal?.skillQuery,
    decision?.mode,
    ...(Array.isArray(decision?.areas) ? decision.areas : []),
  ];
  return values.filter((item) => typeof item === 'string' && item.trim()).join(' ');
}

function shortText(value, max = 150) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function stageSkills(lib, modeId, { proposal = null, skillsDir = null, decision = null } = {}) {
  const result = [];
  const seen = new Set();
  try {
    const mode = lib.modes?.[modeId];
    const requiredRefs = [...new Set(Array.isArray(mode?.skillRefs) ? mode.skillRefs : [])];
    const optionalRefs = [...new Set(Array.isArray(mode?.optionalSkillRefs) ? mode.optionalSkillRefs : [])]
      .filter((id) => !requiredRefs.includes(id));
    if (requiredRefs.length > 0 || optionalRefs.length > 0) {
      const records = new Map(
        listBundledSkills({ builtinSkillsDir: path.join(path.resolve(lib.root ?? '.'), 'catalog', 'skills') })
          .map((item) => [item.id, item]),
      );
      for (const [refs, optional] of [[requiredRefs, false], [optionalRefs, true]]) {
        for (const id of refs) {
          const item = records.get(id);
          if (!item) continue;
          seen.add(item.id);
          result.push({
            id: item.id,
            name: item.name ?? item.id,
            description: shortText(item.description ?? ''),
            bundled: true,
            path: `catalog/skills/${item.id}/SKILL.md`,
            ...(optional ? { optional: true } : {}),
          });
        }
      }
    }
  } catch {
    // Keep the route usable even if the bundled catalog is unreadable.
  }
  if (skillsDir && proposal) {
    try {
      const query = skillContextQuery(decision ?? { mode: modeId }, proposal);
      const contextSkills = searchLocalSkills({ skillsDir, query })
        .filter((item) => !item.bundled && (item.score ?? 1) >= 0.5)
        .slice(0, 3);
      for (const item of contextSkills) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push({
          id: item.id,
          name: item.name ?? item.id,
          description: shortText(item.description ?? ''),
          path: item.path,
          score: item.score,
          ...(item.source ? { source: item.source } : {}),
          contextMatch: true,
        });
      }
    } catch {
      // User skill store may be absent or unreadable; route still works with bundled skills.
    }
  }
  return result;
}

function withMethodRefs(lib, decision, { proposal = null, skillsDir = null } = {}) {
  if (!['ready', 'ready_with_assumption'].includes(decision.status) || !decision.mode || !decision.stage) return decision;
  return {
    ...decision,
    methods: stageMethods(lib, decision.mode, decision.stage),
    skills: stageSkills(lib, decision.mode, { proposal, skillsDir, decision }),
  };
}

function withSkillGap(lib, decision, { proposal, skillsDir = null }) {
  const explicit = typeof proposal?.capability === 'string' && proposal.capability.trim()
    ? proposal.capability.trim()
    : typeof proposal?.skillQuery === 'string' && proposal.skillQuery.trim()
      ? proposal.skillQuery.trim()
      : null;
  const noRoute = decision.status === 'needs_clarification' && decision.reason === 'no_supported_route';
  if (!explicit && !noRoute) return decision;
  const query = explicit ?? [proposal?.action, proposal?.object].filter(Boolean).join(' ').trim();
  let skill = null;
  if (skillsDir) {
    try {
      skill = searchLocalSkills({ skillsDir, query }).find((item) => (item.score ?? 1) >= 0.6) ?? null;
    } catch {
      skill = null;
    }
  }
  if (skill) return { ...decision, skillGap: null, skillMatch: skill };
  let methodSuggestions = [];
  try {
    const catalog = loadMethodCatalog(lib.root);
    methodSuggestions = compactMethods(searchMethods(catalog, { query }).slice(0, 3));
  } catch {
    methodSuggestions = [];
  }
  return {
    ...decision,
    methodSuggestions,
    skillGap: {
      capability: query,
      status: 'missing',
      reason: noRoute ? 'no_supported_route' : 'no_local_skill',
      message: `Для "${query}" нет локального метода/скилла. Найди кандидатов на GitHub и установи через Skill Hub с проверкой.`,
      protocol: [
        'Сформулируй недостающую способность и критерии результата.',
        'Сначала примени релевантные methodSuggestions из библиотеки методов (17 доменов).',
        'Если метода недостаточно — найди 2-3 кандидата на GitHub: repo owner/name, каталог path со SKILL.md, pinned commit SHA или тег ref.',
        'Передай кандидата в ModeSmith через ensure_skill/acquire_skill с source {provider:"github", repo, path, ref} и target.',
        'Активируется только статус verified; отклонённые кандидаты и причины зафиксируй.',
        'После установки пересчитай маршрут.',
      ],
    },
  };
}

/**
 * Read-only планирование: возвращает маршрут и требования, ничего не записывая
 * на диск и не выдавая routeId для побочных действий.
 */
export function planTask({ lib, projectId, proposal, skillsDir = null }) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    throw new UserError('Карточка маршрута должна быть JSON-объектом', 'INVALID_PROPOSAL');
  }
  if (proposal.continuation === true) {
    throw new UserError('plan не поддерживает continuation: планируйте новую задачу или получите состояние через task show', 'BAD_ARGS');
  }
  if (!projectId) throw new UserError('Не указан проект для планирования', 'NO_PROJECT');
  const project = Object.hasOwn(lib.projects ?? {}, projectId) ? lib.projects[projectId] : undefined;
  if (!project) {
    throw new UserError(
      `Неизвестный проект "${projectId}". Доступно: ${Object.keys(lib.projects ?? {}).join(', ') || '(реестр пуст)'}`,
      'PROJECT_NOT_FOUND',
    );
  }
  const decision = withSkillGap(
    lib,
    withMethodRefs(lib, decideRoute({ lib, project, proposal }), { proposal, skillsDir }),
    { proposal, skillsDir },
  );
  return {
    ...decision,
    phase: 'plan',
    planOnly: true,
    writesAllowed: false,
    routeId: null,
  };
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

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withFileLock(lockFile, fn, label = 'lock') {
  const dir = path.dirname(lockFile);
  fs.mkdirSync(dir, { recursive: true });
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let fd = null;
  // Ждём дольше stale-timeout (16с), чтобы упавший процесс успел считаться stale.
  for (let attempt = 0; attempt < 800; attempt += 1) {
    try {
      fd = fs.openSync(lockFile, 'wx');
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      let expectedRaw = null;
      let stale = false;
      try {
        expectedRaw = fs.readFileSync(lockFile, 'utf8');
        const raw = JSON.parse(expectedRaw);
        stale = Number.isFinite(raw?.at) && Date.now() - raw.at > 15000;
      } catch {
        expectedRaw = expectedRaw ?? '';
        try {
          stale = Date.now() - fs.statSync(lockFile).mtimeMs > 15000;
        } catch {
          stale = false;
        }
      }
      if (stale) {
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
  if (fd === null) throw new UserError(`Не удалось захватить ${label} (${path.basename(lockFile)}) за 20с; операция не выполнена.`, 'AUDIT_LOCK_TIMEOUT');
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

function withLogLock(tasksDir, fn) {
  const dir = path.resolve(tasksDir);
  fs.mkdirSync(dir, { recursive: true });
  return withFileLock(path.join(dir, 'route-log.lock'), (lockedDir) => fn(lockedDir), 'route-log.lock');
}

/**
 * Сериализует read-modify-write одной задачи между процессами/вызовами.
 * Блокировка отдельная от route-log: порядок захвата всегда task -> route-log.
 */
export function withTaskLock(tasksDir, taskId, fn) {
  const dir = path.resolve(tasksDir);
  fs.mkdirSync(dir, { recursive: true });
  const id = validateTaskId(taskId);
  return withFileLock(path.join(dir, `${id}.lock`), () => fn(dir), `task lock ${id}`);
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

function appendRouteLog(tasksDir, entry) {
  withLogLock(tasksDir, (dir) => {
    const file = routeLogFile(dir);
    const headFile = routeLogHeadFile(dir);
    const head = fs.existsSync(headFile) ? JSON.parse(fs.readFileSync(headFile, 'utf8')) : null;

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

function buildResumeDecision(lib, task) {
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : null;
  const mode = Object.hasOwn(lib.modes ?? {}, task.mode) ? lib.modes[task.mode] : null;
  if (!project) throw new UserError(`Задача ссылается на неизвестный проект "${task.project}"`, 'CORRUPT_TASK');
  if (!mode) throw new UserError(`Задача ссылается на неизвестный режим "${task.mode}"`, 'CORRUPT_TASK');
  const stageIndex = mode.stages.findIndex((stage) => stage.id === task.stage);
  if (stageIndex < 0) throw new UserError(`Задача ссылается на неизвестный этап "${task.stage}"`, 'CORRUPT_TASK');
  const stage = mode.stages[stageIndex];

  return {
    status: 'ready',
    resumed: true,
    phase: 'build',
    project: project.id,
    action: task.route.action,
    object: task.route.object,
    mode: mode.id,
    routeId: task.routeId ?? null,
    modeTitle: mode.title,
    modeSummary: mode.summary,
    risk: mode.risk,
    stage: stage.id,
    stageTitle: stage.title,
    stageGoal: stage.goal,
    requiredEvidence: stage.requiredEvidence ?? [],
    stages: mode.stages.map((item) => ({ id: item.id, title: item.title })),
    stageIndex,
    progress: { current: stageIndex + 1, total: mode.stages.length },
    areas: task.route.areas ?? [],
    qualityPacks: task.route.qualityPacks ?? [],
    permissions: task.route.permissions ?? mode.permissions,
    approvals: task.route.approvals ?? mode.approvals ?? [],
    approvalPolicy: project.approvalPolicy ?? null,
    inputs: task.inputs ?? {},
    assumptions: task.assumptions ?? [],
    warnings: [],
    docs: task.route.docs ?? [mode._docPath, project._profilePath],
    runnerUpModes: [],
    methods: stageMethods(lib, mode.id, stage.id),
    skills: stageSkills(lib, mode.id),
  };
}

function modeRouteSnapshot(lib, project, mode, areaIds, { action, object, confidence, inputs, assumptions }) {
  let areaObjects = areaIds
    .map((id) => project.areas.find((area) => area.id === id))
    .filter(Boolean);
  if (mode.areaPolicy === 'project') areaObjects = [];
  const { packIds, warnings } = selectQualityPacks(lib, project, mode, areaObjects);
  const docs = [
    mode._docPath,
    ...packIds.map((id) => lib.packs[id]?._docPath).filter(Boolean),
    project._profilePath,
  ];
  return {
    route: {
      action,
      object,
      confidence,
      modeTitle: mode.title,
      stageTitle: mode.stages[0].title,
      risk: mode.risk,
      areas: areaObjects.map((area) => area.id),
      qualityPacks: packIds,
      permissions: mode.permissions,
      approvals: mode.approvals ?? [],
      docs: [...new Set(docs)],
    },
    assumptions,
    warnings,
  };
}

function makeBlockedDecision({ project, reason, blockers, pendingQuestion, candidateMode }) {
  return {
    status: 'blocked',
    project,
    reason,
    blockers,
    ...(pendingQuestion ? { pendingQuestion } : {}),
    ...(candidateMode ? { candidateMode } : {}),
  };
}

/**
 * Основная точка входа: обновляет/создаёт задачу по карточке маршрута.
 * Сохранение происходит, если передан taskId или save=true.
 */
function handleRouteUnlocked({
  lib,
  projectId,
  proposal,
  taskId = null,
  tasksDir,
  save = false,
  skillsDir = null,
}) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    throw new UserError('Карточка маршрута должна быть JSON-объектом', 'INVALID_PROPOSAL');
  }
  if (!tasksDir) throw new UserError('Не указан каталог состояния задач', 'NO_TASKS_DIR');

  let existing = null;
  if (taskId !== null) {
    validateTaskId(taskId);
    existing = loadTaskIfExists(tasksDir, taskId);
  }

  // --- Продолжение существующей задачи. ---
  if (proposal.continuation === true) {
    if (!taskId) throw new UserError('continuation=true требует --task <id>', 'TASK_REQUIRED');
    if (!existing) throw new UserError(`Задача "${taskId}" не найдена`, 'TASK_NOT_FOUND');
    if (projectId && existing.project !== projectId) {
      throw new UserError(`Задача "${taskId}" относится к проекту ${existing.project}, а не ${projectId}`, 'PROJECT_MISMATCH');
    }
    if (existing.status === 'completed') {
      const decision = makeBlockedDecision({
        project: existing.project,
        reason: 'task_completed',
        blockers: ['Задача уже завершена. Для новой работы создайте новую задачу.'],
      });
      return { decision: { ...decision, taskId }, task: existing, saved: false };
    }
    if (existing.status === 'blocked') {
      const decision = makeBlockedDecision({
        project: existing.project,
        reason: existing.reason ?? 'task_blocked',
        blockers: existing.blockers ?? ['Задача заблокирована. Нужно новое явное указание.'],
        ...(existing.lastClarification ? { pendingQuestion: existing.lastClarification } : {}),
      });
      return { decision: { ...decision, taskId }, task: existing, saved: false };
    }
    if (existing.status === 'needs_clarification') {
      const decision = {
        status: 'needs_clarification',
        project: existing.project,
        reason: existing.pendingClarification?.reason ?? 'clarification_pending',
        clarification: existing.pendingClarification,
        taskId,
      };
      return { decision, task: existing, saved: false };
    }

    if (!existing.routeId) existing.routeId = newRouteId();
    const decision = buildResumeDecision(lib, existing);
    existing.updatedAt = now();
    pushHistory(existing, 'resumed', { mode: existing.mode, stage: existing.stage });
    saveTaskFile(tasksDir, existing);
    appendRouteLog(tasksDir, {
      event: 'resumed',
      taskId: existing.id,
      project: existing.project,
      status: 'ready',
      mode: existing.mode,
      stage: existing.stage,
    });
    return { decision: { ...decision, taskId, routeId: existing.routeId }, task: existing, saved: true };
  }

  // --- Новый маршрут или пересчёт после уточнения. ---
  if (!projectId) throw new UserError('Не указан проект (--project или --proposal с полем project)', 'NO_PROJECT');
  const project = Object.hasOwn(lib.projects ?? {}, projectId) ? lib.projects[projectId] : undefined;
  if (!project) {
    throw new UserError(
      `Неизвестный проект "${projectId}". Доступно: ${Object.keys(lib.projects).join(', ') || '(реестр пуст)'}`,
      'PROJECT_NOT_FOUND',
    );
  }
  if (existing) {
    if (existing.project !== projectId) {
      throw new UserError(`Задача "${taskId}" относится к проекту ${existing.project}, а не ${projectId}`, 'PROJECT_MISMATCH');
    }
    if (existing.status === 'completed') {
      throw new UserError('Задача уже завершена. Для новой работы создайте новую задачу.', 'TASK_COMPLETED');
    }
  }

  const previousPending = existing?.pendingClarification ?? null;
  let decision = decideRoute({
    lib,
    project,
    proposal,
    priorInputs: existing?.inputs ?? {},
  });
  decision = withSkillGap(lib, withMethodRefs(lib, decision, { proposal, skillsDir }), { proposal, skillsDir });

  const persist = Boolean(taskId || save);
  let task = existing;
  if (persist && !task) {
    task = {
      version: 1,
      id: taskId ?? generateTaskId(),
      project: projectId,
      status: 'active',
      phase: 'build',
      routeId: null,
      createdAt: now(),
      updatedAt: now(),
      mode: null,
      stage: null,
      inputs: {},
      assumptions: [],
      decisions: [],
      approvals: [],
      evidence: {},
      clarificationRounds: 0,
      pendingClarification: null,
      lastClarification: null,
      route: null,
      requiredSkills: [],
      loadedSkills: [],
      history: [],
    };
  }

  if (decision.status === 'needs_clarification') {
    const rounds = task?.clarificationRounds ?? 0;
    const maxRounds = lib.policy.maxClarificationRounds;
    if (rounds >= maxRounds) {
      decision = makeBlockedDecision({
        project: projectId,
        reason: 'clarification_limit_reached',
        blockers: [
          `Достигнут лимит уточняющих раундов (${maxRounds}). Нужно явно указать цель или режим.`,
        ],
        pendingQuestion: decision.clarification,
        candidateMode: decision.candidateMode,
      });
    }
  }

  if (persist) {
    task.updatedAt = now();
    if (decision.status === 'needs_clarification') {
      task.status = 'needs_clarification';
      task.pendingClarification = decision.clarification;
      task.routeId = null;
      task.requiredSkills = [];
      task.loadedSkills = [];
      task.clarificationRounds = (task.clarificationRounds ?? 0) + 1;
      task.inputs = decision.inputs ?? task.inputs;
      pushHistory(task, 'clarification_requested', {
        kind: decision.clarification.kind,
        slot: decision.clarification.slot,
        reason: decision.clarification.reason,
        round: task.clarificationRounds,
      });
    } else if (decision.status === 'blocked') {
      task.status = 'blocked';
      task.routeId = null;
      task.requiredSkills = [];
      task.loadedSkills = [];
      task.reason = decision.reason;
      task.blockers = decision.blockers;
      task.pendingClarification = null;
      task.lastClarification = decision.pendingQuestion ?? task.pendingClarification;
      if (decision.candidateMode) task.mode = task.mode ?? decision.candidateMode;
      pushHistory(task, 'blocked', { reason: decision.reason, blockers: decision.blockers });
    } else {
      // ready / ready_with_assumption
      task.status = 'active';
      task.mode = decision.mode;
      task.stage = decision.stage;
      task.inputs = decision.inputs;
      task.assumptions = decision.assumptions;
      task.clarificationRounds = 0;
      task.pendingClarification = null;
      task.lastClarification = null;
      task.blockers = undefined;
      task.reason = undefined;
      task.completedAt = null;
      task.routeId = newRouteId();
      task.requiredSkills = Array.isArray(decision.skills)
        ? [...new Set(decision.skills.filter((item) => item && !item.optional).map((item) => item?.id).filter((id) => typeof id === "string" && id.trim()))]
        : [];
      task.loadedSkills = [];
      task.route = {
        action: decision.action,
        object: decision.object,
        confidence: proposal.confidence,
        modeTitle: decision.modeTitle,
        stageTitle: decision.stageTitle,
        risk: decision.risk,
        areas: decision.areas,
        qualityPacks: decision.qualityPacks,
        permissions: decision.permissions,
        approvals: decision.approvals,
        docs: decision.docs,
      };
      if (previousPending) {
        task.decisions.push({
          at: now(),
          type: 'clarification_resolved',
          text:
            typeof proposal.clarificationAnswer === 'string' && proposal.clarificationAnswer.trim()
              ? proposal.clarificationAnswer.trim()
              : `Уточнение: ${previousPending.prompt}`,
        });
        decision = { ...decision, clarificationResolved: true };
      }
      pushHistory(task, previousPending ? 'clarification_resolved' : existing ? 'rerouted' : 'routed', {
        mode: decision.mode,
        stage: decision.stage,
        result: decision.status,
      });
    }
    saveTaskFile(tasksDir, task);
    appendRouteLog(tasksDir, {
      taskId: task.id,
      project: projectId,
      status: decision.status,
      mode: decision.mode ?? decision.candidateMode ?? null,
      reason: decision.reason ?? null,
      clarificationKind: decision.clarification?.kind ?? null,
      confidence: typeof proposal.confidence === 'number' ? proposal.confidence : null,
    });
    decision = { ...decision, taskId: task.id, routeId: task.routeId ?? null };
  }

  return { decision, task, saved: persist };
}

export function handleRoute(args) {
  if (!args || typeof args !== 'object') throw new UserError('handleRoute требует объект аргументов', 'BAD_ARGS');
  if (args.taskId === null || args.taskId === undefined) return handleRouteUnlocked(args);
  validateTaskId(args.taskId);
  return withTaskLock(args.tasksDir, args.taskId, () => handleRouteUnlocked(args));
}

/**
 * Fail-closed проверка: все скиллы, выбранные маршрутом (decision.skills),
 * должны быть загружены через get_skill({ id, routeId }).
 */
export function assertTaskSkillsLoaded(task) {
  const required = Array.isArray(task?.requiredSkills) ? task.requiredSkills : [];
  if (required.length === 0) return;
  const loaded = new Set(Array.isArray(task?.loadedSkills) ? task.loadedSkills : []);
  const missing = required.filter((id) => !loaded.has(id));
  if (missing.length === 0) return;
  throw new UserError(
    `Скиллы маршрута не загружены: ${missing.join(', ')}. До изменений вызовите get_skill({ id, routeId: "${task.routeId}" }) для каждого скилла (нативный modesmith/<id> можно читать дополнительно), затем повторите действие.`,
    'SKILL_NOT_LOADED',
  );
}

/**
 * Фиксирует загрузку скилла в задаче. Без routeId/taskId запись не ведётся
 * (get_skill остаётся read-only для планирования/осмотра).
 */
export function recordLoadedSkill({ tasksDir, routeId = null, taskId = null, skillId, projectId = null }) {
  const id = typeof skillId === 'string' ? skillId.trim() : '';
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) {
    throw new UserError(`Некорректный id скилла "${String(skillId ?? '')}"`, 'BAD_ARGS');
  }
  const expectedProject = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null;
  const assertProject = (task) => {
    if (expectedProject && task.project !== expectedProject) {
      throw new UserError(
        `Задача "${task.id}" относится к проекту "${task.project}", а контекст — к "${expectedProject}".`,
        'PROJECT_MISMATCH',
      );
    }
  };
  let found = null;
  if (typeof routeId === 'string' && routeId.trim()) {
    const wanted = routeId.trim();
    found = listTasks(tasksDir).find((item) => item.routeId === wanted) ?? null;
    if (!found) {
      throw new UserError(`routeId "${wanted}" не найден или устарел. Получите новый маршрут через route_task.`, 'ROUTE_INVALID');
    }
    if (taskId && found.id !== taskId) {
      throw new UserError(`routeId относится к задаче ${found.id}, а не ${taskId}`, 'ROUTE_TASK_MISMATCH');
    }
  } else if (typeof taskId === 'string' && taskId.trim()) {
    validateTaskId(taskId.trim());
    found = loadTask(tasksDir, taskId.trim());
  } else {
    return null;
  }
  return withTaskLock(tasksDir, found.id, () => {
    const task = loadTask(tasksDir, found.id);
    assertProject(task);
    if (task.status !== 'active') {
      throw new UserError(
        `Задача ${task.id} не активна (статус: ${task.status}); загрузка скиллов не записывается.`,
        'TASK_NOT_ACTIVE',
      );
    }
    if (typeof routeId === 'string' && routeId.trim() && task.routeId !== routeId.trim()) {
      throw new UserError(
        `routeId "${routeId.trim()}" не совпадает с активным routeId задачи ${task.id}. Получите новый маршрут.`,
        'ROUTE_INVALID',
      );
    }
    task.loadedSkills = Array.isArray(task.loadedSkills) ? task.loadedSkills : [];
    const recorded = !task.loadedSkills.includes(id);
    if (recorded) {
      task.loadedSkills.push(id);
      task.history ??= [];
      task.history.push({ at: now(), event: 'skill_loaded', id, routeId: task.routeId ?? null });
      saveTask(tasksDir, task);
    }
    const required = Array.isArray(task.requiredSkills) ? task.requiredSkills : [];
    return {
      taskId: task.id,
      routeId: task.routeId ?? null,
      skillId: id,
      recorded,
      requiredSkills: required,
      loadedSkills: task.loadedSkills,
      missingSkills: required.filter((item) => !task.loadedSkills.includes(item)),
    };
  });
}

/**
 * Сдаёт текущий этап: проверяет обязательные evidence, записывает их и переводит
 * задачу на следующий этап или завершает её.
 */
export function assertNoSecretValues(value, forbiddenValues = [], { code = 'SECRET_IN_EVIDENCE', label = 'evidence или note' } = {}) {
  const configured = Number(process.env.MODESMITH_SECRET_SCAN_MIN);
  const minLength = Number.isFinite(configured) && configured >= 1 ? Math.floor(configured) : 4;
  const needles = [...new Set((forbiddenValues ?? []).filter((item) => typeof item === 'string' && item.length >= minLength))];
  if (needles.length === 0) return;
  const visit = (node) => {
    if (typeof node === 'string') {
      if (needles.some((needle) => node.includes(needle))) {
        throw new UserError(
          `В ${label} найдено значение секрета из vault. Уберите секрет и используйте ссылку на имя/переменную.`,
          code,
        );
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node && typeof node === 'object') {
      for (const item of Object.values(node)) visit(item);
    }
  };
  visit(value);
}

function advanceTaskUnlocked({ lib, tasksDir, taskId, evidence = {}, note, root = process.cwd(), forbiddenValues = [] }) {
  const task = loadTask(tasksDir, taskId);
  if (task.status !== 'active') {
    throw new UserError(
      `Сдавать этап можно только у активной задачи (сейчас статус: ${task.status}).`,
      'TASK_NOT_ACTIVE',
    );
  }
  const mode = Object.hasOwn(lib.modes ?? {}, task.mode) ? lib.modes[task.mode] : null;
  if (!mode) throw new UserError(`Неизвестный режим "${task.mode}"`, 'CORRUPT_TASK');
  const index = mode.stages.findIndex((stage) => stage.id === task.stage);
  if (index < 0) throw new UserError(`Неизвестный этап "${task.stage}"`, 'CORRUPT_TASK');
  if (note !== undefined && typeof note !== 'string') {
    throw new UserError('note должен быть строкой', 'INVALID_EVIDENCE');
  }

  const stage = mode.stages[index];
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : null;
  const guardEvidence = (project?.guards ?? [])
    .filter(
      (guard) =>
        guard.requiredEvidence &&
        guard.stage === stage.id &&
        (guard.modes.includes(mode.id) || guard.modes.includes('*')),
    )
    .flatMap((guard) => guard.requiredEvidence);
  const required = [...new Set([...(stage.requiredEvidence ?? []), ...guardEvidence])];

  // Для test/verify/check/build evidence берётся только из фактического
  // gateway_exec текущего routeId и подходящего commandId после входа в этап.
  const GATEWAY_RESULT_KEYS = {
    test_result: ['test'],
    check: ['check', 'validate'],
    verify_result: ['verify', 'test', 'check'],
    command_result: ['command'],
    build_result: ['build'],
  };
  const mergedEvidence = { ...evidence };
  const historyEvents = task.history ?? [];
  for (const key of required) {
    const allowedCommands = GATEWAY_RESULT_KEYS[key];
    if (!allowedCommands) continue;
    if (Object.prototype.hasOwnProperty.call(evidence, key)) {
      throw new UserError(
        `evidence "${key}" на этапе ${stage.id} принимается только машинное из gateway_exec; клиентское значение (текст или объект) запрещено.`,
        'GATEWAY_EVIDENCE_REQUIRED',
      );
    }
    const stageStartedAt = [...historyEvents].reverse().find(
      (item) => (item.event === 'stage_advanced' && item.to === stage.id)
        || (item.event === 'routed' && item.stage === stage.id),
    )?.at ?? null;
    const gatewayExec = [...historyEvents].reverse().find(
      (item) => item.event === 'gateway_exec'
        && item.routeId === task.routeId
        && item.exitCode === 0
        && item.timedOut !== true
        && allowedCommands.includes(item.commandId)
        && (!stageStartedAt || (typeof item.at === 'string' && item.at >= stageStartedAt)),
    );
    if (!gatewayExec) {
      throw new UserError(
        `Для этапа ${stage.id} нужно машинное evidence "${key}": выполните успешный exec_command с commandId=${allowedCommands.join('|')} через шлюз (routeId ${task.routeId}) уже на этом этапе.`,
        'GATEWAY_EVIDENCE_REQUIRED',
      );
    }
    mergedEvidence[key] = {
      type: 'command',
      command: `gateway_exec:${gatewayExec.commandId}`,
      exitCode: 0,
      output: gatewayExec.outputPreview || `exitCode=0 sha256=${gatewayExec.sha256 ?? 'unknown'}`,
    };
  }

  assertNoSecretValues({ evidence: mergedEvidence, note }, forbiddenValues);
  const normalized = validateEvidence(mergedEvidence, required, {
    root,
    evidencePolicy: lib.policy?.evidence ?? {},
  });

  task.evidence ??= {};
  task.evidence[stageEvidenceKey(mode.id, stage.id)] = {
    recordedAt: now(),
    values: normalized,
    ...(note ? { note } : {}),
  };

  const next = mode.stages[index + 1] ?? null;
  let completed = false;
  if (next) {
    task.stage = next.id;
    task.route.stageTitle = next.title;
    pushHistory(task, 'stage_advanced', { mode: mode.id, from: stage.id, to: next.id });
  } else {
    task.status = 'completed';
    task.completedAt = now();
    completed = true;
    pushHistory(task, 'completed', { mode: mode.id, stage: stage.id });
  }
  task.updatedAt = now();
  saveTaskFile(tasksDir, task);
  return {
    task,
    stage,
    completed,
    nextStage: next,
    methods: next ? stageMethods(lib, mode.id, next.id) : [],
    skills: stageSkills(lib, mode.id),
  };
}

export function advanceTask(args) {
  if (!args || typeof args !== 'object') throw new UserError('advanceTask требует объект аргументов', 'BAD_ARGS');
  validateTaskId(args.taskId);
  return withTaskLock(args.tasksDir, args.taskId, () => advanceTaskUnlocked(args));
}

/**
 * Переход между режимами с проверкой таблицы transitions и требования подтверждения.
 */
function transitionTaskUnlocked({ lib, tasksDir, taskId, toMode, reason, approved = false, area = null, inputs = {}, grant = null }) {
  const task = loadTask(tasksDir, taskId);
  if (task.status !== 'active') {
    throw new UserError(
      `Переход возможен только у активной задачи (сейчас статус: ${task.status}).`,
      'TASK_NOT_ACTIVE',
    );
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new UserError('Для перехода нужно указать причину (--reason).', 'REASON_REQUIRED');
  }
  const fromMode = task.mode;
  const transitionsFrom = Object.hasOwn(lib.transitions ?? {}, fromMode) ? lib.transitions[fromMode] : null;
  const rule = Object.hasOwn(transitionsFrom ?? {}, toMode) ? transitionsFrom[toMode] : null;
  if (!rule) {
    const allowed = Object.keys(transitionsFrom ?? {}).filter((key) => !key.startsWith('_'));
    throw new UserError(
      `Переход ${fromMode} -> ${toMode} не разрешён. Доступные переходы: ${allowed.join(', ') || '(нет)'}`,
      'INVALID_TRANSITION',
    );
  }
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : null;
  if (!project) throw new UserError(`Задача ссылается на неизвестный проект "${task.project}"`, 'CORRUPT_TASK');
  const newMode = Object.hasOwn(lib.modes ?? {}, toMode) ? lib.modes[toMode] : null;
  if (!newMode) throw new UserError(`Неизвестный целевой режим "${toMode}"`, 'CORRUPT_TASK');

  let approvalGrant = null;
  if (rule.requiresApproval) {
    if (!approved) {
      throw new UserError(
        `Переход ${fromMode} -> ${toMode} требует явного подтверждения пользователя.${rule.reason ? ` ${rule.reason}` : ''} Сначала запишите разрешение: approve --task ${taskId} --action transition --scope ${toMode}, затем повторите с --approved --grant <id>.`,
        'APPROVAL_REQUIRED',
      );
    }
    if (typeof grant !== 'string' || !grant.trim()) {
      throw new UserError(
        `Для перехода ${fromMode} -> ${toMode} нужен идентификатор разрешения: --grant <id> (запись создаётся командой approve --task ${taskId} --action transition --scope ${toMode}).`,
        'APPROVAL_GRANT_REQUIRED',
      );
    }
    approvalGrant = (task.approvals ?? []).find((item) => item.id === grant.trim());
    if (!approvalGrant) {
      throw new UserError(`Разрешение "${grant}" не найдено в задаче ${taskId}.`, 'APPROVAL_GRANT_NOT_FOUND');
    }
    if (approvalGrant.action !== 'transition') {
      throw new UserError(
        `Разрешение ${approvalGrant.id} выдано на действие "${approvalGrant.action}", а не на transition.`,
        'APPROVAL_GRANT_SCOPE_MISMATCH',
      );
    }
    const validScopes = new Set([toMode, '*', `${fromMode}->${toMode}`]);
    if (!validScopes.has(approvalGrant.scope)) {
      throw new UserError(
        `Разрешение ${approvalGrant.id} выдано на область "${approvalGrant.scope}", а переход требует одну из: ${[...validScopes].join(', ')}.`,
        'APPROVAL_GRANT_SCOPE_MISMATCH',
      );
    }
    if (approvalGrant.consumedAt) {
      throw new UserError(
        `Разрешение ${approvalGrant.id} уже использовано ${approvalGrant.consumedAt}. Получите новое подтверждение пользователя.`,
        'APPROVAL_GRANT_USED',
      );
    }
  }

  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
    throw new UserError('inputs для перехода должно быть объектом вида {"ключ": "значение"}', 'INVALID_INPUTS');
  }
  const mergedInputs = { ...(task.inputs ?? {}), ...inputs };
  const missingInputs = (newMode.requires ?? []).filter((key) => !hasValue(mergedInputs[key]));
  if (missingInputs.length > 0) {
    const details = missingInputs
      .map((key) => {
        const template = lib.elicitation?.inputs?.[key];
        return template ? `${key} (${template.prompt})` : key;
      })
      .join('; ');
    throw new UserError(
      `Нельзя перейти в режим "${toMode}": не хватает обязательных входов: ${details}. Передайте их через --input key=value.`,
      'MISSING_REQUIRED_INPUT',
    );
  }

  let areaIds = [...(task.route?.areas ?? [])];
  if (area) {
    if (!project.areas.some((item) => item.id === area)) {
      throw new UserError(
        `Неизвестная область "${area}" в проекте ${project.id}. Доступно: ${project.areas.map((item) => item.id).join(', ')}`,
        'UNKNOWN_AREA',
      );
    }
    areaIds = [area];
  }
  if (newMode.areaPolicy === 'required' && areaIds.length === 0 && project.areas.length > 1) {
    throw new UserError(
      `Для перехода в режим "${toMode}" нужно указать область (--area). Доступно: ${project.areas.map((item) => item.id).join(', ')}`,
      'AREA_REQUIRED',
    );
  }

  const snapshot = modeRouteSnapshot(lib, project, newMode, areaIds, {
    action: task.route.action,
    object: task.route.object,
    confidence: task.route.confidence,
    inputs: mergedInputs,
    assumptions: [],
  });

  task.decisions.push({
    at: now(),
    type: 'transition',
    from: fromMode,
    to: toMode,
    approved: Boolean(rule.requiresApproval && approved),
    ...(approvalGrant ? { grantId: approvalGrant.id } : {}),
    text: reason.trim(),
  });
  if (approvalGrant) {
    approvalGrant.consumedAt = now();
    approvalGrant.consumedBy = `transition:${fromMode}->${toMode}`;
  }
  pushHistory(task, 'transitioned', {
    from: fromMode,
    to: toMode,
    reason: reason.trim(),
    ...(approvalGrant ? { grantId: approvalGrant.id } : {}),
  });
  task.mode = toMode;
  task.stage = newMode.stages[0].id;
  task.status = 'active';
  task.routeId = newRouteId();
  task.requiredSkills = [...new Set(stageSkills(lib, toMode).filter((item) => !item.optional).map((item) => item?.id).filter((id) => typeof id === "string" && id.trim()))];
  task.loadedSkills = [];
  task.inputs = mergedInputs;
  task.assumptions = [];
  task.clarificationRounds = 0;
  task.pendingClarification = null;
  task.lastClarification = null;
  task.route = snapshot.route;
  task.updatedAt = now();
  saveTaskFile(tasksDir, task);
  return {
    task,
    transition: rule,
    methods: stageMethods(lib, toMode, newMode.stages[0].id),
    skills: stageSkills(lib, toMode),
  };
}

export function transitionTask(args) {
  if (!args || typeof args !== 'object') throw new UserError('transitionTask требует объект аргументов', 'BAD_ARGS');
  validateTaskId(args.taskId);
  return withTaskLock(args.tasksDir, args.taskId, () => transitionTaskUnlocked(args));
}

const APPROVAL_ACTION_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAX_APPROVAL_SCOPE = 512;
const MAX_APPROVAL_NOTE = 2000;
const MAX_PENDING_APPROVALS = 20;

function normalizeApprovalAction(action) {
  if (typeof action !== 'string' || !APPROVAL_ACTION_RE.test(action.trim())) {
    throw new UserError(
      'approve требует --action из букв, цифр, ".", "_", ":" или "-" (до 64 символов), например write, local-exec, transition.',
      'ACTION_REQUIRED',
    );
  }
  return action.trim();
}

function normalizeApprovalScope(scope) {
  if (typeof scope !== 'string') throw new UserError('approve требует непустой --scope (что именно разрешено).', 'SCOPE_REQUIRED');
  const value = scope.trim();
  if (!value || value.length > MAX_APPROVAL_SCOPE || /[\0\r\n]/.test(value)) {
    throw new UserError(`approve требует --scope непустой строкой до ${MAX_APPROVAL_SCOPE} символов без переводов строк.`, 'SCOPE_REQUIRED');
  }
  return value;
}

function normalizeApprovalNote(note) {
  if (note === undefined) return null;
  if (typeof note !== 'string') throw new UserError('note должен быть строкой', 'INVALID_NOTE');
  const value = note.trim();
  if (value.length > MAX_APPROVAL_NOTE) throw new UserError(`note длиннее ${MAX_APPROVAL_NOTE} символов`, 'INVALID_NOTE');
  return value || null;
}

/**
 * Создаёт запрос на подтверждение пользователя. Сам по себе ничего не разрешает:
 * grant появляется только после approve пользователем (CLI/UI).
 */
export function requestApproval({ tasksDir, taskId, action, scope, note, forbiddenValues = [] }) {
  validateTaskId(taskId);
  return withTaskLock(tasksDir, taskId, () => {
    const task = loadTask(tasksDir, taskId);
    if (task.status !== 'active') {
      throw new UserError(`Запросить подтверждение можно только для активной задачи (сейчас статус: ${task.status}).`, 'TASK_NOT_ACTIVE');
    }
    const normalizedAction = normalizeApprovalAction(action);
    const normalizedScope = normalizeApprovalScope(scope);
    const normalizedNote = normalizeApprovalNote(note);
    assertNoSecretValues(normalizedNote ?? '', forbiddenValues, { code: 'SECRET_IN_APPROVAL_NOTE', label: 'note approvals' });
    task.approvalRequests = Array.isArray(task.approvalRequests) ? task.approvalRequests : [];
    const pending = task.approvalRequests.filter((item) => !item.resolvedAt && !item.cancelledAt);
    if (pending.length >= MAX_PENDING_APPROVALS) {
      throw new UserError(`Слишком много ожидающих подтверждений (${pending.length}); попросите пользователя подтвердить или отменить старые.`, 'APPROVAL_REQUEST_LIMIT');
    }
    const duplicate = pending.find((item) => item.action === normalizedAction && item.scope === normalizedScope);
    if (duplicate) {
      return { task, request: duplicate, duplicate: true };
    }
    const request = {
      id: `req-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
      action: normalizedAction,
      scope: normalizedScope,
      requestedAt: now(),
      requestedBy: 'mcp-agent',
      resolvedAt: null,
      ...(normalizedNote ? { note: normalizedNote } : {}),
    };
    task.approvalRequests.push(request);
    task.updatedAt = now();
    pushHistory(task, 'approval_requested', {
      requestId: request.id,
      action: request.action,
      scope: request.scope,
    });
    saveTaskFile(tasksDir, task);
    return { task, request };
  });
}

/**
 * Записывает разрешение пользователя в журнал задачи. Это действие пользователя
 * (CLI/UI), не MCP-инструмент. Если передан request, он должен существовать и совпадать.
 */
export function approveTask({ tasksDir, taskId, action, scope, note, requestId = null, grantedBy = 'user', forbiddenValues = [] }) {
  validateTaskId(taskId);
  return withTaskLock(tasksDir, taskId, () => {
    const task = loadTask(tasksDir, taskId);
    if (task.status !== 'active') {
      throw new UserError(
        `Записать разрешение можно только для активной задачи (сейчас статус: ${task.status}).`,
        'TASK_NOT_ACTIVE',
      );
    }
    const normalizedAction = normalizeApprovalAction(action);
    const normalizedScope = normalizeApprovalScope(scope);
    const normalizedNote = normalizeApprovalNote(note);
    assertNoSecretValues(normalizedNote ?? '', forbiddenValues, { code: 'SECRET_IN_APPROVAL_NOTE', label: 'note approvals' });
    let request = null;
    if (requestId !== null && requestId !== undefined) {
      if (typeof requestId !== 'string' || !/^req-[A-Za-z0-9._-]{1,64}$/.test(requestId.trim())) {
        throw new UserError('Некорректный id запроса подтверждения', 'INVALID_APPROVAL_REQUEST');
      }
      const id = requestId.trim();
      task.approvalRequests = Array.isArray(task.approvalRequests) ? task.approvalRequests : [];
      request = task.approvalRequests.find((item) => item.id === id);
      if (!request) throw new UserError(`Запрос подтверждения "${id}" не найден`, 'APPROVAL_REQUEST_NOT_FOUND');
      if (request.resolvedAt) throw new UserError(`Запрос "${id}" уже подтверждён`, 'APPROVAL_REQUEST_USED');
      if (request.cancelledAt) throw new UserError(`Запрос "${id}" отменён`, 'APPROVAL_REQUEST_CANCELLED');
      if (request.action !== normalizedAction || request.scope !== normalizedScope) {
        throw new UserError('Параметры approve не совпадают с запросом подтверждения', 'APPROVAL_REQUEST_MISMATCH');
      }
    }
    const approval = {
      id: `apr-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
      action: normalizedAction,
      scope: normalizedScope,
      grantedAt: now(),
      grantedBy,
      ...(request ? { requestId: request.id } : {}),
      ...(normalizedNote ? { note: normalizedNote } : {}),
      consumedAt: null,
    };
    task.approvals ??= [];
    task.approvals.push(approval);
    if (request) request.resolvedAt = approval.grantedAt;
    task.updatedAt = now();
    pushHistory(task, 'approval_granted', {
      approvalId: approval.id,
      action: approval.action,
      scope: approval.scope,
      ...(request ? { requestId: request.id } : {}),
    });
    saveTaskFile(tasksDir, task);
    return { task, approval };
  });
}

/**
 * Отклоняет pending-запрос пользователя: grant не создаётся, запрос помечается cancelledAt.
 * Действие доступно только пользователю (CLI/UI), не MCP-инструменту.
 */
export function rejectApprovalRequest({ tasksDir, taskId, requestId, reason = null, rejectedBy = 'user', forbiddenValues = [] }) {
  validateTaskId(taskId);
  if (typeof requestId !== 'string' || !/^req-[A-Za-z0-9._-]{1,64}$/.test(requestId.trim())) {
    throw new UserError('Некорректный id запроса подтверждения', 'INVALID_APPROVAL_REQUEST');
  }
  const normalizedReason = normalizeApprovalNote(reason ?? undefined);
  assertNoSecretValues(normalizedReason ?? '', forbiddenValues, { code: 'SECRET_IN_APPROVAL_NOTE', label: 'note approvals' });
  const id = requestId.trim();
  return withTaskLock(tasksDir, taskId, () => {
    const task = loadTask(tasksDir, taskId);
    if (task.status !== 'active') {
      throw new UserError(
        `Отклонить запрос можно только для активной задачи (сейчас статус: ${task.status}).`,
        'TASK_NOT_ACTIVE',
      );
    }
    task.approvalRequests = Array.isArray(task.approvalRequests) ? task.approvalRequests : [];
    const request = task.approvalRequests.find((item) => item.id === id);
    if (!request) throw new UserError(`Запрос подтверждения "${id}" не найден`, 'APPROVAL_REQUEST_NOT_FOUND');
    if (request.resolvedAt) throw new UserError(`Запрос "${id}" уже подтверждён`, 'APPROVAL_REQUEST_USED');
    if (request.cancelledAt) throw new UserError(`Запрос "${id}" уже отклонён`, 'APPROVAL_REQUEST_CANCELLED');
    request.cancelledAt = now();
    request.cancelledBy = rejectedBy;
    if (normalizedReason) request.cancelReason = normalizedReason;
    task.updatedAt = now();
    pushHistory(task, 'approval_rejected', {
      requestId: request.id,
      action: request.action,
      scope: request.scope,
      ...(normalizedReason ? { note: normalizedReason } : {}),
    });
    saveTaskFile(tasksDir, task);
    return { task, request };
  });
}
