import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { UserError } from './util.mjs';

export const BUILTIN_SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog', 'skills');
import { isPlainObject, isSafeRelPath } from './skill-safety.mjs';
import { exportSkillsBundle, importSkillsBundle, verifyLocalSkills, verifySkillDirectory } from './skill-bundle.mjs';
export { scanFiles } from './skill-safety.mjs';
export { exportSkillsBundle, importSkillsBundle, verifyLocalSkills, verifySkillDirectory } from './skill-bundle.mjs';

export const ALLOWED_SKILL_LICENSES = Object.freeze(new Set(['MIT', 'Apache-2.0', 'internal']));
export const SKILL_LICENSE_STATUSES = Object.freeze(new Set(['allowed', 'unverified']));
export const CATALOG_BYTE_BUDGET = 12 * 1024 * 1024;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'skill', 'use', 'using', 'task', 'into', 'are', 'was', 'were',
  'для', 'как', 'под', 'над', 'это', 'или', 'при', 'без', 'его', 'она', 'они', 'чтобы', 'также', 'скилл', 'задачи',
]);

export function defaultSkillsDir(env = process.env) {
  return env.AGENT_MODES_SKILLS_DIR || path.join(os.homedir(), '.modesmith', 'skills');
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
  maxCatalogBytes = CATALOG_BYTE_BUDGET,
} = {}) {
  const dir = path.resolve(builtinSkillsDir);
  if (!fs.existsSync(dir)) return { ok: true, checked: 0, own: 0, issues: [], warnings: [], stats: [], catalog: { bytes: 0, files: 0, budgetBytes: maxCatalogBytes } };
  const issues = [];
  const warnings = [];
  const stats = [];
  let checked = 0;
  let own = 0;
  let catalogBytes = 0;
  let catalogFiles = 0;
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
    const recordWarnings = Array.isArray(record.warnings) ? record.warnings : [];
    const skillBytes = (record.files ?? []).reduce((sum, item) => sum + (Number.isInteger(item?.bytes) ? item.bytes : 0), 0);
    catalogBytes += skillBytes;
    catalogFiles += Array.isArray(record.files) ? record.files.length : 0;

    if (record.id !== entry.name) issues.push(`${entry.name}: id "${record.id ?? ''}" в record.json не совпадает с каталогом`);
    if (!SKILL_LICENSE_STATUSES.has(record.licenseStatus)) {
      issues.push(`${entry.name}: licenseStatus не задан или недопустим (нужен allowed|unverified)`);
    } else if (ALLOWED_SKILL_LICENSES.has(record.license)) {
      if (record.licenseStatus !== 'allowed') {
        issues.push(`${entry.name}: для лицензии ${record.license} нужен licenseStatus "allowed"`);
      }
    } else if (record.licenseStatus === 'allowed') {
      issues.push(`${entry.name}: лицензия "${record.license}" не входит в разрешённый список (${[...ALLOWED_SKILL_LICENSES].join(', ')})`);
    } else if (!recordWarnings.includes('license_not_allowed_or_unknown')) {
      issues.push(`${entry.name}: unverified-лицензия без предупреждения license_not_allowed_or_unknown`);
    }
    if (record.license === 'NOASSERTION' && record.licenseStatus === 'unverified' && !record.licenseNote) {
      issues.push(`${entry.name}: NOASSERTION без явной licenseNote`);
    }
    if (record.source?.provider === 'github') {
      if (!record.source.repo || !record.source.path || !/^[0-9a-f]{40}$/i.test(record.source.commitSha ?? '') || !record.source.ref) {
        issues.push(`${entry.name}: неполный provenance (нужны source.repo/path/ref/commitSha)`);
      }
    } else if (record.source?.provider !== 'bundled') {
      issues.push(`${entry.name}: неизвестный источник скилла "${record.source?.provider ?? 'нет'}"`);
    }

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
  if (catalogBytes > maxCatalogBytes) {
    issues.push(`каталог скиллов ${catalogBytes} байт превышает бюджет ${maxCatalogBytes} байт`);
  }
  return {
    ok: issues.length === 0,
    checked,
    own,
    issues,
    warnings,
    stats,
    catalog: { bytes: catalogBytes, files: catalogFiles, budgetBytes: maxCatalogBytes },
  };
}
