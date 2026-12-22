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

export function setPhase(rootDir, phase) {
  if (!PHASES.has(phase)) {
    throw new UserError('Фаза должна быть "plan" или "build".', 'BAD_PHASE');
  }
  const root = path.resolve(rootDir);
  const file = phaseFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = { phase, updatedAt: new Date().toISOString() };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return { ...payload, source: file };
}
