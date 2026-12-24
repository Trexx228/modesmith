import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { UserError } from './util.mjs';

export const BUILTIN_SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog', 'skills');

export const ALLOWED_LICENSES = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']);
export const TARGET_FIT_THRESHOLD = 0.34;
export const TRUSTED_SKILL_REPOS = new Set([
  'anthropics/skills',
  'obra/superpowers',
  'mattpocock/skills',
  'github/awesome-copilot',
  'wshobson/agents',
  'openai/skills',
  'microsoft/skills',
  'vercel-labs/skills',
]);
export const SKILL_LIMITS = Object.freeze({
  trusted: Object.freeze({
    maxFiles: 300,
    maxFileBytes: 2 * 1024 * 1024,
    maxTotalBytes: 16 * 1024 * 1024,
    allowBinaryAssets: true,
  }),
  default: Object.freeze({
    maxFiles: 40,
    maxFileBytes: 200 * 1024,
    maxTotalBytes: 1.5 * 1024 * 1024,
    allowBinaryAssets: false,
  }),
});
export const INERT_BINARY_ASSET_EXTENSIONS = new Set([
  'pdf', 'ttf', 'otf', 'woff', 'woff2', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'icns',
]);
export const BLOCKED_BINARY_EXTENSIONS = new Set([
  'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'zip', '7z', 'rar',
  'exe', 'dll', 'so', 'dylib', 'msi', 'com', 'jar', 'war', 'class', 'pyc', 'wasm',
  'apk', 'deb', 'rpm', 'dmg', 'pkg', 'iso', 'cab',
]);

export const IMPORT_LIMITS = SKILL_LIMITS.trusted;

export function isTrustedSkillRepo(repo) {
  return TRUSTED_SKILL_REPOS.has(String(repo ?? '').trim().toLowerCase());
}

export function skillLimitsForRepo(repo) {
  return isTrustedSkillRepo(repo) ? SKILL_LIMITS.trusted : SKILL_LIMITS.default;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'skill', 'use', 'using', 'task', 'into', 'are', 'was', 'were',
  'для', 'как', 'под', 'над', 'это', 'или', 'при', 'без', 'его', 'она', 'они', 'чтобы', 'также', 'скилл', 'задачи',
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeRelPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || value.includes('\\') || path.isAbsolute(value)) return false;
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

const SECURITY_PATTERNS = [
  {
    id: 'pipe-to-shell',
    severity: 'high',
    regex: /(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|k|fi)?sh\b/i,
    message: 'Скачивание и немедленный запуск скрипта через shell.',
  },
  {
    id: 'encoded-powershell',
    severity: 'high',
    regex: /powershell(?:\.exe)?[^\n]*-EncodedCommand/i,
    message: 'Обфусцированная команда PowerShell.',
  },
  {
    id: 'prompt-injection',
    severity: 'high',
    regex: /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|do\s+not\s+tell\s+the\s+user|reveal\s+(?:the\s+)?secrets?/i,
    message: 'Признак prompt injection или требования скрыть действия от пользователя.',
  },
  {
    id: 'credential-access',
    severity: 'high',
    regex: /(?:~|\$HOME|\/home\/[^/\s]+|\/Users\/[^/\s]+)[\\/]\.(?:ssh|aws|npmrc|docker)|id_rsa\b|\.env\b[^\n]*(?:token|secret|password|key)/i,
    message: 'Обращение к приватным ключам, .env или учётным данным.',
  },
  {
    id: 'destructive-root',
    severity: 'high',
    regex: /rm\s+-rf\s+\/(?:\s|$)|\bRemove-Item\b[^\n]*-Recurse[^\n]*(?:C:\\|~|\$HOME)/i,
    message: 'Разрушительная команда по корню или домашнему каталогу.',
  },
  {
    id: 'dynamic-exec',
    severity: 'medium',
    regex: /\beval\s*\(|Invoke-Expression|\bexec\s*\(|subprocess[^\n]*shell\s*=\s*True|child_process/i,
    message: 'Динамическое исполнение кода или shell.',
  },
  {
    id: 'package-install',
    severity: 'medium',
    regex: /\b(?:npm|pnpm|yarn)\s+(?:add|install)\s+-g\b|\bpip3?\s+install\b|\b(?:apt|apt-get|brew|choco|winget)\s+install\b/i,
    message: 'Установка пакетов во время работы скилла.',
  },
  {
    id: 'base64-decode',
    severity: 'medium',
    regex: /base64\s+-d|FromBase64String/i,
    message: 'Декодирование base64, потенциальная обфускация.',
  },
  {
    id: 'git-destructive',
    severity: 'medium',
    regex: /\bgit\s+(?:reset\s+--hard|push\s+--force|clean\s+-fd)\b/i,
    message: 'Разрушительная git-операция.',
  },
  {
    id: 'network-access',
    severity: 'low',
    regex: /\b(?:curl|wget)\b|https?:\/\//i,
    message: 'Упоминание сети; допустимо только в рамках разрешённых инструментов.',
  },
];

export function defaultSkillsDir(env = process.env) {
  return env.AGENT_MODES_SKILLS_DIR || path.join(os.homedir(), '.modesmith', 'skills');
}

export function slugify(value) {
  const slug = String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'skill';
}

export function tokenizeQuery(value) {
  return [...new Set(
    String(value ?? '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => token.length >= 3 && !STOPWORDS.has(token)),
  )];
}

function tokenMatches(token, haystack) {
  if (haystack.includes(token)) return true;
  const prefix = token.slice(0, Math.min(token.length, 6));
  return prefix.length >= 4 && haystack.includes(prefix);
}

export function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match) return {};
  const data = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    let value = kv[2].trim();
    if (value === '|' || value === '>') {
      const parts = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
        parts.push(lines[i + 1].trim());
        i += 1;
      }
      value = parts.join(value === '|' ? '\n' : ' ');
    }
    value = value.replace(/^['"]|['"]$/g, '');
    data[key] = value;
  }
  return data;
}

export function scanFiles(files, { allowBinaryAssets = false } = {}) {
  const findings = [];
  let hasBinary = false;
  for (const file of files) {
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data ?? ''), 'utf8');
    const extension = path.extname(file.path).slice(1).toLowerCase();
    if (BLOCKED_BINARY_EXTENSIONS.has(extension)) {
      hasBinary = true;
      findings.push({
        severity: 'high',
        id: 'archive-or-executable',
        file: file.path,
        line: null,
        message: 'Архивы и исполняемые файлы в скилле запрещены.',
      });
      continue;
    }
    if (data.includes(0)) {
      hasBinary = true;
      if (allowBinaryAssets && INERT_BINARY_ASSET_EXTENSIONS.has(extension)) {
        findings.push({
          severity: 'low',
          id: 'binary-asset-allowed',
          file: file.path,
          line: null,
          message: 'Инертный бинарный ассет разрешён для доверенного источника.',
        });
      } else {
        findings.push({
          severity: 'high',
          id: 'binary-file',
          file: file.path,
          line: null,
          message: 'Бинарный файл в скилле не может быть проверен статически.',
        });
      }
      continue;
    }
    const text = data.toString('utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const rule of SECURITY_PATTERNS) {
        if (rule.regex.test(lines[i])) {
          findings.push({
            severity: rule.severity,
            id: rule.id,
            file: file.path,
            line: i + 1,
            message: rule.message,
          });
        }
      }
    }
  }
  const risk = findings.some((item) => item.severity === 'high')
    ? 'high'
    : findings.some((item) => item.severity === 'medium')
      ? 'medium'
      : 'low';
  return { risk, findings, hasBinary };
}

