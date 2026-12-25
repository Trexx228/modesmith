import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from './util.mjs';
import { ui } from './i18n.mjs';

const LIBRARY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_TEMPLATE = path.join(LIBRARY_ROOT, 'integrations', 'modesmith-router', 'SKILL.md');
const BACKUP_KEEP = 10;
const MANAGED_START = '# >>> modesmith';
const MANAGED_END = '# <<< modesmith';

export const UNIVERSAL_CLIENT_IDS = ['claude', 'cursor', 'codex'];
export const GENERIC_CLIENT_ID = 'generic';
export const CONNECT_CLIENT_IDS = [...UNIVERSAL_CLIENT_IDS, GENERIC_CLIENT_ID];
export const MCP_CLIENT_IDS = ['opencode', ...UNIVERSAL_CLIENT_IDS, GENERIC_CLIENT_ID];
const SAFE_TOP_KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const FORBIDDEN_TOP_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SAFE_ENTRY_TYPE = /^[A-Za-z0-9_-]{1,32}$/;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

function canonicalTarget(file) {
  const absolute = path.resolve(file);
  let ancestor = path.dirname(absolute);
  while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
  const realAncestor = fs.existsSync(ancestor) ? fs.realpathSync(ancestor) : ancestor;
  return path.join(realAncestor, path.relative(ancestor, absolute));
}

/**
 * Отклоняет символические ссылки в целевом пути и (для файлов проекта)
 * выход канонического пути за корень проекта. Не-существующие компоненты
 * проверяются через ближайший существующий предок.
 */
function assertSafeClientPath(file, rootDir, { allowOutside = false, label = 'Путь конфига' } = {}) {
  const absolute = path.resolve(file);
  let current = absolute;
  while (true) {
    const lstat = lstatOrNull(current);
    if (lstat) {
      if (lstat.isSymbolicLink()) {
        throw new UserError(`${label} ${absolute} не может быть символической ссылкой.`, 'CLIENT_CONFIG_CONFLICT');
      }
      if (current === absolute && !lstat.isFile()) {
        throw new UserError(`${label} ${absolute} должен быть обычным файлом.`, 'CLIENT_CONFIG_CONFLICT');
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const root = path.resolve(rootDir);
  let realRoot = root;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    realRoot = root;
  }
  const canonical = canonicalTarget(absolute);
  const inside = canonical === realRoot || canonical.startsWith(`${realRoot}${path.sep}`);
  if (!inside && !allowOutside) {
    throw new UserError(`${label} ${absolute} выходит за пределы корня проекта.`, 'PATH_OUTSIDE_ROOT');
  }
  return { inside, canonical };
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = lstatOrNull(file);
  if (existing?.isSymbolicLink()) {
    throw new UserError(`Файл ${file} не может быть символической ссылкой.`, 'CLIENT_CONFIG_CONFLICT');
  }
  const mode = existing?.isFile() ? existing.mode & 0o777 : 0o600;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    let fd = null;
    try {
      fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), mode);
      fs.writeFileSync(fd, text, 'utf8');
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmp, file);
      return;
    } catch (error) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
      } catch {
        // ignore
      }
      if (error?.code !== 'EEXIST') throw error;
    }
  }
  throw new UserError(`Не удалось атомарно записать ${file}.`, 'CLIENT_CONFIG_CONFLICT');
}

