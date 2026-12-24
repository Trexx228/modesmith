#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const JS_EXT = new Set(['.mjs', '.js', '.cjs']);
const TEXT_EXT = new Set(['.mjs', '.js', '.cjs', '.json', '.md', '.yml', '.yaml', '.txt', '.toml']);
const IGNORED_PREFIXES = ['node_modules/', 'build/', '.gradle/', 'state/', 'catalog/skills/'];

function listFiles() {
  let output = '';
  try {
    output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' });
  } catch {
    output = '';
  }
  if (!output.trim()) {
    const walk = (dir, rel = '') => {
      const out = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const child = path.join(dir, entry.name);
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (IGNORED_PREFIXES.some((prefix) => childRel.startsWith(prefix) || childRel.includes(`/${prefix}`))) continue;
        if (entry.isDirectory()) out.push(...walk(child, childRel));
        else if (entry.isFile()) out.push(childRel);
      }
      return out;
    };
    output = walk(process.cwd()).join('\n');
  }
  return output
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((file) => fs.existsSync(file) && fs.statSync(file).isFile())
    .filter((file) => !IGNORED_PREFIXES.some((prefix) => file.startsWith(prefix) || file.includes(`/${prefix}`)))
    .filter((file) => TEXT_EXT.has(path.extname(file).toLowerCase()));
}

const errors = [];
const files = listFiles();
let jsChecked = 0;
let jsonChecked = 0;
let textChecked = 0;

for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  const buffer = fs.readFileSync(file);
  const text = buffer.toString('utf8');
  textChecked += 1;

  if (buffer.includes(0)) {
    errors.push(`${file}: бинарный файл в текстовом списке`);
    continue;
  }
  if (text.includes('\r\n')) errors.push(`${file}: CRLF вместо LF`);
  if (text.length > 0 && !text.endsWith('\n')) errors.push(`${file}: нет перевод строки в конце файла`);
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    if (/[ \t]+$/.test(line)) errors.push(`${file}:${index + 1}: пробелы в конце строки`);
    if (/^\t/.test(line)) errors.push(`${file}:${index + 1}: табуляция в отступе`);
    if (/^(<<<<<<<|>>>>>>>) /.test(line)) errors.push(`${file}:${index + 1}: маркер конфликта`);
  });

  if (ext === '.json') {
    try {
      JSON.parse(text.replace(/^\uFEFF/, ''));
      jsonChecked += 1;
    } catch (error) {
      errors.push(`${file}: некорректный JSON (${error.message})`);
    }
  }
  if (JS_EXT.has(ext)) {
    if (/^\s*debugger\s*;?\s*$/m.test(text)) errors.push(`${file}: debugger в коде`);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      errors.push(`${file}: синтаксис (${(result.stderr || result.stdout || 'ошибка').trim().split('\n').slice(0, 3).join(' ')})`);
    } else {
      jsChecked += 1;
    }
  }
}

const report = {
  ok: errors.length === 0,
  checked: { files: files.length, js: jsChecked, json: jsonChecked, text: textChecked },
  errors,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.ok) process.exitCode = 1;
