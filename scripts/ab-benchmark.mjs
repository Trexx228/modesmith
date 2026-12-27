#!/usr/bin/env node
/**
 * Local deterministic A/B benchmark of ModeSmith MCP tool effectiveness.
 *
 * Runs the same scenarios against a baseline runtime directory (for example the
 * locally installed ~/.modesmith/runtime) and the current repository, and
 * compares response/request bytes, error handling and approval behavior.
 *
 * Read-only with respect to both runtimes; fixtures live in temporary dirs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      options[key] = next;
      index += 1;
    } else {
      options[key] = true;
    }
  }
  return options;
}

async function loadRuntime(root, label) {
  const resolved = path.resolve(root);
  const pkgPath = path.join(resolved, 'package.json');
  if (!fs.existsSync(pkgPath)) throw new Error(`Runtime не найден: ${resolved}`);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const mcp = await import(pathToFileURL(path.join(resolved, 'src', 'mcp.mjs')).href);
  const tasks = await import(pathToFileURL(path.join(resolved, 'src', 'tasks.mjs')).href);
  return { root: resolved, label, version: pkg.version ?? 'unknown', mcp, tasks };
}

function createRpc(ctx, handleJsonRpc) {
  let id = 0;
  return async (name, args = {}) => {
    id += 1;
    const response = await handleJsonRpc({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name, arguments: args },
    }, ctx);
    const raw = response.result.content[0].text;
    const json = JSON.parse(raw);
    return {
      ok: response.result.isError !== true && json.ok !== false,
      bytes: Buffer.byteLength(raw, 'utf8'),
      json,
    };
  };
}

function setupFixture(base, runtime, { policy = null } = {}) {
  const root = path.join(base, 'project');
  const tasksDir = path.join(base, 'tasks');
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agent', 'modes', 'phase.json'), JSON.stringify({ phase: 'build' }), 'utf8');
  if (policy) {
    fs.writeFileSync(path.join(root, '.agent', 'modes', 'policy.json'), JSON.stringify(policy), 'utf8');
  }
  const ctx = runtime.mcp.createAgentModesContext({
    libraryRoot: runtime.root,
    rootDir: root,
    tasksDir,
    projectId: 'demo-desktop',
    env: {
      MODESMITH_APPROVAL_FILE: path.join(base, 'missing-approval.json'),
      MODESMITH_LEARNING: '0',
    },
  });
  return { root, tasksDir, ctx, rpc: createRpc(ctx, runtime.mcp.handleJsonRpc) };
}

function tempBase(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `modesmith-ab-${label}-`));
}

const PROPOSAL = { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } };

async function prepareWriteTask(fx, runtime) {
  const routed = await fx.rpc('route_task', { proposal: PROPOSAL });
  const { taskId, routeId } = routed.json.decision;
  runtime.tasks.recordLoadedSkill({ tasksDir: fx.tasksDir, routeId, skillId: 'public-repo-workflow' });
  runtime.tasks.approveTask({ tasksDir: fx.tasksDir, taskId, action: 'write', scope: 'src/app.js', grantedBy: 'cli' });
  return { taskId, routeId };
}

async function scenarioRead(runtime) {
  const base = tempBase('read');
  try {
    const fx = setupFixture(base, runtime);
    fs.mkdirSync(path.join(fx.root, 'src'), { recursive: true });
    const lines = Array.from({ length: 1000 }, (_, index) => `line-${index + 1}-${'x'.repeat(60)}`);
    fs.writeFileSync(path.join(fx.root, 'src', 'big.txt'), `${lines.join('\n')}\n`, 'utf8');
    const isCurrent = runtime.label === 'current';
    const call = isCurrent
      ? await fx.rpc('read_range', { path: 'src/big.txt', startLine: 500, endLine: 520, numbers: true })
      : await fx.rpc('read_file', { path: 'src/big.txt' });
    const content = typeof call.json.content === 'string' ? call.json.content : '';
    return {
      ok: call.ok,
      responseBytes: call.bytes,
      details: {
        tool: isCurrent ? 'read_range' : 'read_file',
        returnedBytes: Buffer.byteLength(content, 'utf8'),
        linesReturned: content ? content.split('\n').length : 0,
      },
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

async function scenarioSearch(runtime) {
  const base = tempBase('search');
  try {
    const fx = setupFixture(base, runtime);
    fs.mkdirSync(path.join(fx.root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(fx.root, 'docs'), { recursive: true });
    for (let index = 0; index < 25; index += 1) {
      const lines = Array.from({ length: 10 }, (_, line) => (
        line === 5 ? `needle documentation ${index}` : `doc ${index} line ${line}`
      ));
      fs.writeFileSync(path.join(fx.root, 'docs', `note${String(index).padStart(2, '0')}.md`), `${lines.join('\n')}\n`, 'utf8');
    }
    for (let index = 0; index < 25; index += 1) {
      const lines = Array.from({ length: 10 }, (_, line) => (
        index === 7 && line === 5 ? 'const needle = 42;' : `const value${line} = ${line};`
      ));
      fs.writeFileSync(path.join(fx.root, 'src', `module${String(index).padStart(2, '0')}.js`), `${lines.join('\n')}\n`, 'utf8');
    }
    const isCurrent = runtime.label === 'current';
    const call = isCurrent
      ? await fx.rpc('search_regex', { query: 'needle', path: 'src', glob: '*.js', maxResults: 200 })
      : await fx.rpc('search_files', { query: 'needle', path: 'src', maxResults: 200 });
    return {
      ok: call.ok,
      responseBytes: call.bytes,
      details: {
        tool: isCurrent ? 'search_regex' : 'search_files',
        matches: Array.isArray(call.json.matches) ? call.json.matches.length : 0,
      },
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

async function scenarioEdit(runtime) {
  const base = tempBase('edit');
  try {
    const fx = setupFixture(base, runtime);
    fs.mkdirSync(path.join(fx.root, 'src'), { recursive: true });
    const lines = Array.from({ length: 800 }, (_, index) => `const value${index + 1} = ${index + 1};`);
    lines[400] = 'const version = 1;';
    const original = `${lines.join('\n')}\n`;
    const file = path.join(fx.root, 'src', 'app.js');
    fs.writeFileSync(file, original, 'utf8');
    const { routeId } = await prepareWriteTask(fx, runtime);
    const isCurrent = runtime.label === 'current';
    const args = isCurrent
      ? { routeId, path: 'src/app.js', edits: [{ oldText: 'const version = 1;', newText: 'const version = 2;' }] }
      : { routeId, path: 'src/app.js', content: original.replace('const version = 1;', 'const version = 2;') };
    const call = await fx.rpc(isCurrent ? 'edit_file' : 'write_file', args);
    const finalContent = fs.readFileSync(file, 'utf8');
    return {
      ok: call.ok,
      responseBytes: call.bytes,
      details: {
        tool: isCurrent ? 'edit_file' : 'write_file',
        requestArgBytes: Buffer.byteLength(JSON.stringify(args), 'utf8'),
        changed: finalContent.includes('const version = 2;'),
      },
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

async function scenarioBriefing(runtime) {
  const base = tempBase('briefing');
  try {
    const fx = setupFixture(base, runtime);
    const routed = await fx.rpc('route_task', { proposal: PROPOSAL });
    const { routeId } = routed.json.decision;
    const first = await fx.rpc('get_stage_briefing', { routeId });
    const second = await fx.rpc('get_stage_briefing', { routeId });
    const skill = (second.json.skills ?? []).find((item) => item.id === 'public-repo-workflow');
    return {
      ok: first.ok && second.ok,
      responseBytes: second.bytes,
      details: {
        tool: 'get_stage_briefing',
        firstResponseBytes: first.bytes,
        secondResponseBytes: second.bytes,
        contentOmitted: skill?.contentOmitted === true,
        hasSkillContent: typeof skill?.content === 'string' && skill.content.length > 0,
      },
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

async function scenarioAdvancePreflight(runtime) {
  const base = tempBase('advance');
  try {
    const fx = setupFixture(base, runtime, { policy: { exec: { allow: ['test'], isolation: 'none' } } });
    fx.ctx.lib.projects['demo-desktop'].commands.test = `node -e "console.log('should-not-run')"`;
    const routed = await fx.rpc('route_task', { proposal: PROPOSAL });
    const { taskId, routeId } = routed.json.decision;
    runtime.tasks.recordLoadedSkill({ tasksDir: fx.tasksDir, routeId, skillId: 'public-repo-workflow' });
    const moved = await fx.rpc('advance_task', {
      taskId,
      routeId,
      evidence: { plan: 'План: добавить функцию и проверить тестом.', acceptance_criteria: 'Критерии приёмки описаны.' },
    });
    const requested = await fx.rpc('request_approval', { taskId, routeId, action: 'local-exec', scope: 'test' });
    const requestId = requested.json.request?.id ?? requested.json.requestId ?? null;
    if (moved.ok && requestId) {
      runtime.tasks.approveTask({ tasksDir: fx.tasksDir, taskId, action: 'local-exec', scope: 'test', requestId, grantedBy: 'cli' });
    }
    const denied = await fx.rpc('advance_task', { taskId, routeId, commandId: 'test', evidence: {} });
    const stored = runtime.tasks.loadTask(fx.tasksDir, taskId);
    const grants = runtime.tasks.trustedApprovals(fx.tasksDir, taskId);
    const testGrant = grants.find((item) => item.action === 'local-exec' && item.scope === 'test') ?? null;
    return {
      ok: denied.ok === false,
      responseBytes: denied.bytes,
      details: {
        tool: 'advance_task',
        errorCode: denied.json.error?.code ?? null,
        commandRan: Array.isArray(stored.history) && stored.history.some((item) => item.event === 'gateway_exec'),
        grantConsumed: testGrant !== null && Boolean(testGrant.consumedAt),
      },
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

const SCENARIOS = [
  { id: 'read_window', title: 'Чтение 21 строки из файла 1000 строк', run: scenarioRead },
  { id: 'search_parity', title: 'Поиск по src: search_files vs search_regex (одинаковая задача)', run: scenarioSearch },
  { id: 'edit_patch', title: 'Точечная правка через edit_file вместо полного write_file', run: scenarioEdit },
  { id: 'briefing_reload', title: 'Повторный get_stage_briefing без повторной отправки SKILL.md', run: scenarioBriefing },
  { id: 'advance_preflight', title: 'advance_task с неверным evidence не запускает команду и не жжёт грант', run: scenarioAdvancePreflight },
];

function savedPct(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before <= 0) return null;
  return Number((((before - after) / before) * 100).toFixed(2));
}

export function compareScenario(baseline, current) {
  const comparison = {};
  if (!baseline?.ok || !current?.ok) {
    comparison.incomparable = true;
    comparison.baselineOk = Boolean(baseline?.ok);
    comparison.currentOk = Boolean(current?.ok);
    return comparison;
  }
  const responseSaved = savedPct(baseline.responseBytes, current.responseBytes);
  if (responseSaved !== null) comparison.responseBytesSavedPct = responseSaved;
  for (const [key, value] of Object.entries(baseline.details ?? {})) {
    const other = current.details?.[key];
    if (typeof value === 'number' && typeof other === 'number') {
      const saved = savedPct(value, other);
      if (saved !== null) comparison[`${key}SavedPct`] = saved;
    }
  }
  return comparison;
}

async function safeRun(scenario, runtime) {
  try {
    return await scenario.run(runtime);
  } catch (error) {
    return {
      ok: false,
      responseBytes: 0,
      details: { error: error instanceof Error ? error.message : String(error) },
    };
  }
}

export async function runBenchmark({ baselineDir, currentDir = ROOT, only = null, now = new Date() } = {}) {
  const resolvedBaseline = path.resolve(baselineDir || path.join(os.homedir(), '.modesmith', 'runtime'));
  let selected = SCENARIOS;
  if (only && only.length > 0) {
    const known = new Set(SCENARIOS.map((scenario) => scenario.id));
    for (const id of only) {
      if (!known.has(id)) throw new Error(`Неизвестный сценарий: ${id}`);
    }
    const wanted = new Set(only);
    selected = SCENARIOS.filter((scenario) => wanted.has(scenario.id));
  }
  const baselineRuntime = await loadRuntime(resolvedBaseline, 'baseline');
  const currentRuntime = await loadRuntime(currentDir, 'current');
  const scenarios = [];
  for (const scenario of selected) {
    const baseline = await safeRun(scenario, baselineRuntime);
    const current = await safeRun(scenario, currentRuntime);
    scenarios.push({
      id: scenario.id,
      title: scenario.title,
      baseline,
      current,
      comparison: compareScenario(baseline, current),
    });
  }
  const baselineBytes = scenarios.reduce((sum, item) => sum + (item.baseline.responseBytes ?? 0), 0);
  const currentBytes = scenarios.reduce((sum, item) => sum + (item.current.responseBytes ?? 0), 0);
  const failedScenarios = scenarios.filter((item) => !item.baseline.ok || !item.current.ok).length;
  return {
    ok: true,
    generatedAt: now.toISOString(),
    baseline: { root: baselineRuntime.root, version: baselineRuntime.version },
    current: { root: currentRuntime.root, version: currentRuntime.version },
    scenarios,
    summary: {
      scenarios: scenarios.length,
      allOk: failedScenarios === 0,
      failedScenarios,
      baselineResponseBytes: baselineBytes,
      currentResponseBytes: currentBytes,
      responseBytesSavedPct: failedScenarios === 0 ? savedPct(baselineBytes, currentBytes) : null,
    },
    note: 'Deterministic local A/B measurement on temporary fixtures; no runtime files are modified.',
  };
}

function metricValue(run, key) {
  if (key === 'responseBytes') return run.responseBytes;
  return run.details?.[key];
}

export function formatMarkdown(report) {
  const lines = [
    '# ModeSmith A/B tool benchmark',
    '',
    `- Generated: ${report.generatedAt}`,
    `- Baseline: ${report.baseline.root} (v${report.baseline.version})`,
    `- Current: ${report.current.root} (v${report.current.version})`,
    `- Summary: ${report.summary.scenarios} scenarios, response bytes ${report.summary.baselineResponseBytes} -> ${report.summary.currentResponseBytes} (saved ${report.summary.responseBytesSavedPct ?? 'n/a'}%)`,
    '',
    `> ${report.note}`,
    '',
  ];
  for (const item of report.scenarios) {
    lines.push(
      `## ${item.title} (\`${item.id}\`)`,
      '',
      `- baseline: ok=${item.baseline.ok}, responseBytes=${item.baseline.responseBytes}, details=\`${JSON.stringify(item.baseline.details)}\``,
      `- current: ok=${item.current.ok}, responseBytes=${item.current.responseBytes}, details=\`${JSON.stringify(item.current.details)}\``,
      `- comparison: \`${JSON.stringify(item.comparison)}\``,
      '',
    );
  }
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help || options.h) {
    console.log(`ModeSmith A/B tool benchmark

Usage:
  node scripts/ab-benchmark.mjs [--baseline <runtime dir>] [--only <id,id>] [--format json|md] [--out <file>]

Notes:
  - Default baseline: ~/.modesmith/runtime (locally installed runtime copy).
  - Scenario ids: ${SCENARIOS.map((scenario) => scenario.id).join(', ')}.
  - Fixtures run in temporary directories; runtime files are not modified.
`);
    return 0;
  }
  const format = typeof options.format === 'string' ? options.format : 'json';
  if (format !== 'json' && format !== 'md') {
    console.error(`--format поддерживает только json или md (получено "${format}")`);
    return 2;
  }
  const only = typeof options.only === 'string'
    ? options.only.split(',').map((item) => item.trim()).filter(Boolean)
    : null;
  const report = await runBenchmark({
    baselineDir: typeof options.baseline === 'string' ? options.baseline : undefined,
    only,
  });
  const output = format === 'md' ? formatMarkdown(report) : JSON.stringify(report, null, 2);
  if (typeof options.out === 'string') {
    fs.mkdirSync(path.dirname(path.resolve(options.out)), { recursive: true });
    fs.writeFileSync(options.out, `${output}\n`, 'utf8');
  } else {
    console.log(output);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => {
    if (code) process.exitCode = code;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
