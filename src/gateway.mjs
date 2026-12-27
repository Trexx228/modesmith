import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';
import { createHash, randomBytes } from 'node:crypto';
import { listTasks, loadTask, saveTask, withTaskLock, assertNoSecretValues, assertTaskSkillsLoaded, taskBackupsDir, trustedApprovals, applyApprovalConsumption, approvalScopeItems } from './tasks.mjs';
import { appendRouteLog } from './route-log.mjs';
import { detectProject } from './registry.mjs';
import { DEFAULT_POLICY, evaluatePath, evaluateNetwork, matchesNetworkScope, isPrivateNetworkHost } from './policy.mjs';
import { redactSecrets } from './exec.mjs';
import { UserError } from './util.mjs';

/**
 * Находит активную задачу по routeId и проверяет разрешение.
 * routeId выдаётся только при сохранённом маршруте (Build); Plan его не создаёт.
 */
export function requireActiveRoute({ tasksDir, routeId, permission = null }) {
  if (typeof routeId !== 'string' || !routeId.trim()) {
    throw new UserError(
      'Действие заблокировано: нет routeId. Сначала вызовите route_task и получите маршрут для задачи.',
      'ROUTE_REQUIRED',
    );
  }
  const task = listTasks(tasksDir).find((item) => item.routeId === routeId);
  if (!task) {
    throw new UserError(
      `routeId "${routeId}" не найден или устарел. Получите новый маршрут через route_task.`,
      'ROUTE_INVALID',
    );
  }
  if (task.status !== 'active') {
    throw new UserError(
      `Задача ${task.id} не активна (статус: ${task.status}); действие по routeId запрещено.`,
      'ROUTE_INACTIVE',
    );
  }
  if (permission) {
    const permissions = task.route?.permissions ?? [];
    if (!permissions.includes(permission)) {
      throw new UserError(
        `Режим "${task.mode}" не разрешает действие "${permission}". Доступно: ${permissions.join(', ') || '(нет)'}.`,
        'PERMISSION_DENIED',
      );
    }
  }
  return task;
}

function ensureInsideRoot(realRoot, candidate, label) {
  if (candidate !== realRoot && !candidate.startsWith(`${realRoot}${path.sep}`)) {
    throw new UserError(`${label} выходит за пределы корня проекта`, 'PATH_OUTSIDE_ROOT');
  }
}

function pathCoveredByScopeItem(item, relPath) {
  if (item === '*') return true;
  if (item.endsWith('/*')) return relPath.startsWith(item.slice(0, -1));
  if (item.endsWith('/')) return relPath.startsWith(item);
  return relPath === item;
}

function matchingApprovalScopeItem(approval, predicate) {
  const used = new Set(Array.isArray(approval?.usedScopes) ? approval.usedScopes : []);
  return approvalScopeItems(approval?.scope).find((item) => !used.has(item) && predicate(item)) ?? null;
}

function validateTextEdits(edits) {
  if (!Array.isArray(edits) || edits.length === 0 || edits.length > 100) {
    throw new UserError('edit_file требует edits — непустой массив до 100 правок {oldText, newText, all?}', 'BAD_ARGS');
  }
  return edits.map((edit, index) => {
    if (!edit || typeof edit !== 'object' || Array.isArray(edit)) {
      throw new UserError(`edit_file: edits[${index}] должен быть объектом {oldText, newText, all?}`, 'BAD_ARGS');
    }
    if (typeof edit.oldText !== 'string' || edit.oldText.length === 0) {
      throw new UserError(`edit_file: edits[${index}].oldText должен быть непустой строкой`, 'BAD_ARGS');
    }
    if (typeof edit.newText !== 'string') {
      throw new UserError(`edit_file: edits[${index}].newText должен быть строкой`, 'BAD_ARGS');
    }
    if (edit.oldText === edit.newText) {
      throw new UserError(`edit_file: edits[${index}] не меняет текст`, 'BAD_ARGS');
    }
    if (edit.all !== undefined && typeof edit.all !== 'boolean') {
      throw new UserError(`edit_file: edits[${index}].all должен быть boolean`, 'BAD_ARGS');
    }
    return { oldText: edit.oldText, newText: edit.newText, all: edit.all === true };
  });
}

function applyTextEdits(source, edits) {
  let text = source;
  for (let index = 0; index < edits.length; index += 1) {
    const { oldText, newText, all } = edits[index];
    const first = text.indexOf(oldText);
    if (first < 0) {
      throw new UserError(`edit_file: oldText правки #${index + 1} не найден в файле`, 'EDIT_NOT_FOUND');
    }
    if (!all) {
      const second = text.indexOf(oldText, first + oldText.length);
      if (second >= 0) {
        throw new UserError(
          `edit_file: oldText правки #${index + 1} встречается несколько раз; добавьте контекст или укажите all:true`,
          'EDIT_AMBIGUOUS',
        );
      }
      text = `${text.slice(0, first)}${newText}${text.slice(first + oldText.length)}`;
    } else {
      text = text.split(oldText).join(newText);
    }
  }
  return text;
}

/**
 * Единственная точка записи файлов через шлюз: требует активный routeId,
 * разрешение write у режима и (если проект требует approval на write) запись approve.
 */
