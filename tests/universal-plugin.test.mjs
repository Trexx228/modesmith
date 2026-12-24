import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connectClient, disconnectClient, diagnoseClient, clientLayout } from '../src/clients.mjs';
import { UserError } from '../src/util.mjs';
import { runPlugin, parseArgs, locateLibrary, detectTargets } from '../integrations/universal-plugin/install.mjs';
import { validateUniversalPluginManifest, validateRuntimePinContents } from '../ci/release-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');
const INSTALLER = path.join(ROOT, 'integrations', 'universal-plugin', 'install.mjs');

function tempDir(name = 'modesmith-universal-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), name));
}

function capture() {
  const chunks = [];
  return {
    write(text) {
      chunks.push(String(text));
    },
    output() {
      return chunks.join('');
    },
  };
}

async function runInstaller(argv, env = {}) {
  const out = capture();
  const code = await runPlugin({ argv, env, cwd: ROOT, write: out.write });
  return { code, text: out.output(), json: JSON.parse(out.output()) };
}

test('universal plugin: manifest, справка и разбор аргументов', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'universal-plugin', 'plugin.json'), 'utf8'));
  assert.deepEqual(validateUniversalPluginManifest(path.join(ROOT, 'integrations', 'universal-plugin'), manifest), []);
  assert.equal(manifest.protocol, 'mcp-stdio');
  assert.ok(fs.existsSync(INSTALLER));
  assert.ok(fs.existsSync(path.resolve(ROOT, 'integrations', 'universal-plugin', manifest.skill)));

  const help = spawnSync(process.execPath, [INSTALLER, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /ModeSmith universal plugin/);
  assert.match(help.stdout, /--client auto\|bb\|opencode\|claude\|cursor\|codex\|generic/);
  assert.match(help.stdout, /Windows\/macOS\/Linux/);

  assert.equal(parseArgs(['--client', 'auto', '--dry-run', 'status']).action, 'status');
  assert.equal(parseArgs(['uninstall']).action, 'uninstall');
  assert.equal(parseArgs(['--config=ade.json']).config, 'ade.json');
  assert.throws(() => parseArgs(['--client', 'nope']), (error) => error.code === 'BAD_ARGS');
  assert.throws(() => parseArgs(['--format', 'yaml']), (error) => error.code === 'BAD_ARGS');
  assert.throws(() => parseArgs(['--unknown']), (error) => error.code === 'BAD_ARGS');
  assert.throws(() => parseArgs(['--dry-run=true']), (error) => error.code === 'BAD_ARGS');
});

test('universal plugin: generic JSON сохраняет чужие ключи, идемпотентен, диагностируется и отключается', () => {
  const project = path.join(tempDir(), 'project with spaces');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, '.windsurf', 'mcp.json');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify({
    existing: true,
    mcpServers: { other: { command: 'other-server', args: [] } },
  }, null, 2), 'utf8');
  const skillPath = path.join(project, 'custom skills', 'modesmith-router', 'SKILL.md');

  const first = connectClient({
    client: 'generic',
    rootDir: project,
    libraryRoot: ROOT,
    projectId: 'demo-desktop',
    configPath,
    skillPath,
  });
  assert.equal(first.ok, true);
  assert.equal(first.changed, true);
  assert.equal(first.skill.changed, true);
  assert.ok(first.backupPath && fs.existsSync(first.backupPath), 'бэкап существующего конфига');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(config.existing, true);
  assert.deepEqual(config.mcpServers.other, { command: 'other-server', args: [] });
  const entry = config.mcpServers.modesmith;
  assert.equal(entry.command, process.execPath);
  assert.deepEqual(entry.args, [CLI, 'mcp', '--root', '.']);
  assert.equal(entry.env.AGENT_MODES_HOME, ROOT);
  assert.equal(entry.env.AGENT_MODES_AUTO_PROFILE, '1');
  assert.equal(entry.env.AGENT_MODES_PROJECT, 'demo-desktop');
  assert.equal(entry.type, undefined);
  assert.match(fs.readFileSync(skillPath, 'utf8'), /name: modesmith-router/);

  const second = connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, projectId: 'demo-desktop', configPath, skillPath });
  assert.equal(second.changed, false);
  assert.equal(second.backupPath, null);
  assert.equal(second.skill.changed, false);

  const diagnosed = diagnoseClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath, skillPath });
  assert.equal(diagnosed.ok, true);
  assert.equal(diagnosed.configured, true);
  assert.equal(diagnosed.commandValid, true);
  assert.equal(diagnosed.skillInstalled, true);
  assert.deepEqual(diagnosed.warnings, []);

  const removed = disconnectClient({ client: 'generic', rootDir: project, configPath, skillPath });
  assert.equal(removed.removed, true);
  assert.equal(removed.skillRemoved, true);
  assert.equal(fs.existsSync(skillPath), false);
  const after = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(after.existing, true);
  assert.equal(after.mcpServers.modesmith, undefined);
  assert.deepEqual(after.mcpServers.other, { command: 'other-server', args: [] });
  assert.equal(fs.existsSync(configPath), true);
});

