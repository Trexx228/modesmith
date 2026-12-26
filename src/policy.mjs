import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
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
    timeoutMs: 120000,
    maxOutputBytes: 200000,
    allow: [],
    deny: [],
    isolation: 'auto',
    containerImage: 'node:22-bookworm-slim',
    containerNetwork: 'none',
  },
  secrets: {
    allow: ['*'],
  },
  network: {
    allow: [],
    deny: [],
    timeoutMs: 15000,
    maxRequestBytes: 1024 * 1024,
    maxResponseBytes: 1024 * 1024,
    allowPrivateNetworks: false,
  },
  phase: {
    unknownExternal: 'block',
  },
};

export function policyFile(rootDir) {
  return path.join(path.resolve(rootDir), '.agent', 'modes', 'policy.json');
}

/**
 * Добавляет exec.isolation в существующий project policy, не перезаписывая
 * явно выбранный режим. Проекты без policy.json получают default auto из
 * DEFAULT_POLICY. Dry-run по умолчанию.
 */
export function migrateProjectIsolation({ rootDir = process.cwd(), mode = 'auto', dryRun = true } = {}) {
  if (!['none', 'docker', 'auto'].includes(mode)) {
    throw new UserError('migrate-isolation: mode должен быть none|docker|auto', 'BAD_ARGS');
  }
  const root = path.resolve(rootDir);
  const file = policyFile(root);
  if (!fs.existsSync(file)) {
    return { ok: true, dryRun: Boolean(dryRun), file, changed: false, wouldChange: false, reason: 'NO_PROJECT_POLICY', isolation: mode };
  }
  const lstat = fs.lstatSync(file);
  if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 1024 * 1024) {
    throw new UserError('policy проекта должен быть обычным файлом до 1 МиБ', 'INVALID_POLICY');
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Не удалось прочитать политику ${file}: ${error.message}`, 'INVALID_POLICY');
  }
  if (!isPlainObject(data)) throw new UserError('policy должен быть объектом', 'INVALID_POLICY');
  if (data.exec?.isolation !== undefined) {
    return { ok: true, dryRun: Boolean(dryRun), file, changed: false, wouldChange: false, reason: 'ALREADY_SET', currentIsolation: data.exec.isolation, isolation: mode };
  }
  const next = {
    ...data,
    exec: {
      ...(isPlainObject(data.exec) ? data.exec : {}),
      isolation: mode,
    },
  };
  validatePolicyLayer(next, `project:${file}`);
  if (!dryRun) {
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  }
  return { ok: true, dryRun: Boolean(dryRun), file, changed: !dryRun, wouldChange: true, previousIsolation: null, isolation: mode };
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
  for (const section of ['read', 'write', 'exec', 'secrets', 'network', 'phase']) {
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
  stringArray(data.network?.allow, 'network.allow');
  stringArray(data.network?.deny, 'network.deny');
  if (data.network?.allowPrivateNetworks !== undefined && typeof data.network.allowPrivateNetworks !== 'boolean') {
    throw new UserError(`${label}: network.allowPrivateNetworks должен быть boolean`, 'INVALID_POLICY');
  }
  if (
    data.network?.timeoutMs !== undefined
    && (!Number.isInteger(data.network.timeoutMs) || data.network.timeoutMs < 1000)
  ) {
    throw new UserError(`${label}: network.timeoutMs должен быть целым числом >= 1000`, 'INVALID_POLICY');
  }
  for (const [name, minimum] of [['maxRequestBytes', 1024], ['maxResponseBytes', 1024]]) {
    if (
      data.network?.[name] !== undefined
      && (!Number.isInteger(data.network[name]) || data.network[name] < minimum)
    ) {
      throw new UserError(`${label}: network.${name} должен быть целым числом >= ${minimum}`, 'INVALID_POLICY');
    }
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
  if (data.exec?.isolation !== undefined && !['none', 'docker', 'auto'].includes(data.exec.isolation)) {
    throw new UserError(`${label}: exec.isolation должен быть none|docker|auto`, 'INVALID_POLICY');
  }
  if (
    data.exec?.containerImage !== undefined
    && (typeof data.exec.containerImage !== 'string' || !data.exec.containerImage.trim() || data.exec.containerImage.length > 300)
  ) {
    throw new UserError(`${label}: exec.containerImage должен быть непустой строкой до 300 символов`, 'INVALID_POLICY');
  }
  if (data.exec?.containerNetwork !== undefined && !['none', 'bridge'].includes(data.exec.containerNetwork)) {
    throw new UserError(`${label}: exec.containerNetwork должен быть none|bridge`, 'INVALID_POLICY');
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
  strings(policy.network?.allow ?? [], 'network.allow');
  strings(policy.network?.deny ?? [], 'network.deny');
  if (typeof policy.network?.allowPrivateNetworks !== 'boolean') {
    throw new UserError(`${sourceLabel}: network.allowPrivateNetworks должен быть boolean`, 'INVALID_POLICY');
  }
  for (const [name, minimum] of [['timeoutMs', 1000], ['maxRequestBytes', 1024], ['maxResponseBytes', 1024]]) {
    if (!Number.isInteger(policy.network?.[name]) || policy.network[name] < minimum) {
      throw new UserError(`${sourceLabel}: network.${name} должен быть целым числом >= ${minimum}`, 'INVALID_POLICY');
    }
  }
  if (!Number.isInteger(policy.exec?.timeoutMs) || policy.exec.timeoutMs < 1000) {
    throw new UserError(`${sourceLabel}: exec.timeoutMs должен быть целым числом >= 1000`, 'INVALID_POLICY');
  }
  if (!Number.isInteger(policy.exec?.maxOutputBytes) || policy.exec.maxOutputBytes < 1024) {
    throw new UserError(`${sourceLabel}: exec.maxOutputBytes должен быть целым числом >= 1024`, 'INVALID_POLICY');
  }
  if (!['none', 'docker', 'auto'].includes(policy.exec?.isolation)) {
    throw new UserError(`${sourceLabel}: exec.isolation должен быть none|docker|auto`, 'INVALID_POLICY');
  }
  if (typeof policy.exec?.containerImage !== 'string' || !policy.exec.containerImage.trim() || policy.exec.containerImage.length > 300) {
    throw new UserError(`${sourceLabel}: exec.containerImage должен быть непустой строкой до 300 символов`, 'INVALID_POLICY');
  }
  if (!['none', 'bridge'].includes(policy.exec?.containerNetwork)) {
    throw new UserError(`${sourceLabel}: exec.containerNetwork должен быть none|bridge`, 'INVALID_POLICY');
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
      if (scope === 'project') {
        const lstat = fs.lstatSync(layerFile);
        if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 1024 * 1024) {
          throw new Error('policy проекта должен быть обычным файлом до 1 МиБ');
        }
      }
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
  for (const mode of ['read', 'write', 'exec', 'network']) {
    const denies = [...(DEFAULT_POLICY[mode]?.deny ?? [])];
    for (const layer of layers) {
      for (const item of layer.data?.[mode]?.deny ?? []) if (!denies.includes(item)) denies.push(item);
    }
    for (const item of policy[mode]?.deny ?? []) if (!denies.includes(item)) denies.push(item);
    policy[mode].deny = denies;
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

function isPrivateIpv4(host) {
  const parts = host.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function expandIpv6Groups(host) {
  let value = host.toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dotted) {
    const parts = dotted[1].split('.').map((part) => Number(part));
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    const hi = ((parts[0] << 8) | parts[1]).toString(16);
    const lo = ((parts[2] << 8) | parts[3]).toString(16);
    value = `${value.slice(0, -dotted[1].length)}${hi}:${lo}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let parts;
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    parts = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    parts = left;
  }
  if (parts.length !== 8) return null;
  const groups = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function groupsToIpv4(hi, lo) {
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

function isPrivateIpv6(host) {
  const value = host.toLowerCase().split('%')[0];
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(value)) return true;
  if (value.startsWith('ff')) return true;
  const mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mappedDotted) return isPrivateIpv4(mappedDotted[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4(groupsToIpv4(hi, lo));
  }
  const groups = expandIpv6Groups(value);
  if (!groups) return false;
  // 6to4: 2002:XXXX:YYYY::/48 embeds IPv4 in bits 16..47.
  if (groups[0] === 0x2002) return isPrivateIpv4(groupsToIpv4(groups[1], groups[2]));
  // NAT64 local-use prefix 64:ff9b:1::/48 (RFC 8215) is not globally routable;
  // block the whole prefix fail-closed regardless of the embedded IPv4 layout.
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0x0001) return true;
  // NAT64 well-known prefix 64:ff9b::/96 embeds IPv4 in the last 32 bits.
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
    return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  }
  // Teredo 2001:0000::/32: server IPv4 in bits 32..63, client IPv4 in bits 96..127 (XOR 0xffffffff).
  if (groups[0] === 0x2001 && groups[1] === 0) {
    const serverPrivate = isPrivateIpv4(groupsToIpv4(groups[2], groups[3]));
    const clientPrivate = isPrivateIpv4(groupsToIpv4((~groups[6]) & 0xffff, (~groups[7]) & 0xffff));
    return serverPrivate || clientPrivate;
  }
  return false;
}

