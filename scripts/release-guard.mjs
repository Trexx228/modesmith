#!/usr/bin/env node
// Fail-closed release gate: local tree, pushed main, published runtime tag and
// green GitHub Actions run on main must all line up before a release is allowed.

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RUNTIME_TAG, validateRepository } from '../ci/release-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELP = `ModeSmith release guard

Usage: node scripts/release-guard.mjs [--root <dir>] [--allow-dirty] [--watch] [--interval-ms <ms>]

Checks (fail-closed):
  - repository invariants (versions, runtime pin, tag/pin ancestry and tag-tree pin, workflow permissions/SHA pins)
  - clean working tree (unless --allow-dirty)
  - current branch is main and HEAD is pushed to origin/main
  - runtime tag (RUNTIME_TAG) exists on origin and points to HEAD
  - latest GitHub Actions "ci" push run on main for HEAD is completed and success

Exit codes: 0 ok, 1 gate failed, 2 bad arguments.`;

export function evaluateReleaseGuard(facts) {
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail: String(detail) });
  const repositoryErrors = Array.isArray(facts?.repositoryErrors) ? facts.repositoryErrors : [];
  add('repository', repositoryErrors.length === 0, repositoryErrors.length === 0 ? 'versions, runtime pin, runtime tag/pin consistency, workflow permissions and action SHA pins are valid' : repositoryErrors.join('; '));
  add('branch', facts?.branch === 'main', facts?.branch === 'main' ? 'branch is main' : `release must be built from main (current: ${facts?.branch ?? 'unknown'})`);
  add('clean-tree', facts?.clean === true, facts?.clean === true ? 'working tree is clean' : 'working tree has uncommitted or untracked changes');
  const headSha = facts?.headSha ?? null;
  const remoteMainSha = facts?.remoteMainSha ?? null;
  add('pushed-main', Boolean(headSha && remoteMainSha && headSha === remoteMainSha), !headSha
    ? 'cannot read HEAD commit'
    : !remoteMainSha
      ? 'cannot read origin/main (remote unavailable or origin missing)'
      : headSha === remoteMainSha
        ? `HEAD ${headSha.slice(0, 12)} is pushed to origin/main`
        : `HEAD ${headSha.slice(0, 12)} != origin/main ${String(remoteMainSha).slice(0, 12)}`);
  const runtimeTag = facts?.runtimeTag ?? RUNTIME_TAG;
  const remoteTagSha = facts?.remoteTagSha ?? null;
  const tagOnHead = Boolean(headSha && remoteTagSha && remoteTagSha === headSha);
  add('published-tag', tagOnHead, !remoteTagSha
    ? `runtime tag ${runtimeTag} is not published on origin`
    : tagOnHead
      ? `${runtimeTag} points to HEAD ${headSha.slice(0, 12)}`
      : `${runtimeTag} points to ${String(remoteTagSha).slice(0, 12)}, not HEAD ${String(headSha ?? '').slice(0, 12)}`);
  const runs = Array.isArray(facts?.workflowRuns) ? facts.workflowRuns : [];
  const relevant = headSha
    ? runs.filter((run) => run && run.headSha === headSha && run.event === 'push' && run.branch === 'main')
    : [];
  const completed = relevant.filter((run) => run.status === 'completed');
  const failed = completed.filter((run) => run.conclusion !== 'success');
  const passed = completed.some((run) => run.conclusion === 'success');
  const workflowOk = Boolean(headSha) && passed && failed.length === 0;
  const workflowDetail = !headSha
    ? 'cannot read HEAD commit'
    : relevant.length === 0
      ? `no GitHub Actions "ci" push run on main for HEAD ${headSha.slice(0, 12)}`
      : failed.length > 0
        ? `GitHub Actions run(s) failed for HEAD: ${failed.map((run) => run.databaseId ?? run.conclusion).join(', ')}`
        : passed
          ? `GitHub Actions ci push run on main is green for HEAD ${headSha.slice(0, 12)}`
          : 'GitHub Actions run for HEAD is not completed yet';
  add('github-actions-green', workflowOk, workflowDetail);
  const ok = checks.every((check) => check.ok);
  return { ok, checks, errors: checks.filter((check) => !check.ok).map((check) => `${check.id}: ${check.detail}`) };
}

function runJson(command, args, { cwd, env = process.env, timeout = 60000 } = {}) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status !== 0) return { ok: false, error: (result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 500) };
  try {
    return { ok: true, data: JSON.parse(result.stdout) };
  } catch (error) {
    return { ok: false, error: `invalid JSON from ${command}: ${error.message}` };
  }
}

function runText(command, args, { cwd, env = process.env, timeout = 60000 } = {}) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status !== 0) return { ok: false, error: (result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 500) };
  return { ok: true, text: String(result.stdout ?? '') };
}

function parseLsRemote(text, ref) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim().split(/\s+/)).filter((parts) => parts.length >= 2);
  const exact = lines.filter((parts) => parts[1] === ref);
  const peeled = lines.filter((parts) => parts[1] === `${ref}^{}`);
  const chosen = peeled[0] ?? exact[0] ?? null;
  return chosen ? chosen[0] : null;
}

export function collectReleaseGuardFacts({
  root = ROOT,
  env = process.env,
  runtimeTag = RUNTIME_TAG,
  ghCommand = process.env.GH_BIN || 'gh',
} = {}) {
  const cwd = path.resolve(root);
  let repositoryErrors = [];
  try {
    repositoryErrors = validateRepository(cwd, { requireTag: true });
  } catch (error) {
    repositoryErrors = [`repository validation failed: ${error instanceof Error ? error.message : String(error)}`];
  }
  const branchResult = runText('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, env });
  const headResult = runText('git', ['rev-parse', 'HEAD'], { cwd, env });
  const statusResult = runText('git', ['status', '--porcelain'], { cwd, env });
  const remoteMainResult = runText('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd, env });
  const remoteTagResult = runText('git', ['ls-remote', 'origin', `refs/tags/${runtimeTag}`, `refs/tags/${runtimeTag}^{}`], { cwd, env });
  const workflowsResult = runJson(ghCommand, [
    'run', 'list',
    '--workflow', 'ci.yml',
    '--branch', 'main',
    '--limit', '15',
    '--json', 'databaseId,conclusion,status,headSha,event,headBranch,createdAt',
  ], { cwd, env });
  const workflowRuns = workflowsResult.ok && Array.isArray(workflowsResult.data)
    ? workflowsResult.data.map((run) => ({
      databaseId: run.databaseId,
      conclusion: run.conclusion,
      status: run.status,
      headSha: run.headSha,
      event: run.event,
      branch: run.headBranch,
      createdAt: run.createdAt,
    }))
    : [];
  const headSha = headResult.ok ? headResult.text.trim() : null;
  const remoteTagSha = remoteTagResult.ok ? parseLsRemote(remoteTagResult.text, `refs/tags/${runtimeTag}`) : null;
  return {
    branch: branchResult.ok ? branchResult.text.trim() : null,
    headSha,
    clean: statusResult.ok ? statusResult.text.trim() === '' : false,
    remoteMainSha: remoteMainResult.ok ? parseLsRemote(remoteMainResult.text, 'refs/heads/main') : null,
    runtimeTag,
    remoteTagSha,
    workflowRuns,
    repositoryErrors: [
      ...repositoryErrors,
      ...(branchResult.ok ? [] : [`git branch: ${branchResult.error}`]),
      ...(headResult.ok ? [] : [`git HEAD: ${headResult.error}`]),
      ...(statusResult.ok ? [] : [`git status: ${statusResult.error}`]),
      ...(workflowsResult.ok ? [] : [`github actions status: ${workflowsResult.error}`]),
    ],
  };
}

export function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const known = new Set(['--allow-dirty', '--root', '--watch', '--interval-ms']);
  const valueArg = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : null;
  };
  const root = valueArg('--root') ? path.resolve(valueArg('--root')) : ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--root' || token === '--interval-ms') {
      index += 1;
      if (!argv[index]) {
        process.stdout.write(`${JSON.stringify({ ok: false, error: { code: 'BAD_ARGS', message: `${token} requires a value` } }, null, 2)}\n`);
        return 2;
      }
      continue;
    }
    if (!known.has(token)) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: { code: 'BAD_ARGS', message: `Unknown option ${token}. Run --help.` } }, null, 2)}\n`);
      return 2;
    }
  }
  const allowDirty = argv.includes('--allow-dirty');
  const check = () => {
    const facts = collectReleaseGuardFacts({ root });
    if (allowDirty) facts.clean = true;
    return { ...evaluateReleaseGuard(facts), root, allowDirty };
  };
  if (argv.includes('--watch')) {
    const intervalRaw = Number(valueArg('--interval-ms') ?? 60000);
    const intervalMs = Number.isFinite(intervalRaw) && intervalRaw >= 1000 ? Math.floor(intervalRaw) : 60000;
    let lastSignature = null;
    const runOnce = () => {
      const report = check();
      const signature = JSON.stringify({ ok: report.ok, errors: report.errors });
      if (signature === lastSignature) return;
      lastSignature = signature;
      process.stdout.write(`${JSON.stringify({ ...report, watchedAt: new Date().toISOString(), intervalMs }, null, 2)}\n`);
    };
    runOnce();
    setInterval(runOnce, intervalMs);
    return null;
  }
  const report = check();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const code = main();
  if (typeof code === 'number') process.exitCode = code;
}