test('universal plugin: generic --top-key/--type (VS Code-стиль) и негативные проверки', () => {
  const project = path.join(tempDir(), 'project vs code');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, '.vscode', 'mcp.json');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify({ inputs: [{ id: 'token' }] }), 'utf8');
  const skillPath = path.join(project, '.vscode', 'skills', 'modesmith-router', 'SKILL.md');

  const connected = connectClient({
    client: 'generic',
    rootDir: project,
    libraryRoot: ROOT,
    configPath,
    topKey: 'servers',
    entryType: 'stdio',
    skillPath,
  });
  assert.equal(connected.ok, true);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.deepEqual(config.inputs, [{ id: 'token' }]);
  assert.equal(config.servers.modesmith.type, 'stdio');
  assert.equal(config.servers.modesmith.command, process.execPath);
  assert.equal(config.mcpServers, undefined);

  assert.equal(diagnoseClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath, topKey: 'servers', entryType: 'stdio', skillPath }).ok, true);
  const wrongKey = diagnoseClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath, skillPath });
  assert.equal(wrongKey.ok, false);
  assert.ok(wrongKey.warnings.some((item) => item.includes('mcpServers.modesmith')));

  disconnectClient({ client: 'generic', rootDir: project, configPath, topKey: 'servers', skillPath });
  const after = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.deepEqual(after.inputs, [{ id: 'token' }]);
  assert.equal(after.servers, undefined);

  assert.throws(
    () => connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath, topKey: '__proto__' }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );
  assert.throws(
    () => clientLayout('generic', { rootDir: project }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );
  assert.throws(
    () => clientLayout('generic', { rootDir: project, configPath, format: 'yaml' }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );

  const badConfig = path.join(project, 'bad.json');
  fs.writeFileSync(badConfig, JSON.stringify({ mcpServers: [] }), 'utf8');
  assert.throws(
    () => connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath: badConfig }),
    (error) => error instanceof UserError && error.code === 'INVALID_CONFIG',
  );

  const foreignSkill = path.join(project, 'keep-me', 'SKILL.md');
  fs.mkdirSync(path.dirname(foreignSkill), { recursive: true });
  fs.writeFileSync(foreignSkill, '# user skill\n', 'utf8');
  const kept = disconnectClient({ client: 'generic', rootDir: project, configPath: path.join(project, 'missing.json'), skillPath: foreignSkill });
  assert.equal(kept.skillKept, true);
  assert.equal(kept.skillRemoved, false);
  assert.equal(fs.readFileSync(foreignSkill, 'utf8'), '# user skill\n');
});

