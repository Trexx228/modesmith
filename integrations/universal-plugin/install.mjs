#!/usr/bin/env node
// Universal cross-platform ModeSmith plugin installer/connector.
// Configures the stdio MCP server for any MCP-capable ADE: BB, OpenCode,
// Claude Code, Cursor, Codex, generic JSON/TOML clients, or auto-detected ones.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_FILE = path.join(HERE, 'plugin.json');
const CLIENTS = ['auto', 'bb', 'opencode', 'claude', 'cursor', 'codex', 'generic'];
const BOOLEAN_FLAGS = new Set(['help', 'dry-run', 'json', 'status', 'uninstall', 'no-bootstrap', 'strict']);
const VALUE_FLAGS = new Set(['client', 'root', 'library', 'project', 'profile', 'config', 'format', 'skill', 'top-key', 'type']);
const ACTIONS = new Set(['install', 'status', 'uninstall']);

const HELP = `ModeSmith universal plugin (MCP stdio, Node.js >=22, Windows/macOS/Linux)

Usage:
  node integrations/universal-plugin/install.mjs [install|status|uninstall]
      [--client auto|bb|opencode|claude|cursor|codex|generic]
      [--root <project>] [--library <modesmith>] [--project <id>] [--profile <file>]
      [--config <file>] [--format json|toml] [--top-key <key>] [--type <stdio>]
      [--skill <file>] [--strict] [--dry-run] [--json] [--no-bootstrap]

Clients:
  auto       detect ADE markers in the project and environment (default)
  bb         configure ModeSmith MCP in BB's OpenCode config
  opencode   configure mcp.modesmith in opencode.json
  claude     write .mcp.json + .claude/skills/modesmith-router/SKILL.md
  cursor     write .cursor/mcp.json + .cursor/rules/modesmith-router.mdc
  codex      write a managed [mcp_servers.modesmith] block in .codex/config.toml
  generic    write any MCP client config with --config <file> (JSON or TOML)

Generic JSON supports --top-key <key> (default mcpServers; e.g. servers for
VS Code) and --type <stdio>. Generic TOML writes a managed modesmith block.
The router skill is written to --skill <file> or .modesmith/skills/modesmith-router/SKILL.md.

Exit codes: 0 ok, 1 not configured/failed, 2 bad arguments.`;

function resolveFrom(cwd, value) {
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(cwd, value);
}

function readManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
}

export function parseArgs(argv = []) {
  const opts = { action: null };
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '-h') {
      opts.help = true;
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    if (BOOLEAN_FLAGS.has(key)) {
      if (eq >= 0) throw Object.assign(new Error(`Option --${key} does not take a value`), { code: 'BAD_ARGS' });
      opts[key] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(key)) {
      throw Object.assign(new Error(`Unknown option --${key}. Run --help.`), { code: 'BAD_ARGS' });
    }
    let value;
    if (eq >= 0) {
      value = token.slice(eq + 1);
    } else {
      if (index + 1 >= argv.length) {
        throw Object.assign(new Error(`Option --${key} requires a value`), { code: 'BAD_ARGS' });
      }
      value = argv[++index];
    }
    if (!value || !value.trim()) {
      throw Object.assign(new Error(`Option --${key} requires a non-empty value`), { code: 'BAD_ARGS' });
    }
    opts[key] = value;
  }
  if (positionals.length > 1) {
    throw Object.assign(new Error(`Unexpected arguments: ${positionals.slice(1).join(' ')}`), { code: 'BAD_ARGS' });
  }
  if (positionals.length === 1) {
    if (!ACTIONS.has(positionals[0])) {
      throw Object.assign(new Error(`Unknown action "${positionals[0]}". Use install, status or uninstall.`), { code: 'BAD_ARGS' });
    }
    opts.action = positionals[0];
  }
  if (opts.client !== undefined && !CLIENTS.includes(opts.client)) {
    throw Object.assign(new Error(`Unknown client "${opts.client}". Available: ${CLIENTS.join(', ')}.`), { code: 'BAD_ARGS' });
  }
  if (opts.format !== undefined && !['json', 'toml'].includes(opts.format)) {
    throw Object.assign(new Error(`Unknown format "${opts.format}". Available: json, toml.`), { code: 'BAD_ARGS' });
  }
  if (opts.uninstall) opts.action = 'uninstall';
  if (opts.status) opts.action = 'status';
  opts.action = opts.action || 'install';
  opts.client = opts.client || 'auto';
  return opts;
}

