#!/usr/bin/env node
// Isolated plugin E2E checks for CI: install/configure/handshake/uninstall paths
// that do not require a GUI desktop or network bootstrap. Every scenario runs in
// a fresh temporary HOME/project; the repository working tree is never modified.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 500) });
  if (!ok) console.error(`FAIL ${name}: ${detail}`);
  else console.log(`ok ${name}`);
};

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanEnv(home, extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (key.startsWith('BB_') || key.startsWith('OPENCODE') || key.startsWith('AGENT_MODES_') || key.startsWith('MODESMITH_')) {
      if (!Object.hasOwn(extra, key)) delete env[key];
    }
  }
  env.HOME = home;
  env.USERPROFILE = home;
  return env;
}

function runNode(args, { env, cwd = ROOT } = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    json = null;
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', json };
}

function mcpHandshake({ project, rootDir = ROOT, env }) {
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e-plugin', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_capabilities', arguments: {} } },
  ];
  const result = spawnSync(process.execPath, [
    path.join(rootDir, 'src', 'cli.mjs'), 'mcp', '--root', project, '--library', rootDir,
  ], {
    cwd: project,
    env,
    input: `${requests.map((item) => JSON.stringify(item)).join('\n')}\n`,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  });
  const responses = String(result.stdout ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
  const byId = new Map(responses.map((item) => [item.id, item]));
  let capabilities = null;
  try {
    capabilities = JSON.parse(byId.get(3)?.result?.content?.[0]?.text ?? 'null');
  } catch {
    capabilities = null;
  }
  return {
    status: result.status,
    stderr: result.stderr ?? '',
    init: byId.get(1)?.result ?? null,
    tools: (byId.get(2)?.result?.tools ?? []).map((tool) => tool.name),
    capabilities,
  };
}

function checkMcpHandshake(prefix, { project, env }) {
  const handshake = mcpHandshake({ project, env });
  check(`${prefix} MCP handshake exit 0`, handshake.status === 0, handshake.stderr);
  check(`${prefix} MCP initialize serverInfo`, handshake.init?.serverInfo?.name === 'modesmith', JSON.stringify(handshake.init?.serverInfo ?? null));
  for (const name of ['deploy_command', 'publish_command', 'network_request']) {
    check(`${prefix} MCP tool listed: ${name}`, handshake.tools.includes(name), handshake.tools.join(','));
  }
  check(`${prefix} MCP get_capabilities ok`, handshake.capabilities?.ok === true, JSON.stringify(handshake.capabilities ?? null));
}