test('universal plugin: generic TOML через CLI, конфликт ручной секции и удаление block', () => {
  const project = path.join(tempDir(), 'project toml');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, '.ade', 'config.toml');
  const skillPath = path.join(project, '.ade', 'skills', 'modesmith-router', 'SKILL.md');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, 'model = "gpt-5"\n', 'utf8');

  const connected = spawnSync(process.execPath, [
    CLI, 'connect', 'generic',
    '--root', project,
    '--library', ROOT,
    '--config', configPath,
    '--skill', skillPath,
  ], { encoding: 'utf8' });
  assert.equal(connected.status, 0, connected.stderr || connected.stdout);
  const payload = JSON.parse(connected.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.changed, true);
  const text = fs.readFileSync(configPath, 'utf8');
  assert.match(text, /^model = "gpt-5"/m);
  assert.equal((text.match(/\[mcp_servers\.modesmith\]/g) ?? []).length, 1);
  assert.match(text, /# >>> modesmith/);
  assert.match(text, /# <<< modesmith/);
  assert.equal(fs.existsSync(skillPath), true);

  const again = spawnSync(process.execPath, [
    CLI, 'connect', 'generic', '--root', project, '--library', ROOT, '--config', configPath, '--skill', skillPath,
  ], { encoding: 'utf8' });
  assert.equal(again.status, 0);
  assert.equal(JSON.parse(again.stdout).changed, false);

  const conflict = path.join(project, '.ade', 'manual.toml');
  fs.writeFileSync(conflict, '[mcp_servers.modesmith]\ncommand = "node"\n', 'utf8');
  assert.throws(
    () => connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath: conflict }),
    (error) => error instanceof UserError && error.code === 'CLIENT_CONFIG_CONFLICT',
  );

  const disconnected = spawnSync(process.execPath, [
    CLI, 'disconnect', 'generic', '--root', project, '--library', ROOT, '--config', configPath, '--skill', skillPath,
  ], { encoding: 'utf8' });
  assert.equal(disconnected.status, 0, disconnected.stderr || disconnected.stdout);
  const removed = JSON.parse(disconnected.stdout);
  assert.equal(removed.removed, true);
  assert.equal(removed.skillRemoved, true);
  assert.equal(fs.readFileSync(configPath, 'utf8').trim(), 'model = "gpt-5"');
  assert.equal(fs.existsSync(skillPath), false);
});

test('universal plugin: install → status → uninstall через один entrypoint для generic', async () => {
  const project = path.join(tempDir(), 'project plugin');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, '.ade', 'mcp.json');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify({ keep: 1 }, null, 2), 'utf8');
  const skillPath = path.join(project, '.agent-ade', 'skills', 'modesmith-router', 'SKILL.md');

  const installed = await runInstaller([
    '--client', 'generic',
    '--root', project,
    '--library', ROOT,
    '--config', configPath,
    '--skill', skillPath,
    '--json',
  ]);
  assert.equal(installed.code, 0, installed.text);
  assert.equal(installed.json.ok, true);
  assert.equal(installed.json.action, 'install');
  assert.equal(installed.json.platform.supported, true);
  assert.equal(installed.json.library.path, ROOT);
  assert.equal(installed.json.results.length, 1);
  assert.equal(installed.json.results[0].client, 'generic');
  assert.equal(installed.json.results[0].changed, true);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(config.keep, 1);
  assert.equal(config.mcpServers.modesmith.command, process.execPath);
  assert.equal(fs.existsSync(skillPath), true);

  const again = await runInstaller([
    '--client', 'generic', '--root', project, '--library', ROOT, '--config', configPath, '--skill', skillPath,
  ]);
  assert.equal(again.code, 0);
  assert.equal(again.json.results[0].changed, false);

  const status = await runInstaller([
    'status', '--client', 'generic', '--root', project, '--library', ROOT, '--config', configPath, '--skill', skillPath,
  ]);
  assert.equal(status.code, 0, status.text);
  assert.equal(status.json.ok, true);
  assert.equal(status.json.action, 'status');
  assert.equal(status.json.results[0].report.ok, true);

  const uninstalled = await runInstaller([
    'uninstall', '--client', 'generic', '--root', project, '--library', ROOT, '--config', configPath, '--skill', skillPath,
  ]);
  assert.equal(uninstalled.code, 0, uninstalled.text);
  assert.equal(uninstalled.json.action, 'uninstall');
  assert.equal(uninstalled.json.results[0].removed, true);
  const after = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(after.keep, 1);
  assert.equal(after.mcpServers, undefined);
  assert.equal(fs.existsSync(skillPath), false);
});

