import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { decideRoute, selectQualityPacks, invalidProposalError } from './router.mjs';
import { validateEvidence } from './evidence.mjs';
import { loadMethodCatalog, methodsForMode, compactMethods, searchMethods } from './methods.mjs';
import { searchLocalSkills, listBundledSkills } from './skills.mjs';
import { loadEffectivePolicy } from './policy.mjs';
import { UserError, hasValue } from './util.mjs';

const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
export const CURRENT_TASK_VERSION = 2;

/**
 * Приводит состояние задачи к текущей версии. Старые файлы (version 1/без
 * version) получают недостающие поля; неизвестная будущая версия отклоняется.
 */
export function migrateTask(raw) {
  if (!isPlainObject(raw)) throw new UserError('Файл задачи должен быть JSON-объектом', 'CORRUPT_TASK');
  const version = raw.version === undefined ? 1 : raw.version;
  if (!Number.isInteger(version) || version < 1) {
    throw new UserError(`Некорректная версия состояния задачи: ${String(raw.version)}`, 'CORRUPT_TASK');
  }
  if (version > CURRENT_TASK_VERSION) {
    throw new UserError(
      `Версия состояния задачи ${version} новее поддерживаемой ${CURRENT_TASK_VERSION}. Обновите ModeSmith.`,
      'TASK_VERSION_UNSUPPORTED',
    );
  }
  const task = { ...raw, version: CURRENT_TASK_VERSION };
  if (version < 2 || !Array.isArray(task.writes)) task.writes = Array.isArray(task.writes) ? task.writes : [];
  if (!Array.isArray(task.approvals)) task.approvals = [];
  if (!Array.isArray(task.approvalRequests)) task.approvalRequests = [];
  if (!Array.isArray(task.requiredSkills)) task.requiredSkills = [];
  if (!Array.isArray(task.loadedSkills)) task.loadedSkills = [];
  if (!Array.isArray(task.history)) task.history = [];
  if (!Array.isArray(task.decisions)) task.decisions = [];
  if (!Array.isArray(task.assumptions)) task.assumptions = [];
  if (!isPlainObject(task.inputs)) task.inputs = {};
  if (!isPlainObject(task.evidence)) task.evidence = {};
  return task;
}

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

const TASK_STATE_MAX_BYTES = 2 * 1024 * 1024;
const TASK_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

function safeTasksDir(tasksDir, { create = false } = {}) {
  const dir = path.resolve(tasksDir);
  if (fs.existsSync(dir)) {
    const lstat = fs.lstatSync(dir);
    if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
      throw new UserError(`Каталог задач ${dir} не может быть символической ссылкой или файлом.`, 'CORRUPT_TASK');
    }
    if (fs.realpathSync(dir) !== dir) {
      throw new UserError(`Каталог задач ${dir} проходит через символическую ссылку.`, 'CORRUPT_TASK');
    }
  } else {
    let ancestor = path.dirname(dir);
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
    if (fs.existsSync(ancestor) && fs.realpathSync(ancestor) !== ancestor) {
      throw new UserError(`Каталог задач ${dir} проходит через символическую ссылку.`, 'CORRUPT_TASK');
    }
    if (create) fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function taskFile(tasksDir, taskId) {
  return path.join(safeTasksDir(tasksDir), `${validateTaskId(taskId)}.json`);
}

function assertRegularTaskFile(file) {
  if (!fs.existsSync(file)) return false;
  const lstat = fs.lstatSync(file);
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new UserError(`Файл задачи ${path.basename(file)} должен быть обычным файлом (символические ссылки запрещены).`, 'CORRUPT_TASK');
  }
  return true;
}

function readTaskText(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | TASK_NOFOLLOW);
  try {
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) throw new UserError(`Файл задачи ${path.basename(file)} должен быть обычным файлом.`, 'CORRUPT_TASK');
    if (fstat.size > TASK_STATE_MAX_BYTES) throw new UserError(`Файл задачи ${path.basename(file)} слишком большой.`, 'CORRUPT_TASK');
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

export function taskBackupsDir(tasksDir, taskId) {
  const dir = safeTasksDir(tasksDir);
  const id = validateTaskId(taskId);
  const backups = path.join(dir, 'backups');
  for (const candidate of [backups, path.join(backups, id)]) {
    if (fs.existsSync(candidate)) {
      const lstat = fs.lstatSync(candidate);
      if (lstat.isSymbolicLink() || !lstat.isDirectory() || fs.realpathSync(candidate) !== candidate) {
        throw new UserError(`Каталог резервных копий ${candidate} не может быть символической ссылкой.`, 'CORRUPT_TASK');
      }
    }
  }
  return path.join(backups, id);
}

/**
 * Доверенное хранилище approvals/запросов вне репозитория: задача в проекте
 * может быть подменена коммитом, поэтому гранты и pending-запросы читаются из
 * пользовательского каталога (~/.modesmith/grants/<hash tasksDir>/).
 */
function grantStoreFile(tasksDir, taskId) {
  const base = process.env.MODESMITH_GRANTS_DIR || path.join(os.homedir(), '.modesmith', 'grants');
  const key = createHash('sha256').update(path.resolve(tasksDir)).digest('hex').slice(0, 24);
  return path.join(base, key, `${validateTaskId(taskId)}.json`);
}

function readGrantStore(tasksDir, taskId) {
  const file = grantStoreFile(tasksDir, taskId);
  const empty = { version: 1, approvals: [], requests: [] };
  if (!fs.existsSync(file)) return empty;
  try {
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > TASK_STATE_MAX_BYTES) return empty;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      version: 1,
      approvals: Array.isArray(data?.approvals) ? data.approvals.filter(isPlainObject) : [],
      requests: Array.isArray(data?.requests) ? data.requests.filter(isPlainObject) : [],
    };
  } catch {
    return empty;
  }
}

