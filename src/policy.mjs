import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './util.mjs';

export const DEFAULT_POLICY = {
  read: {
    allow: ['**'],
    deny: ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/id_rsa', '**/id_rsa.*', '**/.ssh/**'],
  },
  write: {
    allow: ['**'],
    deny: ['.git/**', '**/.git/**', '.agent/modes/**', '**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/id_rsa', '**/id_rsa.*', '**/.ssh/**'],
  },
  exec: {
    allowUnsandboxed: false,
    timeoutMs: 120000,
    maxOutputBytes: 200000,
    allow: ['*'],
    deny: [],
  },
  sandbox: {
    backend: 'auto',
    image: 'node:20-bookworm-slim',
    network: 'none',
    workspaceWritable: false,
  },
  secrets: {
    allow: ['*'],
  },
  phase: {
    unknownExternal: 'block',
  },
};

export function policyFile(rootDir) {
  return path.join(path.resolve(rootDir), '.agent', 'modes', 'policy.json');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const RESERVED_POLICY_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function assertNoReservedPolicyKeys(value, label, trail = '') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoReservedPolicyKeys(item, label, `${trail}[${index}]`));
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (RESERVED_POLICY_KEYS.has(key)) {
      throw new UserError(`${label}: недопустимый ключ политики "${trail ? `${trail}.${key}` : key}"`, 'INVALID_POLICY');
    }
    assertNoReservedPolicyKeys(child, label, trail ? `${trail}.${key}` : key);
  }
}

function validatePolicyLayer(data, label) {
  assertNoReservedPolicyKeys(data, label);
  for (const section of ['read', 'write', 'exec', 'sandbox', 'secrets', 'phase']) {
    if (Object.hasOwn(data, section) && !isPlainObject(data[section])) {
      throw new UserError(`${label}: ${section} должен быть объектом`, 'INVALID_POLICY');
    }
  }
  const stringArray = (value, name) => {
    if (value !== undefined && (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))) {
      throw new UserError(`${label}: ${name} должен быть массивом строк`, 'INVALID_POLICY');
    }
  };
  stringArray(data.read?.allow, 'read.allow');
  stringArray(data.read?.deny, 'read.deny');
  stringArray(data.write?.allow, 'write.allow');
  stringArray(data.write?.deny, 'write.deny');
  stringArray(data.exec?.allow, 'exec.allow');
  stringArray(data.exec?.deny, 'exec.deny');
  stringArray(data.secrets?.allow, 'secrets.allow');
  if (data.exec?.allowUnsandboxed !== undefined && typeof data.exec.allowUnsandboxed !== 'boolean') {
    throw new UserError(`${label}: exec.allowUnsandboxed должен быть boolean`, 'INVALID_POLICY');
  }
  if (
    data.exec?.timeoutMs !== undefined
    && (!Number.isInteger(data.exec.timeoutMs) || data.exec.timeoutMs < 1000)
  ) {
    throw new UserError(`${label}: exec.timeoutMs должен быть целым числом >= 1000`, 'INVALID_POLICY');
  }
  if (
    data.exec?.maxOutputBytes !== undefined
    && (!Number.isInteger(data.exec.maxOutputBytes) || data.exec.maxOutputBytes < 1024)
  ) {
    throw new UserError(`${label}: exec.maxOutputBytes должен быть целым числом >= 1024`, 'INVALID_POLICY');
  }
  if (
    data.sandbox?.backend !== undefined
    && !['auto', 'docker', 'podman', 'none', 'host'].includes(data.sandbox.backend)
  ) {
    throw new UserError(`${label}: sandbox.backend должен быть auto|docker|podman|none|host`, 'INVALID_POLICY');
  }
  if (
    data.sandbox?.image !== undefined
    && (typeof data.sandbox.image !== 'string' || !data.sandbox.image.trim())
  ) {
    throw new UserError(`${label}: sandbox.image должен быть непустой строкой`, 'INVALID_POLICY');
  }
  if (data.sandbox?.network !== undefined && !['none', 'bridge'].includes(data.sandbox.network)) {
    throw new UserError(`${label}: sandbox.network должен быть none|bridge`, 'INVALID_POLICY');
  }
  if (
    data.sandbox?.workspaceWritable !== undefined
    && typeof data.sandbox.workspaceWritable !== 'boolean'
  ) {
    throw new UserError(`${label}: sandbox.workspaceWritable должен быть boolean`, 'INVALID_POLICY');
  }
  if (
    data.phase?.unknownExternal !== undefined
    && !['block', 'allow'].includes(data.phase.unknownExternal)
  ) {
    throw new UserError(`${label}: phase.unknownExternal должен быть block|allow`, 'INVALID_POLICY');
  }
}

function deepMerge(base, override) {
  const result = { ...base };
  for (const [key, value] of Object.entries(override ?? {})) {
    if (isPlainObject(value) && isPlainObject(base?.[key])) result[key] = deepMerge(base[key], value);
    else result[key] = value;
  }
  return result;
}

function validatePolicy(policy, sourceLabel) {
  const strings = (value, name) => {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new UserError(`${sourceLabel}: ${name} должен быть массивом строк`, 'INVALID_POLICY');
    }
  };
  strings(policy.read?.allow ?? [], 'read.allow');
  strings(policy.read?.deny ?? [], 'read.deny');
  strings(policy.write?.allow ?? [], 'write.allow');
  strings(policy.write?.deny ?? [], 'write.deny');
  strings(policy.exec?.allow ?? [], 'exec.allow');
  strings(policy.exec?.deny ?? [], 'exec.deny');
  strings(policy.secrets?.allow ?? [], 'secrets.allow');
  if (typeof policy.exec?.allowUnsandboxed !== 'boolean') {
    throw new UserError(`${sourceLabel}: exec.allowUnsandboxed должен быть boolean`, 'INVALID_POLICY');
  }
  if (!Number.isInteger(policy.exec?.timeoutMs) || policy.exec.timeoutMs < 1000) {
    throw new UserError(`${sourceLabel}: exec.timeoutMs должен быть целым числом >= 1000`, 'INVALID_POLICY');
  }
  if (!Number.isInteger(policy.exec?.maxOutputBytes) || policy.exec.maxOutputBytes < 1024) {
    throw new UserError(`${sourceLabel}: exec.maxOutputBytes должен быть целым числом >= 1024`, 'INVALID_POLICY');
  }
  if (!['auto', 'docker', 'podman', 'none', 'host'].includes(policy.sandbox?.backend)) {
    throw new UserError(`${sourceLabel}: sandbox.backend должен быть auto|docker|podman|none|host`, 'INVALID_POLICY');
  }
  if (typeof policy.sandbox?.image !== 'string' || !policy.sandbox.image.trim()) {
    throw new UserError(`${sourceLabel}: sandbox.image должен быть непустой строкой`, 'INVALID_POLICY');
  }
  if (!['none', 'bridge'].includes(policy.sandbox?.network)) {
    throw new UserError(`${sourceLabel}: sandbox.network должен быть none|bridge`, 'INVALID_POLICY');
  }
  if (typeof policy.sandbox?.workspaceWritable !== 'boolean') {
    throw new UserError(`${sourceLabel}: sandbox.workspaceWritable должен быть boolean`, 'INVALID_POLICY');
  }
  if (!['block', 'allow'].includes(policy.phase?.unknownExternal)) {
    throw new UserError(`${sourceLabel}: phase.unknownExternal должен быть block|allow`, 'INVALID_POLICY');
  }
}

export function loadEffectivePolicy(rootDir, env = process.env) {
  const file = policyFile(rootDir);
  const sources = [{ scope: 'default', path: null }];
  const userFile = env.MODESMITH_POLICY_USER || path.join(os.homedir(), '.modesmith', 'policy.json');
  const definitions = [
    ['server', env.MODESMITH_POLICY_SERVER || null],
    ['user', userFile],
    ['project', file],
    ['environment', env.MODESMITH_POLICY_ENV || null],
    ['session', env.MODESMITH_POLICY_SESSION || null],
  ];
  const layers = [];
  for (const [scope, layerFile] of definitions) {
    if (!layerFile || !fs.existsSync(layerFile)) continue;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(layerFile, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new UserError(`Не удалось прочитать политику ${layerFile}: ${error.message}`, 'INVALID_POLICY');
    }
    if (!isPlainObject(data)) throw new UserError(`${scope}: policy должен быть объектом`, 'INVALID_POLICY');
    validatePolicyLayer(data, `${scope}:${layerFile}`);
    layers.push({ scope, path: layerFile, data });
    sources.push({ scope, path: layerFile });
  }
  let accumulated = {};
  for (const layer of layers) accumulated = deepMerge(accumulated, layer.data);
  const policy = deepMerge(DEFAULT_POLICY, accumulated);
  // Запреты объединяются из всех слоёв: нижний/верхний слой не может снять чужой deny.
  for (const mode of ['read', 'write', 'exec']) {
    const denies = [...(DEFAULT_POLICY[mode]?.deny ?? [])];
    for (const layer of layers) {
      for (const item of layer.data?.[mode]?.deny ?? []) if (!denies.includes(item)) denies.push(item);
    }
    for (const item of policy[mode]?.deny ?? []) if (!denies.includes(item)) denies.push(item);
    policy[mode].deny = denies;
  }
  if (layers.some((layer) => layer.data?.sandbox?.network === 'none')) policy.sandbox.network = 'none';
  if (layers.some((layer) => layer.data?.exec?.allowUnsandboxed === false)) policy.exec.allowUnsandboxed = false;
  if (layers.some((layer) => layer.data?.sandbox?.workspaceWritable === false)) policy.sandbox.workspaceWritable = false;
  if (
    layers.some((layer) => layer.data?.sandbox?.network === 'none')
    && ['host', 'none'].includes(policy.sandbox.backend)
  ) {
    throw new UserError(
      'Политика несовместима: sandbox.network="none" в одном из слоёв запрещает backend host/none (он обошёл бы сетевую и контейнерную изоляцию). Выберите auto|docker|podman.',
      'INVALID_POLICY',
    );
  }
  if (
    layers.some((layer) => layer.data?.sandbox?.network === 'none')
    && policy.exec.allowUnsandboxed === true
  ) {
    throw new UserError(
      'Политика несовместима: явный sandbox.network="none" запрещает exec.allowUnsandboxed=true — при недоступном контейнерном runtime команда ушла бы на хост с обычной сетью.',
      'INVALID_POLICY',
    );
  }
  Object.defineProperty(policy, '_layers', { value: layers, enumerable: false });
  validatePolicy(policy, 'policy');
  return { policy, sources, projectFile: fs.existsSync(file) ? file : null };
}

function layerAllows(policy, check) {
  return (policy?._layers ?? []).every((layer) => check(layer.data ?? {}));
}

function globToRegExp(glob, { caseInsensitive = false } = {}) {
  let out = '';
  const value = String(glob).replace(/\\/g, '/');
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '*') {
      if (value[i + 1] === '*') {
        if (value[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('\\^$+?.()|{}[]'.includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`^${out}$`, caseInsensitive ? 'i' : '');
}

// Windows и macOS по умолчанию имеют регистронезависимую ФС: .ENV и .env — один файл,
// поэтому path-deny правила обязаны совпадать без учёта регистра, иначе default-deny обходится.
const CASE_INSENSITIVE_PATHS = process.platform === 'win32' || process.platform === 'darwin';

function matchesAnyPath(patterns, value) {
  return (patterns ?? []).some((pattern) => globToRegExp(pattern, { caseInsensitive: CASE_INSENSITIVE_PATHS }).test(value));
}

export function matchesAny(patterns, value) {
  return (patterns ?? []).some((pattern) => globToRegExp(pattern).test(value));
}

export function normalizeRelPath(value) {
  return String(value ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

export function evaluatePath(policy, mode, relPath) {
  const normalized = normalizeRelPath(relPath);
  const rules = policy?.[mode];
  if (!rules) return { allowed: false, reason: `unknown_mode:${mode}` };
  if (matchesAnyPath(rules.deny, normalized)) return { allowed: false, reason: 'deny_pattern' };
  if (!matchesAnyPath(rules.allow, normalized)) return { allowed: false, reason: 'not_in_allowlist' };
  if (!layerAllows(policy, (layer) => {
    const allow = layer?.[mode]?.allow;
    return !Array.isArray(allow) || matchesAnyPath(allow, normalized);
  })) return { allowed: false, reason: 'layer_allow_restricted' };
  return { allowed: true, reason: 'allowed' };
}

export function evaluateCommand(policy, { commandId, command = '' }) {
  const rules = policy?.exec ?? {};
  const values = [commandId, command].filter((item) => typeof item === 'string');
  if (values.some((value) => matchesAny(rules.deny, value))) return { allowed: false, reason: 'deny_pattern' };
  if (!values.some((value) => matchesAny(rules.allow, value))) return { allowed: false, reason: 'not_in_allowlist' };
  if (!layerAllows(policy, (layer) => {
    const allow = layer?.exec?.allow;
    return !Array.isArray(allow) || values.some((value) => matchesAny(allow, value));
  })) return { allowed: false, reason: 'layer_allow_restricted' };
  return { allowed: true, reason: 'allowed' };
}

export function evaluateSecret(policy, name) {
  const allowed = matchesAny(policy?.secrets?.allow ?? [], name)
    && layerAllows(policy, (layer) => {
      const allow = layer?.secrets?.allow;
      return !Array.isArray(allow) || matchesAny(allow, name);
    });
  return { allowed, reason: allowed ? 'allowed' : 'not_in_allowlist' };
}