function pruneBackups(file, keep = BACKUP_KEEP) {
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.bak.`;
  const stampRe = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d+)?$/;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const backups = names
    .filter((name) => name.startsWith(prefix) && stampRe.test(name.slice(prefix.length)))
    .map((name) => {
      const full = path.join(dir, name);
      let mtime = 0;
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch {
        // ignore
      }
      return { full, name, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  for (const item of backups.slice(Math.max(0, keep))) {
    try {
      fs.rmSync(item.full, { force: true });
    } catch {
      // retention не должен ломать connect
    }
  }
}

function backupFile(file) {
  const stampValue = stamp();
  let backupPath = `${file}.bak.${stampValue}`;
  for (let index = 1; fs.existsSync(backupPath); index += 1) {
    backupPath = `${file}.bak.${stampValue}-${index}`;
  }
  if (lstatOrNull(file)?.isSymbolicLink()) {
    throw new UserError(`Файл ${file} не может быть символической ссылкой.`, 'CLIENT_CONFIG_CONFLICT');
  }
  fs.copyFileSync(file, backupPath, fs.constants.COPYFILE_EXCL);
  try {
    fs.chmodSync(backupPath, 0o600);
  } catch {
    // chmod may be unavailable on some filesystems.
  }
  pruneBackups(file, BACKUP_KEEP);
  return backupPath;
}

function readJsonObject(file) {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Не удалось прочитать ${file}: ${error.message}`, 'INVALID_CONFIG');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new UserError(`Не удалось прочитать ${file}: ожидается JSON-объект`, 'INVALID_CONFIG');
  }
  return config;
}

export function clientLayout(client, {
  rootDir = process.cwd(),
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
} = {}) {
  const root = path.resolve(rootDir);
  if (client === 'claude') {
    return {
      client,
      root,
      configPath: configPath ? path.resolve(configPath) : path.join(root, '.mcp.json'),
      skillFile: skillPath ? path.resolve(skillPath) : path.join(root, '.claude', 'skills', 'modesmith-router', 'SKILL.md'),
      format: 'json',
      topKey: 'mcpServers',
    };
  }
  if (client === 'cursor') {
    return {
      client,
      root,
      configPath: configPath ? path.resolve(configPath) : path.join(root, '.cursor', 'mcp.json'),
      skillFile: skillPath ? path.resolve(skillPath) : path.join(root, '.cursor', 'rules', 'modesmith-router.mdc'),
      format: 'json',
      topKey: 'mcpServers',
    };
  }
  if (client === 'codex') {
    return {
      client,
      root,
      configPath: configPath ? path.resolve(configPath) : path.join(root, '.codex', 'config.toml'),
      skillFile: skillPath ? path.resolve(skillPath) : path.join(root, '.codex', 'skills', 'modesmith-router', 'SKILL.md'),
      format: 'toml',
      topKey: null,
    };
  }
  if (client === GENERIC_CLIENT_ID) {
    if (!configPath || !String(configPath).trim()) {
      throw new UserError(
        'Для клиента generic нужен путь к MCP-конфигу: connect generic --config <file> [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>].',
        'BAD_ARGS',
      );
    }
    const resolvedConfig = path.resolve(configPath);
    const explicitFormat = format === null || format === undefined || format === '' ? null : String(format).toLowerCase();
    const resolvedFormat = explicitFormat ?? (/\.toml$/i.test(resolvedConfig) ? 'toml' : 'json');
    if (!['json', 'toml'].includes(resolvedFormat)) {
      throw new UserError(`Неизвестный формат конфига "${String(format)}". Доступно: json, toml.`, 'BAD_ARGS');
    }
    const resolvedTopKey = topKey ? String(topKey) : 'mcpServers';
    if (!SAFE_TOP_KEY.test(resolvedTopKey) || FORBIDDEN_TOP_KEYS.has(resolvedTopKey)) {
      throw new UserError(`Недопустимый --top-key "${resolvedTopKey}": ожидается безопасный ключ JSON-объекта.`, 'BAD_ARGS');
    }
    const resolvedEntryType = entryType ? String(entryType) : null;
    if (resolvedEntryType !== null && !SAFE_ENTRY_TYPE.test(resolvedEntryType)) {
      throw new UserError(`Недопустимый --type "${resolvedEntryType}": допустимы буквы, цифры, "_" и "-".`, 'BAD_ARGS');
    }
    return {
      client: GENERIC_CLIENT_ID,
      root,
      configPath: resolvedConfig,
      skillFile: skillPath ? path.resolve(skillPath) : path.join(root, '.modesmith', 'skills', 'modesmith-router', 'SKILL.md'),
      format: resolvedFormat,
      topKey: resolvedFormat === 'json' ? resolvedTopKey : null,
      entryType: resolvedEntryType,
    };
  }
  throw new UserError(`Неизвестный клиент "${String(client)}". Доступно: ${CONNECT_CLIENT_IDS.join(', ')}.`, 'BAD_ARGS');
}