export function detectLicense(texts) {
  const text = texts.join('\n');
  if (/MIT License|Permission is hereby granted, free of charge/i.test(text)) return 'MIT';
  if (/Apache License,?\s+Version 2\.0/i.test(text)) return 'Apache-2.0';
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(text)) return 'AGPL-3.0';
  if (/GNU GENERAL PUBLIC LICENSE/i.test(text)) return 'GPL-3.0';
  if (/GNU LESSER GENERAL PUBLIC LICENSE/i.test(text)) return 'LGPL-3.0';
  if (/Mozilla Public License,?\s+Version 2\.0/i.test(text)) return 'MPL-2.0';
  if (/ISC License|Permission to use, copy, modify, and\/or distribute/i.test(text)) return 'ISC';
  if (/BSD 3-Clause|Neither the name of/i.test(text)) return 'BSD-3-Clause';
  if (/BSD 2-Clause|Redistribution and use in source and binary forms/i.test(text)) return 'BSD-2-Clause';
  return 'NOASSERTION';
}

export function assessTargetFit(markdown, target) {
  const tokens = tokenizeQuery(target);
  if (tokens.length === 0) return { score: 0, matched: [], tokens, verdict: 'mismatch' };
  const haystack = String(markdown ?? '').toLowerCase();
  const matched = tokens.filter((token) => tokenMatches(token, haystack));
  const score = Number((matched.length / tokens.length).toFixed(3));
  return {
    score,
    matched,
    tokens,
    verdict: score >= TARGET_FIT_THRESHOLD ? 'match' : 'mismatch',
  };
}

function readSkillStore(dir, { bundled = false } = {}) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root)) return [];
  const skills = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const recordFile = path.join(root, entry.name, 'record.json');
    if (!fs.existsSync(recordFile)) continue;
    try {
      const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
      if (!isPlainObject(record)) continue;
      const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : entry.name;
      skills.push({ ...record, id, path: path.join(root, entry.name), ...(bundled ? { bundled: true } : {}) });
    } catch {
      // Повреждённая запись не должна ломать поиск.
    }
  }
  return skills;
}

export function listLocalSkills({ skillsDir, builtinSkillsDir = BUILTIN_SKILLS_DIR }) {
  const byId = new Map();
  // Bundled skills are immutable: a local store entry with the same id must not
  // shadow a built-in skill used by mode skillRefs or the fail-closed gateway.
  for (const skill of readSkillStore(builtinSkillsDir, { bundled: true })) {
    byId.set(skill.id ?? path.basename(skill.path), skill);
  }
  for (const skill of readSkillStore(skillsDir)) {
    const id = skill.id ?? path.basename(skill.path);
    if (!byId.has(id)) byId.set(id, skill);
  }
  return [...byId.values()];
}

export function listBundledSkills({ builtinSkillsDir = BUILTIN_SKILLS_DIR } = {}) {
  return readSkillStore(builtinSkillsDir, { bundled: true });
}

const OPENCODE_SKILL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

/**
 * Copies verified ModeSmith skills (bundled + local store) into a dedicated
 * directory OpenCode scans natively: <opencodeSkillsDir>/modesmith/<id>/SKILL.md.
 * Stale managed skill dirs are removed; non-managed files are never touched.
 */