function isLibraryRoot(dir) {
  return typeof dir === 'string' && dir.length > 0 && fs.existsSync(path.join(dir, 'src', 'cli.mjs'));
}

function runtimeDir(env) {
  return env.MODESMITH_RUNTIME_DIR
    ? path.resolve(env.MODESMITH_RUNTIME_DIR)
    : path.join(os.homedir(), '.modesmith', 'runtime');
}

function markerRoot() {
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.modesmith', 'opencode-plugin.json'), 'utf8'));
    return marker && typeof marker.root === 'string' ? marker.root : null;
  } catch {
    return null;
  }
}

function bootstrapRuntime(env) {
  const runtime = runtimeDir(env);
  if (isLibraryRoot(runtime)) return runtime;
  const url = env.MODESMITH_REPO_URL || 'https://github.com/Trexx228/modesmith.git';
  const RUNTIME_TAG = 'bb-plugin/v1.1.0';
  const commit = env.MODESMITH_REPO_COMMIT || env.MODESMITH_REPO_REF || "c5533fb05d5275c0226e571592513870f05fd7bb";
  const git = env.MODESMITH_GIT || 'git';
  const tmp = `${runtime}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const args of [
    ['init', '-q', tmp],
    ['-C', tmp, 'remote', 'add', 'origin', url],
    ['-C', tmp, 'fetch', '--depth', '1', 'origin', commit],
    ['-C', tmp, 'checkout', '--detach', 'FETCH_HEAD'],
  ]) {
    const result = spawnSync(git, args, { encoding: 'utf8', timeout: 120000, windowsHide: true });
    if (result.error || result.status !== 0) {
      fs.rmSync(tmp, { recursive: true, force: true });
      const detail = result.error ? result.error.message : String(result.stderr || result.stdout || 'git failed').trim().slice(0, 400);
      throw Object.assign(new Error(`ModeSmith runtime bootstrap failed (${url}@${commit}, ${RUNTIME_TAG}): ${detail}`), { code: 'RUNTIME_BOOTSTRAP_FAILED' });
    }
  }
  if (!isLibraryRoot(tmp)) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw Object.assign(new Error(`ModeSmith runtime bootstrap produced no src/cli.mjs in ${tmp}`), { code: 'RUNTIME_BOOTSTRAP_FAILED' });
  }
  if (fs.existsSync(runtime)) {
    if (isLibraryRoot(runtime)) {
      fs.rmSync(tmp, { recursive: true, force: true });
      return runtime;
    }
    fs.rmSync(runtime, { recursive: true, force: true });
  }
  fs.renameSync(tmp, runtime);
  return runtime;
}

export function locateLibrary({ explicit = null, env = process.env, noBootstrap = false, cwd = process.cwd() } = {}) {
  if (explicit) {
    const resolved = resolveFrom(cwd, explicit);
    if (isLibraryRoot(resolved)) return resolved;
    throw Object.assign(new Error(`ModeSmith library not found at --library ${resolved} (src/cli.mjs missing).`), { code: 'LIBRARY_NOT_FOUND' });
  }
  const candidates = [
    env.MODESMITH_HOME ? path.resolve(env.MODESMITH_HOME) : null,
    env.AGENT_MODES_HOME ? path.resolve(env.AGENT_MODES_HOME) : null,
    markerRoot(),
    path.resolve(HERE, '..', '..'),
    runtimeDir(env),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (isLibraryRoot(candidate)) return path.resolve(candidate);
  }
  if (noBootstrap) {
    throw Object.assign(
      new Error(`ModeSmith library not found (checked ${candidates.join(', ')}). Pass --library <dir> or drop --no-bootstrap.`),
      { code: 'LIBRARY_NOT_FOUND' },
    );
  }
  return bootstrapRuntime(env);
}

function envSet(env, name) {
  return typeof env[name] === 'string' && env[name].trim() !== '';
}

export function detectTargets({ rootDir, env = process.env, cwd = process.cwd(), opts = {} } = {}) {
  const has = (relative) => fs.existsSync(path.join(rootDir, relative));
  const fromOpts = {
    configPath: opts.config ? resolveFrom(cwd, opts.config) : null,
    format: opts.format ?? null,
    skillPath: opts.skill ? resolveFrom(cwd, opts.skill) : null,
    topKey: opts['top-key'] ?? null,
    entryType: opts.type ?? null,
  };
  if (fromOpts.configPath) {
    return [{
      client: 'generic',
      adapter: 'generic',
      configPath: fromOpts.configPath,
      format: fromOpts.format,
      skillPath: fromOpts.skillPath,
      topKey: fromOpts.topKey,
      entryType: fromOpts.entryType,
      reason: '--config',
    }];
  }
  const targets = [];
  const seen = new Set();
  const add = (target) => {
    const key = target.client === 'generic' ? `generic:${target.configPath}` : target.client;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push(target);
  };
  const generic = (configPath, extra = {}) => ({
    client: 'generic',
    adapter: 'generic',
    configPath: path.join(rootDir, configPath),
    format: 'json',
    skillPath: fromOpts.skillPath ?? path.join(rootDir, '.modesmith', 'skills', 'modesmith-router', 'SKILL.md'),
    topKey: 'mcpServers',
    entryType: null,
    ...extra,
  });
  const bb = envSet(env, 'BB_THREAD_ID') || envSet(env, 'BB_PROJECT_ID');
  const opencode = envSet(env, 'OPENCODE') || envSet(env, 'OPENCODE_SESSION_ID') || envSet(env, 'OPENCODE_CONFIG');
  if (bb) add({ client: 'bb', adapter: 'opencode', reason: 'env:BB' });
  else if (opencode) add({ client: 'opencode', adapter: 'opencode', reason: 'env:OPENCODE' });
  if (envSet(env, 'CLAUDECODE') || envSet(env, 'CLAUDE_CODE_ENTRYPOINT') || has('.claude') || has('.mcp.json')) {
    add({ client: 'claude', adapter: 'claude', reason: 'claude-marker' });
  }
  if (envSet(env, 'CURSOR_TRACE_ID') || has('.cursor')) {
    add({ client: 'cursor', adapter: 'cursor', reason: 'cursor-marker' });
  }
  if (envSet(env, 'CODEX_HOME') || has('.codex')) {
    add({ client: 'codex', adapter: 'codex', reason: 'codex-marker' });
  }
  if (has('.windsurf/mcp.json')) add({ ...generic('.windsurf/mcp.json'), reason: 'windsurf-marker' });
  if (has('.gemini/settings.json')) add({ ...generic('.gemini/settings.json'), reason: 'gemini-marker' });
  if (has('.vscode/mcp.json')) {
    add({ ...generic('.vscode/mcp.json', { topKey: 'servers', entryType: 'stdio' }), reason: 'vscode-marker' });
  }
  return targets;
}

function projectRoot(opts, cwd) {
  return path.resolve(opts.root ? resolveFrom(cwd, opts.root) : cwd);
}

function libraryInfo(libRoot, buildInfo) {
  try {
    const info = buildInfo();
    return { path: libRoot, version: info.version, build: info.build };
  } catch {
    return { path: libRoot, version: null, build: null };
  }
}

function singleTarget({ client, opts, rootDir, cwd, env }) {
  const common = {
    projectRoot: rootDir,
    cwd,
    env,
  };
  if (client === 'auto') return null;
  if (client === 'generic') {
    if (!opts.config) {
      throw Object.assign(
        new Error('--client generic requires --config <file> (path to the ADE MCP config; JSON or TOML).'),
        { code: 'BAD_ARGS' },
      );
    }
    return {
      client: 'generic',
      adapter: 'generic',
      configPath: resolveFrom(cwd, opts.config),
      format: opts.format ?? null,
      skillPath: opts.skill ? resolveFrom(cwd, opts.skill) : null,
      topKey: opts['top-key'] ?? null,
      entryType: opts.type ?? null,
      reason: '--client generic',
      ...common,
    };
  }
  return {
    client,
    adapter: client === 'bb' ? 'opencode' : client,
    ...(opts.config ? { configPath: resolveFrom(cwd, opts.config) } : {}),
    reason: `--client ${client}`,
    ...common,
  };
}

function targetConnectionArgs(target, opts, cwd) {
  return {
    configPath: target.configPath ?? (opts.config ? resolveFrom(cwd, opts.config) : null),
    format: target.format ?? opts.format ?? null,
    skillPath: target.skillPath ?? (opts.skill ? resolveFrom(cwd, opts.skill) : null),
    topKey: target.topKey ?? opts['top-key'] ?? null,
    entryType: target.entryType ?? opts.type ?? null,
  };
}

export async function runPlugin({
  argv = [],
  env = process.env,
  cwd = process.cwd(),
  write = (text, stream = 'stdout') => {
    (stream === 'stderr' ? process.stderr : process.stdout).write(text);
  },
} = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    const payload = { ok: false, error: { code: error.code || 'BAD_ARGS', message: error.message } };
    write(`${JSON.stringify(payload, null, 2)}\n`);
    return 2;
  }
  if (opts.help) {
    write(`${HELP}\n`);
    return 0;
  }
  const rootDir = projectRoot(opts, cwd);
  try {
    if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
      throw Object.assign(new Error(`Project root not found: ${rootDir}`), { code: 'NO_PROJECT' });
    }
    const libRoot = locateLibrary({ explicit: opts.library ?? null, env, noBootstrap: opts['no-bootstrap'] === true, cwd });
    const clientsModule = await import(pathToFileURL(path.join(libRoot, 'src', 'clients.mjs')).href);
    const opsModule = await import(pathToFileURL(path.join(libRoot, 'src', 'ops.mjs')).href);
    const { connectClient, disconnectClient, diagnoseClient, clientLayout, GENERIC_CLIENT_ID } = clientsModule;
    const { connectOpencode, disconnectOpencode, diagnoseMcp, buildInfo, defaultOpencodeConfigPath } = opsModule;
    const selftestModule = await import(pathToFileURL(path.join(libRoot, 'src', 'selftest.mjs')).href);
    const assertSafeProjectFile = (file, allowOutside) => {
      const absolute = path.resolve(file);
      let current = absolute;
      while (true) {
        try {
          const lstat = fs.lstatSync(current);
          if (lstat.isSymbolicLink()) throw new Error(`Путь ${absolute} проходит через символическую ссылку; операция отменена.`);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
      const realRoot = fs.realpathSync(rootDir);
      let ancestor = path.dirname(absolute);
      while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
      const realAncestor = fs.realpathSync(ancestor);
      const canonical = path.join(realAncestor, path.relative(ancestor, absolute));
      const inside = canonical === realRoot || canonical.startsWith(`${realRoot}${path.sep}`);
      if (!inside && !allowOutside) throw new Error(`Путь ${absolute} выходит за пределы проекта; операция отменена.`);
      return canonical;
    };
    const snapshotFile = (file, allowOutside = false) => {
      if (!file) return null;
      assertSafeProjectFile(file, allowOutside);
      let lstat = null;
      try {
        lstat = fs.lstatSync(file);
      } catch {
        lstat = null;
      }
      if (!lstat) return { file, existed: false, content: null, mode: 0o600 };
      if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 2 * 1024 * 1024) {
        throw new Error(`Файл ${file} должен быть обычным файлом допустимого размера; операция отменена.`);
      }
      return { file, existed: true, content: fs.readFileSync(file), mode: lstat.mode & 0o777 };
    };
    const restoreSnapshot = (snapshot, allowOutside = false) => {
      if (!snapshot?.file) return;
      assertSafeProjectFile(snapshot.file, allowOutside);
      if (snapshot.existed) {
        fs.mkdirSync(path.dirname(snapshot.file), { recursive: true });
        const tmp = `${snapshot.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
        const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), snapshot.mode ?? 0o600);
        try {
          fs.writeFileSync(fd, snapshot.content);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(tmp, snapshot.file);
      } else {
        fs.rmSync(snapshot.file, { force: true });
      }
    };
    const targets = opts.client === 'auto'
      ? detectTargets({ rootDir, env, cwd, opts })
      : [singleTarget({ client: opts.client, opts, rootDir, cwd, env })];
    if (targets.length === 0) {
      throw Object.assign(
        new Error('No ADE detected. Pass --client bb|opencode|claude|cursor|codex or --client generic --config <file>.'),
        { code: 'NO_ADE_DETECTED' },
      );
    }
    const dryRun = opts['dry-run'] === true;
    const results = [];
    for (const target of targets) {
      const connection = targetConnectionArgs(target, opts, cwd);
      const adapter = target.adapter;
      const base = {
        client: target.client,
        adapter,
        reason: target.reason,
        ...(target.configPath ? { configPath: target.configPath } : {}),
      };
      try {
        if (opts.action === 'status') {
          if (adapter === 'opencode') {
            const report = diagnoseMcp({
              rootDir: rootDir,
              env,
              ...(connection.configPath ? { configPath: connection.configPath } : {}),
            });
            results.push({ ...base, ok: Boolean(report.ok), configured: Boolean(report.configured), report });
          } else {
            const report = diagnoseClient({
              client: adapter,
              rootDir,
              libraryRoot: libRoot,
              ...(adapter === GENERIC_CLIENT_ID
                ? {
                  configPath: connection.configPath,
                  format: connection.format,
                  skillPath: connection.skillPath,
                  topKey: connection.topKey,
                  entryType: connection.entryType,
                }
                : { configPath: connection.configPath }),
            });
            results.push({ ...base, ok: Boolean(report.ok), configured: Boolean(report.configured), report });
          }
          continue;
        }
        if (opts.action === 'uninstall') {
          if (adapter === 'opencode') {
            const result = disconnectOpencode({
              ...(connection.configPath ? { configPath: connection.configPath } : {}),
              dryRun,
            });
            results.push({ ...base, ok: result.ok !== false, ...result });
          } else {
            const result = disconnectClient({
              client: adapter,
              rootDir,
              ...(connection.configPath ? { configPath: connection.configPath } : {}),
              ...(connection.format ? { format: connection.format } : {}),
              ...(connection.skillPath ? { skillPath: connection.skillPath } : {}),
              ...(connection.topKey ? { topKey: connection.topKey } : {}),
              ...(connection.entryType ? { entryType: connection.entryType } : {}),
              dryRun,
            });
            results.push({ ...base, ok: result.ok !== false, ...result });
          }
          continue;
        }
        const allowOutsideConfig = Boolean(opts.config) && adapter === GENERIC_CLIENT_ID;
        let clientConfigPath = connection.configPath ?? (adapter === 'opencode' ? defaultOpencodeConfigPath(env) : null);
        let clientSkillPath = null;
        if (adapter !== 'opencode') {
          const layout = clientLayout(adapter, {
            rootDir,
            configPath: connection.configPath,
            format: connection.format,
            skillPath: connection.skillPath,
            topKey: connection.topKey,
            entryType: connection.entryType,
          });
          clientConfigPath = layout.configPath;
          clientSkillPath = layout.skillFile;
        }
        if (adapter === 'opencode') {
          let result;
          let snapshots = [];
          if (!dryRun) snapshots = [snapshotFile(clientConfigPath, true)];
          try {
            result = connectOpencode({
              rootDir: libRoot,
              projectId: opts.project ?? null,
              profilePath: opts.profile ? resolveFrom(cwd, opts.profile) : null,
              ...(connection.configPath ? { configPath: connection.configPath } : {}),
              dryRun,
              strict: opts.strict === true,
            });
          } catch (error) {
            for (const snapshot of snapshots) restoreSnapshot(snapshot, snapshot?.file === clientConfigPath);
            throw error;
          }
          let selftest = null;
          if (!dryRun) {
            const info = buildInfo();
            selftest = await selftestModule.selfTestEntry({ entry: result.entry, cwd: rootDir, expectedVersion: info.version, expectedBuild: info.build });
            if (!selftest.ok) {
              for (const snapshot of snapshots) restoreSnapshot(snapshot, snapshot?.file === clientConfigPath);
              results.push({
                ...base,
                ...result,
                ok: false,
                selftest,
                rolledBack: true,
                error: { code: 'SELFTEST_FAILED', message: selftest.error ?? 'MCP self-test failed' },
              });
              continue;
            }
          }
          results.push({ ...base, ok: result.ok !== false, ...result, ...(selftest ? { selftest } : {}) });
        } else {
          let result;
          let snapshots = [];
          if (!dryRun) snapshots = [snapshotFile(clientConfigPath, allowOutsideConfig), snapshotFile(clientSkillPath, false)];
          try {
            result = connectClient({
              client: adapter,
              rootDir,
              libraryRoot: libRoot,
              projectId: opts.project ?? null,
              profilePath: opts.profile ? resolveFrom(cwd, opts.profile) : null,
              ...(connection.configPath ? { configPath: connection.configPath } : {}),
              ...(connection.format ? { format: connection.format } : {}),
              ...(connection.skillPath ? { skillPath: connection.skillPath } : {}),
              ...(connection.topKey ? { topKey: connection.topKey } : {}),
              ...(connection.entryType ? { entryType: connection.entryType } : {}),
              dryRun,
            });
          } catch (error) {
            for (const snapshot of snapshots) restoreSnapshot(snapshot, snapshot?.file === clientConfigPath && allowOutsideConfig);
            throw error;
          }
          let selftest = null;
          if (!dryRun) {
            const info = buildInfo();
            selftest = await selftestModule.selfTestEntry({
              entry: result.entry,
              cwd: rootDir,
              expectedVersion: info.version,
              expectedBuild: info.build,
            });
            if (!selftest.ok) {
              for (const snapshot of snapshots) restoreSnapshot(snapshot, snapshot?.file === clientConfigPath && allowOutsideConfig);
              results.push({
                ...base,
                ...result,
                ok: false,
                selftest,
                rolledBack: true,
                error: { code: 'SELFTEST_FAILED', message: selftest.error ?? 'MCP self-test failed' },
              });
              continue;
            }
          }
          results.push({ ...base, ok: result.ok !== false, ...result, ...(selftest ? { selftest } : {}) });
        }
      } catch (error) {
        const code = typeof error?.code === "string" ? error.code : "TARGET_FAILED";
        results.push({
          ...base,
          ok: false,
          error: { code, message: error instanceof Error ? error.message : String(error) },
        });
      }
    }
    const ok = results.every((item) => item.ok !== false);
    const payload = {
      ok,
      action: opts.action,
      dryRun,
      platform: {
        os: process.platform,
        arch: process.arch,
        node: process.version,
        supported: Number(process.versions.node.split('.')[0]) >= 22,
      },
      library: libraryInfo(libRoot, buildInfo),
      project: rootDir,
      requestedClient: opts.client,
      results,
    };
    write(`${JSON.stringify(payload, null, 2)}\n`);
    return ok ? 0 : 1;
  } catch (error) {
    const code = error?.code && typeof error.code === 'string' ? error.code : 'UNIVERSAL_PLUGIN_FAILED';
    const payload = {
      ok: false,
      action: opts.action,
      error: { code, message: error instanceof Error ? error.message : String(error) },
    };
    write(`${JSON.stringify(payload, null, 2)}\n`);
    return code === 'BAD_ARGS' ? 2 : 1;
  }
}

export async function main(argv = process.argv.slice(2), options = {}) {
  return runPlugin({ argv, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const code = await main();
  process.exitCode = code;
}

export { readManifest };
