#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = new Set(process.argv.slice(2));
if (args.has('--help') || args.has('-h')) {
  process.stdout.write('Usage: node scripts/format.mjs [--check|--write]\nWithout flags defaults to --check.\n');
  process.exit(0);
}
const write = args.has('--write');
if (!write && !args.has('--check')) args.add('--check');

const TEXT_EXT = new Set(['.mjs', '.js', '.cjs', '.json', '.md', '.yml', '.yaml', '.txt', '.toml']);
const IGNORED_PREFIXES = ['node_modules/', 'build/', '.gradle/', 'state/', 'catalog/skills/'];

function listFiles() {
  let output = '';
  try {
    output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' });
  } catch {
    output = '';
  }
  return output
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((file) => fs.existsSync(file) && fs.statSync(file).isFile())
    .filter((file) => !IGNORED_PREFIXES.some((prefix) => file.startsWith(prefix) || file.includes(`/${prefix}`)))
    .filter((file) => TEXT_EXT.has(path.extname(file).toLowerCase()));
}

function formatText(text) {
  const normalized = text.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '');
  if (!normalized) return normalized;
  return normalized.endsWith('\n') ? normalized : `${normalized}\n`;
}

const changed = [];
const errors = [];
const files = listFiles();
for (const file of files) {
  const buffer = fs.readFileSync(file);
  if (buffer.includes(0)) continue;
  const text = buffer.toString('utf8');
  const formatted = formatText(text);
  if (formatted === text) continue;
  changed.push(file);
  if (write) {
    try {
      fs.writeFileSync(file, formatted, 'utf8');
    } catch (error) {
      errors.push(`${file}: ${error.message}`);
    }
  }
}

if (write) {
  process.stdout.write(`${JSON.stringify({ ok: errors.length === 0, mode: 'write', formatted: changed.length, files: changed, errors }, null, 2)}\n`);
  if (errors.length > 0) process.exitCode = 1;
} else {
  process.stdout.write(`${JSON.stringify({ ok: changed.length === 0 && errors.length === 0, mode: 'check', checked: files.length, unformatted: changed.length, files: changed, errors }, null, 2)}\n`);
  if (changed.length > 0 || errors.length > 0) process.exitCode = 1;
}
