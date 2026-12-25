import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'catalog', 'state', 'build', '.gradle', '.agent']);
const GITHUB_REPO = 'https://github.com/Trexx228/modesmith';

function walkMarkdown(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkMarkdown(path.join(dir, entry.name), out);
    } else if (entry.name.endsWith('.md')) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function slug(heading) {
  return heading
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

function headingsFromText(text) {
  return new Set([...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => slug(match[1])));
}

function headings(file) {
  return headingsFromText(fs.readFileSync(file, 'utf8'));
}

function gitText(args) {
  return execFileSync('git', ['-C', ROOT, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const MAIN_REF = (() => {
  try {
    return gitText(['rev-parse', '--verify', 'origin/main']).trim() || null;
  } catch {
    return null;
  }
})();

function mainObjectType(rel) {
  try {
    return gitText(['cat-file', '-t', `${MAIN_REF}:${rel}`]).trim();
  } catch {
    return null;
  }
}

const mainHeadingsCache = new Map();
function mainHeadings(rel) {
  if (!mainHeadingsCache.has(rel)) {
    mainHeadingsCache.set(rel, headingsFromText(gitText(['show', `${MAIN_REF}:${rel}`])));
  }
  return mainHeadingsCache.get(rel);
}

function checkFile(file) {
  const issues = [];
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const dir = path.dirname(file);
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1].trim();
    if (target.startsWith('mailto:')) continue;
    if (/^https?:\/\//.test(target)) {
      if (!target.startsWith(GITHUB_REPO)) continue;
      const rest = target.slice(GITHUB_REPO.length);
      let pathPart = null;
      let anchor = null;
      let expectedKind = 'blob';
      if (rest.startsWith('#')) {
        pathPart = 'README.md';
        anchor = rest.slice(1);
      } else if (rest.startsWith('/blob/main/')) {
        const without = rest.slice('/blob/main/'.length);
        const hash = without.indexOf('#');
        pathPart = hash >= 0 ? without.slice(0, hash) : without;
        anchor = hash >= 0 ? without.slice(hash + 1) : null;
      } else if (rest.startsWith('/tree/main/')) {
        const without = rest.slice('/tree/main/'.length);
        const hash = without.indexOf('#');
        pathPart = hash >= 0 ? without.slice(0, hash) : without;
        expectedKind = 'tree';
      } else {
        continue;
      }
      let decoded = pathPart;
      try { decoded = decodeURIComponent(pathPart); } catch {}
      if (MAIN_REF) {
        const kind = mainObjectType(decoded);
        if (kind !== expectedKind) {
          issues.push(`${rel}: missing or wrong GitHub target on origin/main ${target}`);
          continue;
        }
        if (anchor && decoded.endsWith('.md') && kind === 'blob') {
          if (!mainHeadings(decoded).has(anchor.toLowerCase())) issues.push(`${rel}: missing GitHub anchor on origin/main ${target}`);
        }
      } else {
        const resolved = path.join(ROOT, decoded);
        if (!fs.existsSync(resolved)) {
          issues.push(`${rel}: missing GitHub target ${target}`);
          continue;
        }
        if (anchor && resolved.endsWith('.md') && fs.statSync(resolved).isFile()) {
          if (!headings(resolved).has(anchor.toLowerCase())) issues.push(`${rel}: missing GitHub anchor ${target}`);
        }
      }
      continue;
    }
    if (target.startsWith('#')) {
      if (!headings(file).has(target.slice(1).toLowerCase())) issues.push(`${rel}: missing anchor ${target}`);
      continue;
    }
    const hash = target.indexOf('#');
    const pathPart = hash >= 0 ? target.slice(0, hash) : target;
    const anchor = hash >= 0 ? target.slice(hash + 1) : null;
    let decoded = pathPart;
    try { decoded = decodeURIComponent(pathPart); } catch {}
    const resolved = path.resolve(dir, decoded);
    if (!fs.existsSync(resolved)) {
      issues.push(`${rel}: missing local target ${target}`);
      continue;
    }
    if (anchor && resolved.endsWith('.md') && fs.statSync(resolved).isFile()) {
      if (!headings(resolved).has(anchor.toLowerCase())) issues.push(`${rel}: missing local anchor ${target}`);
    }
  }
  return issues;
}

test('docs: локальные ссылки, якоря и абсолютные ссылки на GitHub ведут на существующие цели', () => {
  const files = walkMarkdown(ROOT);
  const issues = [];
  for (const file of files) issues.push(...checkFile(file));
  assert.equal(
    issues.length,
    0,
    `Битые ссылки в документации${MAIN_REF ? ' (абсолютные GitHub-ссылки проверяются по origin/main)' : ''}:\n${issues.join('\n')}`,
  );
});