test('universal plugin: --dry-run ничего не пишет, auto находит несколько ADE по маркерам проекта', async () => {
  const project = path.join(tempDir(), 'project dry');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, 'ade.json');
  const dry = await runInstaller([
    '--client', 'generic', '--root', project, '--library', ROOT, '--config', configPath, '--dry-run',
  ]);
  assert.equal(dry.code, 0, dry.text);
  assert.equal(dry.json.dryRun, true);
  assert.equal(dry.json.results[0].changed, true);
  assert.equal(fs.existsSync(configPath), false);
  assert.equal(fs.existsSync(path.join(project, '.modesmith', 'skills', 'modesmith-router', 'SKILL.md')), false);

  const autoProject = path.join(tempDir(), 'project auto');
  fs.mkdirSync(path.join(autoProject, '.cursor'), { recursive: true });
  fs.mkdirSync(path.join(autoProject, '.windsurf'), { recursive: true });
  fs.writeFileSync(path.join(autoProject, '.windsurf', 'mcp.json'), JSON.stringify({ keep: true }), 'utf8');
  const env = {};
  const targets = detectTargets({ rootDir: autoProject, env, cwd: ROOT, opts: {} });
  assert.deepEqual(targets.map((item) => item.client).sort(), ['cursor', 'generic']);
  assert.equal(locateLibrary({ explicit: ROOT, env }), ROOT);

  const auto = await runInstaller(['--client', 'auto', '--root', autoProject, '--library', ROOT], env);
  assert.equal(auto.code, 0, auto.text);
  assert.equal(auto.json.results.length, 2);
  assert.ok(fs.existsSync(path.join(autoProject, '.cursor', 'mcp.json')));
  assert.ok(fs.existsSync(path.join(autoProject, '.cursor', 'rules', 'modesmith-router.mdc')));
  const windsurf = JSON.parse(fs.readFileSync(path.join(autoProject, '.windsurf', 'mcp.json'), 'utf8'));
  assert.equal(windsurf.keep, true);
  assert.equal(windsurf.mcpServers.modesmith.command, process.execPath);

  const explicit = await runInstaller([
    '--client', 'auto', '--root', autoProject, '--library', ROOT, '--config', path.join(autoProject, 'only.json'),
  ], env);
  assert.equal(explicit.code, 0, explicit.text);
  assert.equal(explicit.json.results.length, 1);
  assert.equal(explicit.json.results[0].client, 'generic');

  const emptyProject = path.join(tempDir(), 'project empty');
  fs.mkdirSync(emptyProject, { recursive: true });
  const none = await runInstaller(['--client', 'auto', '--root', emptyProject, '--library', ROOT], env);
  assert.equal(none.code, 1);
  assert.equal(none.json.ok, false);
  assert.equal(none.json.error.code, 'NO_ADE_DETECTED');

  const missingConfig = await runInstaller(['--client', 'generic', '--root', emptyProject, '--library', ROOT], env);
  assert.equal(missingConfig.code, 2);
  assert.equal(missingConfig.json.error.code, 'BAD_ARGS');

  const badLibrary = await runInstaller(['--client', 'generic', '--config', path.join(emptyProject, 'x.json'), '--root', emptyProject, '--library', path.join(emptyProject, 'missing-lib')], env);
  assert.equal(badLibrary.code, 1);
  assert.equal(badLibrary.json.error.code, 'LIBRARY_NOT_FOUND');
  assert.ok(fs.existsSync(path.join(emptyProject, 'x.json')) === false);
});

test('universal plugin: ошибка одного ADE не мешает остальным и не портит его конфиг', async () => {
  const project = path.join(tempDir(), 'project partial failure');
  fs.mkdirSync(project, { recursive: true });
  const brokenConfig = path.join(project, '.windsurf', 'mcp.json');
  const validConfig = path.join(project, '.gemini', 'settings.json');
  fs.mkdirSync(path.dirname(brokenConfig), { recursive: true });
  fs.mkdirSync(path.dirname(validConfig), { recursive: true });
  fs.writeFileSync(brokenConfig, '{broken', 'utf8');
  fs.writeFileSync(validConfig, JSON.stringify({ custom: true }), 'utf8');

  const out = capture();
  const code = await runPlugin({
    argv: ['--client', 'auto', '--root', project, '--library', ROOT],
    env: {},
    cwd: ROOT,
    write: out.write,
  });
  const payload = JSON.parse(out.output());
  assert.equal(code, 1);
  assert.equal(payload.ok, false);
  assert.equal(payload.results.length, 2);
  const broken = payload.results.find((item) => item.configPath === brokenConfig);
  assert.equal(broken.ok, false);
  assert.equal(broken.error.code, 'INVALID_CONFIG');
  assert.equal(fs.readFileSync(brokenConfig, 'utf8'), '{broken', 'битый конфиг не перезаписывается');
  const valid = payload.results.find((item) => item.configPath === validConfig);
  assert.equal(valid.ok, true, JSON.stringify(valid));
  assert.equal(valid.selftest.ok, true);
  const saved = JSON.parse(fs.readFileSync(validConfig, 'utf8'));
  assert.equal(saved.custom, true);
  assert.ok(saved.mcpServers.modesmith, 'валидный клиент настроен несмотря на сбой другого');
});

