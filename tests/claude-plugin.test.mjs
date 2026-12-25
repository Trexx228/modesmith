import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateClaudePlugin } from '../ci/release-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

function substitute(value, vars) {
  return value.replace(/\$\{([A-Z_]+)\}/g, (match, key) => (Object.hasOwn(vars, key) ? vars[key] : match));
}

test('Claude Code plugin: marketplace/plugin manifests согласованы и MCP stdio проходит handshake', async () => {
  const rootPkg = readJson('package.json');
  const marketplace = readJson('.claude-plugin/marketplace.json');
  const manifest = readJson('.claude-plugin/plugin.json');
  assert.equal(validateClaudePlugin(ROOT, rootPkg.version).length, 0, validateClaudePlugin(ROOT, rootPkg.version).join('; '));

  assert.equal(marketplace.name, 'modesmith');
  assert.equal(marketplace.owner?.name, 'Trexx228');
  assert.equal(Array.isArray(marketplace.plugins), true);
  const entry = marketplace.plugins.find((item) => item?.name === 'modesmith');
  assert.ok(entry, 'marketplace.json должен содержать plugin modesmith');
  assert.equal(entry.source, './');

  assert.equal(manifest.name, 'modesmith');
  assert.equal(manifest.version, rootPkg.version);
  assert.equal(manifest.license, 'MIT');
  assert.ok(Array.isArray(manifest.skills));
  for (const skillPath of manifest.skills) {
    assert.ok(skillPath.startsWith('./') && !skillPath.includes('..'));
    assert.ok(fs.existsSync(path.resolve(ROOT, skillPath)));
  }
  assert.ok(manifest.mcpServers?.modesmith);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-claude-plugin-'));
  fs.mkdirSync(path.join(tempRoot, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(tempRoot, '.agent', 'modes', 'phase.json'), JSON.stringify({ phase: 'build' }), 'utf8');

  const vars = { CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: tempRoot };
  const server = manifest.mcpServers.modesmith;
  const args = server.args.map((arg) => substitute(arg, vars));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('BB_') || key.startsWith('OPENCODE') || key === 'AGENT_MODES_PROFILE'
      || key === 'AGENT_MODES_PROJECT' || key === 'AGENT_MODES_PROFILE_SCOPE' || key === 'AGENT_MODES_PHASE') {
      delete env[key];
    }
  }
  for (const [key, value] of Object.entries(server.env ?? {})) env[key] = substitute(value, vars);

  const child = spawn(server.command, args, {
    cwd: tempRoot,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  let stderr = '';
  const waiters = new Map();
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      const resolve = waiters.get(message.id);
      if (resolve) {
        waiters.delete(message.id);
        resolve(message);
      }
    }
  });
  const send = (id, method, params = {}) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout MCP ${method}; stderr=${stderr.slice(0, 300)}`)), 15000);
    waiters.set(id, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  try {
    const init = await send(1, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'claude-plugin-test', version: rootPkg.version },
    });
    assert.equal(init.result.serverInfo.name, 'modesmith');
    const list = await send(2, 'tools/list');
    const names = list.result.tools.map((tool) => tool.name);
    assert.ok(names.includes('get_capabilities'));
    assert.ok(names.includes('plan_task'));
    assert.ok(names.includes('route_task'));
    const caps = await send(3, 'tools/call', { name: 'get_capabilities', arguments: {} });
    const payload = JSON.parse(caps.result.content[0].text);
    assert.equal(payload.ok, true);
    assert.ok(payload.capabilities?.phase && payload.capabilities?.approvals);
  } finally {
    child.stdin.end();
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
