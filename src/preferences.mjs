import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './util.mjs';

export const PREFERENCE_DEFAULTS = Object.freeze({
  language: 'auto',
  skillsDir: null,
  autoProfile: false,
  statusVerbosity: 'default',
});

const PREFERENCE_KEYS = Object.keys(PREFERENCE_DEFAULTS);
const STATUS_VERBOSITY = new Set(['compact', 'default', 'detailed']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeSkillsDir(value, rootDir) {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw new UserError('preferences.skillsDir должен быть непустой строкой или null', 'INVALID_PREFERENCES');
  }
  let expanded = value.trim();
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(os.homedir(), expanded.slice(1));
  }
  return path.resolve(rootDir, expanded);
}

export function validatePreferences(data, { source = 'preferences', rootDir = process.cwd() } = {}) {
  if (!isPlainObject(data)) {
    throw new UserError(`${source}: preferences должен быть JSON-объектом`, 'INVALID_PREFERENCES');
  }
  const normalized = {};
  for (const [key, value] of Object.entries(data)) {
    if (!PREFERENCE_KEYS.includes(key)) {
      throw new UserError(`${source}: неизвестная настройка "${key}". Допустимо: ${PREFERENCE_KEYS.join(', ')}`, 'INVALID_PREFERENCES');
    }
    if (key === 'language') {
      if (typeof value !== 'string' || !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$|^auto$/.test(value.trim())) {
        throw new UserError(`${source}: language должен быть "auto" или тегом вида ru/en/hi/zh`, 'INVALID_PREFERENCES');
      }
      normalized[key] = value.trim();
    } else if (key === 'skillsDir') {
      normalized[key] = normalizeSkillsDir(value, rootDir);
    } else if (key === 'autoProfile') {
      if (typeof value !== 'boolean') {
        throw new UserError(`${source}: ${key} должен быть boolean`, 'INVALID_PREFERENCES');
      }
      normalized[key] = value;
    } else if (key === 'statusVerbosity') {
      if (!STATUS_VERBOSITY.has(value)) {
        throw new UserError(`${source}: statusVerbosity должен быть compact|default|detailed`, 'INVALID_PREFERENCES');
      }
      normalized[key] = value;
    }
  }
  return normalized;
}

/**
 * Слоистые пользовательские предпочтения: более близкий слой переопределяет
 * значение (в отличие от policy, запреты здесь не кумулятивны).
 * Порядок: default -> server -> user -> project -> environment -> session.
 */
export function loadPreferences({ rootDir = process.cwd(), env = process.env } = {}) {
  const root = path.resolve(rootDir);
  const userFile = env.MODESMITH_PREFERENCES_USER || path.join(os.homedir(), '.modesmith', 'preferences.json');
  const projectFile = path.join(root, '.agent', 'modes', 'preferences.json');
  const definitions = [
    ['server', env.MODESMITH_PREFERENCES_SERVER || null],
    ['user', userFile],
    ['project', projectFile],
    ['environment', env.MODESMITH_PREFERENCES_ENV || null],
    ['session', env.MODESMITH_PREFERENCES_SESSION || null],
  ];
  const sources = [{ scope: 'default', path: null }];
  const layers = [];
  for (const [scope, file] of definitions) {
    if (!file || !fs.existsSync(file)) continue;
    let data;
    try {
      if (scope === 'project') {
        const lstat = fs.lstatSync(file);
        if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 1024 * 1024) {
          throw new Error('preferences проекта должен быть обычным файлом до 1 МиБ');
        }
      }
      data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new UserError(`Не удалось прочитать preferences ${file}: ${error.message}`, 'INVALID_PREFERENCES');
    }
    const validated = validatePreferences(data, { source: `${scope}:${file}`, rootDir: root });
    if (scope === 'project' && validated.skillsDir !== undefined && validated.skillsDir !== null) {
      const rel = path.relative(root, validated.skillsDir);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new UserError(
          `project:${file}: skillsDir проекта должен находиться внутри корня проекта`,
          'INVALID_PREFERENCES',
        );
      }
      let ancestor = validated.skillsDir;
      while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
      const realRoot = fs.realpathSync(root);
      const realAncestor = fs.existsSync(ancestor) ? fs.realpathSync(ancestor) : ancestor;
      const canonical = path.join(realAncestor, path.relative(ancestor, validated.skillsDir));
      if (canonical !== realRoot && !canonical.startsWith(`${realRoot}${path.sep}`)) {
        throw new UserError(
          `project:${file}: skillsDir проекта выходит за пределы корня через символическую ссылку`,
          'INVALID_PREFERENCES',
        );
      }
    }
    layers.push({ scope, path: file, data: validated });
    sources.push({ scope, path: file });
  }
  const effective = {};
  for (const key of PREFERENCE_KEYS) {
    effective[key] = { value: PREFERENCE_DEFAULTS[key], scope: 'default', path: null };
    for (const layer of layers) {
      if (Object.prototype.hasOwnProperty.call(layer.data, key)) {
        effective[key] = { value: layer.data[key], scope: layer.scope, path: layer.path };
      }
    }
  }
  const preferences = Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, effective[key].value]));
  return { preferences, effective, sources, projectFile: fs.existsSync(projectFile) ? projectFile : null };
}