function writeFileViaGatewayUnlocked({
  lib,
  tasksDir,
  routeId,
  relPath,
  content,
  edits = null,
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  forbiddenValues = [],
}) {
  const isEdit = edits !== null && edits !== undefined;
  const operationName = isEdit ? 'edit_file' : 'write_file';
  const normalizedEdits = isEdit ? validateTextEdits(edits) : null;
  if (isEdit && content !== undefined) {
    throw new UserError('edit_file не принимает content; используйте только edits', 'BAD_ARGS');
  }
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw new UserError(`${operationName} требует непустой path`, 'BAD_ARGS');
  }
  if (!isEdit) {
    if (typeof content !== 'string') {
      throw new UserError('write_file требует content строкой', 'BAD_ARGS');
    }
    assertNoSecretValues(content, forbiddenValues, { code: 'SECRET_IN_CONTENT', label: 'содержимом файла' });
  }
  if (relPath.includes('\0')) throw new UserError('path содержит недопустимый символ', 'BAD_ARGS');
  if (path.isAbsolute(relPath)) {
    throw new UserError(`${operationName} принимает только путь относительно корня проекта`, 'PATH_OUTSIDE_ROOT');
  }

  const task = requireActiveRoute({ tasksDir, routeId, permission: 'write' });
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const rootProjectId = boundProjectId ?? detectProject(lib, realRoot, process.env)?.id ?? null;
  if (!rootProjectId) {
    throw new UserError(
      'Не удалось привязать корень записи к проекту. Укажите проект у MCP-сервера или добавьте маркер проекта.',
      'PROJECT_REQUIRED',
    );
  }
  if (task.project !== rootProjectId) {
    throw new UserError(
      `Задача относится к проекту "${task.project}", а корень записи привязан к "${rootProjectId}". Запись запрещена.`,
      'PROJECT_MISMATCH',
    );
  }
  const project = lib?.projects?.[task.project];
  const dest = path.resolve(realRoot, relPath);
  ensureInsideRoot(realRoot, dest, 'Путь');
  if (dest === realRoot) throw new UserError('Нельзя записать файл поверх корня проекта', 'PATH_OUTSIDE_ROOT');

  // Проверяем существующего кандидата и ближайший существующий предок до любых изменений.
  let ancestor = path.dirname(dest);
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const realAncestor = fs.realpathSync(ancestor);
  ensureInsideRoot(realRoot, realAncestor, 'Каталог назначения');
  let canonicalDest = path.join(realAncestor, path.relative(ancestor, dest));
  if (fs.existsSync(dest)) {
    const lstat = fs.lstatSync(dest);
    if (lstat.isSymbolicLink()) {
      throw new UserError('write_file не пишет через символические ссылки', 'PATH_OUTSIDE_ROOT');
    }
    if (lstat.isDirectory()) {
      throw new UserError('write_file не может перезаписать каталог', 'BAD_ARGS');
    }
    canonicalDest = fs.realpathSync(dest);
    ensureInsideRoot(realRoot, canonicalDest, 'Существующий файл');
  }
  ensureInsideRoot(realRoot, canonicalDest, 'Путь');
  if (isEdit && !fs.existsSync(canonicalDest)) {
    throw new UserError(`edit_file: файл "${path.relative(realRoot, canonicalDest).split(path.sep).join('/')}" не найден`, 'NOT_FOUND');
  }
  // Именно канонический путь участвует в проверке политики и approve-scope, а не исходная строка.
  const normalizedInput = path.relative(realRoot, canonicalDest).split(path.sep).join('/');
  const policyDecision = evaluatePath(policy, 'write', normalizedInput);
  if (!policyDecision.allowed) {
    throw new UserError(
      `Запись "${normalizedInput}" запрещена политикой проекта (${policyDecision.reason}).`,
      'POLICY_DENIED',
    );
  }

  const approvalPolicy = project?.approvalPolicy ?? {};
  const writeNeedsApproval =
    approvalPolicy.ownerGate === true || (approvalPolicy.requiresApprovalFor ?? []).includes('write');
  let writeGrant = null;
  let writeScopeItem = null;
  if (writeNeedsApproval) {
    for (const item of trustedApprovals(tasksDir, task.id)) {
      if (item.action !== 'write' || item.consumedAt) continue;
      const matched = matchingApprovalScopeItem(item, (scopeItem) => pathCoveredByScopeItem(scopeItem, normalizedInput));
      if (matched) {
        writeGrant = item;
        writeScopeItem = matched;
        break;
      }
    }
    if (!writeGrant) {
      throw new UserError(
        `Запись "${normalizedInput}" в проекте ${task.project} требует подтверждения пользователя. Вызовите request_approval с action="write" и scope (например, "src/" или список файлов "src/a.txt, test/a.txt"); грант одноразовый, для нескольких файлов перечислите точные пути в одном scope. Затем попросите пользователя выполнить approve --task ${task.id} --request <id> ... и повторите запись.`,
        'APPROVAL_REQUIRED',
        null,
        {
          action: 'write',
          scope: normalizedInput,
          retryable: false,
          grantNote: 'Односоставный scope расходуется одной записью; список точных путей расходуется по одному элементу на файл.',
        },
      );
    }
  }
  assertTaskSkillsLoaded(task);

  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  const realParent = fs.realpathSync(parent);
  ensureInsideRoot(realRoot, realParent, 'Каталог назначения');
  const realDest = path.join(realParent, path.basename(dest));
  ensureInsideRoot(realRoot, realDest, 'Путь');

  // Открываем цель без O_TRUNC, проверяем realpath/inode уже открытого файла и
  // только после этого пишем в fd. Смена родителя/симлинка после проверки не
  // перенаправит контент: fd остаётся на проверенном inode внутри корня.
  const existedBefore = fs.existsSync(realDest);
  if (isEdit && !existedBefore) {
    throw new UserError(`edit_file: файл "${normalizedInput}" не найден`, 'NOT_FOUND');
  }
  const openFlag = fs.constants.O_RDWR
    | (!isEdit && !existedBefore ? (fs.constants.O_CREAT | fs.constants.O_EXCL) : 0)
    | (fs.constants.O_NOFOLLOW ?? 0);
  const writeId = `w-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  let backupRel = null;
  let oldBuffer = null;
  let fd = null;
  let targetDeviceInode = null;
  let contentModified = false;
  let openedNewFile = false;
  try {
    fd = fs.openSync(realDest, openFlag, 0o666);
    openedNewFile = !existedBefore;
    const fstat = fs.fstatSync(fd);
    targetDeviceInode = `${fstat.dev}:${fstat.ino}`;
    const realOpened = fs.realpathSync(realDest);
    ensureInsideRoot(realRoot, realOpened, 'Открытый файл');
    const statOpened = fs.statSync(realOpened);
    if (`${statOpened.dev}:${statOpened.ino}` !== targetDeviceInode) {
      throw new UserError('Целевой файл был подменён во время открытия', 'PATH_OUTSIDE_ROOT');
    }
    const parentCheck = fs.realpathSync(realParent);
    ensureInsideRoot(realRoot, parentCheck, 'Каталог назначения');
    if (existedBefore) {
      const size = fstat.size;
      oldBuffer = Buffer.alloc(size);
      let readOffset = 0;
      while (readOffset < size) {
        const read = fs.readSync(fd, oldBuffer, readOffset, size - readOffset, readOffset);
        if (read <= 0) break;
        readOffset += read;
      }
      oldBuffer = oldBuffer.subarray(0, readOffset);
    }
    if (isEdit) {
      if (!oldBuffer) throw new UserError(`edit_file: файл "${normalizedInput}" не найден`, 'NOT_FOUND');
      if (oldBuffer.includes(0)) throw new UserError('edit_file не редактирует бинарные файлы', 'BAD_ARGS');
      content = applyTextEdits(oldBuffer.toString('utf8'), normalizedEdits);
      assertNoSecretValues(content, forbiddenValues, { code: 'SECRET_IN_CONTENT', label: 'содержимом файла' });
    }
    if (existedBefore) {
      backupRel = `${writeId}.bak`;
      const backupsDir = taskBackupsDir(tasksDir, task.id);
      fs.mkdirSync(backupsDir, { recursive: true });
      const backupPath = path.join(backupsDir, backupRel);
      const backupFd = fs.openSync(backupPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
      try {
        fs.writeFileSync(backupFd, oldBuffer);
      } finally {
        fs.closeSync(backupFd);
      }
    }
    const buffer = Buffer.from(content, 'utf8');
    fs.ftruncateSync(fd, 0);
    contentModified = true;
    let offset = 0;
    while (offset < buffer.length) {
      const written = fs.writeSync(fd, buffer, offset, buffer.length - offset);
      if (written <= 0) throw new UserError('Не удалось записать файл', 'WRITE_FAILED');
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    let restoreError = null;
    if (existedBefore && contentModified && oldBuffer) {
      try {
        writeRestoredFile(realDest, oldBuffer, realRoot);
      } catch (restore) {
        restoreError = restore;
      }
    } else if (!existedBefore && openedNewFile) {
      try {
        if (fs.existsSync(realDest)) fs.rmSync(realDest, { force: true });
      } catch (removeError) {
        restoreError = removeError;
      }
    }
    const backupPath = backupRel ? path.join(taskBackupsDir(tasksDir, task.id), backupRel) : null;
    if (backupPath && !restoreError) {
      try {
        fs.rmSync(backupPath, { force: true });
      } catch {
        // ignore
      }
    }
    if (restoreError) {
      const backupFiles = backupPath && fs.existsSync(backupPath) ? [backupPath] : [];
      throw new UserError(
        `${operationName}: не удалось восстановить "${normalizedInput}" после ошибки записи` + (backupFiles.length > 0 ? `; резервная копия сохранена: ${backupFiles.join(', ')}` : '') + '.',
        'RESTORE_FAILED',
        null,
        { path: normalizedInput, backupFiles, message: restoreError instanceof Error ? restoreError.message : String(restoreError) },
      );
    }
    if (error instanceof UserError) throw error;
    if (error?.code === 'ELOOP') {
      throw new UserError(`${operationName} не пишет через символические ссылки`, 'PATH_OUTSIDE_ROOT');
    }
    if (error?.code === 'ENOENT') {
      throw new UserError(`${operationName}: файл "${normalizedInput}" не найден`, 'NOT_FOUND');
    }
    if (error?.code === 'EEXIST') {
      throw new UserError(`${operationName}: файл "${normalizedInput}" появился во время записи`, 'CONFLICT');
    }
    throw new UserError(
      `${operationName}: не удалось записать файл "${normalizedInput}" (${error?.code ?? 'ERROR'}: ${error?.message ?? String(error)})`,
      'WRITE_FAILED',
    );
  }

  let realAfterWrite;
  try {
    realAfterWrite = fs.realpathSync(realDest);
  } catch {
    throw new UserError('Не удалось подтвердить путь записи внутри корня проекта', 'PATH_OUTSIDE_ROOT');
  }
  ensureInsideRoot(realRoot, realAfterWrite, 'Путь после записи');
  try {
    const after = fs.statSync(realAfterWrite);
    if (`${after.dev}:${after.ino}` !== targetDeviceInode) {
      throw new UserError('Целевой файл был подменён во время записи', 'PATH_OUTSIDE_ROOT');
    }
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Не удалось подтвердить inode записанного файла', 'PATH_OUTSIDE_ROOT');
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const normalizedRel = path.relative(realRoot, realDest).split(path.sep).join('/');
  const oldBytes = oldBuffer ? oldBuffer.length : 0;
  const oldSha256 = oldBuffer ? createHash('sha256').update(oldBuffer).digest('hex') : null;
  task.writes ??= [];
  task.writes.push({
    id: writeId,
    at: new Date().toISOString(),
    routeId,
    path: normalizedRel,
    existed: existedBefore,
    bytes: oldBytes,
    sha256: oldSha256,
    backupFile: backupRel,
    writtenBytes: bytes,
    writtenSha256: sha256,
    rolledBackAt: null,
  });
  if (writeGrant) {
    const consumedBy = `write:${normalizedRel}`;
    applyApprovalConsumption({ task, tasksDir, grant: writeGrant, scopeItem: writeScopeItem, consumedBy });
  }
  task.history ??= [];
  const gatewayEvent = isEdit ? 'gateway_edit' : 'gateway_write';
  const editSummary = isEdit ? { editsCount: normalizedEdits.length } : {};
  task.history.push({
    at: new Date().toISOString(),
    event: gatewayEvent,
    routeId,
    writeId,
    path: normalizedRel,
    bytes,
    sha256,
    ...editSummary,
    ...(writeGrant ? { grantId: writeGrant.id } : {}),
  });
  saveTask(tasksDir, task);
  appendRouteLog(tasksDir, {
    event: gatewayEvent,
    taskId: task.id,
    project: task.project,
    status: task.status,
    mode: task.mode,
    routeId,
    writeId,
    path: normalizedRel,
    bytes,
    sha256,
    ...editSummary,
    ...(writeGrant ? { grantId: writeGrant.id } : {}),
  });

  return {
    taskId: task.id,
    routeId,
    writeId,
    mode: task.mode,
    stage: task.stage,
    path: normalizedRel,
    bytes,
    ...editSummary,
    ...(writeGrant ? { grantId: writeGrant.id } : {}),
  };
}

/**
 * Захватывает блокировку задачи до чтения routeId/записи файла, чтобы
 * параллельные advance/approve/write не теряли изменения друг друга.
 */
export function writeFileViaGateway(args) {
  if (!args || typeof args !== 'object') throw new UserError('writeFileViaGateway требует объект аргументов', 'BAD_ARGS');
  const { tasksDir, routeId } = args;
  if (typeof routeId !== 'string' || !routeId.trim()) return writeFileViaGatewayUnlocked(args);
  const initial = requireActiveRoute({ tasksDir, routeId });
  return withTaskLock(tasksDir, initial.id, () => writeFileViaGatewayUnlocked(args));
}

export function editFileViaGateway(args) {
  if (!args || typeof args !== 'object') throw new UserError('editFileViaGateway требует объект аргументов', 'BAD_ARGS');
  const { tasksDir, routeId, edits } = args;
  if (typeof routeId !== 'string' || !routeId.trim()) return writeFileViaGatewayUnlocked({ ...args, edits });
  const initial = requireActiveRoute({ tasksDir, routeId });
  return withTaskLock(tasksDir, initial.id, () => writeFileViaGatewayUnlocked({ ...args, edits }));
}

/**
 * Откатывает последнюю (или указанную writeId) запись файла, сделанную через
 * write_file: возвращает прежнее содержимое из резервной копии либо удаляет
 * созданный файл. Проверяет путь, policy и целостность резервной копии.
 */
export function rollbackLastWrite({
  lib = null,
  tasksDir,
  taskId,
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  writeId = null,
} = {}) {
  return withTaskLock(tasksDir, taskId, () => {
    const task = loadTask(tasksDir, taskId);
    const writes = Array.isArray(task.writes) ? task.writes : [];
    let entry = null;
    if (writeId !== null && writeId !== undefined) {
      if (typeof writeId !== 'string' || !writeId.trim()) throw new UserError('writeId должен быть непустой строкой', 'BAD_ARGS');
      entry = writes.find((item) => item?.id === writeId.trim()) ?? null;
      if (!entry) throw new UserError(`Запись "${writeId}" не найдена в задаче ${taskId}.`, 'WRITE_NOT_FOUND');
      if (entry.rolledBackAt) throw new UserError(`Запись "${entry.id}" уже откатана.`, 'WRITE_ALREADY_ROLLED_BACK');
    } else {
      entry = [...writes].reverse().find((item) => item && !item.rolledBackAt) ?? null;
      if (!entry) throw new UserError('Для задачи нет записей write_file, доступных для отката.', 'NO_WRITE_TO_ROLLBACK');
    }
    if (typeof entry.path !== 'string' || !entry.path || entry.path.includes('\0')) {
      throw new UserError('Запись задачи повреждена: некорректный путь.', 'CORRUPT_TASK');
    }
    const realRoot = fs.realpathSync(path.resolve(rootDir));
    const rootProjectId = boundProjectId ?? (lib ? detectProject(lib, realRoot, process.env)?.id ?? null : null);
    if (rootProjectId && task.project !== rootProjectId) {
      throw new UserError(
        `Задача относится к проекту "${task.project}", а корень отката привязан к "${rootProjectId}". Откат запрещён.`,
        'PROJECT_MISMATCH',
      );
    }
    const dest = path.resolve(realRoot, entry.path);
    ensureInsideRoot(realRoot, dest, 'Путь отката');
    const parent = path.dirname(dest);
    let ancestor = parent;
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
    ensureInsideRoot(realRoot, fs.realpathSync(ancestor), 'Каталог отката');
    let walk = parent;
    while (walk !== realRoot && walk.startsWith(`${realRoot}${path.sep}`)) {
      if (fs.existsSync(walk) && fs.lstatSync(walk).isSymbolicLink()) {
        throw new UserError('Откат не пишет через символические ссылки', 'PATH_OUTSIDE_ROOT');
      }
      walk = path.dirname(walk);
    }
    fs.mkdirSync(parent, { recursive: true });
    const realParent = fs.realpathSync(parent);
    ensureInsideRoot(realRoot, realParent, 'Каталог отката');
    const realDest = path.join(realParent, path.basename(dest));
    ensureInsideRoot(realRoot, realDest, 'Путь отката');
    if (fs.existsSync(realDest)) {
      const lstat = fs.lstatSync(realDest);
      if (lstat.isSymbolicLink()) throw new UserError('Откат не пишет через символические ссылки', 'PATH_OUTSIDE_ROOT');
      if (lstat.isDirectory()) throw new UserError('Откат не может заменить каталог файлом', 'BAD_ARGS');
    }
    const normalized = path.relative(realRoot, realDest).split(path.sep).join('/');
    const access = evaluatePath(policy, 'write', normalized);
    if (!access.allowed) {
      throw new UserError(`Откат записи "${normalized}" запрещён политикой (${access.reason}).`, 'POLICY_DENIED');
    }
    const backupPath = entry.existed && entry.backupFile
      ? path.join(taskBackupsDir(tasksDir, task.id), entry.backupFile)
      : null;
    if (entry.existed) {
      if (!backupPath || !/^[A-Za-z0-9._-]+\.bak$/.test(entry.backupFile)) {
        throw new UserError('Резервная копия для отката не указана или повреждена.', 'CORRUPT_TASK');
      }
      if (!fs.existsSync(backupPath)) {
        throw new UserError(`Резервная копия "${entry.backupFile}" не найдена.`, 'BACKUP_NOT_FOUND');
      }
      const backupLstat = fs.lstatSync(backupPath);
      if (backupLstat.isSymbolicLink() || !backupLstat.isFile() || backupLstat.size > 16 * 1024 * 1024) {
        throw new UserError('Резервная копия повреждена или является символической ссылкой.', 'BACKUP_CORRUPT');
      }
      const backupFd = fs.openSync(backupPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      let data;
      try {
        const fstat = fs.fstatSync(backupFd);
        if (!fstat.isFile() || fstat.size > 16 * 1024 * 1024) throw new UserError('Резервная копия повреждена.', 'BACKUP_CORRUPT');
        data = fs.readFileSync(backupFd);
      } finally {
        fs.closeSync(backupFd);
      }
      const sha = createHash('sha256').update(data).digest('hex');
      if (data.length !== entry.bytes || sha !== entry.sha256) {
        throw new UserError('Резервная копия не прошла проверку целостности.', 'BACKUP_CORRUPT');
      }
      writeRestoredFile(realDest, data, realRoot);
    } else if (fs.existsSync(realDest)) {
      fs.rmSync(realDest, { force: true });
    }
    if (backupPath && fs.existsSync(backupPath)) fs.rmSync(backupPath, { force: true });
    const at = new Date().toISOString();
    entry.rolledBackAt = at;
    entry.rolledBackBy = 'user';
    task.history ??= [];
    task.history.push({
      at,
      event: 'gateway_rollback',
      routeId: task.routeId,
      writeId: entry.id,
      path: entry.path,
      restored: Boolean(entry.existed),
      bytes: entry.existed ? entry.bytes : 0,
    });
    saveTask(tasksDir, task);
    appendRouteLog(tasksDir, {
      event: 'gateway_rollback',
      taskId: task.id,
      project: task.project,
      status: task.status,
      mode: task.mode,
      routeId: task.routeId,
      writeId: entry.id,
      path: entry.path,
      restored: Boolean(entry.existed),
      bytes: entry.existed ? entry.bytes : 0,
    });
    return {
      taskId: task.id,
      writeId: entry.id,
      path: entry.path,
      restored: Boolean(entry.existed),
      bytes: entry.existed ? entry.bytes : 0,
      rolledBackAt: at,
    };
  });
}

function validateNetworkHeaders(headers) {
  if (headers === undefined || headers === null) return {};
  if (typeof headers !== 'object' || Array.isArray(headers)) {
    throw new UserError('network_request: headers должен быть объектом', 'BAD_ARGS');
  }
  const normalized = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key)) {
      throw new UserError(`network_request: некорректное имя заголовка "${key}"`, 'BAD_ARGS');
    }
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new UserError(`network_request: значение заголовка "${key}" должно быть строкой`, 'BAD_ARGS');
    }
    const text = String(value);
    if (/[\r\n]/.test(text)) throw new UserError(`network_request: перевод строки в заголовке "${key}" запрещён`, 'BAD_ARGS');
    normalized[key] = text;
  }
  return normalized;
}

function serializeNetworkBody(body, headers, maxRequestBytes) {
  if (body === undefined || body === null) return { payload: undefined, bytes: 0, headers };
  let payload;
  let contentTypeSet = false;
  if (typeof body === 'string') {
    payload = body;
  } else if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    payload = Buffer.from(body);
  } else {
    payload = JSON.stringify(body);
    if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
      headers['content-type'] = 'application/json';
      contentTypeSet = true;
    }
  }
  const bytes = typeof payload === 'string' ? Buffer.byteLength(payload, 'utf8') : payload.length;
  if (bytes > maxRequestBytes) {
    throw new UserError(`network_request: тело запроса больше лимита ${maxRequestBytes} байт`, 'NETWORK_REQUEST_TOO_LARGE');
  }
  return { payload, bytes, headers, contentTypeSet };
}

async function readLimitedResponse(response, maxResponseBytes) {
  if (response?.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    let truncated = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.length === 0) continue;
        const buffer = Buffer.from(value);
        const remaining = maxResponseBytes - total;
        if (buffer.length > remaining) {
          if (remaining > 0) chunks.push(buffer.subarray(0, remaining));
          total += Math.max(0, remaining);
          truncated = true;
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          break;
        }
        chunks.push(buffer);
        total += buffer.length;
      }
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // ignore
      }
    }
    return { buffer: Buffer.concat(chunks), truncated };
  }
  const raw = Buffer.from(await response.arrayBuffer());
  if (raw.length > maxResponseBytes) return { buffer: raw.subarray(0, maxResponseBytes), truncated: true };
  return { buffer: raw, truncated: false };
}

function responseHeadersObject(headers) {
  const result = {};
  if (!headers) return result;
  if (typeof headers.entries === 'function') {
    for (const [key, value] of headers.entries()) result[key] = value;
    return result;
  }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) result[key] = String(value);
  }
  return result;
}

function truncateText(value, limit) {
  const text = String(value ?? '');
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function pinnedLookup(address, family) {
  return (hostname, options, callback) => {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    if (opts && opts.all) {
      cb(null, [{ address, family }]);
      return;
    }
    cb(null, address, family);
  };
}

async function resolveNetworkTarget({ hostname, allowPrivateNetworks, lookupImpl = dnsLookup }) {
  const literalFamily = net.isIP(hostname);
  if (literalFamily) {
    if (!allowPrivateNetworks && isPrivateNetworkHost(hostname)) {
      throw new UserError(`Сетевой запрос отклонён: адрес ${hostname} относится к приватной/локальной сети.`, 'POLICY_DENIED');
    }
    return { address: hostname, family: literalFamily, addresses: [{ address: hostname, family: literalFamily }] };
  }
  let resolved;
  try {
    resolved = await lookupImpl(hostname, { all: true, verbatim: true });
  } catch (error) {
    const message = redactSecrets(error?.message ?? String(error), []);
    throw new UserError(`Не удалось разрешить домен "${hostname}": ${message}`, 'NETWORK_REQUEST_FAILED');
  }
  const addresses = (Array.isArray(resolved) ? resolved : (resolved ? [resolved] : []))
    .map((item) => {
      const address = String(item?.address ?? '').trim();
      const family = Number(item?.family) || net.isIP(address);
      return { address, family };
    })
    .filter((item) => item.address && (item.family === 4 || item.family === 6));
  if (addresses.length === 0) {
    throw new UserError(`Домен "${hostname}" не разрешился ни в один IP-адрес.`, 'NETWORK_REQUEST_FAILED');
  }
  if (!allowPrivateNetworks) {
    const blocked = addresses.filter((item) => isPrivateNetworkHost(item.address));
    if (blocked.length > 0) {
      throw new UserError(
        `Домен "${hostname}" разрешается в приватный/локальный адрес (${blocked.map((item) => item.address).join(', ')}); сетевой запрос запрещён политикой.`,
        'POLICY_DENIED',
      );
    }
  }
  const selected = addresses[0];
  return { address: selected.address, family: selected.family, addresses };
}

function performPinnedHttpRequest({
  url,
  method,
  headers,
  body,
  timeoutMs,
  maxResponseBytes,
  pinnedAddress,
  pinnedFamily,
  forbiddenValues = [],
}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const hostname = target.hostname.replace(/^\[|\]$/g, '');
    const transport = target.protocol === 'https:' ? https : http;
    let settled = false;
    let timedOut = false;
    let timer = null;
    let responseBuffer = Buffer.alloc(0);
    let truncated = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const message = redactSecrets(error?.message ?? String(error), forbiddenValues);
      reject(new UserError(
        timedOut
          ? `Сетевой запрос к ${hostname} превысил таймаут ${timeoutMs} мс.`
          : `Сетевой запрос к ${hostname} не выполнен: ${message}`,
        timedOut ? 'NETWORK_TIMEOUT' : 'NETWORK_REQUEST_FAILED',
      ));
    };
    const request = transport.request({
      protocol: target.protocol,
      hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method,
      headers,
      lookup: pinnedLookup(pinnedAddress, pinnedFamily),
      ...(target.protocol === 'https:' ? { servername: hostname } : {}),
    }, (response) => {
      const status = Number(response.statusCode) || 0;
      const headersObject = responseHeadersObject(response.headers);
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: headersObject,
          buffer: responseBuffer,
          truncated,
        });
      };
      response.on('data', (chunk) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = maxResponseBytes - responseBuffer.length;
        if (buffer.length > remaining) {
          if (remaining > 0) responseBuffer = Buffer.concat([responseBuffer, buffer.subarray(0, remaining)]);
          truncated = true;
          finish();
          response.destroy();
          return;
        }
        responseBuffer = Buffer.concat([responseBuffer, buffer]);
      });
      response.on('end', finish);
      response.on('error', fail);
      response.on('aborted', () => fail(new Error('response aborted')));
    });
    timer = setTimeout(() => {
      timedOut = true;
      request.destroy(new Error('timeout'));
    }, timeoutMs);
    request.on('error', fail);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

/**
 * Выполняет HTTP-запрос через шлюз: Build-фаза (в MCP-обработчике), активный
 * routeId, право network/network-request, политика URL/доменов, approval и
 * аудит с редактированием секретов. Редиректы не следуются (redirect: manual).
 */
export async function networkRequestViaGateway({
  lib,
  tasksDir,
  routeId,
  url,
  method = 'GET',
  headers = undefined,
  body = undefined,
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  forbiddenValues = [],
  dnsLookupImpl = dnsLookup,
  timeoutMs = null,
  maxResponseBytes = null,
} = {}) {
  const task = requireActiveRoute({ tasksDir, routeId });
  const permissions = Array.isArray(task.route?.permissions) ? task.route.permissions : [];
  if (!permissions.includes('network') && !permissions.includes('network-request')) {
    throw new UserError(
      `Задача "${task.mode}" не разрешает действие "network-request". Доступно: ${permissions.join(', ') || '(нет)'}.`,
      'PERMISSION_DENIED',
    );
  }
  const normalizedMethod = typeof method === 'string' ? method.trim().toUpperCase() : '';
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(normalizedMethod)) {
    throw new UserError('network_request: method должен быть GET|POST|PUT|DELETE', 'BAD_ARGS');
  }
  if (typeof url !== 'string' || !url.trim()) throw new UserError('network_request требует url', 'BAD_ARGS');
  const networkDecision = evaluateNetwork(policy, url.trim());
  if (!networkDecision.allowed) {
    if (networkDecision.reason === 'invalid_url' || networkDecision.reason === 'unsupported_protocol') {
      throw new UserError(`network_request: некорректный URL (${networkDecision.reason})`, 'BAD_ARGS');
    }
    throw new UserError(`Сетевой запрос запрещён политикой (${networkDecision.reason}).`, 'POLICY_DENIED');
  }

  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const rootProjectId = boundProjectId ?? detectProject(lib, realRoot, process.env)?.id ?? null;
  if (!rootProjectId) {
    throw new UserError(
      'Не удалось привязать задачу к проекту. Запустите проект в MCP-сервере или добавьте маркер проекта.',
      'PROJECT_REQUIRED',
    );
  }
  if (task.project !== rootProjectId) {
    throw new UserError(
      `Задача относится к проекту "${task.project}", а проект шлюза — "${rootProjectId}". Запрос запрещён.`,
      'PROJECT_MISMATCH',
    );
  }
  const project = Object.hasOwn(lib.projects ?? {}, task.project) ? lib.projects[task.project] : undefined;
  if (!project) throw new UserError(`Неизвестный проект "${task.project}"`, 'CORRUPT_TASK');

  const normalizedHeaders = validateNetworkHeaders(headers);
  if (['GET', 'DELETE'].includes(normalizedMethod) && body !== undefined && body !== null) {
    throw new UserError('network_request: GET/DELETE не принимают body', 'BAD_ARGS');
  }
  const networkPolicy = policy.network ?? DEFAULT_POLICY.network;
  const serialized = serializeNetworkBody(body, normalizedHeaders, networkPolicy.maxRequestBytes);
  const allowPrivateNetworks = networkPolicy.allowPrivateNetworks === true;
  const target = await resolveNetworkTarget({
    hostname: networkDecision.hostname,
    allowPrivateNetworks,
    lookupImpl: dnsLookupImpl,
  });

  const approvalPolicy = project.approvalPolicy ?? {};
  const requires = approvalPolicy.requiresApprovalFor ?? [];
  const needsApproval = approvalPolicy.ownerGate === true
    || ['network-request', 'network'].some((item) => requires.includes(item));
  let grant = null;
  let grantScopeItem = null;
  if (needsApproval) {
    for (const item of trustedApprovals(tasksDir, task.id)) {
      if ((item.action !== 'network-request' && item.action !== 'network') || item.consumedAt) continue;
      const matched = matchingApprovalScopeItem(item, (scopeItem) => matchesNetworkScope(scopeItem, networkDecision.url, networkDecision.hostname));
      if (matched) {
        grant = item;
        grantScopeItem = matched;
        break;
      }
    }
    if (!grant) {
      throw new UserError(
        `Сетевой запрос к "${networkDecision.hostname}" требует подтверждения пользователя. Вызови request_approval с action="network-request" и scope="${networkDecision.hostname}" (или "*"), затем владелец выполнит approve --task ${task.id} --request <id> --action network-request --scope ...`,
        'APPROVAL_REQUIRED',
        null,
        { action: 'network-request', scope: networkDecision.hostname, retryable: false },
      );
    }
  }
  assertTaskSkillsLoaded(task);

  if (grant) {
    withTaskLock(tasksDir, task.id, () => {
      const fresh = loadTask(tasksDir, task.id);
      if (fresh.status !== 'active' || fresh.routeId !== routeId) {
        throw new UserError('Задача изменилась во время подготовки сетевого запроса; выполните повторно с актуальным routeId.', 'ROUTE_INVALID');
      }
      const freshTrusted = trustedApprovals(tasksDir, task.id).find((item) => item?.id === grant.id);
      if (!freshTrusted || freshTrusted.consumedAt
        || (grantScopeItem && (freshTrusted.usedScopes ?? []).includes(grantScopeItem))) {
        throw new UserError(`Разрешение "${grant.id}" уже использовано. Создайте новый запрос на подтверждение.`, 'APPROVAL_GRANT_USED');
      }
      const taskGrant = (fresh.approvals ?? []).find((item) => item?.id === grant.id);
      if (!taskGrant || taskGrant.consumedAt) {
        throw new UserError(`Разрешение "${grant.id}" уже использовано. Создайте новый запрос на подтверждение.`, 'APPROVAL_GRANT_USED');
      }
      const consumedBy = `network:${normalizedMethod}:${networkDecision.hostname}`;
      applyApprovalConsumption({ task: fresh, tasksDir, grant: freshTrusted, scopeItem: grantScopeItem, consumedBy });
      fresh.updatedAt = new Date().toISOString();
      saveTask(tasksDir, fresh);
    });
  }

  const effectiveTimeout = Number.isInteger(timeoutMs) ? timeoutMs : networkPolicy.timeoutMs;
  const effectiveMaxResponse = Number.isInteger(maxResponseBytes) ? maxResponseBytes : networkPolicy.maxResponseBytes;
  const startedAt = Date.now();
  let response;
  try {
    response = await performPinnedHttpRequest({
      url: networkDecision.url,
      method: normalizedMethod,
      headers: serialized.headers,
      body: serialized.payload,
      timeoutMs: effectiveTimeout,
      maxResponseBytes: effectiveMaxResponse,
      pinnedAddress: target.address,
      pinnedFamily: target.family,
      forbiddenValues,
    });
  } catch (error) {
    if (error instanceof UserError) throw error;
    const message = redactSecrets(error?.message ?? String(error), forbiddenValues);
    throw new UserError(`Сетевой запрос к ${networkDecision.hostname} не выполнен: ${message}`, 'NETWORK_REQUEST_FAILED');
  }
  const durationMs = Date.now() - startedAt;
  const { buffer: responseBuffer, truncated } = response;
  const rawResponseBody = responseBuffer.toString('utf8');
  const rawResponseHeaders = response.headers ?? {};
  const redactedUrl = truncateText(redactSecrets(networkDecision.url, forbiddenValues), 1000);
  const redactedRequestHeaders = Object.fromEntries(
    Object.entries(serialized.headers).map(([key, value]) => [key, redactSecrets(value, forbiddenValues)]),
  );
  const redactedRequestBody = serialized.payload === undefined
    ? null
    : redactSecrets(typeof serialized.payload === 'string' ? serialized.payload : serialized.payload.toString('utf8'), forbiddenValues);
  const redactedResponseHeaders = Object.fromEntries(
    Object.entries(rawResponseHeaders).map(([key, value]) => [key, redactSecrets(value, forbiddenValues)]),
  );
  const redactedResponseBody = redactSecrets(rawResponseBody, forbiddenValues);
  const responseSha256 = createHash('sha256').update(responseBuffer).digest('hex');

  const savedId = withTaskLock(tasksDir, task.id, () => {
    const fresh = loadTask(tasksDir, task.id);
    if (fresh.status !== 'active' || fresh.routeId !== routeId) {
      throw new UserError('Задача изменилась во время сетевого запроса; результат не записан в аудит. Повторите с актуальным routeId.', 'ROUTE_INVALID');
    }
    fresh.history ??= [];
    fresh.history.push({
      at: new Date().toISOString(),
      event: 'gateway_network',
      routeId,
      method: normalizedMethod,
      url: redactedUrl,
      host: networkDecision.hostname,
      resolvedAddress: target.address,
      status: response.status,
      ok: Boolean(response.ok),
      durationMs,
      requestBytes: serialized.bytes,
      responseBytes: responseBuffer.length,
      responseSha256,
      truncated,
      requestPreview: {
        headers: redactedRequestHeaders,
        body: redactedRequestBody === null ? null : truncateText(redactedRequestBody, 2000),
      },
      responsePreview: truncateText(redactedResponseBody, 4000),
      ...(grant ? { grantId: grant.id } : {}),
    });
    saveTask(tasksDir, fresh);
    appendRouteLog(tasksDir, {
      event: 'gateway_network',
      taskId: fresh.id,
      project: fresh.project,
      status: fresh.status,
      mode: fresh.mode,
      routeId,
      method: normalizedMethod,
      host: networkDecision.hostname,
      resolvedAddress: target.address,
      httpStatus: response.status,
      ok: Boolean(response.ok),
      durationMs,
      responseBytes: responseBuffer.length,
      truncated,
      ...(grant ? { grantId: grant.id } : {}),
    });
    return fresh.id;
  });

  return {
    taskId: savedId,
    routeId,
    method: normalizedMethod,
    url: redactedUrl,
    response: {
      status: response.status,
      ok: Boolean(response.ok),
      headers: redactedResponseHeaders,
      body: redactedResponseBody,
      truncated,
    },
    ...(grant ? { grantId: grant.id } : {}),
  };
}
function buildChangeSetDiff(before, after, relPath, maxLines = 80) {
  const a = String(before ?? '').split(/\r?\n/);
  const b = String(after ?? '').split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA -= 1; endB -= 1; }
  const removed = a.slice(start, endA + 1);
  const added = b.slice(start, endB + 1);
  if (removed.length === 0 && added.length === 0) return { diff: '', addedLines: 0, removedLines: 0 };
  const lines = [
    '--- a/' + relPath,
    '+++ b/' + relPath,
    '@@ -' + (start + 1) + ',' + removed.length + ' +' + (start + 1) + ',' + added.length + ' @@',
    ...removed.slice(0, maxLines).map((line) => '-' + line),
    ...added.slice(0, maxLines).map((line) => '+' + line),
  ];
  if (removed.length > maxLines || added.length > maxLines) lines.push('... diff truncated');
  return { diff: lines.join('\n'), addedLines: added.length, removedLines: removed.length };
}

function validateChangeSetInput(changes) {
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 50) {
    throw new UserError('changes должен быть непустым массивом до 50 изменений {path, content|edits}', 'BAD_ARGS');
  }
  return changes.map((change, index) => {
    if (!change || typeof change !== 'object' || Array.isArray(change)) {
      throw new UserError('changes[' + index + '] должен быть объектом {path, content|edits}', 'BAD_ARGS');
    }
    if (typeof change.path !== 'string' || !change.path.trim()) {
      throw new UserError('changes[' + index + '].path должен быть непустой строкой', 'BAD_ARGS');
    }
    if (change.path.includes('\0')) throw new UserError('changes[' + index + '].path содержит недопустимый символ', 'BAD_ARGS');
    if (path.isAbsolute(change.path)) throw new UserError('changes[' + index + '].path должен быть относительным внутри корня проекта', 'PATH_OUTSIDE_ROOT');
    const hasContent = change.content !== undefined;
    const hasEdits = change.edits !== undefined;
    if (hasContent === hasEdits) throw new UserError('changes[' + index + '] должен содержать ровно одно из полей content или edits', 'BAD_ARGS');
    if (hasContent && typeof change.content !== 'string') throw new UserError('changes[' + index + '].content должен быть строкой', 'BAD_ARGS');
    return { index, rawPath: change.path.trim(), content: hasContent ? change.content : null, edits: hasEdits ? validateTextEdits(change.edits) : null };
  });
}

function resolveChangeSetTarget({ realRoot, policy, change }) {
  const dest = path.resolve(realRoot, change.rawPath);
  ensureInsideRoot(realRoot, dest, 'Путь');
  if (dest === realRoot) throw new UserError('Нельзя записать файл поверх корня проекта', 'PATH_OUTSIDE_ROOT');
  let ancestor = path.dirname(dest);
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const realAncestor = fs.realpathSync(ancestor);
  ensureInsideRoot(realRoot, realAncestor, 'Каталог назначения');
  let canonicalDest = path.join(realAncestor, path.relative(ancestor, dest));
  const existed = fs.existsSync(dest);
  if (existed) {
    const lstat = fs.lstatSync(dest);
    if (lstat.isSymbolicLink()) throw new UserError('Изменения не пишут через символические ссылки', 'PATH_OUTSIDE_ROOT');
    if (lstat.isDirectory()) throw new UserError('Нельзя перезаписать каталог файлом', 'BAD_ARGS');
    canonicalDest = fs.realpathSync(dest);
    ensureInsideRoot(realRoot, canonicalDest, 'Существующий файл');
  }
  ensureInsideRoot(realRoot, canonicalDest, 'Путь');
  if (change.edits && !existed) throw new UserError('edit: файл "' + change.rawPath + '" не найден', 'NOT_FOUND');
  const normalized = path.relative(realRoot, canonicalDest).split(path.sep).join('/');
  const policyDecision = evaluatePath(policy, 'write', normalized);
  if (!policyDecision.allowed) throw new UserError('Запись "' + normalized + '" запрещена политикой проекта (' + policyDecision.reason + ').', 'POLICY_DENIED');
  return { dest, canonicalDest, normalized, existed };
}

function readChangeSetExisting(realRoot, canonicalDest, existed, normalized, requireText) {
  if (!existed) return { oldBuffer: null, oldText: null, deviceInode: null };
  const before = fs.lstatSync(canonicalDest);
  if (before.isSymbolicLink()) throw new UserError('Изменения не читают через символические ссылки', 'PATH_OUTSIDE_ROOT');
  const fd = fs.openSync(canonicalDest, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) throw new UserError('"' + normalized + '" не является файлом', 'BAD_ARGS');
    if (fstat.dev + ':' + fstat.ino !== before.dev + ':' + before.ino) throw new UserError('Файл "' + normalized + '" был подменён во время чтения', 'PATH_OUTSIDE_ROOT');
    const realOpened = fs.realpathSync(canonicalDest);
    ensureInsideRoot(realRoot, realOpened, 'Открытый файл');
    const size = fstat.size;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) { const read = fs.readSync(fd, buffer, offset, size - offset, offset); if (read <= 0) break; offset += read; }
    const data = offset < size ? buffer.subarray(0, offset) : buffer;
    if (requireText && data.includes(0)) throw new UserError('edit не редактирует бинарные файлы', 'BAD_ARGS');
    return { oldBuffer: data, oldText: requireText ? data.toString('utf8') : null, deviceInode: fstat.dev + ':' + fstat.ino };
  } finally { fs.closeSync(fd); }
}

function findWriteGrantForPath(tasksDir, task, normalizedPath, grants = null) {
  const pool = grants ?? trustedApprovals(tasksDir, task.id);
  for (const item of pool) {
    if (item.action !== 'write' || item.consumedAt) continue;
    const matched = matchingApprovalScopeItem(item, (scopeItem) => pathCoveredByScopeItem(scopeItem, normalizedPath));
    if (matched) return { grant: item, scopeItem: matched };
  }
  return null;
}

function prepareChangeSetEntry({ realRoot, policy, change, forbiddenValues }) {
  const target = resolveChangeSetTarget({ realRoot, policy, change });
  const existing = readChangeSetExisting(realRoot, target.canonicalDest, target.existed, target.normalized, Boolean(change.edits));
  const newContent = change.edits ? applyTextEdits(existing.oldText ?? '', change.edits) : change.content;
  assertNoSecretValues(newContent, forbiddenValues, { code: 'SECRET_IN_CONTENT', label: 'содержимым файла' });
  const oldText = existing.oldBuffer ? existing.oldBuffer.toString('utf8') : '';
  const diffInfo = buildChangeSetDiff(oldText, newContent, target.normalized);
  return {
    ...target,
    operation: change.edits ? 'edit' : 'write',
    oldBuffer: existing.oldBuffer,
    deviceInode: existing.deviceInode,
    newBuffer: Buffer.from(newContent, 'utf8'),
    oldSha: existing.oldBuffer ? createHash('sha256').update(existing.oldBuffer).digest('hex') : null,
    newSha: createHash('sha256').update(newContent, 'utf8').digest('hex'),
    addedLines: diffInfo.addedLines,
    removedLines: diffInfo.removedLines,
    diff: diffInfo.diff,
  };
}

export function previewChangesViaGateway({
  lib,
  tasksDir = null,
  routeId = null,
  changes,
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  forbiddenValues = [],
} = {}) {
  const normalizedChanges = validateChangeSetInput(changes);
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  let task = null;
  let project = null;
  const globalBlockers = [];
  const hasRoute = typeof routeId === 'string' && routeId.trim().length > 0;
  if (hasRoute) {
    task = requireActiveRoute({ tasksDir, routeId, permission: 'write' });
    const rootProjectId = boundProjectId ?? detectProject(lib, realRoot, process.env)?.id ?? null;
    if (!rootProjectId) throw new UserError('Не удалось привязать корень к проекту.', 'PROJECT_REQUIRED');
    if (task.project !== rootProjectId) throw new UserError('Задача относится к проекту "' + task.project + '", а корень привязан к "' + rootProjectId + '".', 'PROJECT_MISMATCH');
    project = lib?.projects?.[task.project];
    try { assertTaskSkillsLoaded(task); } catch (error) {
      if (!(error instanceof UserError)) throw error;
      globalBlockers.push({ code: error.code ?? 'SKILL_NOT_LOADED', message: error.message });
    }
  } else if (boundProjectId && lib) {
    project = lib?.projects?.[boundProjectId] ?? null;
  }
  const approvalPolicy = project?.approvalPolicy ?? {};
  const writeNeedsApproval = project ? (approvalPolicy.ownerGate === true || (approvalPolicy.requiresApprovalFor ?? []).includes('write')) : false;
  const grants = task ? trustedApprovals(tasksDir, task.id) : [];
  const missingApprovalPaths = [];
  const preview = [];
  const seen = new Set();
  let totalAdded = 0;
  let totalRemoved = 0;
  let totalOldBytes = 0;
  let totalNewBytes = 0;
  for (const change of normalizedChanges) {
    const entryBlockers = [];
    try {
      const entry = prepareChangeSetEntry({ realRoot, policy, change, forbiddenValues });
      if (seen.has(entry.normalized)) {
        entryBlockers.push({ code: 'DUPLICATE_PATH', message: 'Путь "' + entry.normalized + '" указан в changes несколько раз.' });
      } else {
        seen.add(entry.normalized);
      }
      if (task && writeNeedsApproval && !findWriteGrantForPath(tasksDir, task, entry.normalized, grants)) {
        missingApprovalPaths.push(entry.normalized);
        entryBlockers.push({ code: 'APPROVAL_REQUIRED', message: 'Запись "' + entry.normalized + '" требует подтверждения пользователя.' });
      }
      totalAdded += entry.addedLines;
      totalRemoved += entry.removedLines;
      totalOldBytes += entry.oldBuffer ? entry.oldBuffer.length : 0;
      totalNewBytes += entry.newBuffer.length;
      preview.push({
        path: entry.normalized,
        operation: entry.operation,
        existed: entry.existed,
        oldBytes: entry.oldBuffer ? entry.oldBuffer.length : 0,
        newBytes: entry.newBuffer.length,
        addedLines: entry.addedLines,
        removedLines: entry.removedLines,
        diff: entry.diff,
        blockers: entryBlockers,
      });
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      preview.push({ path: change.rawPath, operation: change.edits ? 'edit' : 'write', existed: null, blockers: [{ code: error.code ?? 'ERROR', message: error.message }] });
    }
  }
  if (missingApprovalPaths.length > 0) {
    const scopeHint = missingApprovalPaths.join(', ');
    globalBlockers.push({
      code: 'APPROVAL_REQUIRED',
      message: 'Для записи нужен один approval: action="write", scope="' + scopeHint + '".',
      details: { action: 'write', scopes: missingApprovalPaths, scopeHint },
    });
  }
  const allBlockers = [...globalBlockers, ...preview.flatMap((item) => item.blockers ?? [])];
  return {
    dryRun: true,
    readOnly: true,
    routeId: hasRoute ? routeId : null,
    changes: preview,
    blockers: globalBlockers,
    approvals: {
      required: Boolean(task && writeNeedsApproval),
      covered: Boolean(task && writeNeedsApproval) && missingApprovalPaths.length === 0,
      missingPaths: missingApprovalPaths,
      ...(missingApprovalPaths.length > 0 ? { scopeHint: missingApprovalPaths.join(', ') } : {}),
    },
    summary: {
      files: normalizedChanges.length,
      ready: allBlockers.length === 0,
      blockers: allBlockers.length,
      addedLines: totalAdded,
      removedLines: totalRemoved,
      oldBytes: totalOldBytes,
      newBytes: totalNewBytes,
      bytesDelta: totalNewBytes - totalOldBytes,
    },
  };
}

function writeRestoredFile(realDest, oldBuffer, realRoot) {
  const parent = path.dirname(realDest);
  const parentReal = fs.realpathSync(parent);
  ensureInsideRoot(realRoot, parentReal, 'Каталог восстановления');
  const target = path.join(parentReal, path.basename(realDest));
  const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW ?? 0), 0o666);
  try {
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) throw new UserError('Цель восстановления не является файлом', 'BAD_ARGS');
    let offset = 0;
    while (offset < oldBuffer.length) {
      const written = fs.writeSync(fd, oldBuffer, offset, oldBuffer.length - offset);
      if (written <= 0) throw new UserError('Не удалось восстановить файл', 'WRITE_FAILED');
      offset += written;
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function applyChangesViaGateway(args = {}) {
  if (!args || typeof args !== 'object') throw new UserError('apply_changes требует объект аргументов', 'BAD_ARGS');
  const { tasksDir, routeId } = args;
  if (typeof routeId !== 'string' || !routeId.trim()) return applyChangesViaGatewayUnlocked(args);
  const initial = requireActiveRoute({ tasksDir, routeId });
  return withTaskLock(tasksDir, initial.id, () => applyChangesViaGatewayUnlocked(args));
}

function applyChangesViaGatewayUnlocked({
  lib,
  tasksDir,
  routeId,
  changes,
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  forbiddenValues = [],
} = {}) {
  const normalizedChanges = validateChangeSetInput(changes);
  const task = requireActiveRoute({ tasksDir, routeId, permission: 'write' });
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const rootProjectId = boundProjectId ?? detectProject(lib, realRoot, process.env)?.id ?? null;
  if (!rootProjectId) throw new UserError('Не удалось привязать корень записи к проекту. Укажите проект у MCP-сервера или добавьте маркер проекта.', 'PROJECT_REQUIRED');
  if (task.project !== rootProjectId) throw new UserError('Задача относится к проекту "' + task.project + '", а корень записи привязан к "' + rootProjectId + '". Запись запрещена.', 'PROJECT_MISMATCH');
  const project = lib?.projects?.[task.project];
  assertTaskSkillsLoaded(task);
  const prepared = [];
  const seen = new Set();
  for (const change of normalizedChanges) {
    const entry = prepareChangeSetEntry({ realRoot, policy, change, forbiddenValues });
    if (seen.has(entry.normalized)) throw new UserError('apply_changes: путь "' + entry.normalized + '" указан несколько раз', 'BAD_ARGS');
    seen.add(entry.normalized);
    prepared.push(entry);
  }
  const approvalPolicy = project?.approvalPolicy ?? {};
  const writeNeedsApproval = approvalPolicy.ownerGate === true || (approvalPolicy.requiresApprovalFor ?? []).includes('write');
  const approvalPairs = [];
  if (writeNeedsApproval) {
    const grants = trustedApprovals(tasksDir, task.id);
    const missing = [];
    for (const entry of prepared) {
      const matched = findWriteGrantForPath(tasksDir, task, entry.normalized, grants);
      if (!matched) missing.push(entry.normalized);
      else approvalPairs.push({ ...matched, path: entry.normalized });
    }
    if (missing.length > 0) {
      const scopeHint = missing.join(', ');
      throw new UserError(
        'Запись ' + missing.map((item) => '"' + item + '"').join(', ') + ' требует подтверждения пользователя. Запросите один approval с action="write" и scope="' + scopeHint + '" (список точных путей), подтвердите и повторите apply_changes.',
        'APPROVAL_REQUIRED',
        null,
        { action: 'write', scopes: missing, scopeHint, retryable: false, grantNote: 'Один approval со списком путей покрывает change set; элементы расходуются только при успехе.' },
      );
    }
  }
  const changeSetId = 'cs-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex');
  const backupsDir = taskBackupsDir(tasksDir, task.id);
  const plan = prepared.map((entry) => ({
    ...entry,
    writeId: 'w-' + Date.now().toString(36) + '-' + randomBytes(4).toString('hex'),
    backupRel: null,
  }));
  const touched = [];
  const cleanupBackups = () => {
    for (const item of plan) {
      if (!item.backupRel) continue;
      try { fs.rmSync(path.join(backupsDir, item.backupRel), { force: true }); } catch { /* ignore */ }
    }
  };
  try {
    if (plan.some((entry) => entry.existed)) fs.mkdirSync(backupsDir, { recursive: true });
    for (const entry of plan) {
      if (!entry.existed) continue;
      entry.backupRel = entry.writeId + '.bak';
      const backupPath = path.join(backupsDir, entry.backupRel);
      const backupFd = fs.openSync(backupPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
      try { fs.writeFileSync(backupFd, entry.oldBuffer); } finally { fs.closeSync(backupFd); }
    }
    for (const entry of plan) {
      const parent = path.dirname(entry.canonicalDest);
      fs.mkdirSync(parent, { recursive: true });
      const realParent = fs.realpathSync(parent);
      ensureInsideRoot(realRoot, realParent, 'Каталог назначения');
      const realDest = path.join(realParent, path.basename(entry.canonicalDest));
      ensureInsideRoot(realRoot, realDest, 'Путь');
      const existsNow = fs.existsSync(realDest);
      if (entry.existed && !existsNow) throw new UserError('Файл "' + entry.normalized + '" исчез во время применения изменений', 'CONFLICT');
      if (!entry.existed && existsNow) throw new UserError('Файл "' + entry.normalized + '" появился во время применения изменений', 'CONFLICT');
      const openFlag = fs.constants.O_RDWR | (entry.existed ? 0 : (fs.constants.O_CREAT | fs.constants.O_EXCL)) | (fs.constants.O_NOFOLLOW ?? 0);
      let fd = null;
      try {
        fd = fs.openSync(realDest, openFlag, 0o666);
        const fstat = fs.fstatSync(fd);
        if (!fstat.isFile()) throw new UserError('"' + entry.normalized + '" не является файлом', 'BAD_ARGS');
        const devIno = fstat.dev + ':' + fstat.ino;
        const realOpened = fs.realpathSync(realDest);
        ensureInsideRoot(realRoot, realOpened, 'Открытый файл');
        const statOpened = fs.statSync(realOpened);
        if (statOpened.dev + ':' + statOpened.ino !== devIno) throw new UserError('Целевой файл был подменён во время открытия', 'PATH_OUTSIDE_ROOT');
        if (entry.existed) {
          if (devIno !== entry.deviceInode) throw new UserError('Файл "' + entry.normalized + '" был подменён после подготовки изменений', 'CONFLICT');
          const currentBuffer = Buffer.alloc(fstat.size);
          let readOffset = 0;
          while (readOffset < fstat.size) {
            const read = fs.readSync(fd, currentBuffer, readOffset, fstat.size - readOffset, readOffset);
            if (read <= 0) break;
            readOffset += read;
          }
          const currentSha = createHash('sha256').update(currentBuffer.subarray(0, readOffset)).digest('hex');
          if (currentSha !== entry.oldSha) throw new UserError('Файл "' + entry.normalized + '" изменён после подготовки изменений; повторите preview_changes и apply_changes', 'CONFLICT');
        }
        touched.push({ entry, realDest });
        fs.ftruncateSync(fd, 0);
        let offset = 0;
        while (offset < entry.newBuffer.length) {
          const written = fs.writeSync(fd, entry.newBuffer, offset, entry.newBuffer.length - offset);
          if (written <= 0) throw new UserError('Не удалось записать файл', 'WRITE_FAILED');
          offset += written;
        }
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        const afterReal = fs.realpathSync(realDest);
        ensureInsideRoot(realRoot, afterReal, 'Путь после записи');
        const afterStat = fs.statSync(afterReal);
        if (afterStat.dev + ':' + afterStat.ino !== devIno) throw new UserError('Целевой файл был подменён во время записи', 'PATH_OUTSIDE_ROOT');
      } catch (error) {
        if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
        throw error;
      }
    }
  } catch (error) {
    const restoreFailures = [];
    for (const item of [...touched].reverse()) {
      try {
        if (item.entry.existed) writeRestoredFile(item.realDest, item.entry.oldBuffer, realRoot);
        else fs.rmSync(item.realDest, { force: true });
      } catch (restoreError) {
        restoreFailures.push({ path: item.entry.normalized, backupFile: item.entry.backupRel, message: restoreError instanceof Error ? restoreError.message : String(restoreError) });
      }
    }
    if (restoreFailures.length > 0) {
      const backupPaths = plan.filter((entry) => entry.backupRel).map((entry) => path.join(backupsDir, entry.backupRel));
      throw new UserError(
        'apply_changes: не удалось восстановить ' + restoreFailures.map((item) => item.path).join(', ') + '; резервные копии сохранены для ручного восстановления: ' + backupPaths.join(', '),
        'RESTORE_FAILED',
        null,
        { failedPaths: restoreFailures, backupFiles: backupPaths },
      );
    }
    cleanupBackups();
    if (error?.code === 'ELOOP') throw new UserError('apply_changes не пишет через символические ссылки', 'PATH_OUTSIDE_ROOT');
    if (error instanceof UserError) throw error;
    throw new UserError('apply_changes: не удалось применить изменения (' + (error?.code ?? 'ERROR') + ': ' + (error?.message ?? String(error)) + ')', 'WRITE_FAILED');
  }
  const at = new Date().toISOString();
  task.writes ??= [];
  for (const entry of plan) {
    task.writes.push({
      id: entry.writeId,
      changeSetId,
      at,
      routeId,
      path: entry.normalized,
      existed: entry.existed,
      bytes: entry.oldBuffer ? entry.oldBuffer.length : 0,
      sha256: entry.oldSha,
      backupFile: entry.backupRel,
      writtenBytes: entry.newBuffer.length,
      writtenSha256: entry.newSha,
      rolledBackAt: null,
    });
  }
  const consumedKeys = new Set();
  for (const pair of approvalPairs) {
    const key = pair.grant.id + '\u0000' + pair.scopeItem;
    if (consumedKeys.has(key)) continue;
    consumedKeys.add(key);
    applyApprovalConsumption({ task, tasksDir, grant: pair.grant, scopeItem: pair.scopeItem, consumedBy: 'changes:' + changeSetId });
  }
  const grantIds = [...new Set(approvalPairs.map((pair) => pair.grant.id))];
  const filesSummary = plan.map((entry) => ({
    path: entry.normalized,
    writeId: entry.writeId,
    operation: entry.operation,
    bytes: entry.newBuffer.length,
    sha256: entry.newSha,
    addedLines: entry.addedLines,
    removedLines: entry.removedLines,
  }));
  task.history ??= [];
  task.history.push({
    at,
    event: 'gateway_changes',
    routeId,
    changeSetId,
    files: filesSummary,
    ...(grantIds.length > 0 ? { grantIds } : {}),
  });
  saveTask(tasksDir, task);
  appendRouteLog(tasksDir, {
    event: 'gateway_changes',
    taskId: task.id,
    project: task.project,
    status: task.status,
    mode: task.mode,
    routeId,
    changeSetId,
    files: filesSummary,
    ...(grantIds.length > 0 ? { grantIds } : {}),
  });
  return {
    taskId: task.id,
    routeId,
    changeSetId,
    mode: task.mode,
    stage: task.stage,
    changes: filesSummary,
    ...(grantIds.length > 0 ? { grantIds } : {}),
  };
}

export function rollbackChangeSet({
  lib = null,
  tasksDir,
  taskId,
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  changeSetId = null,
} = {}) {
  if (typeof changeSetId !== 'string' || !changeSetId.trim()) throw new UserError('changeSetId должен быть непустой строкой', 'BAD_ARGS');
  const wanted = changeSetId.trim();
  const task = loadTask(tasksDir, taskId);
  const entries = (Array.isArray(task.writes) ? task.writes : []).filter((item) => item?.changeSetId === wanted);
  if (entries.length === 0) throw new UserError('Change set "' + wanted + '" не найден в задаче ' + taskId + '.', 'WRITE_NOT_FOUND');
  const pending = entries.filter((item) => !item.rolledBackAt).reverse();
  if (pending.length === 0) throw new UserError('Change set "' + wanted + '" уже откатан.', 'WRITE_ALREADY_ROLLED_BACK');
  const results = [];
  for (const entry of pending) {
    results.push(rollbackLastWrite({ lib, tasksDir, taskId, rootDir, boundProjectId, policy, writeId: entry.id }));
  }
  return { taskId, changeSetId: wanted, rolledBack: results.length, entries: results };
}
