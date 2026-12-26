import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { UserError } from './util.mjs';

export const PHASES = new Set(['plan', 'build']);

export function phaseFile(rootDir) {
  return path.join(path.resolve(rootDir), '.agent', 'modes', 'phase.json');
}

/**
 * Fallback-файл фазы внутри репозитория можно подменить коммитом (build
 * включает изменяющие инструменты). Если основной файл отслеживается git,
 * он игнорируется, а фаза читается/пишется из локального phase.local.json.
 */
export function isPhaseFileTrackedByGit(rootDir, file = phaseFile(rootDir)) {
  const root = path.resolve(rootDir);
  const rel = path.relative(root, path.resolve(file)).split(path.sep).join('/');
  if (!rel || rel.startsWith('..')) return false;
  const result = spawnSync('git', ['-C', root, 'ls-files', '--error-unmatch', '--', rel], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
  });
  return !result.error && result.status === 0;
}

function localPhaseFile(rootDir) {
  return path.join(path.resolve(rootDir), '.agent', 'modes', 'phase.local.json');
}

function assertSafePhasePath(rootDir, file) {
  const root = path.resolve(rootDir);
  const target = path.resolve(file);
  let current = target;
  while (true) {
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new UserError(`Путь фазы ${target} проходит через символическую ссылку.`, 'CORRUPT_PHASE');
      }
    } catch (error) {
      if (error instanceof UserError) throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const realRoot = fs.realpathSync(root);
  let ancestor = path.dirname(target);
  while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
  const realAncestor = fs.realpathSync(ancestor);
  const canonical = path.join(realAncestor, path.relative(ancestor, target));
  if (canonical !== realRoot && !canonical.startsWith(`${realRoot}${path.sep}`)) {
    throw new UserError(`Путь фазы ${target} выходит за пределы корня проекта.`, 'CORRUPT_PHASE');
  }
  return canonical;
}

function userPhaseFile(rootDir) {
  const base = process.env.MODESMITH_PHASE_DIR || path.join(os.homedir(), '.modesmith', 'phase');
  const key = createHash('sha256').update(fs.realpathSync(path.resolve(rootDir))).digest('hex').slice(0, 24);
  return path.join(path.resolve(base), `${key}.json`);
}

function activePhaseFile(rootDir) {
  const main = phaseFile(rootDir);
  if (!isPhaseFileTrackedByGit(rootDir, main)) return assertSafePhasePath(rootDir, main);
  const local = localPhaseFile(rootDir);
  if (!isPhaseFileTrackedByGit(rootDir, local)) return assertSafePhasePath(rootDir, local);
  return userPhaseFile(rootDir);
}

function readPhaseFile(file) {
  if (!fs.existsSync(file)) return { phase: 'plan', source: 'default' };
  let lstat;
  try {
    lstat = fs.lstatSync(file);
  } catch {
    return { phase: 'plan', source: 'default' };
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new UserError(`Файл фазы ${file} должен быть обычным файлом`, 'CORRUPT_PHASE');
  }
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!PHASES.has(data.phase)) throw new Error('phase должен быть plan или build');
    return { phase: data.phase, source: file, updatedAt: data.updatedAt ?? null };
  } catch (error) {
    throw new UserError(`Файл фазы ${file} повреждён: ${error.message}`, 'CORRUPT_PHASE');
  }
}

export function getPhase(rootDir) {
  const main = phaseFile(rootDir);
  const tracked = isPhaseFileTrackedByGit(rootDir, main);
  const file = activePhaseFile(rootDir);
  const result = readPhaseFile(file);
  return tracked && result.source === 'default' ? { ...result, ignoredTrackedPhase: true } : result;
}

/**
 * Разрешает активную фазу: сначала внешний владелец (BB/OpenCode) из capability
 * detection, и только при его отсутствии — встроенный fallback phase.json.
 */
export function resolvePhase(rootDir, capabilities = null) {
  const external = capabilities?.capabilities?.phase ?? capabilities?.phase ?? null;
  if (external && external.external === true) {
    return {
      phase: external.phase ?? 'external',
      owner: external.owner,
      mode: external.mode,
      source: external.source,
      external: true,
      detail: external.detail,
    };
  }
  const local = getPhase(rootDir);
  return { ...local, owner: 'modesmith', mode: 'fallback', external: false };
}

/**
 * Можно ли сейчас изменять файлы/выполнять изменяющие действия.
 * Достоверный build разрешён всегда; внешний plan блокирует всегда.
 * Неизвестная внешняя фаза по умолчанию блокируется (fail-closed), но
 * политика может делегировать её среде: phase.unknownExternal = "allow".
 */
export function phaseAllowsBuild(resolvedPhase, policy = null) {
  if (!resolvedPhase) return false;
  if (resolvedPhase.phase === 'build') return true;
  if (resolvedPhase.external && policy?.phase?.unknownExternal === 'allow') {
    return resolvedPhase.phase !== 'plan';
  }
  return false;
}

export function setPhase(rootDir, phase, capabilities = null) {
  if (!PHASES.has(phase)) {
    throw new UserError('Фаза должна быть "plan" или "build".', 'BAD_PHASE');
  }
  const external = capabilities?.capabilities?.phase ?? capabilities?.phase ?? null;
  if (external && external.external === true) {
    throw new UserError(
      external.owner === 'env'
        ? `Фаза задана через AGENT_MODES_PHASE=${external.phase ?? 'external'}; локальный phase set не применяется. Измените AGENT_MODES_PHASE в окружении MCP-сервера.`
        : `Фаза управляется внешней средой (${external.owner}); локальный phase set не применяется. Переключайте Plan/Build средствами ${external.owner}.`,
      'PHASE_MANAGED_EXTERNALLY',
    );
  }
  const root = path.resolve(rootDir);
  let file = activePhaseFile(root);
  if (file.startsWith(root + path.sep)) {
    file = assertSafePhasePath(root, file);
  } else if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    throw new UserError(`Файл фазы ${file} не может быть символической ссылкой`, 'CORRUPT_PHASE');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    throw new UserError(`Файл фазы ${file} не может быть символической ссылкой`, 'CORRUPT_PHASE');
  }
  const payload = { phase, updatedAt: new Date().toISOString() };
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return { ...payload, source: file, owner: 'modesmith', mode: 'fallback', external: false };
}
