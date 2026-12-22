import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('MCP stdio: initialize, tools/list и get_capabilities через реальный процесс', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-mcp-stdio-'));
  fs.mkdirSync(path.join(tempRoot, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(tempRoot, '.agent', 'modes', 'phase.json'), JSON.stringify({ phase: 'build' }), 'utf8');
  const env = { ...process.env, AGENT_MODES_HOME: ROOT };
  for (const key of Object.keys(env)) {
    if (key.startsWith('BB_') || key.startsWith('OPENCODE') || key === 'AGENT_MODES_PROFILE'
      || key === 'AGENT_MODES_PROJECT' || key === 'AGENT_MODES_PROFILE_SCOPE' || key === 'AGENT_MODES_PHASE') {
      delete env[key];
    }
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'cli.mjs'), 'mcp', '--root', tempRoot, '--project', 'demo-android'], {
    cwd: ROOT,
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
      clientInfo: { name: 'modesmith-test', version: '1.0.0' },
    });
    assert.equal(init.result.serverInfo.name, 'modesmith');
    const list = await send(2, 'tools/list');
    const names = list.result.tools.map((tool) => tool.name);
    assert.ok(names.includes('get_capabilities'));
    assert.ok(names.includes('get_phase'));
    assert.ok(names.includes('write_file'));
    assert.ok(names.includes('exec_command'));
    const call = await send(3, 'tools/call', { name: 'get_capabilities', arguments: {} });
    const payload = JSON.parse(call.result.content[0].text);
    assert.equal(payload.ok, true);
    assert.ok(payload.capabilities?.phase && payload.capabilities?.approvals);
    const denied = await send(4, 'tools/call', { name: 'write_file', arguments: { path: 'a.txt', content: 'x' } });
    assert.equal(denied.result.isError, true);
    assert.equal(JSON.parse(denied.result.content[0].text).error?.code, 'ROUTE_REQUIRED');
    assert.equal(fs.existsSync(path.join(tempRoot, 'a.txt')), false);
  } finally {
    child.stdin.end();
    child.kill();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
