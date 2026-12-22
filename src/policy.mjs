import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './util.mjs';

export const DEFAULT_POLICY = {
  read: {
    allow: ['**'],
    deny: ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/id_rsa', '**/id_rsa.*', '**/.ssh/**'],
  },
  write: {
    allow: ['**'],
    deny: ['.git/**', '**/.git/**', '.agent/modes/**', '**/.env', '**/.env.*', '**/*.pem', '**/*.key'],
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
  if (!['block', 'allow'].includes(policy.phase?.unknownExternal)) {
    throw new UserError(`${sourceLabel}: phase.unknownExternal должен быть block|allow`, 'INVALID_POLICY');
  }
}

export function loadEffectivePolicy(rootDir) {
  const file = policyFile(rootDir);
  let override = {};
  const sources = [{ scope: 'default', path: null }];
  if (fs.existsSync(file)) {
    try {
      override = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new UserError(`Не удалось прочитать политику ${file}: ${error.message}`, 'INVALID_POLICY');
    }
    if (!isPlainObject(override)) throw new UserError('policy.json должен быть объектом', 'INVALID_POLICY');
    sources.push({ scope: 'project', path: file });
  }
  const policy = deepMerge(DEFAULT_POLICY, override);
  validatePolicy(policy, 'policy');
  return { policy, sources, projectFile: fs.existsSync(file) ? file : null };
}

function globToRegExp(glob) {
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
  return new RegExp(`^${out}$`);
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
  if (matchesAny(rules.deny, normalized)) return { allowed: false, reason: 'deny_pattern' };
  if (!matchesAny(rules.allow, normalized)) return { allowed: false, reason: 'not_in_allowlist' };
  return { allowed: true, reason: 'allowed' };
}

export function evaluateCommand(policy, { commandId, command = '' }) {
  const rules = policy?.exec ?? {};
  const values = [commandId, command].filter((item) => typeof item === 'string');
  if (values.some((value) => matchesAny(rules.deny, value))) return { allowed: false, reason: 'deny_pattern' };
  if (!values.some((value) => matchesAny(rules.allow, value))) return { allowed: false, reason: 'not_in_allowlist' };
  return { allowed: true, reason: 'allowed' };
}

export function evaluateSecret(policy, name) {
  const allowed = policy?.secrets?.allow ?? [];
  return { allowed: matchesAny(allowed, name), reason: matchesAny(allowed, name) ? 'allowed' : 'not_in_allowlist' };
}
