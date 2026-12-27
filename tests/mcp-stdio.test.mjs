import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connectClient } from '../src/clients.mjs';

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
    assert.ok(names.includes('network_request'));
    assert.ok(names.includes('project_map'));
    assert.ok(names.includes('search_snippets'));
    assert.ok(names.includes('preview_changes'));
    assert.ok(names.includes('apply_changes'));
    assert.ok(names.includes('verify_evidence'));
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

test('MS-10: сгенерированный Claude Code .mcp.json запускает MCP stdio end-to-end', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-mcp-claude-'));
  fs.mkdirSync(path.join(tempRoot, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(tempRoot, '.agent', 'modes', 'phase.json'), JSON.stringify({ phase: 'build' }), 'utf8');
  const connected = connectClient({ client: 'claude', rootDir: tempRoot, libraryRoot: ROOT, projectId: 'demo-desktop' });
  assert.equal(connected.changed, true);
  assert.equal(connected.skill.changed, true);
  const config = JSON.parse(fs.readFileSync(path.join(tempRoot, '.mcp.json'), 'utf8'));
  const entry = config.mcpServers.modesmith;
  assert.equal(entry.type, 'stdio');
  assert.ok(fs.existsSync(path.join(tempRoot, '.claude', 'skills', 'modesmith-router', 'SKILL.md')));

  const env = { ...process.env, ...entry.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('BB_') || key.startsWith('OPENCODE') || key === 'AGENT_MODES_PROFILE'
      || key === 'AGENT_MODES_PROFILE_SCOPE' || key === 'AGENT_MODES_PHASE') {
      delete env[key];
    }
  }
  const child = spawn(entry.command, entry.args, {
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
      clientInfo: { name: 'claude-code-smoke', version: '1.0.0' },
    });
    assert.equal(init.result.serverInfo.name, 'modesmith');
    const list = await send(2, 'tools/list');
    const names = list.result.tools.map((tool) => tool.name);
    assert.ok(names.includes('get_capabilities'));
    assert.ok(names.includes('plan_task'));
    const call = await send(3, 'tools/call', { name: 'get_capabilities', arguments: {} });
    const payload = JSON.parse(call.result.content[0].text);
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

test('MS-11: MCP с --lang en отдаёт английские описания инструментов, ошибки и маркер каталога', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-mcp-lang-'));
  fs.mkdirSync(path.join(tempRoot, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(tempRoot, '.agent', 'modes', 'phase.json'), JSON.stringify({ phase: 'build' }), 'utf8');
  const env = { ...process.env, AGENT_MODES_HOME: ROOT };
  for (const key of Object.keys(env)) {
    if (key.startsWith('BB_') || key.startsWith('OPENCODE') || key === 'AGENT_MODES_PROFILE'
      || key === 'AGENT_MODES_PROJECT' || key === 'AGENT_MODES_PROFILE_SCOPE' || key === 'AGENT_MODES_PHASE'
      || key === 'MODESMITH_LANG' || key === 'AGENT_MODES_LANG') {
      delete env[key];
    }
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'cli.mjs'), 'mcp', '--lang', 'en', '--root', tempRoot, '--project', 'demo-desktop'], {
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
      clientInfo: { name: 'lang-smoke', version: '1.0.0' },
    });
    assert.equal(init.result.serverInfo.name, 'modesmith');
    const list = await send(2, 'tools/list');
    const toolsText = JSON.stringify(list.result.tools);
    assert.equal(/[\u0400-\u04FF]/.test(toolsText), false, `tools/list при --lang en не должен содержать кириллицу: ${toolsText.slice(0, 300)}`);
    const denied = await send(3, 'tools/call', { name: 'write_file', arguments: { path: 'a.txt', content: 'x' } });
    assert.equal(denied.result.isError, true);
    const deniedPayload = JSON.parse(denied.result.content[0].text);
    assert.equal(deniedPayload.error.code, 'ROUTE_REQUIRED');
    assert.equal(deniedPayload.error.message, 'Action blocked: routeId is missing. Call route_task first to get a route for the task.');
    assert.equal(deniedPayload.language.ui, 'en');
    assert.equal(deniedPayload.language.catalog, 'ru');
    assert.equal(deniedPayload.language.mixed, true);

    const caps = await send(4, 'tools/call', { name: 'get_capabilities', arguments: {} });
    const capsPayload = JSON.parse(caps.result.content[0].text);
    assert.equal(capsPayload.ok, true);
    assert.equal(capsPayload.language.ui, 'en');
    assert.equal(/[\u0400-\u04FF]/.test(JSON.stringify(capsPayload.capabilities)), false);

    const planned = await send(5, 'tools/call', {
      name: 'plan_task',
      arguments: { proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } } },
    });
    const planPayload = JSON.parse(planned.result.content[0].text);
    assert.equal(planPayload.ok, true);
    assert.equal(planPayload.language.ui, 'en');
    assert.equal(planPayload.language.catalog, 'ru');
    assert.equal(planPayload.language.mixed, true);
    assert.ok(planPayload.decision);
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