function writeGrantStore(tasksDir, taskId, store) {
  const file = grantStoreFile(tasksDir, taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | TASK_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify({ version: 1, approvals: store.approvals ?? [], requests: store.requests ?? [] }, null, 2)}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function mutateGrantStore(tasksDir, taskId, mutate) {
  const store = readGrantStore(tasksDir, taskId);
  mutate(store);
  writeGrantStore(tasksDir, taskId, store);
  return store;
}

export function trustedApprovals(tasksDir, taskId) {
  return readGrantStore(tasksDir, taskId).approvals;
}

export function consumeTrustedApproval(tasksDir, taskId, approvalId, consumedBy) {
  return mutateGrantStore(tasksDir, taskId, (store) => {
    const grant = store.approvals.find((item) => item.id === approvalId);
    if (!grant) return;
    grant.consumedAt = grant.consumedAt ?? now();
    grant.consumedBy = grant.consumedBy ?? consumedBy;
  });
}

/**
 * Расходует один scope-элемент гранта. Односоставный scope (как раньше)
 * расходует грант целиком; список точных файлов/команд расходует элементы
 * по одному и закрывает грант, когда использованы все.
 */
export function applyApprovalConsumption({ task, tasksDir, grant, scopeItem = null, consumedBy }) {
  const items = approvalScopeItems(grant?.scope);
  const used = new Set(Array.isArray(grant?.usedScopes) ? grant.usedScopes : []);
  if (scopeItem) used.add(scopeItem);
  const complete = items.length <= 1 || items.every((item) => used.has(item));
  const consumedAt = now();
  const patch = complete
    ? { consumedAt, consumedBy, usedScopes: [...used] }
    : { usedScopes: [...used] };
  Object.assign(grant, patch);
  const taskGrant = (task?.approvals ?? []).find((item) => item?.id === grant.id);
  if (taskGrant) Object.assign(taskGrant, patch);
  mutateGrantStore(tasksDir, task.id, (store) => {
    const stored = store.approvals.find((item) => item?.id === grant.id);
    if (stored) Object.assign(stored, patch);
  });
  return { complete, consumedAt: complete ? consumedAt : null, usedScopes: [...used] };
}

function saveTaskFile(tasksDir, task) {
  const dir = safeTasksDir(tasksDir, { create: true });
  const file = taskFile(dir, task.id);
  assertRegularTaskFile(file);
  const suffix = `${process.pid}.${randomBytes(3).toString('hex')}`;
  const tmp = `${file}.${suffix}.tmp`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | TASK_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(task, null, 2)}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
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
  assertRegularTaskFile(file);
  if (!fs.existsSync(file)) return null;
  try {
    return migrateTask(JSON.parse(readTaskText(file)));
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(`Файл задачи ${taskId} повреждён: ${error.message}`, 'CORRUPT_TASK');
  }
}

export function loadTask(tasksDir, taskId) {
  const task = loadTaskIfExists(tasksDir, taskId);
  if (!task) throw new UserError(`Задача "${taskId}" не найдена в ${path.resolve(tasksDir)}`, 'TASK_NOT_FOUND');
  return task;
}

export function listTasks(tasksDir) {
  const dir = safeTasksDir(tasksDir);
  if (!fs.existsSync(dir)) return [];
  const tasks = [];
  for (const name of fs.readdirSync(dir).sort().slice(0, 1000)) {
    if (!name.endsWith('.json')) continue;
    try {
      const file = path.join(dir, name);
      const lstat = fs.lstatSync(file);
      if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
      const task = migrateTask(JSON.parse(readTaskText(file)));
      if (isPlainObject(task)) tasks.push(task);
    } catch {
      // Повреждённый файл не должен ломать список; о нём сообщит loadTask.
    }
  }
  return tasks.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
}