export function buildMcpServer({
  libraryRoot = process.env.AGENT_MODES_HOME || LIBRARY_ROOT,
  projectId = null,
  profilePath = null,
} = {}) {
  const lib = path.resolve(libraryRoot);
  const cli = path.join(lib, 'src', 'cli.mjs');
  if (!fs.existsSync(cli)) {
    throw new UserError(`Не найден cli.mjs библиотеки ModeSmith: ${cli}`, 'LIBRARY_NOT_FOUND');
  }
  const env = { AGENT_MODES_HOME: lib, AGENT_MODES_AUTO_PROFILE: '1' };
  if (projectId) env.AGENT_MODES_PROJECT = String(projectId);
  if (profilePath) env.AGENT_MODES_PROFILE = path.resolve(profilePath);
  return {
    command: process.execPath,
    args: [cli, 'mcp', '--root', '.'],
    env,
  };
}

function loadSkillTemplate() {
  if (!fs.existsSync(SKILL_TEMPLATE)) {
    throw new UserError(`Не найден исходник скилла modesmith-router: ${SKILL_TEMPLATE}`, 'SKILL_SOURCE_MISSING');
  }
  const text = fs.readFileSync(SKILL_TEMPLATE, 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) {
    throw new UserError(`Скилл ${SKILL_TEMPLATE} должен начинаться с YAML frontmatter`, 'SKILL_SOURCE_INVALID');
  }
  const description = /^description:\s*(.+)$/m.exec(match[1])?.[1]?.trim();
  if (!description) {
    throw new UserError(`В ${SKILL_TEMPLATE} нет description во frontmatter`, 'SKILL_SOURCE_INVALID');
  }
  return { text, description, body: match[2].trimStart() };
}

function tomlString(value) {
  return JSON.stringify(String(value));
}

function tomlBlock(entry) {
  const envParts = Object.entries(entry.env ?? {}).map(([key, value]) => `${key} = ${tomlString(value)}`);
  return [
    MANAGED_START,
    '[mcp_servers.modesmith]',
    `command = ${tomlString(entry.command)}`,
    `args = [${(entry.args ?? []).map(tomlString).join(', ')}]`,
    `env = { ${envParts.join(', ')} }`,
    MANAGED_END,
  ].join('\n');
}

function stripManagedBlock(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let inBlock = false;
  let found = false;
  for (const line of lines) {
    if (line.trim() === MANAGED_START) {
      if (inBlock) throw new UserError('Повреждён managed-блок modesmith: вложенный маркер', 'CORRUPT_CONFIG');
      inBlock = true;
      found = true;
      continue;
    }
    if (inBlock && line.trim() === MANAGED_END) {
      inBlock = false;
      continue;
    }
    if (!inBlock) out.push(line);
  }
  if (inBlock) throw new UserError('Повреждён managed-блок modesmith: нет закрывающего маркера', 'CORRUPT_CONFIG');
  return { text: found ? out.join('\n').replace(/^\s+|\s+$/g, '') : String(text).replace(/\s+$/, ''), found };
}

