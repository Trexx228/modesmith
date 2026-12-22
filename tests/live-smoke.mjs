import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { acquireSkill, searchLocalSkills } from '../src/skills.mjs';
import { detectSandboxBackend, runSandboxedCommand } from '../src/sandbox.mjs';

const REPO = 'obra/superpowers';
const REF = '522986dabe61efd8bee711a6ffe30df679cf6195';

async function liveGithub() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-live-'));
  try {
    const clean = await acquireSkill({
      skillsDir: dir,
      repo: REPO,
      path: 'skills/requesting-code-review',
      ref: REF,
      target: 'request code review',
    });
    if (clean.status !== 'installed') throw new Error(`ожидался installed, получено ${clean.status}: ${clean.reason ?? ''}`);
    if (clean.record?.source?.commitSha !== REF) throw new Error('commitSha не закреплён');
    if (clean.record?.license !== 'MIT') throw new Error(`лицензия не распознана: ${clean.record?.license}`);
    const found = searchLocalSkills({ skillsDir: dir, query: 'request code review' });
    if (!found.some((item) => item.id === clean.id)) throw new Error('установленный скилл не найден локально');
    const rejected = await acquireSkill({
      skillsDir: dir,
      repo: REPO,
      path: 'skills/brainstorming',
      ref: REF,
      target: 'brainstorming ideas',
    });
    if (rejected.status === 'installed') throw new Error('опасный кандидат не должен устанавливаться');
    return { github: 'ok', installed: clean.id, rejected: rejected.reason ?? rejected.status };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function liveContainer() {
  const backend = detectSandboxBackend({ env: process.env });
  if (!backend) return { container: 'blocked', reason: 'docker/podman daemon недоступен' };
  const run = await runSandboxedCommand({
    command: `node -e "console.log('sandbox-ok')"`,
    rootDir: process.cwd(),
    backend,
    timeoutMs: 180000,
    network: 'none',
  });
  if (run.exitCode !== 0 || !String(run.stdout).includes('sandbox-ok')) {
    return { container: 'blocked', reason: `контейнер не выполнил команду: ${run.stderr || run.stdout}` };
  }
  const timed = await runSandboxedCommand({
    command: 'sleep 10',
    rootDir: process.cwd(),
    backend,
    timeoutMs: 1500,
    network: 'none',
  });
  if (!timed.timedOut) throw new Error('sandbox timeout не сработал для sleep 10');
  await new Promise((resolve) => setTimeout(resolve, 500));
  const leftovers = spawnSync(
    backend.name,
    ['ps', '-a', '--filter', 'name=modesmith-', '--format', '{{.Names}}'],
    { encoding: 'utf8', timeout: 5000 },
  );
  if (leftovers.stdout?.trim()) throw new Error(`после timeout остались контейнеры: ${leftovers.stdout.trim()}`);
  return { container: 'ok', backend: backend.name, isolation: run.isolation, timeoutCleanup: 'ok' };
}

const report = { ...(await liveGithub()), ...(await liveContainer()) };
console.log(JSON.stringify(report, null, 2));
if (report.github !== 'ok') process.exitCode = 1;
if (report.container === 'blocked') process.exitCode = report.github === 'ok' ? 2 : 1;