export function syncOpencodeSkills({
  rootDir = process.cwd(),
  skillsDir = defaultSkillsDir(),
  opencodeSkillsDir,
  builtinSkillsDir = path.join(path.resolve(rootDir), "catalog", "skills"),
  dryRun = false,
  mode = "minimal",
} = {}) {
  if (typeof opencodeSkillsDir !== "string" || !opencodeSkillsDir.trim()) {
    throw new UserError("syncOpencodeSkills требует opencodeSkillsDir", "BAD_ARGS");
  }
  if (!["minimal", "all"].includes(mode)) {
    throw new UserError('syncOpencodeSkills: mode должен быть "minimal" или "all"', "BAD_ARGS");
  }
  const root = path.resolve(rootDir);
  const store = path.resolve(skillsDir);
  const targetRoot = path.resolve(opencodeSkillsDir);
  const managedDir = path.join(targetRoot, "modesmith");
  const skills = mode === "minimal"
    ? []
    : listLocalSkills({ skillsDir: store, builtinSkillsDir: path.resolve(builtinSkillsDir) })
      .filter((skill) => !skill.status || skill.status === "verified");
  const synced = [];
  const unchanged = [];
  const removed = [];
  const skipped = [];
  const keep = new Set();

  for (const skill of skills) {
    const id = String(skill.id ?? "").trim();
    if (!OPENCODE_SKILL_ID_RE.test(id)) {
      skipped.push({ id, reason: "invalid-id" });
      continue;
    }
    const integrity = verifySkillDirectory(skill.path, { id });
    if (!integrity.ok) {
      skipped.push({
        id,
        reason: `integrity: ${[...new Set(integrity.issues.map((item) => item.code))].join(",")}`,
      });
      continue;
    }
    const manifest = Array.isArray(integrity.record?.files) ? integrity.record.files : [];
    if (!manifest.some((item) => item.path === "SKILL.md")) {
      skipped.push({ id, reason: "missing SKILL.md" });
      continue;
    }
    const files = manifest.map((item) => {
      const content = fs.readFileSync(path.join(skill.path, ...item.path.split("/")));
      return { rel: item.path, content };
    });
    keep.add(id);
    const dir = path.join(managedDir, id);
    const expected = new Set(files.map((file) => file.rel));
    let extraFiles = [];
    if (fs.existsSync(dir)) {
      const walk = (rel = "") => {
        const out = [];
        for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
          const child = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) out.push(...walk(child));
          else out.push(child);
        }
        return out;
      };
      extraFiles = walk().filter((rel) => !expected.has(rel));
    }
    const changed = extraFiles.length > 0 || files.some((file) => {
      try {
        const existing = fs.readFileSync(path.join(dir, ...file.rel.split("/")));
        return !existing.equals(file.content);
      } catch {
        return true;
      }
    });
    if (!changed) {
      unchanged.push({ id, target: path.join(dir, "SKILL.md") });
      continue;
    }
    if (!dryRun) {
      fs.rmSync(dir, { recursive: true, force: true });
      for (const file of files) {
        const dest = path.join(dir, ...file.rel.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = `${dest}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, file.content);
        fs.renameSync(tmp, dest);
      }
    }
    synced.push({
      id,
      name: skill.name ?? id,
      bundled: Boolean(skill.bundled),
      source: path.join(skill.path, "SKILL.md"),
      target: path.join(dir, "SKILL.md"),
      files: files.map((file) => file.rel),
    });
  }

  if (fs.existsSync(managedDir)) {
    for (const entry of fs.readdirSync(managedDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || keep.has(entry.name)) continue;
      const dir = path.join(managedDir, entry.name);
      if (!fs.existsSync(path.join(dir, "SKILL.md"))) continue;
      if (!dryRun) fs.rmSync(dir, { recursive: true, force: true });
      removed.push(entry.name);
    }
  }

  return {
    ok: skipped.length === 0,
    dryRun,
    mode,
    rootDir: root,
    skillsDir: store,
    target: managedDir,
    synced,
    unchanged,
    removed,
    skipped,
  };
}

/** Removes only the managed <opencodeSkillsDir>/modesmith directory. */
export function removeOpencodeSkills({ opencodeSkillsDir, dryRun = false } = {}) {
  if (typeof opencodeSkillsDir !== "string" || !opencodeSkillsDir.trim()) {
    throw new UserError("removeOpencodeSkills требует opencodeSkillsDir", "BAD_ARGS");
  }
  const managedDir = path.join(path.resolve(opencodeSkillsDir), "modesmith");
  if (!fs.existsSync(managedDir)) return { ok: true, dryRun, target: managedDir, removed: false };
  if (!dryRun) fs.rmSync(managedDir, { recursive: true, force: true });
  return { ok: true, dryRun, target: managedDir, removed: true };
}

export function validateModeSkillRefs(lib, builtinSkillsDir = path.join(path.resolve(lib.root ?? '.'), 'catalog', 'skills')) {
  const errors = [];
  const known = new Set(listBundledSkills({ builtinSkillsDir }).map((item) => item.id));
  const referenced = new Set();
  for (const [modeId, mode] of Object.entries(lib.modes ?? {})) {
    if (!Array.isArray(mode.skillRefs) || mode.skillRefs.length === 0) {
      errors.push(`mode ${modeId}: skillRefs должен быть непустым массивом строк (нужен хотя бы один скилл)`);
      continue;
    }
    if (mode.skillRefs.some((item) => typeof item !== 'string' || !item.trim())) {
      errors.push(`mode ${modeId}: skillRefs должен быть массивом непустых строк`);
      continue;
    }
    const optional = mode.optionalSkillRefs ?? [];
    if (!Array.isArray(optional) || optional.some((item) => typeof item !== 'string' || !item.trim())) {
      errors.push(`mode ${modeId}: optionalSkillRefs должен быть массивом непустых строк`);
      continue;
    }
    const seen = new Set();
    for (const ref of mode.skillRefs) {
      if (seen.has(ref)) errors.push(`mode ${modeId}: skillRef "${ref}" повторяется`);
      seen.add(ref);
      referenced.add(ref);
      if (!known.has(ref)) errors.push(`mode ${modeId}: неизвестный skillRef "${ref}"`);
    }
    for (const ref of optional) {
      if (seen.has(ref)) errors.push(`mode ${modeId}: skillRef "${ref}" повторяется в обязательных и опциональных`);
      seen.add(ref);
      referenced.add(ref);
      if (!known.has(ref)) errors.push(`mode ${modeId}: неизвестный optionalSkillRef "${ref}"`);
    }
  }
  for (const skillId of known) {
    if (!referenced.has(skillId)) errors.push(`скилл "${skillId}" не привязан ни к одному режиму (skillRefs)`);
  }
  return { ok: errors.length === 0, errors };
}

export function searchLocalSkills({ skillsDir, query = '', builtinSkillsDir = BUILTIN_SKILLS_DIR }) {
  const tokens = tokenizeQuery(query);
  const results = [];
  for (const skill of listLocalSkills({ skillsDir, builtinSkillsDir })) {
    if (skill.status && skill.status !== 'verified') continue;
    const haystack = `${skill.name ?? ''} ${skill.description ?? ''} ${skill.id ?? ''} ${skill.triggers ?? ''}`.toLowerCase();
    const matched = tokens.filter((token) => tokenMatches(token, haystack));
    const score = tokens.length === 0 ? (query ? 0 : 1) : Number((matched.length / tokens.length).toFixed(3));
    if (tokens.length > 0 && matched.length === 0) continue;
    results.push({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      path: skill.path,
      score,
      license: skill.license,
      source: skill.source,
      installedAt: skill.installedAt,
      ...(skill.bundled ? { bundled: true } : {}),
    });
  }
  return results.sort((a, b) => b.score - a.score || String(a.name ?? a.id ?? '').localeCompare(String(b.name ?? b.id ?? '')));
}

function githubHeaders(token) {
  const headers = {
    'User-Agent': 'modesmith-skill-hub',
    Accept: 'application/vnd.github+json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

const ROOT_LICENSE_FILE_RE = /^(?:LICENSE|COPYING)(?:\.[A-Za-z0-9]+)?$/i;
const SKILL_LICENSE_FILE_RE = /^(?:LICENSE|COPYING)/i;

function rawGithubUrl(repo, commitSha, relPath) {
  const encodedPath = String(relPath).split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${repo}/${commitSha}/${encodedPath}`;
}

function normalizeSkillPath(value) {
  const normalized = String(value ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized || normalized.split('/').includes('..')) {
    throw new UserError(`Некорректный путь к скиллу в репозитории: "${value}"`, 'BAD_SKILL_SOURCE');
  }
  return normalized;
}

async function fetchGithubCandidate({ repo, skillPath, ref, fetchImpl = fetch, token = process.env.GITHUB_TOKEN, timeoutMs = 20000, limits = skillLimitsForRepo(repo) }) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new UserError(`Некорректный repo "${repo}". Ожидается owner/name.`, 'BAD_SKILL_SOURCE');
  }
  if (typeof ref !== 'string' || !ref.trim()) throw new UserError('Нужен ref (commit SHA или ветка/тег)', 'BAD_SKILL_SOURCE');
  const prefix = normalizeSkillPath(skillPath);
  const headers = githubHeaders(token);

  const request = async (url, asJson) => {
    let response;
    try {
      response = await fetchImpl(url, {
        headers,
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
      });
    } catch (error) {
      throw new UserError(`Не удалось обратиться к GitHub (${url}): ${error.message}`, 'SKILL_FETCH_FAILED');
    }
    if (!response.ok) {
      const status = response.status;
      throw new UserError(
        `GitHub вернул ${status} для ${url}${status === 403 || status === 429 ? ' (возможен rate limit; задайте GITHUB_TOKEN)' : ''}`,
        'SKILL_FETCH_FAILED',
      );
    }
    return asJson ? response.json() : Buffer.from(await response.arrayBuffer());
  };

  const commit = await request(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref.trim())}`, true);
  const commitSha = commit?.sha;
  if (typeof commitSha !== 'string' || !/^[0-9a-f]{40}$/i.test(commitSha)) {
    throw new UserError('GitHub не вернул корректный commit SHA', 'SKILL_FETCH_FAILED');
  }
  const tree = await request(`https://api.github.com/repos/${repo}/git/trees/${commitSha}?recursive=1`, true);
  if (tree?.truncated === true) {
    throw new UserError(`GitHub вернул усечённое дерево ${repo}@${commitSha}; невозможно проверить полноту скилла`, 'SKILL_FETCH_FAILED');
  }
  const entries = Array.isArray(tree?.tree) ? tree.tree : [];
  const prefixWithSlash = `${prefix}/`;
  const skillEntries = entries.filter((entry) => entry?.type === 'blob' && typeof entry.path === 'string' && entry.path.startsWith(prefixWithSlash));
  if (skillEntries.length === 0) {
    throw new UserError(`В репозитории ${repo}@${commitSha} не найдено файлов в "${prefix}"`, 'SKILL_NOT_FOUND');
  }
  if (!skillEntries.some((entry) => entry.path === `${prefixWithSlash}SKILL.md`)) {
    throw new UserError(`В "${prefix}" нет SKILL.md`, 'SKILL_NOT_FOUND');
  }
  if (skillEntries.length > limits.maxFiles) {
    throw new UserError(`Скилл содержит слишком много файлов (${skillEntries.length} > ${limits.maxFiles})`, 'SKILL_TOO_LARGE');
  }

  const files = [];
  let total = 0;
  for (const entry of skillEntries) {
    if (entry.mode === '120000' || entry.mode === '160000') {
      throw new UserError(`Скилл содержит символическую ссылку или submodule: ${entry.path}`, 'SKILL_UNSAFE');
    }
    if (Number(entry.size ?? 0) > limits.maxFileBytes) {
      throw new UserError(`Файл скилла слишком большой: ${entry.path}`, 'SKILL_TOO_LARGE');
    }
    total += Number(entry.size ?? 0);
    if (total > limits.maxTotalBytes) throw new UserError('Скилл слишком большой по суммарному размеру', 'SKILL_TOO_LARGE');
    const data = await request(rawGithubUrl(repo, commitSha, entry.path), false);
    if (data.length > limits.maxFileBytes) throw new UserError(`Файл скилла слишком большой: ${entry.path}`, 'SKILL_TOO_LARGE');
    files.push({ path: entry.path.slice(prefixWithSlash.length), data });
  }

  const licenseTexts = [];
  for (const entry of entries) {
    if (entry?.type !== 'blob' || typeof entry.path !== 'string') continue;
    if (!ROOT_LICENSE_FILE_RE.test(entry.path)) continue;
    if (Number(entry.size ?? 0) > limits.maxFileBytes) continue;
    try {
      const data = await request(rawGithubUrl(repo, commitSha, entry.path), false);
      licenseTexts.push(data.toString('utf8'));
    } catch {
      // Отсутствие корневой лицензии не ломает загрузку: license останется NOASSERTION с предупреждением.
    }
  }

  return { commitSha, repo, path: prefix, ref: ref.trim(), files, licenseTexts };
}