export function isPrivateNetworkHost(hostname) {
  const host = String(hostname ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) return isPrivateIpv4(host);
  if (ipVersion === 6) return isPrivateIpv6(host);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  return false;
}

export function matchesNetworkPattern(pattern, url, hostname) {
  if (typeof pattern !== 'string' || !pattern.trim()) return false;
  const value = pattern.trim();
  if (value === '*') return true;
  if (value.includes('://')) return globToRegExp(value, { caseInsensitive: true }).test(url);
  return globToRegExp(value.toLowerCase(), { caseInsensitive: true }).test(String(hostname ?? '').toLowerCase());
}

export function evaluateNetwork(policy, rawUrl, { allowPrivateNetworks = null } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? ''));
  } catch {
    return { allowed: false, reason: 'invalid_url' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { allowed: false, reason: 'unsupported_protocol' };
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const normalizedUrl = parsed.href;
  const rules = policy?.network ?? {};
  if ((rules.deny ?? []).some((pattern) => matchesNetworkPattern(pattern, normalizedUrl, hostname))) {
    return { allowed: false, reason: 'deny_pattern' };
  }
  if (!(rules.allow ?? []).some((pattern) => matchesNetworkPattern(pattern, normalizedUrl, hostname))) {
    return { allowed: false, reason: 'not_in_allowlist' };
  }
  const privateAllowed = allowPrivateNetworks !== null
    ? allowPrivateNetworks === true
    : rules.allowPrivateNetworks === true;
  if (!privateAllowed && isPrivateNetworkHost(hostname)) {
    return { allowed: false, reason: 'private_network_denied' };
  }
  if (!layerAllows(policy, (layer) => {
    const allow = layer?.network?.allow;
    return !Array.isArray(allow) || allow.some((pattern) => matchesNetworkPattern(pattern, normalizedUrl, hostname));
  })) {
    return { allowed: false, reason: 'layer_allow_restricted' };
  }
  return { allowed: true, reason: 'allowed', hostname, url: normalizedUrl };
}

export function matchesNetworkScope(scope, url, hostname) {
  return scope === '*' || matchesNetworkPattern(scope, url, hostname);
}
