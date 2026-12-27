import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { splitTextLines } from './text-lines.mjs';

const { files, source, flags, maxResults, contextLines } = workerData;
const regex = new RegExp(source, flags);
const matches = [];
let truncated = false;

outer: for (const file of files) {
  let buffer;
  let fd = null;
  try {
    fd = fs.openSync(file.full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 200 * 1024) continue;
    buffer = fs.readFileSync(fd);
  } catch {
    continue;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
  if (buffer.includes(0)) continue;
  const lines = splitTextLines(buffer.toString('utf8'));
  for (let i = 0; i < lines.length; i += 1) {
    if (!regex.test(lines[i])) continue;
    const item = { path: file.rel, line: i + 1, text: lines[i].trim().slice(0, 300) };
    if (contextLines > 0) {
      const before = [];
      const after = [];
      for (let j = Math.max(0, i - contextLines); j < i; j += 1) before.push(lines[j].trim().slice(0, 300));
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + contextLines); j += 1) after.push(lines[j].trim().slice(0, 300));
      if (before.length > 0) item.before = before;
      if (after.length > 0) item.after = after;
    }
    matches.push(item);
    if (matches.length >= maxResults) {
      truncated = true;
      break outer;
    }
  }
}
parentPort.postMessage({ matches, truncated });