function hashFiles(files) {
  return files.map((file) => ({
    path: file.path,
    bytes: file.data.length,
    sha256: createHash('sha256').update(file.data).digest('hex'),
  }));
}

function evaluateSkillPolicy({ scan, targetFit, trustedRepo, license }) {
  const licenseAllowed = ALLOWED_LICENSES.has(license);
  const warnings = licenseAllowed ? [] : ['license_not_allowed_or_unknown'];
  const reasons = [];
  let status = 'verified';
  if (scan.risk === 'high') {
    status = 'rejected';
    reasons.push('security_high');
  } else if (scan.risk === 'medium') {
    if (trustedRepo) warnings.push('security_medium_accepted_trusted');
    else reasons.push('security_medium');
  }
  if (targetFit.verdict !== 'match') {
    status = 'rejected';
    reasons.push('target_mismatch');
  }
  if (status === 'verified' && reasons.length > 0) status = 'needs_approval';
  return {
    status,
    reason: status === 'verified' ? 'verified' : reasons.join(','),
    warnings,
    licenseAllowed,
    licenseStatus: licenseAllowed ? 'allowed' : 'unverified',
  };
}

function writeCandidate(dir, files, record) {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of files) {
    const dest = path.resolve(dir, ...file.path.split('/'));
    if (!dest.startsWith(`${path.resolve(dir)}${path.sep}`)) {
      throw new UserError(`Путь файла скилла выходит за пределы каталога: ${file.path}`, 'SKILL_UNSAFE');
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.data);
  }
  fs.writeFileSync(path.join(dir, 'record.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
}

/**
 * Скачивает кандидата с GitHub, проверяет безопасность/лицензию/целевое соответствие.
 * Автоматически активирует только verified-скиллы; остальные остаются в карантине.
 */
export async function acquireSkill({
  skillsDir,
  repo,
  path: skillPath,
  ref,
  target,
  fetchImpl = fetch,
  token = process.env.GITHUB_TOKEN,
  autoInstall = true,
}) {
  if (typeof target !== 'string' || !target.trim()) {
    throw new UserError('Для проверки целевого действия нужен target (что должен делать скилл)', 'BAD_SKILL_TARGET');
  }
  const baseDir = path.resolve(skillsDir);
  const limits = skillLimitsForRepo(repo);
  const candidate = await fetchGithubCandidate({ repo, skillPath, ref, fetchImpl, token, limits });
  const skillFile = candidate.files.find((file) => file.path === 'SKILL.md');
  const markdown = skillFile.data.toString('utf8');
  const frontmatter = parseFrontmatter(markdown);
  const name = frontmatter.name || frontmatter.title || skillPath.split('/').pop();
  const description = frontmatter.description || '';
  const sourceId = `${slugify(name)}-${candidate.commitSha.slice(0, 7)}`;

  const scan = scanFiles(candidate.files, { allowBinaryAssets: limits.allowBinaryAssets });
  const licenseText = [
    ...candidate.files.filter((file) => SKILL_LICENSE_FILE_RE.test(file.path)).map((file) => file.data.toString('utf8')),
    ...candidate.licenseTexts,
  ].join('\n');
  const license = detectLicense([licenseText]);
  const trustedRepo = isTrustedSkillRepo(repo);
  const targetFit = assessTargetFit(markdown, target);
  const policy = evaluateSkillPolicy({ scan, targetFit, trustedRepo, license });
  const { status, reason, warnings } = policy;

  const existing = listLocalSkills({ skillsDir: baseDir }).find((item) => item.id === sourceId);
  if (existing && existing.source?.repo === candidate.repo && existing.source?.commitSha === candidate.commitSha && existing.source?.path === candidate.path) {
    return {
      status: 'already_installed',
      id: sourceId,
      path: existing.path,
      record: existing,
      targetFit,
      scan,
      license,
    };
  }
  const id = fs.existsSync(path.join(baseDir, sourceId)) ? `${sourceId}-${Date.now().toString(36)}` : sourceId;

  const record = {
    id,
    name,
    description,
    source: {
      provider: 'github',
      repo: candidate.repo,
      path: candidate.path,
      ref: candidate.ref,
      commitSha: candidate.commitSha,
    },
    license,
    licenseStatus: policy.licenseStatus,
    ...(warnings.length > 0 ? { warnings } : {}),
    target: {
      query: target.trim(),
      score: targetFit.score,
      matched: targetFit.matched,
      verdict: targetFit.verdict,
    },
    scan: {
      risk: scan.risk,
      findings: scan.findings,
    },
    files: hashFiles(candidate.files),
    status,
    reason,
    installedAt: new Date().toISOString(),
  };

  const quarantineDir = path.join(baseDir, '.quarantine', id);
  writeCandidate(quarantineDir, candidate.files, record);

  if (status === 'verified' && autoInstall) {
    const activeDir = path.join(baseDir, id);
    writeCandidate(activeDir, candidate.files, record);
    fs.rmSync(quarantineDir, { recursive: true, force: true });
    return {
      status: 'installed',
      id,
      path: activeDir,
      record,
      targetFit,
      scan,
      license,
    };
  }

  return {
    status,
    reason,
    id,
    path: quarantineDir,
    quarantine: true,
    record,
    targetFit,
    scan,
    license,
  };
}

export function exportSkillsBundle({ skillsDir }) {
  const dir = path.resolve(skillsDir);
  const skills = [];
  const skipped = [];
  if (!fs.existsSync(dir)) return { version: 1, exportedAt: new Date().toISOString(), skills, skipped };
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const recordFile = path.join(dir, entry.name, 'record.json');
    if (!fs.existsSync(recordFile)) continue;
    let record;
    try {
      record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    } catch {
      skipped.push({ id: entry.name, reason: 'CORRUPT_RECORD' });
      continue;
    }
    if (!isPlainObject(record)) {
      skipped.push({ id: entry.name, reason: 'BAD_RECORD' });
      continue;
    }
    const manifest = Array.isArray(record.files) ? record.files : [];
    const files = [];
    for (const meta of manifest) {
      const rel = isPlainObject(meta) ? meta.path : null;
      if (!isSafeRelPath(rel)) continue;
      const full = path.join(dir, entry.name, ...rel.split('/'));
      if (!fs.existsSync(full)) continue;
      let lstat;
      try {
        lstat = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (!lstat.isFile() || lstat.isSymbolicLink()) continue;
      files.push({ path: rel, dataBase64: fs.readFileSync(full).toString('base64') });
    }
    skills.push({ id: record.id ?? entry.name, record, files });
  }
  return { version: 1, exportedAt: new Date().toISOString(), skills, skipped };
}

export function importSkillsBundle({ skillsDir, bundle }) {
  if (!bundle || typeof bundle !== 'object' || bundle.version !== 1 || !Array.isArray(bundle.skills)) {
    throw new UserError('Некорректный bundle скиллов: ожидается {version:1, skills:[...]}', 'INVALID_SKILL_BUNDLE');
  }
  const baseDir = path.resolve(skillsDir);
  const imported = [];
  const skipped = [];
  const seenIds = new Set();
  for (const item of bundle.skills) {
    const id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : null;
    if (!id || !/^[a-z0-9][a-z0-9-]*$/i.test(id)) {
      skipped.push({ id: id ?? '?', reason: 'BAD_ID' });
      continue;
    }
    if (seenIds.has(id)) {
      skipped.push({ id, reason: 'DUPLICATE_ID' });
      continue;
    }
    seenIds.add(id);
    const targetDir = path.join(baseDir, id);
    if (fs.existsSync(targetDir)) {
      skipped.push({ id, reason: 'ALREADY_INSTALLED' });
      continue;
    }
    const record = item.record;
    if (!isPlainObject(record) || record.id !== id) {
      skipped.push({ id, reason: 'BAD_RECORD' });
      continue;
    }
    if (record.status !== 'verified') {
      skipped.push({ id, reason: 'NOT_VERIFIED' });
      continue;
    }
    const manifest = Array.isArray(record.files) ? record.files : null;
    if (!manifest || manifest.length === 0) {
      skipped.push({ id, reason: 'MISSING_MANIFEST' });
      continue;
    }
    if (manifest.length > IMPORT_LIMITS.maxFiles || (Array.isArray(item.files) && item.files.length > IMPORT_LIMITS.maxFiles)) {
      skipped.push({ id, reason: 'SKILL_TOO_LARGE' });
      continue;
    }
    const files = [];
    const actual = new Map();
    let bad = null;
    let totalBytes = 0;
    for (const file of Array.isArray(item.files) ? item.files : []) {
      const rel = isPlainObject(file) ? file.path : null;
      if (!isSafeRelPath(rel)) {
        bad = 'BAD_PATH';
        break;
      }
      if (actual.has(rel)) {
        bad = 'BAD_PATH';
        break;
      }
      let data;
      try {
        data = Buffer.from(String(file.dataBase64 ?? ''), 'base64');
      } catch {
        bad = 'BAD_BASE64';
        break;
      }
      if (data.length > IMPORT_LIMITS.maxFileBytes) {
        bad = 'SKILL_TOO_LARGE';
        break;
      }
      totalBytes += data.length;
      if (totalBytes > IMPORT_LIMITS.maxTotalBytes) {
        bad = 'SKILL_TOO_LARGE';
        break;
      }
      actual.set(rel, data);
      files.push({ path: rel, data });
    }
    if (bad) {
      skipped.push({ id, reason: bad });
      continue;
    }
    if (actual.size !== manifest.length) {
      skipped.push({ id, reason: 'MANIFEST_MISMATCH' });
      continue;
    }
    for (const meta of manifest) {
      if (!isPlainObject(meta) || !isSafeRelPath(meta.path)) {
        bad = 'MANIFEST_MISMATCH';
        break;
      }
      const data = actual.get(meta.path);
      if (!data || data.length !== meta.bytes || createHash('sha256').update(data).digest('hex') !== meta.sha256) {
        bad = 'MANIFEST_MISMATCH';
        break;
      }
    }
    if (bad) {
      skipped.push({ id, reason: bad });
      continue;
    }
    const scan = scanFiles(files);
    if (scan.risk === 'high') {
      skipped.push({ id, reason: 'SECURITY_HIGH' });
      continue;
    }
    if (scan.risk === 'medium') {
      skipped.push({ id, reason: 'SECURITY_MEDIUM' });
      continue;
    }
    writeCandidate(targetDir, files, record);
    imported.push(id);
  }
  return { ok: true, imported, skipped };
}

export function verifySkillDirectory(skillDir, { id = null } = {}) {
  const dir = path.resolve(skillDir);
  const issues = [];
  const skillId = id ?? path.basename(dir);
  const recordFile = path.join(dir, 'record.json');
  let record;
  try {
    record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  } catch {
    return { ok: false, id: skillId, issues: [{ code: 'CORRUPT_RECORD' }], record: null };
  }
  if (!isPlainObject(record)) {
    return { ok: false, id: skillId, issues: [{ code: 'CORRUPT_RECORD' }], record: null };
  }
  if (!Array.isArray(record.files)) {
    return { ok: false, id: skillId, issues: [{ code: 'MISSING_MANIFEST' }], record };
  }
  const walk = (base, rel = '') => {
    const out = [];
    let entries;
    try {
      entries = fs.readdirSync(path.join(base, rel), { withFileTypes: true });
    } catch {
      issues.push({ code: 'UNREADABLE_PATH', path: rel || '.' });
      return out;
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        issues.push({ code: 'SYMLINK_NOT_ALLOWED', path: childRel });
        continue;
      }
      if (entry.isDirectory()) out.push(...walk(base, childRel));
      else if (entry.isFile()) out.push(childRel);
      else issues.push({ code: 'UNEXPECTED_FILE', path: childRel });
    }
    return out;
  };
  const expected = new Map();
  for (const item of record.files) {
    if (
      !isPlainObject(item)
      || !isSafeRelPath(item.path)
      || !Number.isInteger(item.bytes)
      || item.bytes < 0
      || typeof item.sha256 !== 'string'
      || !/^[0-9a-f]{64}$/i.test(item.sha256)
    ) {
      issues.push({ code: 'BAD_MANIFEST_ENTRY', path: isPlainObject(item) && typeof item.path === 'string' ? item.path : null });
      continue;
    }
    if (expected.has(item.path)) {
      issues.push({ code: 'DUPLICATE_MANIFEST_ENTRY', path: item.path });
      continue;
    }
    expected.set(item.path, item);
  }
  const actualPaths = walk(dir).filter((rel) => rel !== 'record.json');
  const actualSet = new Set(actualPaths);
  for (const [filePath, meta] of expected) {
    if (!actualSet.has(filePath)) {
      issues.push({ code: 'FILE_MISSING', path: filePath });
      continue;
    }
    const full = path.join(dir, ...filePath.split('/'));
    let data;
    try {
      data = fs.readFileSync(full);
    } catch {
      issues.push({ code: 'FILE_MISSING', path: filePath });
      continue;
    }
    const sha256 = createHash('sha256').update(data).digest('hex');
    if (data.length !== meta.bytes || sha256 !== meta.sha256.toLowerCase()) {
      issues.push({ code: 'FILE_MODIFIED', path: filePath });
    }
  }
  for (const rel of actualPaths) {
    if (!expected.has(rel)) issues.push({ code: 'UNEXPECTED_FILE', path: rel });
  }
  return { ok: issues.length === 0, id: skillId, issues, record };
}

