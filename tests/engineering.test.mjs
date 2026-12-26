import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validateLibrarySchemas, validateAgainstSchema } from '../src/schema.mjs';
import { validateProposal } from '../src/router.mjs';
import * as tasks from '../src/tasks.mjs';
import * as mcp from '../src/mcp.mjs';
import * as mcpTools from '../src/mcp-tools.mjs';
import * as skills from '../src/skills.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('MS-15: тесты разнесены по профильным файлам, модули выделены, package scripts обновлены', () => {
  for (const name of ['routing.test.mjs', 'onboarding.test.mjs', 'ops.test.mjs', 'catalog.test.mjs', 'mcp-stdio.test.mjs', 'engineering.test.mjs']) {
    assert.equal(fs.existsSync(path.join(ROOT, 'tests', name)), true, `нет профильного теста tests/${name}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'tests', 'router.test.mjs')), false, 'monolith tests/router.test.mjs должен быть разбит');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.test, /tests\/\*\.test\.mjs/);
  assert.equal(typeof pkg.scripts.lint, 'string');
  assert.equal(typeof pkg.scripts['format:check'], 'string');
  assert.equal(typeof pkg.scripts.format, 'string');
  assert.equal(typeof pkg.scripts.coverage, 'string');

  for (const name of ['file-lock.mjs', 'route-log.mjs', 'mcp-tools.mjs', 'skill-safety.mjs', 'skill-bundle.mjs']) {
    assert.equal(fs.existsSync(path.join(ROOT, 'src', name)), true, `нет выделенного модуля src/${name}`);
  }
  for (const name of ['withTaskLock', 'verifyRouteLog', 'archiveRouteLog', 'routeLogInsights', 'routeLogFile']) {
    assert.equal(typeof tasks[name], 'function', `tasks.mjs должен экспортировать ${name}`);
  }
  for (const name of ['toolDefinitions']) {
    assert.equal(typeof mcpTools[name], 'function', `mcp-tools.mjs должен экспортировать ${name}`);
  }
  for (const name of ['handleJsonRpc', 'startStdioServer', 'createAgentModesContext']) {
    assert.equal(typeof mcp[name], 'function', `mcp.mjs должен экспортировать ${name}`);
  }
  for (const name of ['verifySkillDirectory', 'verifyLocalSkills', 'exportSkillsBundle', 'importSkillsBundle', 'scanFiles', 'lintBundledSkills']) {
    assert.equal(typeof skills[name], 'function', `skills.mjs должен экспортировать ${name}`);
  }
});

test('MS-17: реальные ошибки MCP — подсказки формы proposal, Plan/Build в BB и явные описания инструментов', async () => {
  const fakeLib = { vocabulary: { actions: { fix: {}, add: {}, change: {} }, objects: { bug: {}, feature: {}, config: {} } } };
  assert.throws(
    () => validateProposal(fakeLib, { action: 'fix', object: 'bug', confidence: 0.9, scope: 'global' }),
    (error) => error.message.includes('scope должно быть объектом') && error.message.includes('Форма карточки'),
  );
  assert.throws(
    () => validateProposal(fakeLib, { action: 'change', object: 'config', confidence: 0.8, inputs: ['key'] }),
    (error) => error.message.includes('inputs должно быть объектом') && error.message.includes('Форма карточки'),
  );
  assert.throws(
    () => validateProposal(fakeLib, { action: 'change', object: 'config', confidence: 0.8, alternatives: ['fix bug'] }),
    (error) => error.message.includes('alternatives[0]') && error.message.includes('Форма карточки'),
  );
  assert.throws(
    () => validateProposal(fakeLib, { action: 'Настроить ключ', object: 'config', confidence: 0.8 }),
    (error) => error.message.includes('id из словаря') && error.message.includes('Форма карточки'),
  );

  const ruTools = mcpTools.toolDefinitions('ru');
  const planTool = ruTools.find((tool) => tool.name === 'plan_task');
  const routeTool = ruTools.find((tool) => tool.name === 'route_task');
  assert.match(planTool.inputSchema.properties.proposal.description, /Пример/);
  assert.match(routeTool.description, /plan_task/);
  assert.match(routeTool.inputSchema.properties.proposal.description, /пример/i);
  const enToolsText = JSON.stringify(mcpTools.toolDefinitions('en'));
  assert.equal(/[\u0400-\u04FF]/.test(enToolsText), false, 'английские описания инструментов не должны содержать кириллицу');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-ms17-'));
  try {
    const response = await mcp.handleJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'route_task',
        arguments: { proposal: { action: 'fix', object: 'bug', confidence: 0.9, scope: { area: 'app' } } },
      },
    }, {
      rootDir: tempRoot,
      runtimeEnv: {},
      capabilities: { phase: { external: true, owner: 'bb', phase: 'plan', mode: 'adapter', source: 'external' } },
    });
    assert.equal(response.result.isError, true);
    const payload = JSON.parse(response.result.content[0].text);
    assert.equal(payload.error.code, 'BUILD_PHASE_REQUIRED');
    assert.match(payload.error.message, /Plan\/Build|Build/);
    assert.match(payload.error.message, /plan_task/);
    assert.match(payload.error.message, /bb/i);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('MS-16: дерево без локальных конфигов, один CI workflow, исторические доки помечены', () => {
  const trackedPolicy = spawnSync('git', ['-C', ROOT, 'ls-files', '--error-unmatch', '.agent/modes/policy.json'], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(trackedPolicy.status, 0, 'локальная policy.json не коммитится');
  assert.equal(fs.existsSync(path.join(ROOT, 'ci/github-actions.yml')), false, 'дублирующий ci/github-actions.yml удалён');
  const bbPlugins = JSON.parse(fs.readFileSync(path.join(ROOT, '.bb/plugins.json'), 'utf8'));
  assert.ok(bbPlugins.plugins.some((plugin) => plugin.name === 'modesmith' && plugin.source === './integrations/bb-plugin'));
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.agent\/$/m);
  assert.doesNotMatch(gitignore, /^\.bb\/$/m, '.bb/plugins.json — отслеживаемый манифест marketplace');
  assert.match(gitignore, /^eval\/real-cases\*\.json$/m);

  for (const rel of [
    'docs/security-audit.md',
  ]) {
    const head = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n').slice(0, 8).join('\n');
    assert.match(head, /Historical/i, `${rel} должен быть явно помечен как исторический`);
  }

  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run format:check/);
  const ciReadme = fs.readFileSync(path.join(ROOT, 'ci', 'README.md'), 'utf8');
  assert.match(ciReadme, /Единственный источник правды/);
  assert.doesNotMatch(ciReadme, /копия лежит в `ci\/github-actions\.yml`/);
});

test('MS-26: release smoke OpenCode-плагина проверяет статику и умеет падать', () => {
  const script = path.join(ROOT, 'scripts', 'smoke-opencode-plugin.mjs');
  const ok = spawnSync(process.execPath, [script, '--skip-opencode'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout.slice(0, 500));
  const report = JSON.parse(ok.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.checked.manifest.contract, '1.22');
  assert.equal(report.opencode.skipped, true);

  const required = spawnSync(process.execPath, [script, '--require-opencode'], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, PATH: '', OPENCODE_BIN: '' },
  });
  assert.notEqual(required.status, 0);
  const requiredReport = JSON.parse(required.stdout);
  assert.equal(requiredReport.ok, false);
  assert.match(requiredReport.errors.join('\n'), /OpenCode binary not found/);

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-smoke-'));
  try {
    fs.cpSync(path.join(ROOT, 'integrations', 'opencode-plugin'), temp, { recursive: true });
    const tomlFile = path.join(temp, 'plugin.toml');
    fs.writeFileSync(tomlFile, fs.readFileSync(tomlFile, 'utf8').replace('contract = "1.22"', 'contract = "1.0"'));
    const bad = spawnSync(process.execPath, [script, '--skip-opencode', '--plugin-dir', temp], { encoding: 'utf8', timeout: 60000 });
    assert.notEqual(bad.status, 0);
    const badReport = JSON.parse(bad.stdout);
    assert.equal(badReport.ok, false);
    assert.match(badReport.errors.join('\n'), /contract must be 1\.22/);

    const tamperedDir = path.join(temp, 'tampered');
    fs.cpSync(path.join(ROOT, 'integrations', 'opencode-plugin'), tamperedDir, { recursive: true });
    fs.appendFileSync(path.join(tamperedDir, 'init.js'), '\n// tampered\n');
    const tampered = spawnSync(process.execPath, [script, '--skip-opencode', '--plugin-dir', tamperedDir], { encoding: 'utf8', timeout: 60000 });
    assert.notEqual(tampered.status, 0);
    assert.match(JSON.parse(tampered.stdout).errors.join('\n'), /sha256 mismatch/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('MS-15: JSON Schema валидирует mode/profile/policy/proposal и подключён к validate', () => {
  const report = validateLibrarySchemas(ROOT);
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.checked.schemas, 7);
  assert.equal(report.checked.modes, 57);
  assert.ok(report.checked.profiles >= 12, `profiles ${report.checked.profiles}`);
  assert.ok(report.checked.policies >= 2, `policies ${report.checked.policies}`);
  assert.equal(report.checked.flows, 21);
  assert.equal(report.checked.rulesets, 18);
  assert.equal(report.checked.proposals, 500);

  const loadSchema = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'schemas', name), 'utf8'));
  const proposalSchema = loadSchema('proposal.schema.json');
  assert.deepEqual(validateAgainstSchema({ action: 'add', object: 'feature', confidence: 0.9, scope: { area: 'app' } }, proposalSchema), []);
  assert.ok(validateAgainstSchema({ object: 'feature', confidence: 0.9 }, proposalSchema).length > 0);
  assert.ok(validateAgainstSchema({ action: 'add', object: 'feature', confidence: 1.5 }, proposalSchema).length > 0);

  const modeSchema = loadSchema('mode.schema.json');
  assert.ok(validateAgainstSchema({ id: 'broken' }, modeSchema).length > 0);
  const validMode = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'modes', 'bug-fix', 'mode.json'), 'utf8'));
  assert.deepEqual(validateAgainstSchema(validMode, modeSchema), []);

  const profileSchema = loadSchema('profile.schema.json');
  assert.ok(validateAgainstSchema({ id: 'broken' }, profileSchema).length > 0);
  const validProfile = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'projects', 'demo-desktop.json'), 'utf8'));
  assert.deepEqual(validateAgainstSchema(validProfile, profileSchema), []);

  const policySchema = loadSchema('policy.schema.json');
  assert.deepEqual(validateAgainstSchema({ phase: { unknownExternal: 'allow' } }, policySchema), []);
  assert.ok(validateAgainstSchema({ read: { allow: 'not-an-array' } }, policySchema).length > 0);
  assert.ok(validateAgainstSchema({ unknownSection: true }, policySchema).length > 0);

  const routingSchema = loadSchema('routing-policy.schema.json');
  const routingPolicy = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'routing', 'policy.json'), 'utf8'));
  assert.deepEqual(validateAgainstSchema(routingPolicy, routingSchema), []);

  const cli = spawnSync(process.execPath, [path.join(ROOT, 'src', 'cli.mjs'), 'validate'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout.slice(0, 500));
  const output = JSON.parse(cli.stdout);
  assert.equal(output.ok, true);
  assert.equal(output.schemas.ok, true);
  assert.equal(output.schemas.checked.proposals, 500);
});
