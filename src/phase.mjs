import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './util.mjs';

export const PHASES = new Set(['plan', 'build']);

export function phaseFile(rootDir) {
  return path.join(path.resolve(rootDir), '.agent', 'modes', 'phase.json');
}

export function getPhase(rootDir) {
  const file = phaseFile(rootDir);
  if (!fs.existsSync(file)) return { phase: 'plan', source: 'default' };
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!PHASES.has(data.phase)) throw new Error('phase должен быть plan или build');
    return { phase: data.phase, source: file, updatedAt: data.updatedAt ?? null };
  } catch (error) {
    throw new UserError(`Файл фазы ${file} повреждён: ${error.message}`, 'CORRUPT_PHASE');
  }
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
      `Фаза управляется внешней средой (${external.owner}); локальный phase set не применяется. Переключайте Plan/Build средствами ${external.owner}.`,
      'PHASE_MANAGED_EXTERNALLY',
    );
  }
  const root = path.resolve(rootDir);
  const file = phaseFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = { phase, updatedAt: new Date().toISOString() };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return { ...payload, source: file, owner: 'modesmith', mode: 'fallback', external: false };
}