test('universal plugin: guard манифеста и runtime-пина умеет падать', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'universal-plugin', 'plugin.json'), 'utf8'));
  const pluginDir = path.join(ROOT, 'integrations', 'universal-plugin');
  assert.ok(validateUniversalPluginManifest(pluginDir, { ...manifest, protocol: 'http' }).some((item) => item.includes('mcp-stdio')));
  assert.ok(validateUniversalPluginManifest(pluginDir, { ...manifest, platforms: ['win32'] }).some((item) => item.includes('darwin')));
  assert.ok(validateUniversalPluginManifest(pluginDir, { ...manifest, clients: ['auto'] }).some((item) => item.includes('generic')));
  assert.ok(validateUniversalPluginManifest(pluginDir, { ...manifest, entrypoint: 'missing.mjs' }).some((item) => item.includes('entrypoint')));
  assert.ok(validateUniversalPluginManifest(pluginDir, { ...manifest, skill: 'missing/SKILL.md' }).some((item) => item.includes('skill')));

  const installerText = fs.readFileSync(INSTALLER, 'utf8');
  assert.deepEqual(validateRuntimePinContents({ 'universal-plugin/install.mjs': installerText }), []);
  assert.ok(validateRuntimePinContents({ broken: 'const ref = "main";' }).some((item) => item.includes('must pin runtime bootstrap')));
});

test('universal plugin: diagnose generic ловит чужой cli.mjs и отсутствие скилла', () => {
  const project = path.join(tempDir(), 'project diagnose generic');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, 'ade.json');
  const skillPath = path.join(project, '.ade', 'skills', 'modesmith-router', 'SKILL.md');
  fs.mkdirSync(path.dirname(skillPath), { recursive: true });
  connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath, skillPath });
  fs.writeFileSync(path.join(project, 'other-cli.mjs'), '// other instance\n', 'utf8');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.mcpServers.modesmith.args[0] = path.join(project, 'other-cli.mjs');
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  fs.rmSync(skillPath);
  const diagnosed = diagnoseClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath, skillPath });
  assert.equal(diagnosed.ok, false);
  assert.equal(diagnosed.commandValid, false);
  assert.equal(diagnosed.skillInstalled, false);
  assert.ok(diagnosed.warnings.some((item) => item.includes('другой экземпляр ModeSmith')));
  assert.ok(diagnosed.warnings.some((item) => item.includes('не установлен')));
});

test('universal plugin: generic отклоняет недопустимые top-key и type', () => {
  const project = path.join(tempDir(), 'project guard keys');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, 'ade.json');
  for (const bad of ['__proto__', 'prototype', 'constructor']) {
    assert.throws(
      () => clientLayout('generic', { rootDir: project, configPath, topKey: bad }),
      (error) => error instanceof UserError && error.code === 'BAD_ARGS',
    );
  }
  assert.throws(
    () => clientLayout('generic', { rootDir: project, configPath, topKey: 'bad key' }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );
  assert.throws(
    () => clientLayout('generic', { rootDir: project, configPath, entryType: 'stdio; rm -rf' }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );
});

test('universal plugin: diagnose generic JSON и TOML отклоняют чужой скилл', () => {
  const project = path.join(tempDir(), 'project diagnose foreign skill');
  fs.mkdirSync(project, { recursive: true });
  const configToml = path.join(project, '.ade', 'config.toml');
  const skillToml = path.join(project, '.ade', 'skills', 'modesmith-router', 'SKILL.md');
  connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath: configToml, skillPath: skillToml });
  fs.writeFileSync(skillToml, '# foreign skill\n', 'utf8');
  const tomlDiag = diagnoseClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath: configToml, skillPath: skillToml });
  assert.equal(tomlDiag.ok, false);
  assert.equal(tomlDiag.skillInstalled, true);
  assert.ok(tomlDiag.warnings.some((item) => item.includes('не похож на скилл modesmith-router')));

  const configJson = path.join(project, '.vscode', 'mcp.json');
  const skillJson = path.join(project, '.vscode', 'skills', 'modesmith-router', 'SKILL.md');
  connectClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath: configJson, skillPath: skillJson });
  fs.writeFileSync(skillJson, '# foreign skill\n', 'utf8');
  const jsonDiag = diagnoseClient({ client: 'generic', rootDir: project, libraryRoot: ROOT, configPath: configJson, skillPath: skillJson });
  assert.equal(jsonDiag.ok, false);
  assert.equal(jsonDiag.skillInstalled, true);
  assert.ok(jsonDiag.warnings.some((item) => item.includes('не похож на скилл modesmith-router')));
});