function scenarioOpencodeInstall() {
  const base = tempDir('modesmith-e2e-openCode-');
  try {
    const home = path.join(base, 'home');
    const project = path.join(base, 'project');
    const target = path.join(home, '.config', 'opencode', 'plugins', 'modesmith');
    const skills = path.join(home, '.config', 'opencode', 'skills');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const installer = path.join(ROOT, 'integrations', 'opencode-plugin', 'install.mjs');
    const env = cleanEnv(home);
    const install = runNode([
      installer, '--root', ROOT, '--target', target, '--skills-dir', skills, '--no-bootstrap',
    ], { env });
    check('opencode install exit 0', install.status === 0, install.stderr || install.stdout);
    for (const file of ['plugin.toml', 'init.js', 'helper.js', 'server.mjs', 'tui.mjs', 'package.json']) {
      check(`opencode artifact ${file}`, fs.existsSync(path.join(target, file)), target);
    }
    const manifest = fs.existsSync(path.join(target, 'plugin.toml'))
      ? fs.readFileSync(path.join(target, 'plugin.toml'), 'utf8')
      : '';
    check('opencode plugin.toml contract 1.22', /contract\s*=\s*"1\.22"/.test(manifest), manifest);
    const pkg = fs.existsSync(path.join(target, 'package.json'))
      ? JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'))
      : null;
    check(
      'opencode package exports gui-experimental/tui/server',
      Boolean(pkg?.exports?.['./gui-experimental'] && pkg?.exports?.['./tui'] && pkg?.exports?.['.']),
      JSON.stringify(pkg?.exports ?? null),
    );
    check('opencode router skill installed', fs.existsSync(path.join(skills, 'modesmith-router', 'SKILL.md')));
    checkMcpHandshake('opencode isolated project', { project, env });
    const marker = path.join(home, '.modesmith', 'opencode-plugin.json');
    check('opencode marker is in isolated HOME', fs.existsSync(marker), marker);
    if (fs.existsSync(marker)) {
      const data = JSON.parse(fs.readFileSync(marker, 'utf8'));
      check('opencode marker points to isolated target', data.target === target && data.skillsDir === skills, JSON.stringify(data));
    }
    const opencodeConfigPath = path.join(home, '.config', 'opencode', 'opencode.json');
    check('opencode config created by installer', fs.existsSync(opencodeConfigPath), opencodeConfigPath);
    if (fs.existsSync(opencodeConfigPath)) {
      const config = JSON.parse(fs.readFileSync(opencodeConfigPath, 'utf8'));
      check(
        'opencode config sets Build phase env',
        config.mcp?.servers?.modesmith?.environment?.AGENT_MODES_PHASE === 'build',
        JSON.stringify(config.mcp?.servers?.modesmith?.environment ?? null),
      );
      check(
        'opencode config marks client as OpenCode',
        config.mcp?.servers?.modesmith?.environment?.OPENCODE === '1',
        JSON.stringify(config.mcp?.servers?.modesmith?.environment ?? null),
      );
      for (const action of ['shell', 'edit', 'webfetch', 'websearch', 'browser', 'subagent', 'read', 'glob', 'grep', 'external_directory']) {
        check(
          `opencode strict deny ${action}`,
          Array.isArray(config.permissions)
            && config.permissions.some((item) => item.action === action && item.resource === '*' && item.effect === 'deny'),
          JSON.stringify(config.permissions ?? null),
        );
      }
    }
    const second = runNode([
      installer, '--root', ROOT, '--target', target, '--skills-dir', skills, '--no-bootstrap',
    ], { env });
    check('opencode install is idempotent', second.status === 0, second.stderr || second.stdout);

    // Uninstall contract for this adapter is manual removal of the managed target/skill + disconnect.
    fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(path.join(skills, 'modesmith-router'), { recursive: true, force: true });
    check('opencode uninstall removes managed artifacts', !fs.existsSync(target) && !fs.existsSync(path.join(skills, 'modesmith-router')));
    fs.rmSync(base, { recursive: true, force: true });
  } catch (error) {
    check('opencode scenario unexpected error', false, error?.stack ?? String(error));
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function scenarioUniversalClient(client) {
  const base = tempDir(`modesmith-e2e-${client}-`);
  try {
    const home = path.join(base, 'home');
    const project = path.join(base, 'project');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const env = cleanEnv(home);
    const installer = path.join(ROOT, 'integrations', 'universal-plugin', 'install.mjs');
    const extra = client === 'generic' ? ['--config', path.join(project, 'ade.json')] : [];
    const install = runNode([
      installer, 'install', '--client', client, '--root', project, '--library', ROOT, '--no-bootstrap', '--json', ...extra,
    ], { env });
    check(`universal ${client} install exit 0`, install.status === 0, install.stderr || install.stdout);
    check(`universal ${client} install ok payload`, install.json?.ok === true, install.stdout);
    check(`universal ${client} selftest passed`, install.json?.results?.[0]?.selftest?.ok === true, JSON.stringify(install.json?.results?.[0]?.selftest ?? null));
    const layout = {
      claude: ['.mcp.json', '.claude/skills/modesmith-router/SKILL.md'],
      cursor: ['.cursor/mcp.json', '.cursor/rules/modesmith-router.mdc'],
      codex: ['.codex/config.toml', '.codex/skills/modesmith-router/SKILL.md'],
      generic: ['ade.json', '.modesmith/skills/modesmith-router/SKILL.md'],
    }[client];
    for (const rel of layout) {
      check(`universal ${client} artifact ${rel}`, fs.existsSync(path.join(project, ...rel.split('/'))), path.join(project, rel));
    }
    const status = runNode([
      installer, 'status', '--client', client, '--root', project, '--library', ROOT, ...extra,
    ], { env });
    check(`universal ${client} status reports ok`, status.json?.ok === true, status.stdout);
    const uninstall = runNode([
      installer, 'uninstall', '--client', client, '--root', project, '--library', ROOT, ...extra,
    ], { env });
    check(`universal ${client} uninstall ok`, uninstall.json?.ok === true, uninstall.stdout);
    check(`universal ${client} config entry removed`, !fs.existsSync(path.join(project, layout[0])) || !fs.readFileSync(path.join(project, layout[0]), 'utf8').includes('modesmith'), layout[0]);
    check(`universal ${client} skill removed`, !fs.existsSync(path.join(project, ...layout[1].split('/'))), layout[1]);
    fs.rmSync(base, { recursive: true, force: true });
  } catch (error) {
    check(`universal ${client} unexpected error`, false, error?.stack ?? String(error));
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function scenarioGenericNeedsConfig() {
  const base = tempDir('modesmith-e2e-generic-');
  try {
    const home = path.join(base, 'home');
    const project = path.join(base, 'project');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const installer = path.join(ROOT, 'integrations', 'universal-plugin', 'install.mjs');
    const env = cleanEnv(home);
    const result = runNode([
      installer, 'install', '--client', 'generic', '--config', path.join(project, 'ade.json'), '--root', project, '--library', ROOT, '--no-bootstrap', '--json',
    ], { env });
    check('generic install with explicit config', result.status === 0 && result.json?.ok === true, result.stderr || result.stdout);
    fs.rmSync(base, { recursive: true, force: true });
  } catch (error) {
    check('generic scenario unexpected error', false, error?.stack ?? String(error));
  }
}

function scenarioRollbackOnBrokenProfile() {
  const base = tempDir('modesmith-e2e-rollback-');
  try {
    const home = path.join(base, 'home');
    const project = path.join(base, 'project');
    const config = path.join(project, 'ade.json');
    fs.mkdirSync(path.join(project, '.agent', 'modes', 'tasks'), { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(project, '.agent', 'modes', 'profile.json'), '{ broken json', 'utf8');
    const installer = path.join(ROOT, 'integrations', 'universal-plugin', 'install.mjs');
    const env = cleanEnv(home);
    const result = runNode([
      installer, 'install', '--client', 'generic', '--config', config, '--root', project, '--library', ROOT, '--no-bootstrap', '--json',
    ], { env });
    check('universal install fails closed on broken profile', result.status !== 0 && result.json?.ok === false, result.stdout);
    check('universal rollback leaves no config', !fs.existsSync(config));
    fs.rmSync(base, { recursive: true, force: true });
  } catch (error) {
    check('rollback scenario unexpected error', false, error?.stack ?? String(error));
  }
}

function scenarioClaudePlugin() {
  const base = tempDir('modesmith-e2e-claude-plugin-');
  try {
    const home = path.join(base, 'home');
    const project = path.join(base, 'project');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
    const marketplace = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
    check('claude plugin manifest name', manifest.name === 'modesmith', manifest.name);
    check('claude plugin version matches package', manifest.version === rootPkg.version, `${manifest.version} vs ${rootPkg.version}`);
    check(
      'claude marketplace lists modesmith plugin',
      marketplace.plugins?.some((item) => item.name === 'modesmith' && item.source === './'),
      JSON.stringify(marketplace.plugins ?? []),
    );
    const skills = Array.isArray(manifest.skills) ? manifest.skills : [];
    check('claude plugin declares router skill', skills.includes('./integrations/modesmith-router'), JSON.stringify(skills));
    check(
      'claude plugin router SKILL.md exists',
      fs.existsSync(path.join(ROOT, 'integrations', 'modesmith-router', 'SKILL.md')),
    );
    const server = manifest.mcpServers?.modesmith;
    check('claude plugin mcp server declared', server?.command === 'node', JSON.stringify(server ?? null));
    const serverArgs = Array.isArray(server?.args) ? server.args : [];
    check(
      'claude plugin mcp server points to cli with placeholders',
      serverArgs.includes('${CLAUDE_PLUGIN_ROOT}/src/cli.mjs') && serverArgs.includes('${CLAUDE_PROJECT_DIR}'),
      JSON.stringify(serverArgs),
    );
    const resolve = (value) => String(value)
      .replaceAll('${CLAUDE_PLUGIN_ROOT}', ROOT)
      .replaceAll('${CLAUDE_PROJECT_DIR}', project);
    const pluginEnv = cleanEnv(home, Object.fromEntries(
      Object.entries(server?.env ?? {}).map(([key, value]) => [key, resolve(value)]),
    ));
    const resolvedArgs = serverArgs.map(resolve);
    check(
      'claude plugin resolved CLI path exists',
      fs.existsSync(resolvedArgs[0]) && resolvedArgs.includes('mcp') && resolvedArgs.includes(project),
      JSON.stringify(resolvedArgs),
    );
    checkMcpHandshake('claude plugin', { project, env: pluginEnv });
    fs.rmSync(base, { recursive: true, force: true });
  } catch (error) {
    check('claude plugin scenario unexpected error', false, error?.stack ?? String(error));
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function scenarioBbPluginStatic() {
  const plugin = path.join(ROOT, 'integrations', 'bb-plugin');
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(plugin, 'package.json'), 'utf8'));
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    check('bb plugin package name/version', pkg.name === 'bb-plugin-modesmith' && pkg.version === rootPkg.version, `${pkg.name}@${pkg.version}`);
    for (const rel of ['server.ts', 'app.tsx', 'assets/icon.svg', 'skills/modesmith-router/SKILL.md']) {
      check(`bb plugin artifact ${rel}`, fs.existsSync(path.join(plugin, ...rel.split('/'))));
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, '.bb', 'plugins.json'), 'utf8'));
    check('bb marketplace manifest points to adapter', manifest.plugins?.some((item) => item.name === 'modesmith' && item.source === './integrations/bb-plugin'));
    check('bb plugin entrypoints declared', pkg.bb?.server === './server.ts' && pkg.bb?.app === './app.tsx');
    for (const rel of ['lib/runtime.mjs', 'lib/approvals.mjs', 'lib/resilience.mjs', 'tsconfig.json']) {
      check(`bb plugin artifact ${rel}`, fs.existsSync(path.join(plugin, ...rel.split('/'))));
    }
    const runtimeSource = fs.readFileSync(path.join(plugin, 'lib', 'runtime.mjs'), 'utf8');
    const serverSource = fs.readFileSync(path.join(plugin, 'server.ts'), 'utf8');
    const updateTag = /RUNTIME_UPDATE_TAG\s*=\s*"([^"]+)"/.exec(runtimeSource)?.[1] ?? null;
    const updateCommit = /RUNTIME_UPDATE_COMMIT\s*=\s*"([^"]+)"/.exec(runtimeSource)?.[1] ?? null;
    check('bb runtime tag matches package version', updateTag === `bb-plugin/v${rootPkg.version}`, String(updateTag));
    check('bb server and lib share pinned commit', Boolean(updateCommit) && serverSource.includes(updateCommit), String(updateCommit));
    const bbSkill = path.join(plugin, 'skills', 'modesmith-router', 'SKILL.md');
    const bbSkillText = fs.existsSync(bbSkill) ? fs.readFileSync(bbSkill, 'utf8') : '';
    check(
      'bb bundled router skill covers BB workflow',
      /^---[\s\S]*description:/m.test(bbSkillText) && bbSkillText.includes('bb modesmith'),
      bbSkill,
    );
    const base = tempDir('modesmith-e2e-bb-selftest-');
    try {
      const home = path.join(base, 'home');
      fs.mkdirSync(home, { recursive: true });
      const selftest = runNode([
        path.join(ROOT, 'src', 'cli.mjs'), 'selftest', '--root', ROOT, '--library', ROOT,
      ], { env: cleanEnv(home) });
      check('bb plugin runtime selftest ok', selftest.status === 0 && selftest.json?.ok === true, selftest.stdout || selftest.stderr);
      check(
        'bb plugin selftest covers gateway tools',
        ['deploy_command', 'publish_command', 'network_request'].every((name) => (selftest.json?.tools ?? []).includes(name)),
        JSON.stringify(selftest.json?.tools ?? []),
      );
    } catch (error) {
      check('bb selftest scenario unexpected error', false, error?.stack ?? String(error));
    } finally {
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } catch (error) {
    check('bb plugin static check error', false, error?.stack ?? String(error));
  }
}

scenarioOpencodeInstall();
for (const client of ['claude', 'cursor', 'codex', 'generic']) scenarioUniversalClient(client);
scenarioGenericNeedsConfig();
scenarioRollbackOnBrokenProfile();
scenarioClaudePlugin();
scenarioBbPluginStatic();

const failed = checks.filter((item) => !item.ok);
const summary = {
  ok: failed.length === 0,
  note: 'Isolated install/configure/handshake/uninstall checks without desktop GUIs or network bootstrap; BB/OpenCode GUI apps are covered by desktop smoke, not in headless CI.',
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  checks,
};
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