function parseTomlEntry(block) {
  const commandMatch = /^\s*command\s*=\s*("(?:[^"\\]|\\.)*")/m.exec(block);
  const argsMatch = /^\s*args\s*=\s*\[(.*)\]\s*$/m.exec(block);
  const envMatch = /^\s*env\s*=\s*\{(.*)\}\s*$/m.exec(block);
  let command = null;
  let args = [];
  let env = {};
  try {
    if (commandMatch) command = JSON.parse(commandMatch[1]);
    if (argsMatch) args = JSON.parse(`[${argsMatch[1]}]`);
    if (envMatch) {
      const pairs = envMatch[1].match(/[A-Za-z_][A-Za-z0-9_]*\s*=\s*"(?:[^"\\]|\\.)*"/g) ?? [];
      env = Object.fromEntries(pairs.map((pair) => {
        const [key, value] = pair.split(/\s*=\s*/, 2);
        return [key.trim(), JSON.parse(value.trim())];
      }));
    }
  } catch {
    // Возвращаем то, что удалось разобрать; diagnose сообщит о проблеме.
  }
  return { command, args, env };
}

function renderSkillForClient(client, template) {
  if (client !== 'cursor') return template.text;
  return `---\ndescription: ${template.description}\nglobs:\nalwaysApply: false\n---\n\n${template.body}`;
}

function storedServerEntry(client, entry, layout) {
  if (layout.entryType) return { type: layout.entryType, ...entry };
  if (client === 'claude') return { type: 'stdio', ...entry };
  return entry;
}

function connectHint(client, layout) {
  if (client === GENERIC_CLIENT_ID) {
    const parts = [`connect generic --config "${layout.configPath}"`];
    if (layout.format === 'toml') parts.push('--format toml');
    else if (layout.topKey && layout.topKey !== 'mcpServers') parts.push(`--top-key ${layout.topKey}`);
    if (layout.entryType) parts.push(`--type ${layout.entryType}`);
    return parts.join(' ');
  }
  return `connect ${client} --root "${layout.root}"`;
}

export function renderClientConfig({
  client,
  rootDir = process.cwd(),
  libraryRoot = process.env.AGENT_MODES_HOME || LIBRARY_ROOT,
  projectId = null,
  profilePath = null,
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
} = {}) {
  const layout = clientLayout(client, { rootDir, configPath, format, skillPath, topKey, entryType });
  const entry = buildMcpServer({ libraryRoot, projectId, profilePath });
  if (layout.format === 'toml') {
    return {
      client,
      root: layout.root,
      configPath: layout.configPath,
      entry,
      content: `${tomlBlock(entry)}\n`,
      skillPath: layout.skillFile,
      skillContent: renderSkillForClient(client, loadSkillTemplate()),
    };
  }
  const storedEntry = storedServerEntry(client, entry, layout);
  const topKeyName = layout.topKey || 'mcpServers';
  return {
    client,
    root: layout.root,
    configPath: layout.configPath,
    entry: storedEntry,
    content: `${JSON.stringify({ [topKeyName]: { modesmith: storedEntry } }, null, 2)}\n`,
    skillPath: layout.skillFile,
    skillContent: renderSkillForClient(client, loadSkillTemplate()),
  };
}