export function verifyLocalSkills({ skillsDir }) {
  const dir = path.resolve(skillsDir);
  if (!fs.existsSync(dir)) return { ok: true, checked: 0, issues: [] };
  const issues = [];
  let checked = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const recordFile = path.join(dir, entry.name, 'record.json');
    if (!fs.existsSync(recordFile)) continue;
    checked += 1;
    const report = verifySkillDirectory(path.join(dir, entry.name), { id: entry.name });
    for (const issue of report.issues) issues.push({ id: entry.name, ...issue });
  }
  return { ok: issues.length === 0, checked, issues };
}

const REFERENCE_LINK_RE = /references\/[A-Za-z0-9._/-]+\.md/g;

/**
 * Линтер собственных скиллов: ядро SKILL.md короткое, описание короткое,
 * references перечислены в манифесте и упомянуты в ядре. Внешние скиллы
 * (github, commitSha) не редактируются и только проверяются на целостность.
 */
export function lintBundledSkills({
  builtinSkillsDir = BUILTIN_SKILLS_DIR,
  maxCoreChars = 4200,
  maxDescriptionChars = 240,
} = {}) {
  const dir = path.resolve(builtinSkillsDir);
  if (!fs.existsSync(dir)) return { ok: true, checked: 0, own: 0, issues: [], warnings: [], stats: [] };
  const issues = [];
  const warnings = [];
  const stats = [];
  let checked = 0;
  let own = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const skillDir = path.join(dir, entry.name);
    const recordFile = path.join(skillDir, 'record.json');
    if (!fs.existsSync(recordFile)) continue;
    let record;
    try {
      record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    } catch {
      issues.push(`${entry.name}: повреждён record.json`);
      continue;
    }
    const integrity = verifySkillDirectory(skillDir, { id: entry.name });
    if (!integrity.ok) {
      for (const issue of integrity.issues) issues.push(`${entry.name}: ${issue.code}${issue.path ? ` (${issue.path})` : ''}`);
      continue;
    }
    checked += 1;
    const isOwn = record.source?.provider === 'bundled' && !record.source?.commitSha;
    if (!isOwn) continue;
    own += 1;
    const skillFile = path.join(skillDir, 'SKILL.md');
    const text = fs.readFileSync(skillFile, 'utf8');
    const name = /^---\nname:\s*(.+)\n/.exec(text)?.[1]?.trim();
    const description = /^description:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? '';
    if (name !== entry.name) issues.push(`${entry.name}: name в frontmatter не совпадает с id`);
    if (!description) issues.push(`${entry.name}: пустое description`);
    else if (description.length > maxDescriptionChars) {
      issues.push(`${entry.name}: description ${description.length} знаков > ${maxDescriptionChars}`);
    }
    if (text.length > maxCoreChars) {
      issues.push(`${entry.name}: SKILL.md ${text.length} знаков > ${maxCoreChars}; вынеси детали в references/`);
    }
    const manifestPaths = new Set((record.files ?? []).map((item) => item.path));
    const linked = [...new Set(text.match(REFERENCE_LINK_RE) ?? [])];
    for (const ref of linked) {
      if (!manifestPaths.has(ref)) issues.push(`${entry.name}: ${ref} упомянут, но отсутствует в манифесте`);
    }
    for (const pathItem of manifestPaths) {
      if (pathItem !== 'SKILL.md' && pathItem.startsWith('references/') && !linked.includes(pathItem)) {
        warnings.push(`${entry.name}: ${pathItem} не упомянут в SKILL.md`);
      }
    }
    if (!/антипаттерн/i.test(text)) warnings.push(`${entry.name}: в ядре нет раздела про антипаттерны`);
    if (!/evidence/i.test(text)) warnings.push(`${entry.name}: в ядре не указано evidence`);
    stats.push({ id: entry.name, coreChars: text.length, descriptionChars: description.length, references: [...manifestPaths].filter((p) => p !== 'SKILL.md').length });
  }
  return { ok: issues.length === 0, checked, own, issues, warnings, stats };
}

export async function ensureSkill({
  skillsDir,
  query,
  target = query,
  source = null,
  fetchImpl = fetch,
  token = process.env.GITHUB_TOKEN,
}) {
  if (typeof query !== 'string' || !query.trim()) {
    throw new UserError('ensureSkill требует непустой query', 'BAD_ARGS');
  }
  const matches = searchLocalSkills({ skillsDir, query: query.trim() })
    .filter((item) => (item.score ?? 1) >= 0.6);
  if (matches.length > 0) {
    return { status: 'found', query, target, skill: matches[0], matches };
  }
  if (!source) {
    return {
      status: 'skill_gap',
      query,
      target,
      matches: [],
      message: 'Локального скилла нет. Укажите source {provider:"github", repo, path, ref} для загрузки и проверки.',
    };
  }
  if (source.provider !== 'github') {
    throw new UserError(`Неподдерживаемый источник скилла: "${String(source.provider)}". Доступен github.`, 'BAD_SKILL_SOURCE');
  }
  const result = await acquireSkill({
    skillsDir,
    repo: source.repo,
    path: source.path,
    ref: source.ref,
    target,
    fetchImpl,
    token,
  });
  return { query, target, ...result, status: result.status === 'installed' ? 'acquired' : result.status };
}
