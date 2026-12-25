import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { UserError } from './util.mjs';
import { isPlainObject, isSafeRelPath, IMPORT_LIMITS, scanFiles } from './skill-safety.mjs';

function writeCandidate(dir, files, record) {
  const base = path.resolve(dir);
  if (fs.existsSync(base) && fs.lstatSync(base).isSymbolicLink()) {
    throw new UserError('Каталог скилла не может быть символической ссылкой', 'SKILL_UNSAFE');
  }
  fs.mkdirSync(base, { recursive: true });
  for (const file of files) {
    const dest = path.resolve(base, ...file.path.split('/'));
    if (!dest.startsWith(`${base}${path.sep}`)) {
      throw new UserError(`Путь файла скилла выходит за пределы каталога: ${file.path}`, 'SKILL_UNSAFE');
    }
    let component = base;
    for (const part of path.dirname(dest).slice(base.length).split(path.sep).filter(Boolean)) {
      component = path.join(component, part);
      if (fs.existsSync(component)) {
        const lstat = fs.lstatSync(component);
        if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
          throw new UserError(`Путь скилла проходит через символическую ссылку: ${file.path}`, 'SKILL_UNSAFE');
        }
      } else {
        fs.mkdirSync(component);
      }
    }
    if (fs.existsSync(dest) && fs.lstatSync(dest).isSymbolicLink()) {
      throw new UserError(`Файл скилла не может быть символической ссылкой: ${file.path}`, 'SKILL_UNSAFE');
    }
    fs.writeFileSync(dest, file.data, { flag: 'wx' });
  }
  const recordPath = path.join(base, 'record.json');
  if (fs.existsSync(recordPath) && fs.lstatSync(recordPath).isSymbolicLink()) {
    throw new UserError('record.json не может быть символической ссылкой', 'SKILL_UNSAFE');
  }
  fs.writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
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
    let recordText;
    try {
      recordText = JSON.stringify(record);
    } catch {
      skipped.push({ id, reason: 'BAD_RECORD' });
      continue;
    }
    if (!recordText || Buffer.byteLength(recordText, 'utf8') > IMPORT_LIMITS.maxRecordBytes) {
      skipped.push({ id, reason: 'SKILL_TOO_LARGE' });
      continue;
    }
    const scan = scanFiles([...files, { path: 'record.json', data: Buffer.from(recordText, 'utf8') }]);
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