export function connectClient({
  client,
  rootDir = process.cwd(),
  libraryRoot = process.env.AGENT_MODES_HOME || LIBRARY_ROOT,
  projectId = null,
  profilePath = null,
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
  dryRun = false,
} = {}) {
  const layout = clientLayout(client, { rootDir, configPath, format, skillPath, topKey, entryType });
  if (!fs.existsSync(layout.root) || !fs.statSync(layout.root).isDirectory()) {
    throw new UserError(`Корень проекта не найден: ${layout.root}`, 'NO_PROJECT');
  }
  const outsideGeneric = client === GENERIC_CLIENT_ID;
  assertSafeClientPath(layout.configPath, layout.root, { allowOutside: outsideGeneric && Boolean(configPath), label: 'Конфиг клиента' });
  assertSafeClientPath(layout.skillFile, layout.root, { allowOutside: outsideGeneric && Boolean(skillPath), label: 'Скилл клиента' });
  const entry = buildMcpServer({ libraryRoot, projectId, profilePath });
  let nextText;
  if (layout.format === 'toml') {
    const existing = fs.existsSync(layout.configPath) ? fs.readFileSync(layout.configPath, 'utf8') : '';
    const stripped = stripManagedBlock(existing);
    const conflictRe = /^\s*\[mcp_servers\.(?:modesmith|"modesmith"|'modesmith')\]\s*$/m;
    if (conflictRe.test(stripped.text)) {
      throw new UserError(
        `В ${layout.configPath} уже есть [mcp_servers.modesmith] вне managed-блока ModeSmith. Удалите ручную секцию или перенесите её в managed-блок, затем повторите connect.`,
        'CLIENT_CONFIG_CONFLICT',
      );
    }
    const block = tomlBlock(entry);
    nextText = stripped.text ? `${stripped.text}\n\n${block}\n` : `${block}\n`;
  } else {
    const config = fs.existsSync(layout.configPath) ? readJsonObject(layout.configPath) : {};
    const topKeyName = layout.topKey || 'mcpServers';
    const servers = config[topKeyName] ?? {};
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
      throw new UserError(`Некорректный ${layout.configPath}: ${topKeyName} должен быть объектом`, 'INVALID_CONFIG');
    }
    const storedEntry = storedServerEntry(client, entry, layout);
    nextText = `${JSON.stringify({ ...config, [topKeyName]: { ...servers, modesmith: storedEntry } }, null, 2)}\n`;
  }
  const existed = fs.existsSync(layout.configPath);
  const previousText = existed ? fs.readFileSync(layout.configPath, 'utf8') : null;
  const changed = previousText !== nextText;
  let backupPath = null;
  if (!dryRun && changed) {
    if (existed) backupPath = backupFile(layout.configPath);
    writeAtomic(layout.configPath, nextText);
  }
  const template = loadSkillTemplate();
  const skillText = renderSkillForClient(client, template);
  const skillExisted = fs.existsSync(layout.skillFile);
  const skillChanged = !skillExisted || fs.readFileSync(layout.skillFile, 'utf8') !== skillText;
  let skillBackup = null;
  if (!dryRun && skillChanged) {
    if (skillExisted) skillBackup = backupFile(layout.skillFile);
    writeAtomic(layout.skillFile, skillText);
  }
  const storedEntry = layout.format === 'toml' ? entry : storedServerEntry(client, entry, layout);
  return {
    ok: true,
    client,
    dryRun,
    root: layout.root,
    configPath: layout.configPath,
    changed,
    backupPath,
    entry: storedEntry,
    skill: {
      path: layout.skillFile,
      changed: skillChanged,
      backupPath: skillBackup,
      dryRun,
    },
  };
}

