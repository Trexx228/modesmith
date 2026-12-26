import { spawn } from 'node:child_process';
import path from 'node:path';
import { buildInfo } from './ops.mjs';
import { buildMcpServer } from './clients.mjs';

export const SELF_TEST_TOOLS = [
  'get_capabilities',
  'plan_task',
  'route_task',
  'get_stage_briefing',
  'write_file',
  'exec_command',
  'deploy_command',
  'publish_command',
  'network_request',
  'advance_task',
];

const SELFTEST_ENV_ALLOWLIST = [
  'PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT',
  'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
];

/**
 * Minimal child environment for the MCP selftest process: host secrets
 * (MODESMITH_APPROVAL_SECRET, MODESMITH_VAULT_PASSPHRASE, provider tokens)
 * are not inherited; explicit entry env is merged on top.
 */
export function selftestEnv(env = {}, base = process.env) {
  const child = {};
  for (const key of SELFTEST_ENV_ALLOWLIST) {
    if (typeof base?.[key] === 'string') child[key] = base[key];
  }
  for (const [key, value] of Object.entries(env ?? {})) {
    if (typeof value === 'string') child[key] = value;
  }
  child.AGENT_MODES_AUTO_PROFILE = '0';
  return child;
}

function normalizeEntry(entry) {
  if (Array.isArray(entry?.command)) {
    return {
      command: entry.command[0],
      args: entry.command.slice(1),
      env: { ...(entry.environment ?? {}) },
    };
  }
  return {
    command: entry?.command,
    args: Array.isArray(entry?.args) ? entry.args : [],
    env: { ...(entry?.env ?? {}) },
  };
}

export function selfTestMcp({
  command = process.execPath,
  args = [],
  env = {},
  cwd = process.cwd(),
  timeoutMs = 15000,
  expectedVersion = null,
  expectedBuild = null,
  expectedTools = SELF_TEST_TOOLS,
  spawnImpl = spawn,
} = {}) {
  return new Promise((resolve) => {
    const result = {
      ok: false,
      command,
      args,
      expected: { version: expectedVersion, build: expectedBuild, tools: [...expectedTools] },
      server: null,
      tools: [],
      missingTools: [],
      checks: {
        initialize: false,
        version: false,
        toolsList: false,
        capabilities: false,
      },
      error: null,
    };
    if (typeof command !== 'string' || !command.trim()) {
      result.error = 'self-test requires a launch command';
      resolve(result);
      return;
    }
    let child;
    try {
      child = spawnImpl(command, args, {
        cwd,
        env: selftestEnv(env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error);
      resolve(result);
      return;
    }
    let buffer = '';
    let rawStdout = '';
    let stderr = '';
    let finished = false;
    let nextId = 1;
    const waiters = new Map();
    const finish = (error) => {
      if (finished) return;
      finished = true;
      result.ok = !error
        && result.checks.initialize
        && result.checks.version
        && result.checks.toolsList
        && result.checks.capabilities;
      if (error) result.error = error instanceof Error ? error.message : String(error);
      if (!result.ok && !result.error) result.error = `self-test checks failed; stdout=${rawStdout.slice(0, 300)} stderr=${stderr.slice(0, 300)}`;
      try {
        child.stdin.end();
      } catch {
        // ignore
      }
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish(new Error(`self-test timeout after ${timeoutMs}ms; stderr=${stderr.slice(0, 300)}`)), timeoutMs);
    const call = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
      const id = nextId++;
      waiters.set(id, { resolve: resolveCall, reject: rejectCall });
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      } catch (error) {
        waiters.delete(id);
        rejectCall(error);
      }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(error);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.stdout?.on('data', (chunk) => {
      if (rawStdout.length < 4000) rawStdout += String(chunk);
      buffer += String(chunk);
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        const waiter = waiters.get(message.id);
        if (!waiter) continue;
        waiters.delete(message.id);
        if (message.error) waiter.reject(new Error(`${message.error.code ?? 'RPC_ERROR'}: ${message.error.message ?? ''}`));
        else waiter.resolve(message.result);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (finished) return;
      const detail = `MCP server exited (code ${code}) before completing self-test; stdout=${rawStdout.slice(0, 300)} stderr=${stderr.slice(0, 300)}`;
      for (const waiter of waiters.values()) waiter.reject(new Error(detail));
      waiters.clear();
      finish(new Error(detail));
    });
    (async () => {
      const init = await call('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'modesmith-selftest', version: '1.0.0' },
      });
      result.server = init?.serverInfo ?? null;
      result.checks.initialize = init?.serverInfo?.name === 'modesmith';
      const expected = { version: expectedVersion ?? buildInfo().version, build: expectedBuild ?? buildInfo().build };
      result.expected = { ...result.expected, version: expected.version, build: expected.build };
      result.checks.version = Boolean(
        result.server
        && result.server.version === expected.version
        && (!expected.build || !result.server.build || result.server.build === expected.build),
      );
      const list = await call('tools/list');
      const names = Array.isArray(list?.tools) ? list.tools.map((tool) => tool?.name).filter(Boolean) : [];
      result.tools = names;
      result.missingTools = expectedTools.filter((name) => !names.includes(name));
      result.checks.toolsList = result.missingTools.length === 0;
      const caps = await call('tools/call', { name: 'get_capabilities', arguments: {} });
      const text = caps?.content?.[0]?.text ?? '';
      let payload = null;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
      result.checks.capabilities = !caps?.isError && payload?.ok === true && Boolean(payload?.capabilities);
      if (!result.checks.capabilities) result.capabilityError = payload?.error?.message ?? text.slice(0, 300);
      clearTimeout(timer);
      finish(null);
    })().catch((error) => {
      clearTimeout(timer);
      finish(error);
    });
  });
}

export function selfTestEntry({ entry, cwd, timeoutMs, expectedVersion, expectedBuild, spawnImpl } = {}) {
  const normalized = normalizeEntry(entry);
  return selfTestMcp({
    ...normalized,
    cwd,
    timeoutMs,
    expectedVersion,
    expectedBuild,
    spawnImpl,
  });
}

export function selfTestProject({
  rootDir = process.cwd(),
  libraryRoot = process.env.AGENT_MODES_HOME,
  projectId = null,
  timeoutMs = 15000,
} = {}) {
  const root = path.resolve(rootDir);
  const lib = path.resolve(libraryRoot);
  const entry = buildMcpServer({ libraryRoot: lib, projectId });
  entry.env = { ...(entry.env ?? {}), AGENT_MODES_AUTO_PROFILE: '0' };
  const info = buildInfo();
  return selfTestMcp({
    command: entry.command,
    args: entry.args,
    env: entry.env,
    cwd: root,
    timeoutMs,
    expectedVersion: info.version,
    expectedBuild: info.build,
  });
}
