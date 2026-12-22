import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { listTasks, saveTask, withTaskLock, assertNoSecretValues } from './tasks.mjs';
import { detectProject } from './registry.mjs';
import { DEFAULT_POLICY, evaluatePath } from './policy.mjs';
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

function approvalCoversPath(approval, relPath) {
  const scope = approval.scope;
  if (scope === '*') return true;
  if (scope.endsWith('/')) return relPath.startsWith(scope);
  return relPath === scope;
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
  rootDir = process.cwd(),
  boundProjectId = null,
  policy = DEFAULT_POLICY,
  forbiddenValues = [],
}) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw new UserError('write_file требует непустой path', 'BAD_ARGS');
  }
  if (typeof content !== 'string') {
    throw new UserError('write_file требует content строкой', 'BAD_ARGS');
  }
  assertNoSecretValues(content, forbiddenValues, { code: 'SECRET_IN_CONTENT', label: 'содержимом файла' });
  if (relPath.includes('\0')) throw new UserError('path содержит недопустимый символ', 'BAD_ARGS');
  if (path.isAbsolute(relPath)) {
    throw new UserError('write_file принимает только путь относительно корня проекта', 'PATH_OUTSIDE_ROOT');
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
  if (writeNeedsApproval) {
    writeGrant = (task.approvals ?? []).find(
      (item) => item.action === 'write' && approvalCoversPath(item, normalizedInput),
    );
    if (!writeGrant) {
      throw new UserError(
        `Запись "${normalizedInput}" в проекте ${task.project} требует подтверждения пользователя. Вызовите request_approval с action="write" и scope (например, "src/" или "*"), затем попросите пользователя выполнить approve --task ${task.id} --request <id> ... и повторите запись.`,
        'APPROVAL_REQUIRED',
      );
    }
  }

  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  const realParent = fs.realpathSync(parent);
  ensureInsideRoot(realRoot, realParent, 'Каталог назначения');
  const realDest = path.join(realParent, path.basename(dest));
  ensureInsideRoot(realRoot, realDest, 'Путь');

  // Контент сначала пишется во временный файл, открытый O_EXCL|O_NOFOLLOW и
  // проверенный по realpath+inode; затем атомарно заменяет целевой файл.
  const tmpPath = path.join(realParent, `.modesmith-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
  const openFlag = fs.constants.O_WRONLY
    | fs.constants.O_CREAT
    | fs.constants.O_EXCL
    | (fs.constants.O_NOFOLLOW ?? 0);
  let fd = null;
  let tempDeviceInode = null;
  try {
    fd = fs.openSync(tmpPath, openFlag, 0o666);
    const fstat = fs.fstatSync(fd);
    tempDeviceInode = `${fstat.dev}:${fstat.ino}`;
    const realTmp = fs.realpathSync(tmpPath);
    ensureInsideRoot(realRoot, realTmp, 'Временный файл');
    const statTmp = fs.statSync(realTmp);
    if (`${statTmp.dev}:${statTmp.ino}` !== tempDeviceInode) {
      throw new UserError('Временный файл был подменён во время записи', 'PATH_OUTSIDE_ROOT');
    }
    const buffer = Buffer.from(content, 'utf8');
    let offset = 0;
    while (offset < buffer.length) {
      const written = fs.writeSync(fd, buffer, offset, buffer.length - offset);
      if (written <= 0) throw new UserError('Не удалось записать файл', 'WRITE_FAILED');
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    const parentBeforeRename = fs.realpathSync(realParent);
    ensureInsideRoot(realRoot, parentBeforeRename, 'Каталог назначения');
    try {
      fs.renameSync(tmpPath, realDest);
    } catch (renameError) {
      // На Windows rename поверх существующего файла может быть запрещён.
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(renameError?.code)) throw renameError;
      if (fs.existsSync(realDest) && fs.lstatSync(realDest).isSymbolicLink()) {
        throw new UserError('write_file не пишет через символические ссылки', 'PATH_OUTSIDE_ROOT');
      }
      fs.rmSync(realDest, { force: true });
      fs.renameSync(tmpPath, realDest);
    }
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore
    }
    if (error?.code === 'ELOOP') {
      throw new UserError('write_file не пишет через символические ссылки', 'PATH_OUTSIDE_ROOT');
    }
    throw error;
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
    if (`${after.dev}:${after.ino}` !== tempDeviceInode) {
      throw new UserError('Целевой файл был подменён во время записи', 'PATH_OUTSIDE_ROOT');
    }
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Не удалось подтвердить inode записанного файла', 'PATH_OUTSIDE_ROOT');
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const normalizedRel = path.relative(realRoot, realDest).split(path.sep).join('/');
  task.history ??= [];
  task.history.push({
    at: new Date().toISOString(),
    event: 'gateway_write',
    routeId,
    path: normalizedRel,
    bytes,
    sha256,
    ...(writeGrant ? { grantId: writeGrant.id } : {}),
  });
  saveTask(tasksDir, task);

  return {
    taskId: task.id,
    routeId,
    mode: task.mode,
    stage: task.stage,
    path: normalizedRel,
    bytes,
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