function removeEmptyParents(startDir, stopDir) {
  let dir = path.resolve(startDir);
  const stop = path.resolve(stopDir);
  while (dir !== stop && dir.startsWith(stop + path.sep)) {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return;
    }
    if (entries.length > 0) return;
    try {
      fs.rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

export function disconnectClient({
  client,
  rootDir = process.cwd(),
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
  dryRun = false,
} = {}) {
  const layout = clientLayout(client, { rootDir, configPath, format, skillPath, topKey, entryType });
  const outsideGeneric = client === GENERIC_CLIENT_ID;
  assertSafeClientPath(layout.configPath, layout.root, { allowOutside: outsideGeneric && Boolean(configPath), label: 'Конфиг клиента' });
  assertSafeClientPath(layout.skillFile, layout.root, { allowOutside: outsideGeneric && Boolean(skillPath), label: 'Скилл клиента' });
  let removed = false;
  let configRemoved = false;
  if (fs.existsSync(layout.configPath)) {
    if (layout.format === 'toml') {
      const existing = fs.readFileSync(layout.configPath, 'utf8');
      const stripped = stripManagedBlock(existing);
      removed = stripped.found;
      if (removed) {
        if (!dryRun) {
          if (stripped.text.trim()) writeAtomic(layout.configPath, `${stripped.text}\n`);
          else {
            fs.rmSync(layout.configPath, { force: true });
            configRemoved = true;
          }
        }
      }
    } else {
      const config = readJsonObject(layout.configPath);
      const topKeyName = layout.topKey || 'mcpServers';
      if (config[topKeyName] && typeof config[topKeyName] === 'object' && !Array.isArray(config[topKeyName]) && config[topKeyName].modesmith) {
        removed = true;
        if (!dryRun) {
          delete config[topKeyName].modesmith;
          if (Object.keys(config[topKeyName]).length === 0) delete config[topKeyName];
          if (Object.keys(config).length === 0) {
            fs.rmSync(layout.configPath, { force: true });
            configRemoved = true;
          } else {
            writeAtomic(layout.configPath, `${JSON.stringify(config, null, 2)}\n`);
          }
        }
      }
    }
  }
  let skillRemoved = false;
  let skillKept = false;
  if (fs.existsSync(layout.skillFile)) {
    const isModesmithSkill = () => {
      try {
        const text = fs.readFileSync(layout.skillFile, 'utf8');
        return text.includes('name: modesmith-router') || text.includes('ModeSmith');
      } catch {
        return false;
      }
    };
    if (client === GENERIC_CLIENT_ID && !isModesmithSkill()) {
      skillKept = true;
    } else {
      skillRemoved = true;
      if (!dryRun) {
        fs.rmSync(layout.skillFile, { force: true });
        const skillDir = path.dirname(layout.skillFile);
        removeEmptyParents(skillDir, layout.root);
      }
    }
  }
  return {
    ok: true,
    client,
    dryRun,
    root: layout.root,
    configPath: layout.configPath,
    removed,
    configRemoved,
    skillRemoved,
    ...(skillKept ? { skillKept: true } : {}),
  };
}

function addSecretWarning(warnings, file, lang = 'ru') {
  warnings.push(ui(lang,
    `Не удалось прочитать ${file}: некорректный JSON или структура.`,
    `Could not read ${file}: invalid JSON or structure.`));
}

function diagnoseJsonClient(client, layout, libraryRoot, lang = 'ru') {
  const warnings = [];
  const report = {
    client,
    ok: false,
    configPath: layout.configPath,
    skillFile: layout.skillFile,
    exists: fs.existsSync(layout.configPath),
    configured: false,
    commandValid: false,
    skillInstalled: false,
    entry: null,
    warnings,
  };
  const hint = connectHint(client, layout);
  const entryLabel = `${layout.topKey || 'mcpServers'}.modesmith`;
  if (!report.exists) {
    warnings.push(ui(lang,
      `Конфиг ${client} не найден: ${layout.configPath}. Выполните "${hint}".`,
      `${client} config not found: ${layout.configPath}. Run "${hint}".`));
  } else {
    let config = null;
    try {
      config = readJsonObject(layout.configPath);
    } catch {
      addSecretWarning(warnings, layout.configPath, lang);
    }
    if (config) {
      const entry = client === GENERIC_CLIENT_ID
        ? config[layout.topKey || 'mcpServers']?.modesmith ?? null
        : config.mcpServers?.modesmith ?? config.mcp?.servers?.modesmith ?? config.servers?.modesmith ?? null;
      report.entry = entry;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        warnings.push(ui(lang,
          `В ${layout.configPath} нет ${entryLabel}. Выполните "${hint}".`,
          `${layout.configPath} has no ${entryLabel}. Run "${hint}".`));
      } else {
        report.configured = entry.enabled !== false && entry.disabled !== true;
        const args = Array.isArray(entry.args) ? entry.args : [];
        const cli = args.find((item) => typeof item === 'string' && item.endsWith('cli.mjs'));
        const expectedCli = path.join(libraryRoot, 'src', 'cli.mjs');
        if (typeof entry.command !== 'string' || !entry.command.trim()) {
          warnings.push(ui(lang,
            `${entryLabel}: не задана команда запуска (ожидается node <cli> mcp --root .).`,
            `${entryLabel}: launch command is missing (expected node <cli> mcp --root .).`));
        } else if (!cli || !fs.existsSync(cli)) {
          warnings.push(ui(lang,
            `${entryLabel}: cli.mjs не найден (${cli ?? 'нет в args'}).`,
            `${entryLabel}: cli.mjs not found (${cli ?? 'missing in args'}).`));
        } else if (path.resolve(cli) !== expectedCli) {
          warnings.push(ui(lang,
            `${entryLabel} запускает другой экземпляр ModeSmith: ${cli} (ожидается ${expectedCli}).`,
            `${entryLabel} runs a different ModeSmith instance: ${cli} (expected ${expectedCli}).`));
        } else {
          report.commandValid = true;
        }
        const envHome = entry.env?.AGENT_MODES_HOME;
        if (envHome && path.resolve(envHome) !== libraryRoot) {
          warnings.push(ui(lang,
            `AGENT_MODES_HOME=${envHome} не совпадает с ${libraryRoot}.`,
            `AGENT_MODES_HOME=${envHome} does not match ${libraryRoot}.`));
        }
      }
    }
  }
  report.skillInstalled = fs.existsSync(layout.skillFile);
  let skillLooksValid = false;
  if (!report.skillInstalled) {
    warnings.push(ui(lang,
      `Скилл modesmith-router не установлен: ${layout.skillFile}. Выполните "${hint}".`,
      `modesmith-router skill is not installed: ${layout.skillFile}. Run "${hint}".`));
  } else {
    const skillText = fs.readFileSync(layout.skillFile, 'utf8');
    skillLooksValid = skillText.includes('name: modesmith-router') || skillText.includes('ModeSmith');
    if (!skillLooksValid) {
      warnings.push(ui(lang,
        `Файл ${layout.skillFile} не похож на скилл modesmith-router; перезапишите его через connect.`,
        `${layout.skillFile} does not look like the modesmith-router skill; overwrite it via connect.`));
    }
  }
  report.ok = report.configured && report.commandValid && report.skillInstalled && skillLooksValid;
  return report;
}

function diagnoseTomlClient(client, layout, libraryRoot, lang = 'ru') {
  const warnings = [];
  const report = {
    client,
    ok: false,
    configPath: layout.configPath,
    skillFile: layout.skillFile,
    exists: fs.existsSync(layout.configPath),
    configured: false,
    commandValid: false,
    skillInstalled: false,
    entry: null,
    warnings,
  };
  const hint = connectHint(client, layout);
  if (!report.exists) {
    warnings.push(ui(lang,
      `Конфиг ${client} не найден: ${layout.configPath}. Выполните "${hint}".`,
      `${client} config not found: ${layout.configPath}. Run "${hint}".`));
  } else {
    const text = fs.readFileSync(layout.configPath, 'utf8');
    let stripped;
    try {
      stripped = stripManagedBlock(text);
    } catch (error) {
      warnings.push(ui(lang,
        `Повреждён managed-блок modesmith в ${layout.configPath}: ${error.message}. Перезапишите его через connect.`,
        `Managed modesmith block in ${layout.configPath} is corrupted: ${error.message}. Overwrite it via connect.`));
      stripped = { found: false, text };
    }
    if (!stripped.found) {
      warnings.push(ui(lang,
        `В ${layout.configPath} нет managed-блока modesmith. Выполните "${hint}".`,
        `${layout.configPath} has no managed modesmith block. Run "${hint}".`));
    } else {
      const block = text.slice(text.indexOf(MANAGED_START), text.indexOf(MANAGED_END) + MANAGED_END.length);
      const entry = parseTomlEntry(block);
      report.entry = entry;
      if (!entry.command) {
        warnings.push(ui(lang,
          `mcp_servers.modesmith в ${layout.configPath}: не удалось разобрать command.`,
          `mcp_servers.modesmith in ${layout.configPath}: could not parse command.`));
      } else if (!entry.args.some((item) => typeof item === 'string' && item.endsWith('cli.mjs'))) {
        warnings.push(ui(lang,
          `mcp_servers.modesmith в ${layout.configPath}: в args нет cli.mjs.`,
          `mcp_servers.modesmith in ${layout.configPath}: cli.mjs is missing in args.`));
      } else {
        const cli = entry.args.find((item) => typeof item === 'string' && item.endsWith('cli.mjs'));
        const expectedCli = path.join(libraryRoot, 'src', 'cli.mjs');
        if (!fs.existsSync(cli)) {
          warnings.push(ui(lang,
            `mcp_servers.modesmith: cli.mjs не найден (${cli}).`,
            `mcp_servers.modesmith: cli.mjs not found (${cli}).`));
        } else if (path.resolve(cli) !== expectedCli) {
          warnings.push(ui(lang,
            `mcp_servers.modesmith запускает другой экземпляр ModeSmith: ${cli} (ожидается ${expectedCli}).`,
            `mcp_servers.modesmith runs a different ModeSmith instance: ${cli} (expected ${expectedCli}).`));
        } else {
          report.commandValid = true;
          report.configured = true;
        }
      }
      const envHome = entry.env?.AGENT_MODES_HOME;
      if (envHome && path.resolve(envHome) !== libraryRoot) {
        warnings.push(ui(lang,
          `AGENT_MODES_HOME=${envHome} не совпадает с ${libraryRoot}.`,
          `AGENT_MODES_HOME=${envHome} does not match ${libraryRoot}.`));
      }
    }
  }
  report.skillInstalled = fs.existsSync(layout.skillFile);
  let skillLooksValid = false;
  if (!report.skillInstalled) {
    warnings.push(ui(lang,
      `Скилл modesmith-router не установлен: ${layout.skillFile}. Выполните "${hint}".`,
      `modesmith-router skill is not installed: ${layout.skillFile}. Run "${hint}".`));
  } else {
    const skillText = fs.readFileSync(layout.skillFile, 'utf8');
    skillLooksValid = skillText.includes('name: modesmith-router') || skillText.includes('ModeSmith');
    if (!skillLooksValid) {
      warnings.push(ui(lang,
        `Файл ${layout.skillFile} не похож на скилл modesmith-router; перезапишите его через connect.`,
        `${layout.skillFile} does not look like the modesmith-router skill; overwrite it via connect.`));
    }
  }
  report.ok = report.configured && report.commandValid && report.skillInstalled && skillLooksValid;
  return report;
}

export function diagnoseClient({
  client,
  rootDir = process.cwd(),
  libraryRoot = process.env.AGENT_MODES_HOME || LIBRARY_ROOT,
  configPath = null,
  format = null,
  skillPath = null,
  topKey = null,
  entryType = null,
  lang = 'ru',
} = {}) {
  const layout = clientLayout(client, { rootDir, configPath, format, skillPath, topKey, entryType });
  const outsideGeneric = client === GENERIC_CLIENT_ID;
  assertSafeClientPath(layout.configPath, layout.root, { allowOutside: outsideGeneric && Boolean(configPath), label: 'Конфиг клиента' });
  assertSafeClientPath(layout.skillFile, layout.root, { allowOutside: outsideGeneric && Boolean(skillPath), label: 'Скилл клиента' });
  const libRoot = path.resolve(libraryRoot);
  return layout.format === 'toml'
    ? diagnoseTomlClient(client, layout, libRoot, lang)
    : diagnoseJsonClient(client, layout, libRoot, lang);
}

export function genericMcpSnippet({
  libraryRoot = process.env.AGENT_MODES_HOME || LIBRARY_ROOT,
  projectId = null,
  profilePath = null,
} = {}) {
  return {
    mcpServers: {
      modesmith: buildMcpServer({ libraryRoot, projectId, profilePath }),
    },
  };
}

export { LIBRARY_ROOT };
