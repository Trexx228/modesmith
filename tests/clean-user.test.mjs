import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlugin } from '../integrations/universal-plugin/install.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');

function tempDir(name = 'modesmith-clean-user-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), name));
}

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (key.startsWith('BB_') || key.startsWith('OPENCODE') || key.startsWith('AGENT_MODES_') || key.startsWith('MODESMITH_')) {
      if (!Object.hasOwn(extra, key)) delete env[key];
    }
  }
  return env;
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

test('clean-user: selftest CLI запускает реальный MCP stdio и проверяет контракт инструментов', () => {
  const result = spawnSync(process.execPath, [CLI, 'selftest', '--root', ROOT, '--library', ROOT], {
    cwd: ROOT,
    encoding: 'utf8',
    env: cleanEnv(),
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.server.name, 'modesmith');
  assert.equal(payload.server.version, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.deepEqual(payload.missingTools, []);
  assert.deepEqual(payload.checks, { initialize: true, version: true, toolsList: true, capabilities: true });
  assert.ok(payload.tools.includes('plan_task'));
  assert.ok(payload.tools.includes('advance_task'));
});

test('clean-user: универсальный плагин сам делает selftest после установки и откатывает конфиг при провале', async () => {
  const project = path.join(tempDir(), 'project clean');
  fs.mkdirSync(project, { recursive: true });
  const configPath = path.join(project, 'ade.json');
  const out = capture();
  const code = await runPlugin({
    argv: ['--client', 'generic', '--config', configPath, '--root', project, '--library', ROOT],
    env: {},
    cwd: ROOT,
    write: out.write,
  });
  assert.equal(code, 0, out.output());
  const payload = JSON.parse(out.output());
  assert.equal(payload.ok, true);
  assert.equal(payload.results[0].selftest.ok, true);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(config.mcpServers.modesmith.command, process.execPath);

  // Сгенерированный конфиг реально поднимает MCP и отвечает на tools/call.
  const child = spawn(config.mcpServers.modesmith.command, config.mcpServers.modesmith.args, {
    cwd: project,
    env: cleanEnv(config.mcpServers.modesmith.env),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  const send = (id, method, params = {}) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`MCP timeout ${method}`)), 15000);
    const onData = (chunk) => {
      buffer += String(chunk);
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        if (message.id === id) {
          clearTimeout(timer);
          child.stdout.off('data', onData);
          if (message.error) reject(new Error(message.error.message));
          else resolve(message.result);
          return;
        }
      }
    };
    child.stdout.on('data', onData);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  try {
    const init = await send(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'clean-user', version: '1.0.0' } });
    assert.equal(init.serverInfo.name, 'modesmith');
    const list = await send(2, 'tools/list');
    assert.ok(list.tools.some((tool) => tool.name === 'plan_task'));
    const caps = await send(3, 'tools/call', { name: 'get_capabilities', arguments: {} });
    assert.equal(JSON.parse(caps.content[0].text).ok, true);
  } finally {
    child.stdin.end();
    child.kill();
  }

  // Невалидный профиль проекта ломает MCP — установщик обязан откатить конфиг и скилл.
  const brokenProject = path.join(tempDir(), 'project broken');
  const brokenConfig = path.join(brokenProject, 'ade.json');
  const brokenSkill = path.join(brokenProject, '.modesmith', 'skills', 'modesmith-router', 'SKILL.md');
  fs.mkdirSync(path.join(brokenProject, '.agent', 'modes', 'tasks'), { recursive: true });
  fs.writeFileSync(path.join(brokenProject, '.agent', 'modes', 'profile.json'), '{ broken json', 'utf8');
  const brokenOut = capture();
  const brokenCode = await runPlugin({
    argv: ['--client', 'generic', '--config', brokenConfig, '--root', brokenProject, '--library', ROOT],
    env: {},
    cwd: ROOT,
    write: brokenOut.write,
  });
  assert.equal(brokenCode, 1, brokenOut.output());
  const broken = JSON.parse(brokenOut.output());
  assert.equal(broken.ok, false);
  assert.equal(broken.results[0].ok, false);
  assert.equal(broken.results[0].error.code, 'SELFTEST_FAILED');
  assert.equal(broken.results[0].rolledBack, true);
  assert.equal(fs.existsSync(brokenConfig), false, 'конфиг должен быть удалён откатом');
  assert.equal(fs.existsSync(brokenSkill), false, 'скилл должен быть удалён откатом');
});

test('clean-user: OpenCode installer работает в изолированном HOME без сети и не трогает реальный HOME', () => {
  const home = path.join(tempDir(), 'home clean');
  const target = path.join(home, '.config', 'opencode', 'plugins', 'modesmith');
  const skills = path.join(home, '.config', 'opencode', 'skills');
  fs.mkdirSync(home, { recursive: true });
  const installer = path.join(ROOT, 'integrations', 'opencode-plugin', 'install.mjs');
  const result = spawnSync(process.execPath, [installer, '--root', ROOT, '--target', target, '--skills-dir', skills, '--no-bootstrap'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: cleanEnv({ HOME: home, USERPROFILE: home }),
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  for (const file of ['plugin.toml', 'init.js', 'helper.js', 'server.mjs', 'tui.mjs', 'package.json']) {
    assert.ok(fs.existsSync(path.join(target, file)), `${file} должен быть установлен`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  assert.equal(manifest.exports['./gui-experimental'], './plugin.toml');
  assert.equal(manifest.exports['./tui'], './tui.mjs');
  assert.equal(manifest.exports['.'], './server.mjs');
  assert.ok(fs.existsSync(path.join(skills, 'modesmith-router', 'SKILL.md')));
  const marker = path.join(home, '.modesmith', 'opencode-plugin.json');
  assert.ok(fs.existsSync(marker), 'marker должен быть в изолированном HOME');
  assert.equal(JSON.parse(fs.readFileSync(marker, 'utf8')).root, ROOT);
  const configPath = path.join(home, '.config', 'opencode', 'opencode.json');
  assert.equal(fs.existsSync(configPath), true, 'installer should configure OpenCode MCP and strict mode');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(config.mcp.servers.modesmith.environment.AGENT_MODES_PHASE, 'build');
  assert.equal(config.mcp.servers.modesmith.environment.AGENT_MODES_HOME, ROOT);
  for (const action of ['shell', 'edit', 'webfetch', 'websearch', 'browser', 'subagent', 'read', 'glob', 'grep', 'external_directory']) {
    assert.ok(config.permissions.some((item) => item.action === action && item.resource === '*' && item.effect === 'deny'), `strict deny for ${action}`);
  }
});