function pushHistory(task, event, details = {}) {
  task.history.push({ at: now(), event, ...details });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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
 * Переносит старые завершённые/заблокированные задачи в tasksDir/archive/tasks/;
 * route-log остаётся аудитом. По умолчанию dry-run безопасен и только показывает кандидатов.
 */
export function pruneTasks({ tasksDir, olderThanDays = 90, statuses = ['completed', 'blocked', 'cancelled'], dryRun = true, nowMs = Date.now() }) {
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
  const archiveRoot = path.join(dir, 'archive', 'tasks');
  const archiveBackupsRoot = path.join(dir, 'archive', 'tasks', 'backups');
  let kept = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const id = name.slice(0, -5);
    if (!TASK_ID_RE.test(id)) continue;
    let task;
    try {
      task = migrateTask(JSON.parse(fs.readFileSync(file, 'utf8')));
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
    const stamp = task.status === 'completed'
      ? task.completedAt ?? task.updatedAt
      : task.status === 'cancelled'
        ? task.cancelledAt ?? task.updatedAt
        : task.updatedAt;
    const time = Date.parse(stamp ?? '');
    if (!Number.isFinite(time) || time > cutoffMs) {
      kept += 1;
      continue;
    }
    if (!dryRun) {
      fs.mkdirSync(archiveRoot, { recursive: true });
      const archiveFile = path.join(archiveRoot, `${id}.json`);
      if (fs.existsSync(archiveFile)) {
        fs.rmSync(archiveFile, { force: true });
      }
      fs.renameSync(file, archiveFile);
      const backups = taskBackupsDir(dir, id);
      if (fs.existsSync(backups)) {
        fs.mkdirSync(archiveBackupsRoot, { recursive: true });
        const target = path.join(archiveBackupsRoot, id);
        if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(backups, target);
      }
    }
    removed.push({ id, status: task.status, at: new Date(time).toISOString(), archivedTo: path.relative(dir, path.join(archiveRoot, `${id}.json`)).split(path.sep).join('/') });
  }
  return {
    ok: true,
    dryRun: Boolean(dryRun),
    olderThanDays,
    cutoff: new Date(cutoffMs).toISOString(),
    statuses: [...allowedStatuses],
    archiveDir: dryRun ? null : archiveRoot,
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
  const methods = stageMethods(lib, decision.mode, decision.stage);
  const methodWarnings = methods.map((method) => method.warning).filter(Boolean);
  const warnings = [...new Set([...(Array.isArray(decision.warnings) ? decision.warnings : []), ...methodWarnings])];
  return {
    ...decision,
    methods,
    warnings,
    skills: stageSkills(lib, decision.mode, { proposal, skillsDir, decision }),
  };
}

function withMethodSuggestions(lib, decision, { proposal }) {
  const explicit = typeof proposal?.capability === 'string' && proposal.capability.trim()
    ? proposal.capability.trim()
    : typeof proposal?.skillQuery === 'string' && proposal.skillQuery.trim()
      ? proposal.skillQuery.trim()
      : null;
  const noRoute = decision.status === 'needs_clarification' && decision.reason === 'no_supported_route';
  if (!explicit && !noRoute) return decision;
  const query = explicit ?? [proposal?.action, proposal?.object].filter(Boolean).join(' ').trim();
  let methodSuggestions = [];
  try {
    const catalog = loadMethodCatalog(lib.root);
    methodSuggestions = compactMethods(searchMethods(catalog, { query }).slice(0, 3));
  } catch {
    methodSuggestions = [];
  }
  return { ...decision, methodSuggestions };
}

/**
 * Read-only планирование: возвращает маршрут и требования, ничего не записывая
 * на диск и не выдавая routeId для побочных действий.
 */
export function planTask({ lib, projectId, proposal, skillsDir = null, explain = false }) {
  if (proposal && typeof proposal === 'object' && !Array.isArray(proposal) && proposal.continuation === true) {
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
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    throw invalidProposalError(lib, project, 'Карточка маршрута должна быть JSON-объектом.');
  }
  const decision = withMethodSuggestions(
    lib,
    withMethodRefs(lib, decideRoute({ lib, project, proposal, explain }), { proposal, skillsDir }),
    { proposal },
  );
  return {
    ...decision,
    phase: 'plan',
    planOnly: true,
    writesAllowed: false,
    routeId: null,
  };
}


import { withFileLock } from './file-lock.mjs';
import { appendRouteLog, archiveRouteLog, routeLogFile, routeLogInsights, verifyRouteLog } from './route-log.mjs';

export { archiveRouteLog, routeLogFile, routeLogInsights, pruneRouteLogArchives, verifyRouteLog } from './route-log.mjs';

/**
 * Сериализует read-modify-write одной задачи между процессами/вызовами.
 * Блокировка отдельная от route-log: порядок захвата всегда task -> route-log.
 */
export function withTaskLock(tasksDir, taskId, fn) {
  const dir = safeTasksDir(tasksDir, { create: true });
  const id = validateTaskId(taskId);
  return withFileLock(path.join(dir, `${id}.lock`), () => fn(dir), `task lock ${id}`);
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
  explain = false,
}) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    const project = projectId && Object.hasOwn(lib.projects ?? {}, projectId) ? lib.projects[projectId] : null;
    throw invalidProposalError(lib, project, 'Карточка маршрута должна быть JSON-объектом.');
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
    if (existing.status === 'cancelled') {
      const decision = makeBlockedDecision({
        project: existing.project,
        reason: 'task_cancelled',
        blockers: ['Задача отменена. Для новой работы создайте новую задачу.'],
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
    if (existing.status === 'cancelled') {
      throw new UserError('Задача отменена. Для новой работы создайте новую задачу.', 'TASK_CANCELLED');
    }
  }

  const previousPending = existing?.pendingClarification ?? null;
  let decision = decideRoute({
    lib,
    project,
    proposal,
    priorInputs: existing?.inputs ?? {},
    explain,
  });
  decision = withMethodSuggestions(lib, withMethodRefs(lib, decision, { proposal, skillsDir }), { proposal });

  const persist = Boolean(taskId || save);
  let task = existing;
  if (persist && !task) {
    task = {
      version: CURRENT_TASK_VERSION,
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
      approvalRequests: [],
      evidence: {},
      clarificationRounds: 0,
      pendingClarification: null,
      lastClarification: null,
      route: null,
      requiredSkills: [],
      loadedSkills: [],
      writes: [],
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
      if (existing && existing.status === 'active' && existing.mode && !previousPending && decision.mode !== existing.mode) {
        throw new UserError(
          `Активная задача уже в режиме "${existing.mode}"; перейти в "${decision.mode}" можно только через transition_task с переходом из таблицы и подтверждением пользователя.`,
          'TRANSITION_REQUIRED',
        );
      }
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
      event: 'routed',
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

export const GATEWAY_RESULT_KEYS = {
  test_result: ['test'],
  check: ['check', 'validate'],
  verify_result: ['verify', 'test', 'check'],
  command_result: ['command'],
  build_result: ['build'],
};

function findGatewayExecForEvidence(task, key, stage, historyEvents) {
  const allowedCommands = GATEWAY_RESULT_KEYS[key];
  let stageEntryIndex = -1;
  for (let i = historyEvents.length - 1; i >= 0; i -= 1) {
    const item = historyEvents[i];
    if ((item.event === 'stage_advanced' && item.to === stage.id)
      || (item.event === 'routed' && item.stage === stage.id)) {
      stageEntryIndex = i;
      break;
    }
  }
  const stageStartedAt = stageEntryIndex >= 0 ? historyEvents[stageEntryIndex]?.at ?? null : null;
  const matchesCommand = (item) => item.event === 'gateway_exec'
    && item.routeId === task.routeId
    && item.exitCode === 0
    && item.timedOut !== true
    && allowedCommands.includes(item.commandId)
    && typeof item.at === 'string';
  // Любая запись/откат после команды делает прежнее машинное evidence устаревшим.
  let lastWriteIndex = -1;
  for (let i = historyEvents.length - 1; i >= 0; i -= 1) {
    const item = historyEvents[i];
    if ((item.event === 'gateway_write' || item.event === 'gateway_edit' || item.event === 'gateway_changes' || item.event === 'gateway_rollback')
      && item.routeId === task.routeId) {
      lastWriteIndex = i;
      break;
    }
  }
  let gatewayExec = historyEvents
    .map((item, index) => ({ item, index }))
    .reverse()
    .find(({ item, index }) => matchesCommand(item)
      && index > lastWriteIndex
      && (!stageStartedAt || item.at >= stageStartedAt)
      && (stageEntryIndex < 0 || index > stageEntryIndex))
    ?.item;
  if (!gatewayExec) {
    // Переиспользуем последний успешный прогон этой же routeId, если после
    // него не было новых записей/правок файлов: иначе агент гоняет тесты дважды.
    gatewayExec = historyEvents
      .map((item, index) => ({ item, index }))
      .reverse()
      .find(({ item, index }) => matchesCommand(item) && index > lastWriteIndex)
      ?.item;
  }
  return gatewayExec ?? null;
}

const SECRET_PATTERN_RULES = [
  ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['github_token', /\bgh[pousr]_[A-Za-z0-9]{12,}\b/],
  ['api_key', /\bsk-[A-Za-z0-9_-]{12,}\b/],
  ['google_api_key', /\bAIza[A-Za-z0-9_-]{16,}\b/],
  ['slack_token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['bearer_token', /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/],
];

function scanSecretPatternsInValue(value, rootKey = 'evidence') {
  const findings = [];
  const visit = (node, key) => {
    if (typeof node === 'string') {
      for (const [kind, regex] of SECRET_PATTERN_RULES) {
        if (regex.test(node)) findings.push({ key, kind });
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, key + '[' + index + ']'));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [childKey, child] of Object.entries(node)) visit(child, key + '.' + childKey);
    }
  };
  visit(value, rootKey);
  return findings;
}

function lastWriteAtForRoute(task) {
  const events = new Set(['gateway_write', 'gateway_edit', 'gateway_changes', 'gateway_rollback']);
  let latest = null;
  for (const item of task.history ?? []) {
    if (!events.has(item.event) || item.routeId !== task.routeId || typeof item.at !== 'string') continue;
    const ms = Date.parse(item.at);
    if (Number.isFinite(ms) && (latest === null || ms > latest)) latest = ms;
  }
  return latest === null ? null : new Date(latest).toISOString();
}

function checkEvidenceFileFreshness({ task, normalized, root }) {
  const lastWriteAt = lastWriteAtForRoute(task);
  const files = [];
  const stale = [];
  for (const [key, value] of Object.entries(normalized ?? {})) {
    if (!value || typeof value !== 'object' || value.type !== 'file') continue;
    let stat;
    try {
      stat = fs.statSync(path.join(root, ...String(value.path).split('/')));
    } catch {
      continue;
    }
    const item = { key, path: value.path, bytes: value.size, sha256: value.sha256, modifiedAt: stat.mtime.toISOString() };
    files.push(item);
    if (lastWriteAt && stat.mtimeMs < Date.parse(lastWriteAt) - 1000) {
      stale.push({ ...item, lastWriteAt });
    }
  }
  return { lastWriteAt, files, stale };
}

/**
 * Проверяет то, что можно проверить до запуска команды в advance_task:
 * обязательные текстовые evidence, секреты и совместимость commandId с
 * машинными evidence этапа. Ошибка не должна сжигать команду/грант.
 */
export function preflightAdvanceTask({
  lib,
  tasksDir,
  taskId,
  evidence = {},
  note,
  root = process.cwd(),
  forbiddenValues = [],
  commandId = null,
  env = process.env,
}) {
  const task = loadTask(tasksDir, taskId);
  if (task.status !== 'active') {
    throw new UserError(`Сдавать этап можно только у активной задачи (сейчас статус: ${task.status}).`, 'TASK_NOT_ACTIVE');
  }
  const mode = Object.hasOwn(lib.modes ?? {}, task.mode) ? lib.modes[task.mode] : null;
  if (!mode) throw new UserError(`Неизвестный режим "${task.mode}"`, 'CORRUPT_TASK');
  const index = mode.stages.findIndex((stage) => stage.id === task.stage);
  if (index < 0) throw new UserError(`Неизвестный этап "${task.stage}"`, 'CORRUPT_TASK');
  if (note !== undefined && typeof note !== 'string') throw new UserError('note должен быть строкой', 'INVALID_EVIDENCE');
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    throw new UserError('evidence должно быть объектом вида {"ключ": "значение"}', 'INVALID_EVIDENCE');
  }
  const stage = mode.stages[index];
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : null;
  const guardEvidence = (project?.guards ?? [])
    .filter((guard) => guard.requiredEvidence && guard.stage === stage.id && (guard.modes.includes(mode.id) || guard.modes.includes('*')))
    .flatMap((guard) => guard.requiredEvidence);
  const required = [...new Set([...(stage.requiredEvidence ?? []), ...guardEvidence])];
  const historyEvents = task.history ?? [];
  const requiredText = [];
  const requiredMachine = [];
  for (const key of required) {
    if (GATEWAY_RESULT_KEYS[key]) requiredMachine.push(key);
    else requiredText.push(key);
  }
  for (const key of requiredMachine) {
    if (Object.prototype.hasOwnProperty.call(evidence, key)) {
      throw new UserError(
        `evidence "${key}" на этапе ${stage.id} принимается только машинное из gateway_exec; клиентское значение (текст или объект) запрещено.`,
        'GATEWAY_EVIDENCE_REQUIRED',
      );
    }
    const existing = findGatewayExecForEvidence(task, key, stage, historyEvents);
    const allowed = GATEWAY_RESULT_KEYS[key];
    const normalizedCommand = typeof commandId === 'string' && commandId.trim() ? commandId.trim() : null;
    if (!existing && !(normalizedCommand && allowed.includes(normalizedCommand))) {
      throw new UserError(
        normalizedCommand
          ? `Для этапа ${stage.id} evidence "${key}" требует commandId=${allowed.join('|')}, передан commandId="${normalizedCommand}". Команда не запускалась.`
          : `Для этапа ${stage.id} нужно машинное evidence "${key}": выполните успешный exec_command с commandId=${allowed.join('|')} через шлюз (routeId ${task.routeId}) уже на этом этапе.`,
        'GATEWAY_EVIDENCE_REQUIRED',
      );
    }
  }
  assertNoSecretValues({ evidence, note }, forbiddenValues);
  const { policy: effectivePolicy } = loadEffectivePolicy(root, env);
  const evidencePolicy = project?.evidencePolicy ?? {};
  if (evidencePolicy.scanSecretPatterns === true) {
    const findings = scanSecretPatternsInValue({ evidence, ...(note !== undefined ? { note } : {}) });
    if (findings.length > 0) {
      throw new UserError(
        'В evidence найдены строки, похожие на секреты (' + findings.map((item) => item.key + ':' + item.kind).join(', ') + '). Уберите секреты и используйте ссылки на имена.',
        'SECRET_PATTERN_DETECTED',
        null,
        { findings },
      );
    }
  }
  const normalized = validateEvidence(evidence, requiredText, {
    root,
    evidencePolicy: lib.policy?.evidence ?? {},
    policy: effectivePolicy,
  });
  if (evidencePolicy.requireFreshAfterWrite === true) {
    const freshness = checkEvidenceFileFreshness({ task, normalized, root });
    if (freshness.stale.length > 0) {
      throw new UserError(
        'Файлы evidence не обновлены после последней записи: ' + freshness.stale.map((item) => item.path + ' (изменён ' + item.modifiedAt + ', последняя запись ' + item.lastWriteAt + ')').join('; ') + '. Обновите артефакты или не используйте устаревшее evidence.',
        'STALE_EVIDENCE_FILE',
        null,
        { lastWriteAt: freshness.lastWriteAt, stale: freshness.stale },
      );
    }
  }
  return { ok: true, stageId: stage.id, requiredEvidence: required, requiredText, requiredMachine };
}

/**
 * Read-only проверка будущего evidence без сдачи этапа: обязательные ключи,
 * машинное evidence, секреты, свежесть file-артефактов после последней записи.
 * Возвращает структурированный отчёт с blockers вместо исключения.
 */
export function verifyEvidence({
  lib,
  tasksDir,
  taskId = null,
  routeId = null,
  evidence = {},
  note,
  root = process.cwd(),
  forbiddenValues = [],
  commandId = null,
  requireFreshAfterWrite = undefined,
  scanSecretPatterns = undefined,
  env = process.env,
} = {}) {
  const normalizedRoute = typeof routeId === 'string' && routeId.trim() ? routeId.trim() : null;
  if (!normalizedRoute && !taskId) throw new UserError('verify_evidence требует routeId или taskId', 'BAD_ARGS');
  let task = null;
  if (taskId) {
    task = loadTask(tasksDir, taskId);
    if (normalizedRoute && task.routeId !== normalizedRoute) throw new UserError('routeId не совпадает с задачей.', 'ROUTE_INVALID');
  } else {
    task = listTasks(tasksDir).find((item) => item.routeId === normalizedRoute) ?? null;
    if (!task) throw new UserError('routeId "' + normalizedRoute + '" не найден или устарел.', 'ROUTE_INVALID');
  }
  if (task.status !== 'active') throw new UserError('Проверять evidence можно только у активной задачи (сейчас статус: ' + task.status + ').', 'TASK_NOT_ACTIVE');
  if (!task.routeId) throw new UserError('У задачи нет активного routeId.', 'ROUTE_REQUIRED');
  if (note !== undefined && typeof note !== 'string') throw new UserError('note должен быть строкой', 'INVALID_EVIDENCE');
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) throw new UserError('evidence должно быть объектом вида {"ключ": "значение"}', 'INVALID_EVIDENCE');
  const mode = Object.hasOwn(lib.modes ?? {}, task.mode) ? lib.modes[task.mode] : null;
  if (!mode) throw new UserError('Неизвестный режим "' + task.mode + '"', 'CORRUPT_TASK');
  const index = mode.stages.findIndex((stage) => stage.id === task.stage);
  if (index < 0) throw new UserError('Неизвестный этап "' + task.stage + '"', 'CORRUPT_TASK');
  const stage = mode.stages[index];
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : null;
  const evidencePolicy = project?.evidencePolicy ?? {};
  // Политику проекта нельзя ослабить аргументами: вызов может только усилить проверку.
  const effectiveFreshness = evidencePolicy.requireFreshAfterWrite === true || requireFreshAfterWrite === true;
  const effectiveSecretScan = evidencePolicy.scanSecretPatterns === true || scanSecretPatterns === true;
  const guardEvidence = (project?.guards ?? [])
    .filter((guard) => guard.requiredEvidence && guard.stage === stage.id && (guard.modes.includes(mode.id) || guard.modes.includes('*')))
    .flatMap((guard) => guard.requiredEvidence);
  const required = [...new Set([...(stage.requiredEvidence ?? []), ...guardEvidence])];
  const requiredText = [];
  const requiredMachine = [];
  for (const key of required) {
    if (GATEWAY_RESULT_KEYS[key]) requiredMachine.push(key);
    else requiredText.push(key);
  }
  const blockers = [];
  const checks = [];
  try {
    assertTaskSkillsLoaded(task);
    checks.push({ id: 'skills', ok: true });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    blockers.push({ code: error.code ?? 'SKILL_NOT_LOADED', message: error.message });
    checks.push({ id: 'skills', ok: false });
  }
  const { policy: effectivePolicy } = loadEffectivePolicy(root, env);
  let normalized = {};
  try {
    normalized = validateEvidence(evidence, requiredText, { root, evidencePolicy: lib.policy?.evidence ?? {}, policy: effectivePolicy });
    checks.push({ id: 'evidence', ok: true });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    blockers.push({ code: error.code ?? 'INVALID_EVIDENCE', message: error.message });
    checks.push({ id: 'evidence', ok: false });
  }
  const historyEvents = task.history ?? [];
  const machineItems = [];
  for (const key of requiredMachine) {
    const allowed = GATEWAY_RESULT_KEYS[key];
    if (Object.prototype.hasOwnProperty.call(evidence, key)) {
      blockers.push({ code: 'GATEWAY_EVIDENCE_REQUIRED', message: 'evidence "' + key + '" на этапе ' + stage.id + ' принимается только машинное из gateway_exec; клиентское значение запрещено.' });
      machineItems.push({ key, ok: false, allowedCommands: allowed });
      continue;
    }
    const existing = findGatewayExecForEvidence(task, key, stage, historyEvents);
    const pendingAllowed = typeof commandId === 'string' && commandId.trim() && allowed.includes(commandId.trim());
    if (existing) {
      machineItems.push({ key, ok: true, satisfiedBy: 'history', commandId: existing.commandId, at: existing.at });
    } else if (pendingAllowed) {
      machineItems.push({ key, ok: true, satisfiedBy: 'pending-command', commandId: commandId.trim() });
    } else {
      blockers.push({ code: 'GATEWAY_EVIDENCE_REQUIRED', message: 'Для этапа ' + stage.id + ' нужно машинное evidence "' + key + '": выполните успешный exec_command с commandId=' + allowed.join('|') + ' через шлюз (routeId ' + task.routeId + ') уже на этом этапе.' });
      machineItems.push({ key, ok: false, allowedCommands: allowed });
    }
  }
  checks.push({ id: 'machine-evidence', ok: machineItems.every((item) => item.ok), items: machineItems });
  const secretFindings = [];
  try {
    assertNoSecretValues({ evidence, note }, forbiddenValues);
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    blockers.push({ code: error.code ?? 'SECRET_IN_EVIDENCE', message: error.message });
    secretFindings.push({ key: 'evidence', kind: 'vault_secret' });
  }
  if (effectiveSecretScan) {
    const patternFindings = scanSecretPatternsInValue({ evidence, ...(note !== undefined ? { note } : {}) });
    for (const finding of patternFindings) {
      secretFindings.push(finding);
      blockers.push({ code: 'SECRET_PATTERN_DETECTED', message: 'В evidence/note поле "' + finding.key + '" похоже на секрет (' + finding.kind + '). Уберите секрет.' });
    }
  }
  checks.push({ id: 'secrets', ok: secretFindings.length === 0, findings: secretFindings });
  const freshness = checkEvidenceFileFreshness({ task, normalized, root });
  if (effectiveFreshness) {
    for (const item of freshness.stale) {
      blockers.push({ code: 'STALE_EVIDENCE_FILE', message: 'Файл "' + item.path + '" (evidence "' + item.key + '") не обновлён после последней записи ' + item.lastWriteAt + '.' });
    }
  }
  checks.push({ id: 'freshness', ok: freshness.stale.length === 0, required: effectiveFreshness, lastWriteAt: freshness.lastWriteAt, files: freshness.files, stale: freshness.stale });
  return {
    taskId: task.id,
    routeId: task.routeId,
    project: task.project,
    mode: task.mode,
    stage: task.stage,
    requiredEvidence: required,
    verified: blockers.length === 0,
    checks,
    blockers,
    files: freshness.files,
  };
}

function advanceTaskUnlocked({ lib, tasksDir, taskId, evidence = {}, note, root = process.cwd(), forbiddenValues = [], env = process.env }) {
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
    const gatewayExec = findGatewayExecForEvidence(task, key, stage, historyEvents);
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
  const { policy: effectivePolicy } = loadEffectivePolicy(root, env);
  const normalized = validateEvidence(mergedEvidence, required, {
    root,
    evidencePolicy: lib.policy?.evidence ?? {},
    policy: effectivePolicy,
  });
  const evidencePolicy = project?.evidencePolicy ?? {};
  if (evidencePolicy.scanSecretPatterns === true) {
    const findings = scanSecretPatternsInValue({ evidence, ...(note !== undefined ? { note } : {}) });
    if (findings.length > 0) {
      throw new UserError(
        'В evidence найдены строки, похожие на секреты (' + findings.map((item) => item.key + ':' + item.kind).join(', ') + '). Уберите секреты и используйте ссылки на имена.',
        'SECRET_PATTERN_DETECTED',
        null,
        { findings },
      );
    }
  }
  if (evidencePolicy.requireFreshAfterWrite === true) {
    const freshness = checkEvidenceFileFreshness({ task, normalized, root });
    if (freshness.stale.length > 0) {
      throw new UserError(
        'Файлы evidence не обновлены после последней записи: ' + freshness.stale.map((item) => item.path + ' (изменён ' + item.modifiedAt + ', последняя запись ' + item.lastWriteAt + ')').join('; ') + '. Обновите артефакты или не используйте устаревшее evidence.',
        'STALE_EVIDENCE_FILE',
        null,
        { lastWriteAt: freshness.lastWriteAt, stale: freshness.stale },
      );
    }
  }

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
  appendRouteLog(tasksDir, {
    event: completed ? 'completed' : 'stage_advanced',
    taskId: task.id,
    project: task.project,
    status: task.status,
    mode: task.mode,
    stage: task.stage,
    from: stage.id,
    ...(next ? { to: next.id } : {}),
    evidenceKeys: required,
  });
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
 * Отменяет активную задачу (или задачу в ожидании уточнения): закрывает её,
 * обнуляет routeId, отменяет pending approvals и пишет событие в route-log.
 */
export function cancelTask({ tasksDir, taskId, reason = null, cancelledBy = 'user', forbiddenValues = [] } = {}) {
  validateTaskId(taskId);
  if (reason !== null && reason !== undefined && typeof reason !== 'string') {
    throw new UserError('reason отмены должен быть строкой', 'BAD_ARGS');
  }
  const normalizedReason = typeof reason === 'string' ? reason.trim() : '';
  if (normalizedReason.length > 2000) {
    throw new UserError('reason отмены длиннее 2000 символов', 'BAD_ARGS');
  }
  assertNoSecretValues(normalizedReason, forbiddenValues, {
    code: 'SECRET_IN_CANCEL_REASON',
    label: 'reason отмены',
  });
  return withTaskLock(tasksDir, taskId, () => {
    const task = loadTask(tasksDir, taskId);
    if (!['active', 'needs_clarification'].includes(task.status)) {
      throw new UserError(
        `Отменить можно только активную задачу или задачу в ожидании уточнения (сейчас статус: ${task.status}).`,
        'TASK_NOT_ACTIVE',
      );
    }
    const previousRouteId = task.routeId ?? null;
    const cancelledAt = now();
    task.status = 'cancelled';
    task.cancelledAt = cancelledAt;
    task.cancelledBy = cancelledBy;
    if (normalizedReason) task.cancelReason = normalizedReason;
    task.routeId = null;
    task.pendingClarification = null;
    for (const request of task.approvalRequests ?? []) {
      if (!request.resolvedAt && !request.cancelledAt) {
        request.cancelledAt = cancelledAt;
        request.cancelledBy = 'task_cancelled';
      }
    }
    pushHistory(task, 'cancelled', {
      mode: task.mode ?? null,
      stage: task.stage ?? null,
      previousRouteId,
      ...(normalizedReason ? { reason: normalizedReason } : {}),
    });
    saveTask(tasksDir, task);
    mutateGrantStore(tasksDir, task.id, (store) => {
      for (const storedRequest of store.requests) {
        if (storedRequest && !storedRequest.resolvedAt && !storedRequest.cancelledAt) {
          storedRequest.cancelledAt = cancelledAt;
          storedRequest.cancelledBy = 'task_cancelled';
        }
      }
    });
    appendRouteLog(tasksDir, {
      event: 'cancelled',
      taskId: task.id,
      project: task.project,
      status: 'cancelled',
      mode: task.mode ?? null,
      reason: 'task_cancelled',
    });
    return {
      task,
      cancelled: true,
      previousRouteId,
      cancelledAt,
    };
  });
}

/**
 * Блок «что дальше» для task show / get_task: текущий этап, нехватка скиллов,
 * ожидающие approvals и evidence, следующее действие.
 */
export function taskNextStep({ lib, task } = {}) {
  if (!lib || !task || typeof task !== 'object') {
    throw new UserError('taskNextStep требует lib и task', 'BAD_ARGS');
  }
  if (task.status !== 'active') {
    return {
      actionable: false,
      taskId: task.id,
      status: task.status,
      nextAction: {
        kind: task.status === 'completed' ? 'completed' : task.status,
        actionable: false,
        note: task.status === 'completed'
          ? 'Задача завершена; для новой работы создайте новую задачу.'
          : 'Задача не активна; продолжение требует новой задачи или явного решения пользователя.',
      },
      ...(task.pendingClarification ? { pendingClarification: task.pendingClarification } : {}),
    };
  }
  const mode = Object.hasOwn(lib.modes ?? {}, task.mode) ? lib.modes[task.mode] : null;
  if (!mode) throw new UserError(`Задача ссылается на неизвестный режим "${task.mode}"`, 'CORRUPT_TASK');
  const stages = mode.stages ?? [];
  const index = stages.findIndex((stage) => stage.id === task.stage);
  if (index < 0) throw new UserError(`Задача ссылается на неизвестный этап "${task.stage}"`, 'CORRUPT_TASK');
  const stage = stages[index];
  const nextStage = stages[index + 1] ?? null;
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : null;
  const required = [...new Set(stage.requiredEvidence ?? [])];
  const recordedValues = task.evidence?.[stageEvidenceKey(mode.id, stage.id)]?.values ?? {};
  const recordedEvidence = required.filter((key) => Object.prototype.hasOwnProperty.call(recordedValues, key));
  const missingEvidence = required.filter((key) => !Object.prototype.hasOwnProperty.call(recordedValues, key));
  const requiredSkills = Array.isArray(task.requiredSkills) ? task.requiredSkills : [];
  const loadedSkills = Array.isArray(task.loadedSkills) ? task.loadedSkills : [];
  const missingSkills = requiredSkills.filter((id) => !loadedSkills.includes(id));
  const pendingApprovals = (task.approvalRequests ?? [])
    .filter((request) => !request.resolvedAt && !request.cancelledAt)
    .map((request) => ({
      requestId: request.id,
      action: request.action,
      scope: request.scope,
      ...(request.note ? { note: request.note } : {}),
      ...(request.details ? { details: request.details } : {}),
      ...(request.requestedAt ? { requestedAt: request.requestedAt } : {}),
    }));
  const evidenceHints = missingEvidence.map((key) => {
    const allowedCommands = GATEWAY_RESULT_KEYS[key];
    if (allowedCommands) {
      const suggestedCommandId = allowedCommands.find((id) => Object.hasOwn(project?.commands ?? {}, id)) ?? allowedCommands[0];
      return {
        key,
        kind: 'gateway_command',
        allowedCommandIds: allowedCommands,
        suggestedCommandId,
        hint: `advance_task({ commandId: "${suggestedCommandId}" }) — evidence и грант одним вызовом.`,
      };
    }
    return {
      key,
      kind: 'text_or_structured',
      hint: `Передайте "${key}" в advance_task строкой или {type,...}.`,
    };
  });

  let nextAction;
  if (task.pendingClarification) {
    nextAction = {
      kind: 'clarification',
      actionable: true,
      tool: 'route_task',
      args: { taskId: task.id, routeId: task.routeId ?? null },
      note: 'Ответьте на pendingClarification и повторите route_task.',
    };
  } else if (missingSkills.length > 0) {
    nextAction = {
      kind: 'load_skills',
      actionable: true,
      tool: 'get_stage_briefing',
      args: { routeId: task.routeId ?? null },
      missingSkills,
      note: 'Загрузите обязательные скиллы этапа одним вызовом get_stage_briefing или через get_skill для каждого id.',
    };
  } else if (pendingApprovals.length > 0) {
    nextAction = {
      kind: 'await_approval',
      actionable: false,
      pendingRequestIds: pendingApprovals.map((item) => item.requestId),
      note: 'Дождитесь подтверждения пользователя; агент не может выдать grant сам.',
    };
  } else if (missingEvidence.length > 0) {
    nextAction = {
      kind: 'collect_evidence',
      actionable: true,
      tool: 'advance_task',
      args: { taskId: task.id, routeId: task.routeId ?? null, evidence: {} },
      missingEvidence,
      note: 'Соберите недостающее evidence; для gateway-ключей используйте advance_task с commandId или переиспользуйте успешный прогон этапа.',
    };
  } else {
    nextAction = {
      kind: 'advance',
      actionable: true,
      tool: 'advance_task',
      args: { taskId: task.id, routeId: task.routeId ?? null, evidence: {} },
      note: 'Все обязательные evidence этапа записаны; можно сдать этап.',
    };
  }

  return {
    actionable: nextAction.actionable,
    taskId: task.id,
    routeId: task.routeId ?? null,
    project: task.project,
    status: task.status,
    mode: mode.id,
    modeTitle: mode.title,
    stage: stage.id,
    stageTitle: stage.title,
    stageGoal: stage.goal,
    stageIndex: index + 1,
    stagesTotal: stages.length,
    nextStage: nextStage
      ? { id: nextStage.id, title: nextStage.title, goal: nextStage.goal, requiredEvidence: nextStage.requiredEvidence ?? [] }
      : null,
    requiredEvidence: required,
    recordedEvidence,
    missingEvidence,
    evidenceHints,
    requiredSkills,
    loadedSkills,
    missingSkills,
    pendingApprovals,
    nextAction,
  };
}

/**
 * Переход между режимами с проверкой таблицы transitions и требования подтверждения.
 */
function transitionTaskUnlocked({ lib, tasksDir, taskId, toMode, reason, approved = false, area = null, inputs = {}, grant = null, forbiddenValues = [] }) {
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
    approvalGrant = trustedApprovals(tasksDir, taskId).find((item) => item.id === grant.trim()) ?? null;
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
    if (!approvalScopeItems(approvalGrant.scope).some((item) => validScopes.has(item))) {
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

  assertNoSecretValues({ reason: reason.trim(), inputs: mergedInputs }, forbiddenValues, {
    code: 'SECRET_IN_TRANSITION',
    label: 'reason или inputs перехода',
  });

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
    const consumedAt = now();
    approvalGrant.consumedAt = consumedAt;
    approvalGrant.consumedBy = `transition:${fromMode}->${toMode}`;
    const taskGrant = (task.approvals ?? []).find((item) => item.id === approvalGrant.id);
    if (taskGrant) {
      taskGrant.consumedAt = consumedAt;
      taskGrant.consumedBy = approvalGrant.consumedBy;
    }
    consumeTrustedApproval(tasksDir, taskId, approvalGrant.id, approvalGrant.consumedBy);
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
  appendRouteLog(tasksDir, {
    event: 'transitioned',
    taskId: task.id,
    project: task.project,
    status: task.status,
    mode: task.mode,
    stage: task.stage,
    from: fromMode,
    to: toMode,
    ...(approvalGrant ? { grantId: approvalGrant.id } : {}),
  });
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
const MAX_APPROVAL_SUMMARY = 500;
const MAX_APPROVAL_TARGETS = 50;
const MAX_APPROVAL_TARGET_LEN = 300;
const MAX_APPROVAL_DIFF = 20000;
const MAX_PENDING_APPROVALS = 20;

function normalizeApprovalDetails(details) {
  if (details === undefined || details === null) return null;
  if (!isPlainObject(details)) throw new UserError('details подтверждения должен быть объектом', 'INVALID_APPROVAL_DETAILS');
  const allowed = new Set(['summary', 'targets', 'diff']);
  for (const key of Object.keys(details)) {
    if (!allowed.has(key)) {
      throw new UserError(`details подтверждения: неизвестное поле "${key}". Допустимо: summary, targets, diff`, 'INVALID_APPROVAL_DETAILS');
    }
  }
  const normalized = {};
  if (details.summary !== undefined) {
    if (typeof details.summary !== 'string') throw new UserError('details.summary должен быть строкой', 'INVALID_APPROVAL_DETAILS');
    const value = details.summary.trim();
    if (value.length > MAX_APPROVAL_SUMMARY) {
      throw new UserError(`details.summary длиннее ${MAX_APPROVAL_SUMMARY} символов`, 'INVALID_APPROVAL_DETAILS');
    }
    if (value) normalized.summary = value;
  }
  if (details.targets !== undefined) {
    if (!Array.isArray(details.targets) || details.targets.some((item) => typeof item !== 'string')) {
      throw new UserError('details.targets должен быть массивом строк', 'INVALID_APPROVAL_DETAILS');
    }
    if (details.targets.length > MAX_APPROVAL_TARGETS) {
      throw new UserError(`details.targets: не более ${MAX_APPROVAL_TARGETS} элементов`, 'INVALID_APPROVAL_DETAILS');
    }
    const targets = details.targets
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .map((item) => {
        if (item.length > MAX_APPROVAL_TARGET_LEN) {
          throw new UserError(`details.targets: элемент длиннее ${MAX_APPROVAL_TARGET_LEN} символов`, 'INVALID_APPROVAL_DETAILS');
        }
        if (/[\0\r\n]/.test(item)) {
          throw new UserError('details.targets: элементы должны быть без переводов строк', 'INVALID_APPROVAL_DETAILS');
        }
        return item;
      });
    if (targets.length > 0) normalized.targets = targets;
  }
  if (details.diff !== undefined) {
    if (typeof details.diff !== 'string') throw new UserError('details.diff должен быть строкой', 'INVALID_APPROVAL_DETAILS');
    if (details.diff.length > MAX_APPROVAL_DIFF) {
      throw new UserError(`details.diff длиннее ${MAX_APPROVAL_DIFF} символов`, 'INVALID_APPROVAL_DETAILS');
    }
    if (details.diff.trim()) normalized.diff = details.diff;
  }
  return Object.keys(normalized).length > 0 ? normalized : null;
}

function normalizeApprovalAction(action) {
  if (typeof action !== 'string' || !APPROVAL_ACTION_RE.test(action.trim())) {
    throw new UserError(
      'approve требует --action из букв, цифр, ".", "_", ":" или "-" (до 64 символов), например write, local-exec, transition.',
      'ACTION_REQUIRED',
    );
  }
  return action.trim();
}

/**
 * Разбирает scope на элементы списка (запятая/пробел). URL с http(s)://
 * без пробелов остаётся одним элементом.
 */
export function isReusableTestGrant(grant) {
  if (!isPlainObject(grant) || grant.reusable !== true) return false;
  const action = typeof grant.action === 'string' ? grant.action.trim() : '';
  const items = approvalScopeItems(grant.scope);
  if (action === 'test') return true;
  return ['local-exec', 'exec', 'command'].includes(action) && items.includes('test');
}

export function approvalScopeItems(scope) {
  if (typeof scope !== 'string') return [];
  const value = scope.trim();
  if (!value) return [];
  if (/^https?:\/\//i.test(value) && !/\s/.test(value)) return [value];
  let items;
  if (value.includes(',')) {
    items = value.split(',').map((item) => item.trim()).filter(Boolean);
  } else {
    const tokens = value.split(/\s+/).filter(Boolean);
    const safe = /^[A-Za-z0-9._*:/@\\~-]+$/;
    const pathLike = tokens.every((token) => safe.test(token) && /[/*.]/.test(token));
    items = tokens.length > 1 && pathLike ? tokens : [value];
  }
  return [...new Set(items)];
}

function normalizeApprovalScope(scope) {
  if (typeof scope !== 'string') throw new UserError('approve требует непустой --scope (что именно разрешено).', 'SCOPE_REQUIRED');
  const value = scope.trim();
  if (!value || value.length > MAX_APPROVAL_SCOPE || /[\0\r\n]/.test(value)) {
    throw new UserError(
      `approve требует --scope непустой строкой до ${MAX_APPROVAL_SCOPE} символов без переводов строк; допустим список через запятую или пробел (например, "src/, test/a.txt").`,
      'SCOPE_REQUIRED',
    );
  }
  const items = approvalScopeItems(value);
  if (items.length === 0) throw new UserError('approve требует непустой --scope.', 'SCOPE_REQUIRED');
  const canonical = items.join(', ');
  if (canonical.length > MAX_APPROVAL_SCOPE) {
    throw new UserError(`Список scope длиннее ${MAX_APPROVAL_SCOPE} символов.`, 'SCOPE_REQUIRED');
  }
  return canonical;
}

function approvalScopesEqual(left, right) {
  try {
    return normalizeApprovalScope(left) === normalizeApprovalScope(right);
  } catch {
    return left === right;
  }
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
export function requestApproval({ tasksDir, taskId, action, scope, note, details = null, forbiddenValues = [] }) {
  validateTaskId(taskId);
  return withTaskLock(tasksDir, taskId, () => {
    const task = loadTask(tasksDir, taskId);
    if (task.status !== 'active') {
      throw new UserError(`Запросить подтверждение можно только для активной задачи (сейчас статус: ${task.status}).`, 'TASK_NOT_ACTIVE');
    }
    const normalizedAction = normalizeApprovalAction(action);
    const normalizedScope = normalizeApprovalScope(scope);
    const normalizedNote = normalizeApprovalNote(note);
    const normalizedDetails = normalizeApprovalDetails(details);
    assertNoSecretValues({ note: normalizedNote ?? '', details: normalizedDetails }, forbiddenValues, {
      code: 'SECRET_IN_APPROVAL_NOTE',
      label: 'note/detail approvals',
    });
    task.approvalRequests = Array.isArray(task.approvalRequests) ? task.approvalRequests : [];
    const pending = task.approvalRequests.filter((item) => !item.resolvedAt && !item.cancelledAt);
    if (pending.length >= MAX_PENDING_APPROVALS) {
      throw new UserError(`Слишком много ожидающих подтверждений (${pending.length}); попросите пользователя подтвердить или отменить старые.`, 'APPROVAL_REQUEST_LIMIT');
    }
    const duplicate = pending.find((item) => item.action === normalizedAction && approvalScopesEqual(item.scope, normalizedScope));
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
      ...(normalizedDetails ? { details: normalizedDetails } : {}),
    };
    task.approvalRequests.push(request);
    task.updatedAt = now();
    pushHistory(task, 'approval_requested', {
      requestId: request.id,
      action: request.action,
      scope: request.scope,
    });
    saveTaskFile(tasksDir, task);
    mutateGrantStore(tasksDir, taskId, (store) => {
      if (!store.requests.some((item) => item.id === request.id)) store.requests.push({ ...request });
    });
    appendRouteLog(tasksDir, {
      event: 'approval_requested',
      taskId,
      project: task.project,
      mode: task.mode,
      action: normalizedAction,
      scope: normalizedScope,
      requestId: request.id,
    });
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
      const store = readGrantStore(tasksDir, taskId);
      const trusted = store.requests.find((item) => item.id === id);
      task.approvalRequests = Array.isArray(task.approvalRequests) ? task.approvalRequests : [];
      const taskRequest = task.approvalRequests.find((item) => item.id === id);
      if (!trusted) throw new UserError(`Запрос подтверждения "${id}" не найден`, 'APPROVAL_REQUEST_NOT_FOUND');
      if (trusted.resolvedAt) throw new UserError(`Запрос "${id}" уже подтверждён`, 'APPROVAL_REQUEST_USED');
      if (trusted.cancelledAt) throw new UserError(`Запрос "${id}" отменён`, 'APPROVAL_REQUEST_CANCELLED');
      if (trusted.action !== normalizedAction || !approvalScopesEqual(trusted.scope, normalizedScope)) {
        throw new UserError('Параметры approve не совпадают с запросом подтверждения', 'APPROVAL_REQUEST_MISMATCH');
      }
      request = { ...trusted, ...(taskRequest ?? {}) };
      if (taskRequest) Object.assign(taskRequest, { resolvedAt: now() });
    }
    const scopeItems = approvalScopeItems(normalizedScope);
    const reusableTest = normalizedAction === 'test'
      || (['local-exec', 'exec', 'command'].includes(normalizedAction) && scopeItems.includes('test'));
    const approval = {
      id: `apr-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
      action: normalizedAction,
      scope: normalizedScope,
      grantedAt: now(),
      grantedBy,
      routeId: task.routeId ?? null,
      stage: task.stage ?? null,
      ...(reusableTest ? { reusable: true } : {}),
      ...(request ? { requestId: request.id } : {}),
      ...(normalizedNote ? { note: normalizedNote } : {}),
      consumedAt: null,
    };
    task.approvals ??= [];
    task.approvals.push(approval);
    if (request) {
      if (task.approvalRequests) {
        const taskRequest = task.approvalRequests.find((item) => item.id === request.id);
        if (taskRequest) taskRequest.resolvedAt = approval.grantedAt;
      }
    }
    task.updatedAt = now();
    pushHistory(task, 'approval_granted', {
      approvalId: approval.id,
      action: approval.action,
      scope: approval.scope,
      ...(request ? { requestId: request.id } : {}),
    });
    saveTaskFile(tasksDir, task);
    mutateGrantStore(tasksDir, taskId, (store) => {
      store.approvals.push({ ...approval });
      if (request) {
        const storedRequest = store.requests.find((item) => item.id === request.id);
        if (storedRequest) storedRequest.resolvedAt = approval.grantedAt;
      }
    });
    appendRouteLog(tasksDir, {
      event: 'approval_granted',
      taskId,
      project: task.project,
      mode: task.mode,
      approvalId: approval.id,
      action: approval.action,
      scope: approval.scope,
      ...(request ? { requestId: request.id } : {}),
    });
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
    const store = readGrantStore(tasksDir, taskId);
    const trusted = store.requests.find((item) => item.id === id);
    if (!trusted) throw new UserError(`Запрос подтверждения "${id}" не найден`, 'APPROVAL_REQUEST_NOT_FOUND');
    if (trusted.resolvedAt) throw new UserError(`Запрос "${id}" уже подтверждён`, 'APPROVAL_REQUEST_USED');
    if (trusted.cancelledAt) throw new UserError(`Запрос "${id}" уже отклонён`, 'APPROVAL_REQUEST_CANCELLED');
    const request = task.approvalRequests.find((item) => item.id === id) ?? { ...trusted };
    const cancelledAt = now();
    request.cancelledAt = cancelledAt;
    request.cancelledBy = rejectedBy;
    if (normalizedReason) request.cancelReason = normalizedReason;
    task.updatedAt = now();
    pushHistory(task, 'approval_rejected', {
      requestId: request.id,
      action: trusted.action,
      scope: trusted.scope,
      ...(normalizedReason ? { note: normalizedReason } : {}),
    });
    saveTaskFile(tasksDir, task);
    mutateGrantStore(tasksDir, taskId, (current) => {
      const storedRequest = current.requests.find((item) => item.id === id);
      if (storedRequest) {
        storedRequest.cancelledAt = cancelledAt;
        storedRequest.cancelledBy = rejectedBy;
        if (normalizedReason) storedRequest.cancelReason = normalizedReason;
      }
    });
    appendRouteLog(tasksDir, {
      event: 'approval_rejected',
      taskId,
      project: task.project,
      mode: task.mode,
      requestId: id,
      action: trusted.action,
      scope: trusted.scope,
    });
    return { task, request };
  });
}
