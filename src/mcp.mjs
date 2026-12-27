import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createHash } from 'node:crypto';
import readline from 'node:readline';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { loadLibrary, validateLibrary, detectProject, withLocalProjectProfile, initLocalProfile, ensureLocalProfilePolicy } from './registry.mjs';
import {
  planTask,
  handleRoute,
  advanceTask,
  requestApproval,
  transitionTask,
  loadTask,
  listTasks,
  saveTask,
  defaultTasksDir,
  verifyRouteLog,
  withTaskLock,
  assertTaskSkillsLoaded,
  recordLoadedSkill,
  taskNextStep,
  preflightAdvanceTask,
  verifyEvidence,
  trustedApprovals,
  applyApprovalConsumption,
  approvalScopeItems,
  isReusableTestGrant,
  GATEWAY_RESULT_KEYS,
} from './tasks.mjs';
import { requireActiveRoute, writeFileViaGateway, editFileViaGateway, previewChangesViaGateway, applyChangesViaGateway, networkRequestViaGateway } from './gateway.mjs';
import { searchLocalSkills, listLocalSkills, defaultSkillsDir, verifySkillDirectory } from './skills.mjs';
import { resolvePhase, phaseAllowsBuild } from './phase.mjs';
import { detectCapabilities } from './capabilities.mjs';
import { buildInfo, registerHeartbeat } from './ops.mjs';
import { loadEffectivePolicy, evaluatePath, evaluateCommand, evaluateSecret } from './policy.mjs';
import { collectSecretValues, getSecrets, listSecretNames, defaultVaultFile, passphraseFromEnv } from './secrets.mjs';
import { buildCommandLine, containerPlatformWarning, runHostCommand, resolveExecutionIsolation } from './exec.mjs';
import { loadMethodCatalog, listMethods, searchMethods, getMethod, methodsForMode, revisionReport, methodPolicyWarning, compactMethods, compactMethodList } from './methods.mjs';
import { loadPreferences } from './preferences.mjs';
import { UserError, approvalArgs, formatShellCommand } from './util.mjs';
import { resolveLanguage, localizeError, withLanguageMeta } from './i18n.mjs';
import { approvalStatus, defaultApprovalFile } from './approval-auth.mjs';
import { recordLearningEvent, resolveLearningConfig } from './learning.mjs';
import { toolDefinitions } from './mcp-tools.mjs';
import { lockMetrics } from './file-lock.mjs';
import { appendRouteLog } from './route-log.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MCP_SERVER_INFO = buildInfo();

export function createAgentModesContext({
  libraryRoot = process.env.AGENT_MODES_HOME || ROOT,
  rootDir = process.cwd(),
  tasksDir = null,
  skillsDir = null,
  projectId = null,
  env = process.env,
  capabilities = null,
  lang = null,
} = {}) {
  const root = path.resolve(rootDir);
  const localProfileFile = path.join(root, '.agent', 'modes', 'profile.json');
  const runtimeEnv = { ...process.env, ...env };
  const preferences = loadPreferences({ rootDir: root, env: runtimeEnv });
  const language = resolveLanguage({
    explicit: lang,
    env: runtimeEnv,
    preference: preferences.preferences.language,
  });
  const autoProfileEnv = env.AGENT_MODES_AUTO_PROFILE;
  const autoProfile = autoProfileEnv !== undefined
    ? String(autoProfileEnv).trim() === '1'
    : preferences.preferences.autoProfile === true;
  if (autoProfile && !env.AGENT_MODES_PROFILE) {
    try {
      if (!fs.existsSync(localProfileFile)) initLocalProfile({ rootDir: root });
      ensureLocalProfilePolicy({ rootDir: root });
    } catch {
      // Read-only/некорректный проект: остаётся обычное поведение PROJECT_REQUIRED.
    }
  }
  const lib = withLocalProjectProfile(loadLibrary(libraryRoot), root);
  const report = validateLibrary(lib);
  if (!report.ok) throw new UserError(`Реестр ModeSmith невалиден: ${report.errors.join('; ')}`, 'INVALID_LIBRARY');
  const resolvedProject = projectId ?? detectProject(lib, root, env)?.id ?? null;
  return {
    lib,
    rootDir: root,
    capabilities: capabilities ?? detectCapabilities({ rootDir: root, env, lang: language }),
    language,
    tasksDir: path.resolve(tasksDir ?? env.AGENT_MODES_TASKS_DIR ?? defaultTasksDir(root)),
    skillsDir: path.resolve(skillsDir ?? env.AGENT_MODES_SKILLS_DIR ?? preferences.preferences.skillsDir ?? defaultSkillsDir(env)),
    preferences: preferences.preferences,
    // Проект привязывается к контексту сервера один раз; агент не может подменить его в аргументах.
    projectId: resolvedProject,
    env,
    runtimeEnv,
    vaultFile: path.resolve(env.MODESMITH_VAULT_FILE || runtimeEnv.MODESMITH_VAULT_FILE || defaultVaultFile(env)),
    vaultPassphrase: passphraseFromEnv(runtimeEnv),
    learning: resolveLearningConfig({ env: runtimeEnv, rootDir: root }),
  };
}

function requireProjectId(ctx, requested, proposal) {
  const fromProposal = proposal && typeof proposal.project === 'string' ? proposal.project.trim() : '';
  const explicit = typeof requested === 'string' && requested.trim() ? requested.trim() : '';
  const supplied = [explicit, fromProposal].filter(Boolean);
  if (!ctx.projectId) {
    throw new UserError(
      'MCP-сервер не привязан к проекту. Запустите его с --project <id>, AGENT_MODES_PROJECT или маркером .agent/modes/project.json в корне.',
      'PROJECT_REQUIRED',
    );
  }
  const mismatch = supplied.find((value) => value !== ctx.projectId);
  if (mismatch) {
    throw new UserError(
      `Проект "${mismatch}" не совпадает с проектом, к которому привязана сессия (${ctx.projectId}). Подмена проекта запрещена.`,
      'PROJECT_MISMATCH',
    );
  }
  return ctx.projectId;
}

function assertRouteForTask(ctx, taskId, routeId) {
  const task = requireActiveRoute({ tasksDir: ctx.tasksDir, routeId });
  if (task.id !== taskId) {
    throw new UserError(`routeId относится к задаче ${task.id}, а не ${taskId}`, 'ROUTE_TASK_MISMATCH');
  }
  return requireTaskInContext(ctx, task);
}

function requireTaskInContext(ctx, task) {
  if (ctx.projectId && task.project !== ctx.projectId) {
    throw new UserError(
      `Задача "${task.id}" относится к проекту "${task.project}", а MCP-контекст привязан к "${ctx.projectId}".`,
      'PROJECT_MISMATCH',
    );
  }
  return task;
}

function requireBuildPhase(ctx) {
  const resolved = resolvePhase(ctx.rootDir, ctx.capabilities);
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  if (phaseAllowsBuild(resolved, policy)) return;
  const cli = path.join(ctx.lib?.root ?? ROOT, 'src', 'cli.mjs');
  const fallbackCommand = formatShellCommand(['node', cli, 'phase', 'set', 'build', '--root', ctx.rootDir]);
  if (resolved.external) {
    if (resolved.phase !== 'plan' && policy?.phase?.unknownExternal !== 'allow') {
      throw new UserError(
        `Внешняя фаза (${resolved.owner}) не наблюдаема, а политика phase.unknownExternal=block. Переключите ${resolved.owner} в Build (в BB — переключатель Plan/Build в композере) или задайте AGENT_MODES_PHASE=build/разрешите делегирование: phase.unknownExternal="allow" в .agent/modes/policy.json. В Plan используйте plan_task. Не повторяйте вызов в цикле — остановитесь и попросите оператора переключить фазу.`,
        'BUILD_PHASE_REQUIRED',
        null,
        {
          blocked: true,
          retryable: false,
          phase: resolved.phase ?? 'unknown',
          owner: resolved.owner,
          operatorAction: resolved.owner === 'env'
            ? 'Измените AGENT_MODES_PHASE=build в окружении MCP-сервера или перезапустите меня после смены режима.'
            : `Переключите ${resolved.owner} в Build (в BB — Plan/Build в композере; в OpenCode — режим Build).`,
        },
      );
    }
    throw new UserError(
      `Сейчас внешняя фаза "${resolved.phase}" (владелец ${resolved.owner}): route_task и изменяющие инструменты доступны только в Build. Переключите ${resolved.owner} в Build (в BB — переключатель Plan/Build в композере; в OpenCode — режим Build), затем повторите route_task. В Plan используйте plan_task; локальный phase set не используется. Не повторяйте вызов в цикле — остановитесь и попросите оператора переключить фазу.`,
      'BUILD_PHASE_REQUIRED',
      null,
      {
        blocked: true,
        retryable: false,
        phase: resolved.phase ?? 'unknown',
        owner: resolved.owner,
        operatorAction: resolved.owner === 'env'
          ? 'Измените AGENT_MODES_PHASE=build в окружении MCP-сервера.'
          : `Переключите ${resolved.owner} в Build (в BB — Plan/Build в композере; в OpenCode — режим Build).`,
      },
    );
  }
  throw new UserError(
    `Сейчас фаза "${resolved.phase}". Изменяющие инструменты доступны только в Build; пользователь переключает фазу командой "modesmith phase set build" в своём терминале. Не повторяйте вызов в цикле — выполните одну команду ниже или попросите оператора.`,
    'BUILD_PHASE_REQUIRED',
    null,
    {
      blocked: true,
      retryable: false,
      phase: resolved.phase,
      owner: resolved.owner,
      operatorCommand: fallbackCommand,
      operatorAction: 'Выполните команду оператора или попросите его переключить фазу.',
    },
  );
}

function ensureInside(realRoot, target, label) {
  if (target !== realRoot && !target.startsWith(`${realRoot}${path.sep}`)) {
    throw new UserError(`${label} выходит за пределы корня проекта`, 'PATH_OUTSIDE_ROOT');
  }
}

function resolveProjectPath(ctx, relPath, { mustExist = true } = {}) {
  if (typeof relPath !== 'string' || !relPath.trim()) throw new UserError('Нужен непустой path', 'BAD_ARGS');
  if (relPath.includes('\0') || path.isAbsolute(relPath)) {
    throw new UserError('Путь должен быть относительным внутри корня проекта', 'PATH_OUTSIDE_ROOT');
  }
  const realRoot = fs.realpathSync(ctx.rootDir);
  const candidate = path.resolve(realRoot, relPath);
  ensureInside(realRoot, candidate, 'Путь');
  if (mustExist && !fs.existsSync(candidate)) throw new UserError(`Путь не найден: ${relPath}`, 'NOT_FOUND');
  let realTarget = candidate;
  if (fs.existsSync(candidate)) {
    realTarget = fs.realpathSync(candidate);
    ensureInside(realRoot, realTarget, 'Реальный путь');
  } else {
    let ancestor = path.dirname(candidate);
    while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
    ensureInside(realRoot, fs.realpathSync(ancestor), 'Каталог назначения');
  }
  const rel = path.relative(realRoot, realTarget).split(path.sep).join('/') || '.';
  return { realRoot, realTarget, rel };
}

function lexicalProjectRel(ctx, relPath) {
  if (typeof relPath !== 'string' || !relPath.trim()) throw new UserError('Нужен непустой path', 'BAD_ARGS');
  if (relPath.includes('\0') || path.isAbsolute(relPath)) {
    throw new UserError('Путь должен быть относительным внутри корня проекта', 'PATH_OUTSIDE_ROOT');
  }
  const realRoot = fs.realpathSync(ctx.rootDir);
  const candidate = path.resolve(realRoot, relPath);
  ensureInside(realRoot, candidate, 'Путь');
  return { realRoot, rel: path.relative(realRoot, candidate).split(path.sep).join('/') || '.' };
}

function openProjectFileForRead(ctx, relPath) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const lexical = lexicalProjectRel(ctx, relPath);
  const lexicalAccess = evaluatePath(policy, 'read', lexical.rel === '.' ? '' : lexical.rel);
  if (!lexicalAccess.allowed) {
    throw new UserError(`Чтение "${lexical.rel}" запрещено политикой (${lexicalAccess.reason})`, 'POLICY_DENIED');
  }
  const { realRoot, realTarget, rel } = resolveProjectPath(ctx, relPath, { mustExist: true });
  const access = evaluatePath(policy, 'read', rel === '.' ? '' : rel);
  if (!access.allowed) throw new UserError(`Чтение "${rel}" запрещено политикой (${access.reason})`, 'POLICY_DENIED');
  const openFlag = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd = null;
  try {
    fd = fs.openSync(realTarget, openFlag);
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) throw new UserError(`"${rel}" не является файлом`, 'BAD_ARGS');
    let realOpened;
    try {
      realOpened = fs.realpathSync(realTarget);
    } catch {
      throw new UserError('Не удалось подтвердить путь файла после открытия', 'PATH_OUTSIDE_ROOT');
    }
    ensureInside(realRoot, realOpened, 'Реальный путь');
    if (realOpened !== realTarget) {
      throw new UserError('Файл был подменён во время открытия', 'PATH_OUTSIDE_ROOT');
    }
    const diskStat = fs.statSync(realOpened);
    if (`${diskStat.dev}:${diskStat.ino}` !== `${fstat.dev}:${fstat.ino}`) {
      throw new UserError('Файл был подменён во время открытия', 'PATH_OUTSIDE_ROOT');
    }
    return { fd, rel, size: fstat.size };
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    if (error instanceof UserError) throw error;
    if (error?.code === 'ELOOP') {
      throw new UserError('Чтение через символическую ссылку запрещено', 'PATH_OUTSIDE_ROOT');
    }
    throw error;
  }
}

function closeFd(fd) {
  if (fd === null) return;
  try {
    fs.closeSync(fd);
  } catch {
    // ignore
  }
}

function readProjectBuffer(ctx, relPath, { maxBytes = 200000 } = {}) {
  const rawMaxBytes = maxBytes === undefined ? 200000 : Number(maxBytes);
  if (!Number.isInteger(rawMaxBytes) || rawMaxBytes < 1 || rawMaxBytes > 1024 * 1024) {
    throw new UserError('read_file: maxBytes должен быть целым числом 1..1048576', 'BAD_ARGS');
  }
  const limit = rawMaxBytes;
  const handle = openProjectFileForRead(ctx, relPath);
  let fd = handle.fd;
  try {
    const readSize = Math.min(handle.size, limit);
    let buffer = Buffer.alloc(readSize);
    let offset = 0;
    while (offset < readSize) {
      const read = fs.readSync(fd, buffer, offset, readSize - offset, offset);
      if (read <= 0) break;
      offset += read;
    }
    if (offset < readSize) buffer = buffer.subarray(0, offset);
    return {
      path: handle.rel,
      binary: buffer.includes(0),
      size: handle.size,
      bytesReturned: buffer.length,
      truncated: handle.size > limit,
      content: buffer.toString('utf8'),
    };
  } finally {
    closeFd(fd);
    fd = null;
  }
}

const PROJECT_INDEX_MAX_FILES = 3000;
const PROJECT_INDEX_MAX_FILE_BYTES = 400 * 1024;
const PROJECT_INDEX_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const PROJECT_INDEX_MAX_OUTLINE = 60;
const PROJECT_INDEX_CACHE = new WeakMap();

function localizedHint(ctx, ru, en) {
  return ctx?.language === 'en' ? en : ru;
}

function outlineForLines(lines) {
  const outline = [];
  const rules = [
    ['heading', /^(#{1,6})\s+(.+?)\s*$/],
    ['function', /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/],
    ['class', /^\s*(?:export\s+)?class\s+([A-Za-z0-9_$]+)/],
    ['def', /^\s*def\s+([A-Za-z0-9_]+)/],
    ['fn', /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)/],
    ['type', /^\s*(?:export\s+)?(?:type|interface|enum)\s+([A-Za-z0-9_$]+)/],
    ['const', /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/],
  ];
  let truncated = false;
  let stop = false;
  for (let i = 0; i < lines.length && !stop; i += 1) {
    const line = lines[i];
    if (!line || line.length > 240) continue;
    for (const [kind, regex] of rules) {
      const match = regex.exec(line);
      if (!match) continue;
      if (outline.length >= PROJECT_INDEX_MAX_OUTLINE) { truncated = true; stop = true; break; }
      if (kind === 'heading') outline.push({ line: i + 1, kind, level: match[1].length, name: match[2].trim().slice(0, 160) });
      else outline.push({ line: i + 1, kind, name: match[1].slice(0, 160) });
      break;
    }
  }
  return { outline, truncated };
}

function collectProjectIndexEntries(ctx) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const realRoot = fs.realpathSync(ctx.rootDir);
  const skippedDirs = new Set(['.git', '.hg', '.svn', 'node_modules', '.idea', '.gradle', '.kotlin', 'build', 'dist', 'out', 'coverage', '.agent', '.modesmith', '.cache', '.next', 'target', 'vendor']);
  const files = [];
  let totalBytes = 0;
  let truncated = false;
  const walk = (dir, relBase) => {
    if (files.length >= PROJECT_INDEX_MAX_FILES) { truncated = true; return; }
    let names;
    try { names = fs.readdirSync(dir).sort(); } catch { return; }
    for (const name of names) {
      if (files.length >= PROJECT_INDEX_MAX_FILES) { truncated = true; return; }
      if (name.startsWith('.')) continue;
      const full = path.join(dir, name);
      const rel = relBase === '.' ? name : relBase + '/' + name;
      if (!evaluatePath(policy, 'read', rel).allowed) continue;
      let lstat;
      try { lstat = fs.lstatSync(full); } catch { continue; }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) { if (!skippedDirs.has(name)) walk(full, rel); continue; }
      if (!lstat.isFile() || lstat.size === 0 || lstat.size > PROJECT_INDEX_MAX_FILE_BYTES) continue;
      if (totalBytes + lstat.size > PROJECT_INDEX_MAX_TOTAL_BYTES) { truncated = true; continue; }
      files.push({ rel, size: lstat.size, mtimeMs: lstat.mtimeMs, ctimeMs: lstat.ctimeMs });
      totalBytes += lstat.size;
    }
  };
  walk(realRoot, '.');
  return { files, truncated };
}

function readIndexedFileText(ctx, rel) {
  const handle = openProjectFileForRead(ctx, rel);
  try {
    const limit = Math.min(handle.size, PROJECT_INDEX_MAX_FILE_BYTES);
    const buffer = Buffer.alloc(limit);
    let offset = 0;
    while (offset < limit) {
      const read = fs.readSync(handle.fd, buffer, offset, limit - offset, offset);
      if (read <= 0) break;
      offset += read;
    }
    const data = offset < limit ? buffer.subarray(0, offset) : buffer;
    if (data.includes(0)) return null;
    return data.toString('utf8');
  } finally {
    closeFd(handle.fd);
  }
}

function syncProjectIndex(ctx) {
  const collected = collectProjectIndexEntries(ctx);
  let cache = PROJECT_INDEX_CACHE.get(ctx);
  if (!cache) { cache = new Map(); PROJECT_INDEX_CACHE.set(ctx, cache); }
  const seen = new Set();
  for (const item of collected.files) {
    seen.add(item.rel);
    const prior = cache.get(item.rel);
    if (prior && prior.size === item.size && prior.mtimeMs === item.mtimeMs && prior.ctimeMs === item.ctimeMs) continue;
    let text;
    try { text = readIndexedFileText(ctx, item.rel); } catch { cache.delete(item.rel); continue; }
    if (text === null) { cache.delete(item.rel); continue; }
    const lines = text.split(/\r?\n/);
    const outlineInfo = outlineForLines(lines);
    cache.set(item.rel, { rel: item.rel, size: item.size, mtimeMs: item.mtimeMs, ctimeMs: item.ctimeMs, lines, outline: outlineInfo.outline, outlineTruncated: outlineInfo.truncated });
  }
  for (const rel of [...cache.keys()]) if (!seen.has(rel)) cache.delete(rel);
  return { cache, truncated: collected.truncated };
}

function resolveIndexScope(ctx, args = {}) {
  const startPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const lexical = lexicalProjectRel(ctx, startPath);
  if (lexical.rel !== '.') {
    const access = evaluatePath(policy, 'read', lexical.rel);
    if (!access.allowed) throw new UserError(`Чтение "${lexical.rel}" запрещено политикой (${access.reason})`, 'POLICY_DENIED');
  }
  const { realTarget: startDir, rel: startRel } = resolveProjectPath(ctx, startPath, { mustExist: true });
  if (!fs.statSync(startDir).isDirectory()) throw new UserError('Индекс проекта поддерживает только каталог', 'BAD_ARGS');
  return startRel;
}

function inIndexScope(rel, startRel) {
  return startRel === '.' || rel === startRel || rel.startsWith(startRel + '/');
}

function projectMap(ctx, args = {}) {
  const startRel = resolveIndexScope(ctx, args);
  const maxFiles = args.maxFiles === undefined ? 40 : Number(args.maxFiles);
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 200) throw new UserError('project_map: maxFiles должен быть целым числом 1..200', 'BAD_ARGS');
  const includeSymbols = args.includeSymbols !== false;
  const { cache, truncated } = syncProjectIndex(ctx);
  const scoped = [...cache.values()].filter((entry) => inIndexScope(entry.rel, startRel)).sort((a, b) => a.rel.localeCompare(b.rel));
  const files = scoped.slice(0, maxFiles).map((entry) => ({ path: entry.rel, bytes: entry.size, lines: entry.lines.length, ...(includeSymbols ? { outline: entry.outline, ...(entry.outlineTruncated ? { outlineTruncated: true } : {}) } : {}) }));
  const result = { path: startRel, totalFiles: scoped.length, files, truncated: truncated || scoped.length > maxFiles };
  if (result.truncated) {
    result.hint = { code: 'PROJECT_MAP_TRUNCATED', tool: 'search_snippets', message: localizedHint(ctx, 'Карта обрезана: сузь path/maxFiles или используй search_snippets для точечного поиска.', 'Project map truncated: narrow path/maxFiles or use search_snippets for targeted search.') };
  }
  return result;
}

function searchSnippets(ctx, args = {}) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query || query.length > 200) throw new UserError('search_snippets требует query длиной 1..200 символов', 'BAD_ARGS');
  const maxResultsRaw = args.maxResults === undefined ? 20 : Number(args.maxResults);
  if (!Number.isInteger(maxResultsRaw) || maxResultsRaw < 1 || maxResultsRaw > 100) throw new UserError('search_snippets: maxResults должен быть целым числом 1..100', 'BAD_ARGS');
  const contextLinesRaw = args.contextLines === undefined ? 1 : Number(args.contextLines);
  if (!Number.isInteger(contextLinesRaw) || contextLinesRaw < 0 || contextLinesRaw > 3) throw new UserError('search_snippets: contextLines должен быть целым числом 0..3', 'BAD_ARGS');
  let globRegex = null;
  let globMatchPath = false;
  if (args.glob !== undefined && args.glob !== null) {
    const glob = typeof args.glob === 'string' ? args.glob.trim() : '';
    if (!glob || glob.length > 200 || glob.includes('..')) throw new UserError('search_snippets: glob должен быть непустой строкой до 200 символов без ".."', 'BAD_ARGS');
    globRegex = globToRegExp(glob);
    globMatchPath = glob.includes('/');
  }
  const startRel = resolveIndexScope(ctx, args);
  const caseSensitive = args.caseSensitive === true;
  const needle = caseSensitive ? query : query.toLowerCase();
  const { cache, truncated: indexTruncated } = syncProjectIndex(ctx);
  const matches = [];
  let truncated = false;
  const entries = [...cache.values()]
    .filter((entry) => inIndexScope(entry.rel, startRel))
    .filter((entry) => !globRegex || globRegex.test(globMatchPath ? entry.rel : entry.rel.split('/').pop()))
    .sort((a, b) => a.rel.localeCompare(b.rel));
  for (const entry of entries) {
    if (matches.length >= maxResultsRaw) { truncated = true; break; }
    const lines = entry.lines;
    for (let i = 0; i < lines.length; i += 1) {
      if (matches.length >= maxResultsRaw) { truncated = true; break; }
      const raw = lines[i] ?? '';
      const haystack = caseSensitive ? raw : raw.toLowerCase();
      if (!haystack.includes(needle)) continue;
      const lineNo = i + 1;
      let heading = null;
      let symbol = null;
      for (const item of entry.outline) {
        if (item.line > lineNo) break;
        if (item.kind === 'heading') heading = { line: item.line, level: item.level, name: item.name };
        else symbol = { line: item.line, kind: item.kind, name: item.name };
      }
      if (entry.outlineTruncated) {
        const lastOutlineLine = entry.outline.length > 0 ? entry.outline[entry.outline.length - 1].line : 0;
        if (lineNo > lastOutlineLine) { heading = null; symbol = null; }
      }
      const before = [];
      const after = [];
      for (let j = Math.max(0, i - contextLinesRaw); j < i; j += 1) before.push(String(lines[j] ?? '').trim().slice(0, 300));
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + contextLinesRaw); j += 1) after.push(String(lines[j] ?? '').trim().slice(0, 300));
      matches.push({
        path: entry.rel,
        line: lineNo,
        startLine: Math.max(1, lineNo - contextLinesRaw),
        endLine: Math.min(lines.length, lineNo + contextLinesRaw),
        text: raw.trim().slice(0, 300),
        ...(before.length > 0 ? { before } : {}),
        ...(after.length > 0 ? { after } : {}),
        ...(heading ? { heading } : {}),
        ...(symbol ? { symbol } : {}),
      });
    }
  }
  return { query, path: startRel, matches, truncated: Boolean(truncated || indexTruncated) };
}

function readProjectFile(ctx, args = {}) {
  const data = readProjectBuffer(ctx, args.path, { maxBytes: args.maxBytes });
  if (data.binary) return { path: data.path, binary: true, size: data.size };
  const result = {
    path: data.path,
    binary: false,
    size: data.size,
    bytesReturned: data.bytesReturned,
    truncated: data.truncated,
    content: data.content,
  };
  if (data.bytesReturned >= 8192 || data.truncated) {
    result.hint = {
      code: 'USE_READ_RANGE',
      tool: 'read_range',
      message: localizedHint(
        ctx,
        'Файл большой (' + Math.ceil(data.bytesReturned / 1024) + ' КБ). Для следующих чтений используй read_range (startLine/endLine/maxBytes), чтобы читать только нужный диапазон.',
        'File is large (' + Math.ceil(data.bytesReturned / 1024) + ' KB). For further reads use read_range (startLine/endLine/maxBytes) to fetch only the needed range.',
      ),
    };
  }
  return result;
}

function readProjectRange(ctx, args = {}) {
  const maxBytes = args.maxBytes === undefined ? 100000 : Number(args.maxBytes);
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024) {
    throw new UserError('read_range: maxBytes должен быть целым числом 1..1048576', 'BAD_ARGS');
  }
  const startLine = args.startLine === undefined ? 1 : Number(args.startLine);
  if (!Number.isInteger(startLine) || startLine < 1) {
    throw new UserError('read_range: startLine должен быть целым числом >= 1', 'BAD_ARGS');
  }
  const maxLines = args.maxLines === undefined ? 200 : Number(args.maxLines);
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 1000) {
    throw new UserError('read_range: maxLines должен быть целым числом 1..1000', 'BAD_ARGS');
  }
  const endLine = args.endLine === undefined ? startLine + maxLines - 1 : Number(args.endLine);
  if (!Number.isInteger(endLine) || endLine < startLine) {
    throw new UserError('read_range: endLine должен быть целым числом >= startLine', 'BAD_ARGS');
  }
  if (endLine - startLine + 1 > 1000) {
    throw new UserError('read_range: диапазон не должен превышать 1000 строк', 'BAD_ARGS');
  }
  const handle = openProjectFileForRead(ctx, args.path);
  let fd = handle.fd;
  try {
    const decoder = new StringDecoder('utf8');
    const chunkSize = 64 * 1024;
    const buffer = Buffer.allocUnsafe(chunkSize);
    let lineBuffer = '';
    let totalLines = 0;
    let selected = [];
    let selectedBytes = 0;
    let bytesTruncated = false;
    let binary = false;
    let position = 0;
    const acceptLine = (line) => {
      totalLines += 1;
      if (binary || totalLines < startLine || totalLines > endLine || bytesTruncated) return;
      const addition = (selected.length > 0 ? 1 : 0) + Buffer.byteLength(line, 'utf8');
      if (selectedBytes + addition > maxBytes) {
        bytesTruncated = true;
        return;
      }
      selected.push(line);
      selectedBytes += addition;
    };
    const feedText = (text) => {
      let start = 0;
      for (let i = 0; i < text.length; i += 1) {
        if (text[i] !== '\n') continue;
        let line = lineBuffer + text.slice(start, i);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        acceptLine(line);
        lineBuffer = '';
        start = i + 1;
      }
      lineBuffer += text.slice(start);
    };
    while (position < handle.size && !binary) {
      const toRead = Math.min(chunkSize, handle.size - position);
      const read = fs.readSync(fd, buffer, 0, toRead, position);
      if (read <= 0) break;
      position += read;
      const chunk = buffer.subarray(0, read);
      if (chunk.includes(0)) {
        binary = true;
        break;
      }
      feedText(decoder.write(chunk));
    }
    if (binary) return { path: handle.rel, binary: true, size: handle.size };
    feedText(decoder.end());
    // Завершающий перевод строки не создаёт фантомную пустую строку:
    // final-сегмент учитывается только если в нём есть данные (пустой файл = 0 строк).
    if (lineBuffer.length > 0) acceptLine(lineBuffer);
    const numbers = args.numbers === true;
    const content = numbers
      ? selected.map((line, index) => `${startLine + index}: ${line}`).join('\n')
      : selected.join('\n');
    const lastReturned = selected.length > 0 ? startLine + selected.length - 1 : null;
    const moreLinesAfter = lastReturned !== null && lastReturned < totalLines;
    return {
      path: handle.rel,
      binary: false,
      size: handle.size,
      startLine,
      endLine: lastReturned ?? 0,
      requestedEndLine: endLine,
      totalLines,
      linesReturned: selected.length,
      truncated: Boolean(bytesTruncated || moreLinesAfter),
      bytesTruncated,
      ...(numbers ? { numbered: true } : {}),
      bytesReturned: Buffer.byteLength(content, 'utf8'),
      content,
    };
  } finally {
    closeFd(fd);
    fd = null;
  }
}

function listProjectDir(ctx, args = {}) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const relInput = args.path ?? '.';
  const lexical = lexicalProjectRel(ctx, relInput);
  if (lexical.rel !== '.') {
    const lexicalAccess = evaluatePath(policy, 'read', lexical.rel);
    if (!lexicalAccess.allowed) throw new UserError(`Чтение "${lexical.rel}" запрещено политикой (${lexicalAccess.reason})`, 'POLICY_DENIED');
  }
  const { realTarget, rel } = resolveProjectPath(ctx, relInput, { mustExist: true });
  if (rel !== '.') {
    const dirAccess = evaluatePath(policy, 'read', rel);
    if (!dirAccess.allowed) throw new UserError(`Чтение "${rel}" запрещено политикой (${dirAccess.reason})`, 'POLICY_DENIED');
  }
  const stat = fs.statSync(realTarget);
  if (!stat.isDirectory()) throw new UserError(`"${rel}" не является каталогом`, 'BAD_ARGS');
  const entries = [];
  let truncated = false;
  for (const name of fs.readdirSync(realTarget).sort()) {
    if (entries.length >= 500) {
      truncated = true;
      break;
    }
    const childRel = rel === '.' ? name : `${rel}/${name}`;
    if (!evaluatePath(policy, 'read', childRel).allowed) continue;
    let lstat;
    try {
      lstat = fs.lstatSync(path.join(realTarget, name));
    } catch {
      continue;
    }
    entries.push({
      name,
      type: lstat.isDirectory() ? 'dir' : lstat.isSymbolicLink() ? 'symlink' : 'file',
      size: lstat.isFile() ? lstat.size : null,
    });
  }
  return { path: rel, entries, truncated };
}

function searchProjectText(ctx, args, { matchLine, fileFilter = null, contextLines = 0, extra = {}, toolName = 'search_files' } = {}) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const lexical = lexicalProjectRel(ctx, args.path ?? '.');
  if (lexical.rel !== '.') {
    const lexicalAccess = evaluatePath(policy, 'read', lexical.rel);
    if (!lexicalAccess.allowed) throw new UserError(`Чтение "${lexical.rel}" запрещено политикой (${lexicalAccess.reason})`, 'POLICY_DENIED');
  }
  const { realTarget: startDir, rel: startRel } = resolveProjectPath(ctx, args.path ?? '.', { mustExist: true });
  if (!fs.statSync(startDir).isDirectory()) throw new UserError(`${toolName} ищет только внутри каталога`, 'BAD_ARGS');
  const maxResults = Math.min(Math.max(Number(args.maxResults) || 50, 1), 200);
  const results = [];
  let visitedFiles = 0;
  const skippedDirs = new Set(['.git', 'node_modules', '.idea', '.gradle', '.kotlin', 'build', 'dist', 'out', 'coverage']);

  const walk = (dir, relBase) => {
    if (results.length >= maxResults || visitedFiles >= 3000) return;
    let names;
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (results.length >= maxResults || visitedFiles >= 3000) return;
      const full = path.join(dir, name);
      const rel = relBase === '.' ? name : `${relBase}/${name}`;
      if (!evaluatePath(policy, 'read', rel).allowed) continue;
      let lstat;
      try {
        lstat = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        if (skippedDirs.has(name)) continue;
        walk(full, rel);
        continue;
      }
      if (!lstat.isFile() || lstat.size > 200 * 1024) continue;
      if (fileFilter && !fileFilter(rel)) continue;
      visitedFiles += 1;
      let buffer;
      let fd = null;
      try {
        fd = fs.openSync(full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
        const fstat = fs.fstatSync(fd);
        if (!fstat.isFile() || fstat.size > 200 * 1024) continue;
        const readSize = fstat.size;
        buffer = Buffer.alloc(readSize);
        let offset = 0;
        while (offset < readSize) {
          const read = fs.readSync(fd, buffer, offset, readSize - offset, offset);
          if (read <= 0) break;
          offset += read;
        }
        if (offset < readSize) buffer = buffer.subarray(0, offset);
      } catch {
        continue;
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
        }
      }
      if (buffer.includes(0)) continue;
      const lines = buffer.toString('utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (!matchLine(lines[i])) continue;
        const item = { path: rel, line: i + 1, text: lines[i].trim().slice(0, 300) };
        if (contextLines > 0) {
          const before = [];
          const after = [];
          for (let j = Math.max(0, i - contextLines); j < i; j += 1) before.push(lines[j].trim().slice(0, 300));
          for (let j = i + 1; j <= Math.min(lines.length - 1, i + contextLines); j += 1) after.push(lines[j].trim().slice(0, 300));
          if (before.length > 0) item.before = before;
          if (after.length > 0) item.after = after;
        }
        results.push(item);
        if (results.length >= maxResults) return;
      }
    }
  };
  walk(startDir, startRel);
  return { ...extra, matches: results, truncated: results.length >= maxResults || visitedFiles >= 3000 };
}

function searchProjectFiles(ctx, args = {}) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length < 2) throw new UserError('search_files требует query длиной от 2 символов', 'BAD_ARGS');
  const needle = query.toLowerCase();
  const result = searchProjectText(ctx, args, {
    matchLine: (line) => line.toLowerCase().includes(needle),
    extra: { query },
    toolName: 'search_files',
  });
  const matchCount = Array.isArray(result.matches) ? result.matches.length : 0;
  if (result.truncated || matchCount >= 20) {
    result.hint = {
      code: 'USE_SEARCH_REGEX',
      tool: 'search_regex',
      message: localizedHint(
        ctx,
        'Найдено много совпадений. Для сужения выдачи используй search_regex с glob, caseSensitive и contextLines.',
        'Many matches found. Use search_regex with glob, caseSensitive and contextLines to narrow results.',
      ),
    };
  }
  return result;
}

function globToRegExp(pattern) {
  const escaped = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function collectRegexFiles(ctx, args = {}, fileFilter = null) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const lexical = lexicalProjectRel(ctx, args.path ?? '.');
  if (lexical.rel !== '.') {
    const lexicalAccess = evaluatePath(policy, 'read', lexical.rel);
    if (!lexicalAccess.allowed) throw new UserError(`Чтение "${lexical.rel}" запрещено политикой (${lexicalAccess.reason})`, 'POLICY_DENIED');
  }
  const { realTarget: startDir, rel: startRel } = resolveProjectPath(ctx, args.path ?? '.', { mustExist: true });
  if (!fs.statSync(startDir).isDirectory()) throw new UserError('search_regex ищет только внутри каталога', 'BAD_ARGS');
  const skippedDirs = new Set(['.git', 'node_modules', '.idea', '.gradle', '.kotlin', 'build', 'dist', 'out', 'coverage']);
  const files = [];
  let visitedFiles = 0;
  let truncated = false;
  const walk = (dir, relBase) => {
    if (visitedFiles >= 3000) {
      truncated = true;
      return;
    }
    let names;
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (visitedFiles >= 3000) {
        truncated = true;
        return;
      }
      const full = path.join(dir, name);
      const rel = relBase === '.' ? name : `${relBase}/${name}`;
      if (!evaluatePath(policy, 'read', rel).allowed) continue;
      let lstat;
      try {
        lstat = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        if (skippedDirs.has(name)) continue;
        walk(full, rel);
        continue;
      }
      if (!lstat.isFile() || lstat.size > 200 * 1024) continue;
      if (fileFilter && !fileFilter(rel)) continue;
      visitedFiles += 1;
      files.push({ full, rel });
    }
  };
  walk(startDir, startRel);
  return { startRel, files, truncated: truncated || visitedFiles >= 3000 };
}

async function searchProjectRegex(ctx, args = {}) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length < 1 || query.length > 300) {
    throw new UserError('search_regex требует query длиной от 1 до 300 символов', 'BAD_ARGS');
  }
  const flags = args.caseSensitive === true ? '' : 'i';
  try {
    new RegExp(query, flags);
  } catch (error) {
    throw new UserError(`search_regex: некорректное регулярное выражение: ${error.message}`, 'BAD_ARGS');
  }
  const contextLinesRaw = args.contextLines === undefined ? 0 : Number(args.contextLines);
  if (!Number.isInteger(contextLinesRaw) || contextLinesRaw < 0 || contextLinesRaw > 5) {
    throw new UserError('search_regex: contextLines должен быть целым числом 0..5', 'BAD_ARGS');
  }
  let globRegex = null;
  if (args.glob !== undefined && args.glob !== null) {
    const glob = typeof args.glob === 'string' ? args.glob.trim() : '';
    if (!glob || glob.length > 200 || glob.includes('..')) {
      throw new UserError('search_regex: glob должен быть непустой строкой до 200 символов без ".."', 'BAD_ARGS');
    }
    globRegex = { glob, regex: globToRegExp(glob), matchPath: glob.includes('/') };
  }
  const fileFilter = globRegex
    ? (rel) => globRegex.regex.test(globRegex.matchPath ? rel : rel.split('/').pop())
    : null;
  const maxResultsRaw = args.maxResults === undefined ? 50 : Number(args.maxResults);
  if (!Number.isInteger(maxResultsRaw) || maxResultsRaw < 1 || maxResultsRaw > 200) {
    throw new UserError('search_regex: maxResults должен быть целым числом 1..200', 'BAD_ARGS');
  }
  const maxResults = maxResultsRaw;
  const collected = collectRegexFiles(ctx, args, fileFilter);
  const extra = {
    query,
    regex: true,
    caseSensitive: args.caseSensitive === true,
    contextLines: contextLinesRaw,
    ...(globRegex ? { glob: globRegex.glob } : {}),
  };
  if (collected.files.length === 0) {
    return { ...extra, matches: [], truncated: collected.truncated };
  }
  const worker = new Worker(new URL('./search-regex-worker.mjs', import.meta.url), {
    workerData: { files: collected.files, source: query, flags, maxResults, contextLines: contextLinesRaw },
  });
  const configuredTimeout = Number(ctx.runtimeEnv?.MODESMITH_SEARCH_REGEX_TIMEOUT_MS ?? process.env.MODESMITH_SEARCH_REGEX_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 3000;
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        worker.terminate().catch(() => {});
        reject(new UserError(`search_regex превысил лимит времени (${timeoutMs} мс): упростите выражение или сузьте path/glob.`, 'SEARCH_TIMEOUT'));
      }, timeoutMs);
      worker.once('message', (message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(message);
      });
      worker.once('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new UserError(`search_regex: ошибка выполнения: ${error.message}`, 'SEARCH_FAILED'));
      });
      worker.once('exit', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new UserError(`search_regex: worker завершился с кодом ${code}`, 'SEARCH_FAILED'));
      });
    });
  } finally {
    worker.terminate().catch(() => {});
  }
  return {
    ...extra,
    matches: Array.isArray(result?.matches) ? result.matches : [],
    truncated: Boolean(result?.truncated || collected.truncated),
  };
}

const PRIVILEGED_APPROVAL_ACTIONS = new Set([
  'write', 'delete', 'transition', 'deploy', 'publish', 'network', 'network-request',
  'secrets', 'push', 'tag', 'destructive', 'git', 'submit', 'schema-migration',
  'database', 'docker', 'production-data', 'production-write',
]);

function approveOrGateExec(ctx, task, project, commandId, {
  permission = 'local-exec',
  approvalActions = [permission],
  alwaysRequireApproval = false,
  commandLine = '',
} = {}) {
  const approvalPolicy = project.approvalPolicy ?? {};
  const requires = approvalPolicy.requiresApprovalFor ?? [];
  const reusableCommands = new Set(Array.isArray(approvalPolicy.reusableCommands)
    ? approvalPolicy.reusableCommands.filter((item) => typeof item === 'string' && item.trim())
    : []);
  const needsApproval = alwaysRequireApproval
    || approvalPolicy.ownerGate === true
    || approvalActions.some((item) => requires.includes(item))
    || (permission === 'local-exec' && ['test', 'build'].some((item) => requires.includes(item)));
  if (!needsApproval) return null;
  const commandAlias = commandId && !PRIVILEGED_APPROVAL_ACTIONS.has(commandId) ? [commandId] : [];
  const acceptedActions = permission === 'local-exec'
    ? [...new Set([...approvalActions, 'local-exec', 'exec', 'command', ...commandAlias])]
    : [...approvalActions];
  const normalizedLine = String(commandLine || '').trim();
  let grant = null;
  let scopeItem = null;
  let reusable = false;
  let staleReusableGrant = null;
  for (const item of trustedApprovals(ctx.tasksDir, task.id)) {
    if (!acceptedActions.includes(item.action) || item.consumedAt) continue;
    const used = new Set(Array.isArray(item.usedScopes) ? item.usedScopes : []);
    const matched = approvalScopeItems(item.scope).find((part) => !used.has(part)
      && (part === '*' || part === commandId || (normalizedLine && part === normalizedLine)));
    if (!matched) continue;
    const candidateReusable = permission === 'local-exec'
      && ((commandId === 'test' && isReusableTestGrant(item))
        || (commandId !== 'test' && reusableCommands.has(commandId)));
    if (candidateReusable) {
      if (item.routeId === task.routeId && item.stage === task.stage) {
        grant = item;
        scopeItem = matched;
        reusable = true;
        break;
      }
      staleReusableGrant = item;
      continue;
    }
    grant = item;
    scopeItem = matched;
    break;
  }
  if (!grant) {
    const action = acceptedActions[0];
    const testReuseNote = commandId === 'test'
      ? ' Разрешение test переиспользуется только в пределах своего routeId и этапа; после смены этапа запросите новое подтверждение.'
      : '';
    throw new UserError(
      `Запуск команды "${commandId}" требует подтверждения пользователя. Вызовите request_approval с action="${action}" (также принимаются: ${acceptedActions.join(', ')}) и scope="${commandId}"${normalizedLine && normalizedLine !== commandId ? ` или "${normalizedLine}"` : ''} или "*", затем попросите пользователя выполнить approve --task ${task.id} ... и повторите. Грант одноразовый; список команд можно перечислить в scope через запятую/пробел.${testReuseNote}`,
      'APPROVAL_REQUIRED',
      null,
      {
        action,
        acceptedActions,
        scope: commandId,
        command: normalizedLine || commandId,
        retryable: false,
        grantNote: `Односоставный scope расходуется одной командой; список commandId — по одному элементу на команду.${testReuseNote}`,
        ...(staleReusableGrant
          ? {
              reusableGrantScope: {
                grantId: staleReusableGrant.id,
                routeId: staleReusableGrant.routeId ?? null,
                stage: staleReusableGrant.stage ?? null,
              },
            }
          : {}),
      },
    );
  }
  return { grant, scopeItem, reusable };
}

function collectVaultSecretValues(ctx) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  return collectSecretValues({
    file: ctx.vaultFile,
    passphrase: ctx.vaultPassphrase,
    env: ctx.runtimeEnv,
    nameFilter: (name) => evaluateSecret(policy, name).allowed,
  });
}

async function execCommandViaGateway(ctx, args = {}, options = {}) {
  requireBuildPhase(ctx);
  const permission = options.permission ?? 'local-exec';
  const approvalActions = options.approvalActions ?? [options.approvalAction ?? permission];
  const alwaysRequireApproval = options.alwaysRequireApproval === true;
  const eventName = options.eventName ?? 'gateway_exec';
  const consumedByPrefix = options.consumedByPrefix ?? 'exec';
  const task = requireActiveRoute({ tasksDir: ctx.tasksDir, routeId: args.routeId, permission });
  const project = Object.hasOwn(ctx.lib.projects ?? {}, task.project) ? ctx.lib.projects[task.project] : undefined;
  if (!project) throw new UserError(`Неизвестный проект "${task.project}"`, 'CORRUPT_TASK');
  if (task.project !== ctx.projectId) {
    throw new UserError(
      `Задача относится к проекту "${task.project}", а корень привязан к "${ctx.projectId}". Запуск запрещён.`,
      'PROJECT_MISMATCH',
    );
  }
  const commandId = typeof args.commandId === 'string' ? args.commandId.trim() : '';
  const command = commandId && Object.hasOwn(project.commands ?? {}, commandId) ? project.commands[commandId] : undefined;
  if (!command) {
    throw new UserError(
      `Команда "${commandId}" не найдена в профиле проекта. Доступно: ${Object.keys(project.commands ?? {}).join(', ') || '(нет)'}`,
      'UNKNOWN_COMMAND',
    );
  }
  if (args.args !== undefined && (!Array.isArray(args.args) || args.args.some((item) => typeof item !== 'string'))) {
    throw new UserError('args должен быть массивом строк', 'BAD_ARGS');
  }
  const commandArgs = Array.isArray(args.args) ? args.args : [];
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const isolation = resolveExecutionIsolation({
    policy,
    env: ctx.runtimeEnv,
  });
  const platformWarning = containerPlatformWarning(isolation, process.platform);
  if (platformWarning) isolation.warnings = [...isolation.warnings, platformWarning];
  const commandLine = buildCommandLine(command, commandArgs, {
    isolation: isolation.isolation,
    platform: process.platform,
  });
  const commandAccess = evaluateCommand(policy, { commandId, command: commandLine });
  if (!commandAccess.allowed) {
    throw new UserError(`Команда "${commandId}" запрещена политикой (${commandAccess.reason}).`, 'POLICY_DENIED');
  }
  const approval = approveOrGateExec(ctx, task, project, commandId, {
    permission,
    approvalActions,
    alwaysRequireApproval,
    commandLine,
  });
  const grant = approval?.grant ?? null;
  const grantScopeItem = approval?.scopeItem ?? null;
  const grantReusable = approval?.reusable === true;
  assertTaskSkillsLoaded(task);

  const secretNames = Array.isArray(args.secrets) ? [...new Set(args.secrets)] : [];
  const secretEnv = {};
  for (const name of secretNames) {
    if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new UserError(`Некорректное имя секрета "${String(name)}"`, 'BAD_SECRET_NAME');
    }
    if (!evaluateSecret(policy, name).allowed) {
      throw new UserError(`Секрет "${name}" запрещён политикой проекта.`, 'POLICY_DENIED');
    }
  }
  if (secretNames.length > 0) {
    Object.assign(secretEnv, getSecrets({
      file: ctx.vaultFile,
      passphrase: ctx.vaultPassphrase,
      names: secretNames,
      env: ctx.runtimeEnv,
    }));
  }
  if (isolation.container) isolation.container.secretNames = Object.keys(secretEnv);

  // Перепроверяем активность route и расходуем approval непосредственно перед
  // запуском: ошибки валидации не должны сжигать грант, а отменённая задача
  // не должна выполнять команду по устаревшему routeId.
  withTaskLock(ctx.tasksDir, task.id, () => {
    const fresh = loadTask(ctx.tasksDir, task.id);
    if (fresh.status !== 'active' || fresh.routeId !== args.routeId) {
      throw new UserError(
        `Пока команда "${commandId}" подготавливалась, задача или routeId изменились; выполнение отменено. Повторите действие по актуальному routeId.`,
        'ROUTE_INVALID',
      );
    }
    if (!grant) return;
    const freshTrusted = trustedApprovals(ctx.tasksDir, task.id).find((item) => item?.id === grant.id);
    if (!freshTrusted || freshTrusted.consumedAt
      || (!grantReusable && grantScopeItem && (freshTrusted.usedScopes ?? []).includes(grantScopeItem))) {
      throw new UserError(
        `Разрешение "${grant.id}" уже использовано. Получите новое подтверждение пользователя.`,
        'APPROVAL_GRANT_USED',
      );
    }
    const taskGrant = (fresh.approvals ?? []).find((item) => item?.id === grant.id);
    if (!taskGrant || taskGrant.consumedAt) {
      throw new UserError(
        `Разрешение "${grant.id}" уже использовано. Получите новое подтверждение пользователя.`,
        'APPROVAL_GRANT_USED',
      );
    }
    if (grantReusable) {
      if (freshTrusted.routeId !== fresh.routeId
        || freshTrusted.stage !== fresh.stage) {
        throw new UserError(
          `Разрешение "${grant.id}" на ${commandId} действует только в пределах своего routeId и этапа; сменился этап или маршрут. Запросите новое подтверждение пользователя.`,
          'APPROVAL_REQUIRED',
          null,
          {
            action: commandId === 'test' ? 'test' : 'local-exec',
            acceptedActions: commandId === 'test' ? ['test', 'local-exec'] : ['local-exec'],
            scope: commandId,
            command: commandLine,
            retryable: false,
            reason: commandId === 'test' ? 'TEST_GRANT_STAGE_CHANGED' : 'REUSABLE_GRANT_STAGE_CHANGED',
            grantId: grant.id,
          },
        );
      }
      // Переиспользуемый грант не расходуется: он действует до смены routeId/этапа.
      return;
    }
    const consumedBy = `${consumedByPrefix}:${commandId}`;
    applyApprovalConsumption({
      task: fresh,
      tasksDir: ctx.tasksDir,
      grant: freshTrusted,
      scopeItem: grantScopeItem,
      consumedBy,
    });
    fresh.updatedAt = new Date().toISOString();
    saveTask(ctx.tasksDir, fresh);
  });

  const run = await runHostCommand({
    command: commandLine,
    rootDir: ctx.rootDir,
    secretEnv,
    timeoutMs: policy.exec.timeoutMs,
    maxOutputBytes: policy.exec.maxOutputBytes,
    sourceEnv: ctx.runtimeEnv,
    container: isolation.container,
  });
  const runWarnings = [...new Set([...(isolation.warnings ?? []), ...(run.warnings ?? [])])];
  const outputText = `${run.stdout ?? ''}${run.stderr ? `\n${run.stderr}` : ''}`;
  const outputSha256 = createHash('sha256').update(outputText, 'utf8').digest('hex');
  const savedId = withTaskLock(ctx.tasksDir, task.id, () => {
    const fresh = loadTask(ctx.tasksDir, task.id);
    if (fresh.status !== 'active' || fresh.routeId !== args.routeId) {
      throw new UserError(
        `Пока команда "${commandId}" выполнялась, задача или routeId изменились; результат не записан в историю. Повторите действие по актуальному routeId.`,
        'ROUTE_INVALID',
      );
    }
    fresh.history ??= [];
    fresh.history.push({
      at: new Date().toISOString(),
      event: eventName,
      routeId: args.routeId,
      commandId,
      ...(permission !== 'local-exec' ? { permission } : {}),
      ...(commandArgs.length > 0 ? { argsCount: commandArgs.length } : {}),
      exitCode: run.exitCode,
      timedOut: run.timedOut,
      sha256: outputSha256,
      outputPreview: outputText.slice(0, 4000),
      isolation: run.isolation,
      ...(run.containerRuntime ? { containerRuntime: run.containerRuntime } : {}),
      ...(runWarnings.length > 0 ? { warnings: runWarnings } : {}),
      ...(secretNames.length > 0 ? { secretNames } : {}),
      ...(grant ? { grantId: grant.id } : {}),
    });
    saveTask(ctx.tasksDir, fresh);
    appendRouteLog(ctx.tasksDir, {
      event: eventName,
      taskId: fresh.id,
      project: fresh.project,
      status: fresh.status,
      mode: fresh.mode,
      routeId: args.routeId,
      commandId,
      exitCode: run.exitCode,
      timedOut: run.timedOut,
      isolation: run.isolation,
      ...(run.containerRuntime ? { containerRuntime: run.containerRuntime } : {}),
      ...(secretNames.length > 0 ? { secretNames } : {}),
      ...(grant ? { grantId: grant.id } : {}),
    });
    return fresh.id;
  });
  return {
    taskId: savedId,
    commandId,
    ...run,
    ...(runWarnings.length > 0 ? { warnings: runWarnings } : {}),
    ...(grant ? { grantId: grant.id } : {}),
  };
}

function toolHandlers(ctx) {
  return {
    async get_phase() {
      return resolvePhase(ctx.rootDir, ctx.capabilities);
    },
    async get_capabilities() {
      return ctx.capabilities;
    },
    async get_audit_status() {
      const tasks = listTasks(ctx.tasksDir);
      const countBy = (values) => values.reduce((acc, value) => {
        const key = value ?? 'unknown';
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {});
      const audit = verifyRouteLog(ctx.tasksDir);
      return {
        auditOk: audit.ok,
        total: tasks.length,
        byStatus: countBy(tasks.map((task) => task.status)),
        byMode: countBy(tasks.map((task) => task.mode)),
        byProject: countBy(tasks.map((task) => task.project)),
        audit,
        locks: lockMetrics(),
      };
    },
    async list_methods(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      return { methods: compactMethodList(listMethods(catalog, { domain: args.domain ?? null })), detail: 'get_method' };
    },
    async search_methods(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      const found = searchMethods(catalog, { query: args.query ?? '', domain: args.domain ?? null });
      return { methods: compactMethods(found), detail: 'get_method' };
    },
    async get_method(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      const method = getMethod(catalog, args.id);
      if (!method) throw new UserError(`Метод "${args.id}" не найден`, 'METHOD_NOT_FOUND');
      const authorities = method.authorityIds
        .map((authorityId) => catalog.authorities.find((item) => item.id === authorityId))
        .filter(Boolean);
      const { _packFile, ...clean } = method;
      const warning = methodPolicyWarning(method);
      return { method: clean, authorities, ...(warning ? { warning } : {}) };
    },
    async methods_due(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      return revisionReport(catalog, { now: args.now, compact: true });
    },
    async list_dir(args = {}) {
      return listProjectDir(ctx, args);
    },
    async read_file(args = {}) {
      return readProjectFile(ctx, args);
    },
    async read_range(args = {}) {
      return readProjectRange(ctx, args);
    },
    async search_files(args = {}) {
      return searchProjectFiles(ctx, args);
    },
    async search_regex(args = {}) {
      return searchProjectRegex(ctx, args);
    },
    async project_map(args = {}) {
      return projectMap(ctx, args);
    },
    async search_snippets(args = {}) {
      return searchSnippets(ctx, args);
    },
    async plan_task(args = {}) {
      const proposal = args.proposal;
      if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
        throw new UserError('plan_task требует proposal (объект)', 'BAD_ARGS');
      }
      const projectId = requireProjectId(ctx, args.project, proposal);
      const decision = planTask({
        lib: ctx.lib,
        projectId,
        proposal,
        skillsDir: ctx.skillsDir,
        explain: args.explain === true,
      });
      return { decision };
    },
    async route_task(args = {}) {
      requireBuildPhase(ctx);
      const proposal = args.proposal;
      if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
        throw new UserError('route_task требует proposal (объект)', 'BAD_ARGS');
      }
      const projectId = requireProjectId(ctx, args.project, proposal);
      const result = handleRoute({
        lib: ctx.lib,
        projectId,
        proposal,
        taskId: args.taskId ?? null,
        tasksDir: ctx.tasksDir,
        save: true,
        skillsDir: ctx.skillsDir,
        explain: args.explain === true,
      });
      return { decision: result.decision, saved: result.saved };
    },
    async get_task(args = {}) {
      if (!args.taskId) throw new UserError('get_task требует taskId', 'BAD_ARGS');
      const task = loadTask(ctx.tasksDir, args.taskId);
      const bound = requireTaskInContext(ctx, task);
      return { task: bound, nextStep: taskNextStep({ lib: ctx.lib, task: bound }) };
    },
    async list_tasks() {
      const tasks = listTasks(ctx.tasksDir)
        .filter((task) => !ctx.projectId || task.project === ctx.projectId)
        .map((task) => ({
          id: task.id,
          project: task.project,
          mode: task.mode,
          stage: task.stage,
          status: task.status,
          updatedAt: task.updatedAt,
        }));
      return { tasks };
    },
    async advance_task(args = {}) {
      requireBuildPhase(ctx);
      if (!args.taskId) throw new UserError('advance_task требует taskId', 'BAD_ARGS');
      assertRouteForTask(ctx, args.taskId, args.routeId);
      const commandId = typeof args.commandId === 'string' && args.commandId.trim() ? args.commandId.trim() : null;
      const forbiddenValues = collectVaultSecretValues(ctx);
      preflightAdvanceTask({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        taskId: args.taskId,
        evidence: args.evidence ?? {},
        note: args.note,
        root: ctx.rootDir,
        forbiddenValues,
        commandId,
        env: ctx.runtimeEnv,
      });
      let commandResult = null;
      if (args.commandId !== undefined && args.commandId !== null) {
        if (!commandId) {
          throw new UserError('commandId должен быть непустой строкой', 'BAD_ARGS');
        }
        commandResult = await execCommandViaGateway(ctx, {
          routeId: args.routeId,
          commandId,
          secrets: args.secrets ?? [],
        });
      }
      const result = advanceTask({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        taskId: args.taskId,
        evidence: args.evidence ?? {},
        note: args.note,
        root: ctx.rootDir,
        forbiddenValues,
        env: ctx.runtimeEnv,
      });
      return {
        ...result,
        ...(commandResult ? { command: commandResult } : {}),
      };
    },
    async request_approval(args = {}) {
      requireBuildPhase(ctx);
      if (!args.taskId) throw new UserError('request_approval требует taskId', 'BAD_ARGS');
      assertRouteForTask(ctx, args.taskId, args.routeId);
      const result = requestApproval({
        tasksDir: ctx.tasksDir,
        taskId: args.taskId,
        action: args.action,
        scope: args.scope,
        note: args.note,
        details: args.details ?? null,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
      const cli = path.join(ctx.lib?.root ?? ROOT, 'src', 'cli.mjs');
      const argsList = approvalArgs({
        taskId: args.taskId,
        requestId: result.request.id,
        action: result.request.action,
        scope: result.request.scope,
      });
      const approvalAuth = approvalStatus({ file: defaultApprovalFile(ctx.runtimeEnv), env: ctx.runtimeEnv });
      const approvalSetupRequired = !approvalAuth.valid;
      const setupText = approvalSetupRequired
        ? `Сначала пользователь один раз настраивает approval-секрет: выполните ${formatShellCommand(['node', cli, 'connect', 'opencode', '--strict'])} (авто) или задайте MODESMITH_APPROVAL_SECRET (минимум 8 символов) и выполните ${formatShellCommand(['node', cli, 'approval', 'init'])}. `
        : '';
      const scopeItems = approvalScopeItems(result.request.scope);
      const isTestGrant = result.request.action === 'test'
        || (['local-exec', 'exec', 'command'].includes(result.request.action) && scopeItems.includes('test'));
      const scopeHint = result.request.action === 'write'
        ? 'Грант одноразовый: один scope-элемент — одна запись. Для нескольких файлов перечислите точные пути в scope через запятую (например, "src/a.txt, test/a.txt"), а не "*".'
        : isTestGrant
          ? 'test-грант переиспользуется для commandId="test" в пределах текущего routeId и этапа (после смены этапа/маршрута нужно новое подтверждение); другие команды расходуют scope как обычно.'
          : result.request.action === 'local-exec'
            ? 'Грант одноразовый на команду; scope — commandId (или список commandId через запятую), либо "*".'
            : 'Грант одноразовый на операцию; scope должен соответствовать действию (см. APPROVAL_REQUIRED при несовпадении).';
      return {
        taskId: args.taskId,
        request: result.request,
        duplicate: Boolean(result.duplicate),
        approveArgs: argsList,
        instruction:
          `${setupText}Попросите пользователя подтвердить запрос: ${formatShellCommand(['node', cli, ...argsList])}`,
        approvalSetupRequired,
        ...(approvalSetupRequired
          ? { approvalSetupCommand: formatShellCommand(['node', cli, 'approval', 'init']) }
          : {}),
        scopeHint,
      };
    },
    async transition_task(args = {}) {
      requireBuildPhase(ctx);
      if (!args.taskId) throw new UserError('transition_task требует taskId', 'BAD_ARGS');
      assertRouteForTask(ctx, args.taskId, args.routeId);
      return transitionTask({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        taskId: args.taskId,
        toMode: args.toMode,
        reason: args.reason,
        approved: args.approved === true,
        grant: args.grant ?? null,
        area: args.area ?? null,
        inputs: args.inputs ?? {},
        forbiddenValues: collectVaultSecretValues(ctx),
      });
    },
    async write_file(args = {}) {
      requireBuildPhase(ctx);
      const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
      return writeFileViaGateway({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        routeId: args.routeId,
        relPath: args.path,
        content: args.content,
        rootDir: ctx.rootDir,
        boundProjectId: ctx.projectId,
        policy,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
    },
    async edit_file(args = {}) {
      requireBuildPhase(ctx);
      const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
      return editFileViaGateway({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        routeId: args.routeId,
        relPath: args.path,
        edits: args.edits,
        rootDir: ctx.rootDir,
        boundProjectId: ctx.projectId,
        policy,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
    },
    async verify_evidence(args = {}) {
      requireBuildPhase(ctx);
      const routeId = typeof args.routeId === 'string' ? args.routeId.trim() : '';
      if (!routeId) throw new UserError('verify_evidence требует routeId', 'BAD_ARGS');
      if (args.taskId) {
        assertRouteForTask(ctx, args.taskId, routeId);
      } else {
        requireTaskInContext(ctx, requireActiveRoute({ tasksDir: ctx.tasksDir, routeId }));
      }
      return verifyEvidence({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        taskId: args.taskId ?? null,
        routeId,
        evidence: args.evidence ?? {},
        note: args.note,
        root: ctx.rootDir,
        forbiddenValues: collectVaultSecretValues(ctx),
        commandId: typeof args.commandId === 'string' ? args.commandId : null,
        requireFreshAfterWrite: args.requireFreshAfterWrite,
        scanSecretPatterns: args.scanSecretPatterns,
        env: ctx.runtimeEnv,
      });
    },
    async preview_changes(args = {}) {
      requireBuildPhase(ctx);
      const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
      return previewChangesViaGateway({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        routeId: args.routeId ?? null,
        changes: args.changes,
        rootDir: ctx.rootDir,
        boundProjectId: ctx.projectId,
        policy,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
    },
    async apply_changes(args = {}) {
      requireBuildPhase(ctx);
      const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
      return applyChangesViaGateway({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        routeId: args.routeId,
        changes: args.changes,
        rootDir: ctx.rootDir,
        boundProjectId: ctx.projectId,
        policy,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
    },
    async exec_command(args = {}) {
      const commandId = typeof args.commandId === 'string' ? args.commandId.trim() : '';
      const commands = ctx.projectId && Object.hasOwn(ctx.lib.projects ?? {}, ctx.projectId)
        ? (ctx.lib.projects[ctx.projectId]?.commands ?? {})
        : {};
      if (commandId === 'deploy' && Object.hasOwn(commands, commandId)) {
        return execCommandViaGateway(ctx, args, {
          permission: 'deploy',
          approvalActions: ['deploy'],
          alwaysRequireApproval: true,
          eventName: 'gateway_deploy',
          consumedByPrefix: 'deploy',
        });
      }
      if (commandId === 'publish' && Object.hasOwn(commands, commandId)) {
        return execCommandViaGateway(ctx, args, {
          permission: 'publish',
          approvalActions: ['publish'],
          alwaysRequireApproval: true,
          eventName: 'gateway_publish',
          consumedByPrefix: 'publish',
        });
      }
      return execCommandViaGateway(ctx, args);
    },
    async deploy_command(args = {}) {
      return execCommandViaGateway(ctx, args, {
        permission: 'deploy',
        approvalActions: ['deploy'],
        alwaysRequireApproval: true,
        eventName: 'gateway_deploy',
        consumedByPrefix: 'deploy',
      });
    },
    async publish_command(args = {}) {
      return execCommandViaGateway(ctx, args, {
        permission: 'publish',
        approvalActions: ['publish'],
        alwaysRequireApproval: true,
        eventName: 'gateway_publish',
        consumedByPrefix: 'publish',
      });
    },
    async network_request(args = {}) {
      requireBuildPhase(ctx);
      const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
      return networkRequestViaGateway({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        routeId: args.routeId,
        url: args.url,
        method: args.method,
        headers: args.headers,
        body: args.body,
        rootDir: ctx.rootDir,
        boundProjectId: ctx.projectId,
        policy,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
    },
    async search_skills(args = {}) {
      return { skills: searchLocalSkills({ skillsDir: ctx.skillsDir, query: args.query ?? '' }) };
    },
    async list_skills() {
      return {
        skills: listLocalSkills({ skillsDir: ctx.skillsDir }).map((skill) => ({
          id: skill.id,
          name: skill.name,
          description: skill.description,
          bundled: Boolean(skill.bundled),
          status: skill.status ?? null,
          license: skill.license ?? null,
          source: skill.source ?? null,
        })),
      };
    },
    async get_skill(args = {}) {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (!id) throw new UserError('get_skill требует id', 'BAD_ARGS');
      const skill = listLocalSkills({ skillsDir: ctx.skillsDir }).find((item) => item.id === id);
      if (!skill) throw new UserError(`Скилл "${id}" не найден`, 'SKILL_NOT_FOUND');
      if (skill.status && skill.status !== 'verified') {
        throw new UserError(`Скилл "${id}" не verified (${skill.status})`, 'SKILL_NOT_VERIFIED');
      }
      const integrity = verifySkillDirectory(skill.path, { id });
      if (!integrity.ok) {
        const codes = [...new Set(integrity.issues.map((item) => item.code))].join(',');
        throw new UserError(`Скилл "${id}" не прошёл проверку целостности манифеста: ${codes}`, 'SKILL_INTEGRITY_ERROR');
      }
      const requestedFile = typeof args.file === 'string' && args.file.trim() ? args.file.trim() : 'SKILL.md';
      const manifestFiles = Array.isArray(integrity.record?.files)
        ? integrity.record.files.map((item) => item?.path).filter((item) => typeof item === 'string')
        : [];
      if (!manifestFiles.includes(requestedFile)) {
        throw new UserError(
          `Файл "${requestedFile}" не входит в манифест скилла "${id}". Доступно: ${manifestFiles.join(', ') || 'нет файлов'}`,
          'SKILL_FILE_NOT_FOUND',
        );
      }
      const file = path.join(skill.path, ...requestedFile.split('/'));
      let lstat;
      try {
        lstat = fs.lstatSync(file);
      } catch {
        throw new UserError(`У скилла "${id}" нет файла "${requestedFile}"`, 'SKILL_FILE_NOT_FOUND');
      }
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        throw new UserError(`Файл "${requestedFile}" скилла "${id}" должен быть обычным файлом`, 'SKILL_INTEGRITY_ERROR');
      }
      const content = fs.readFileSync(file, 'utf8');
      const loaded = requestedFile === 'SKILL.md' && (args.routeId || args.taskId)
        ? recordLoadedSkill({
          tasksDir: ctx.tasksDir,
          routeId: typeof args.routeId === 'string' ? args.routeId : null,
          taskId: typeof args.taskId === 'string' ? args.taskId : null,
          skillId: id,
          projectId: ctx.projectId,
        })
        : null;
      return {
        id: skill.id,
        name: skill.name,
        description: skill.description,
        bundled: Boolean(skill.bundled),
        license: skill.license ?? null,
        source: skill.source ?? null,
        file: requestedFile,
        ...(requestedFile === 'SKILL.md' ? {} : { files: manifestFiles }),
        content: content.slice(0, 200000),
        truncated: content.length > 200000,
        ...(loaded ? { loaded } : {}),
      };
    },
    async get_stage_briefing(args = {}) {
      if (typeof args.routeId !== 'string' || !args.routeId.trim()) {
        throw new UserError('get_stage_briefing требует routeId активной задачи', 'ROUTE_REQUIRED');
      }
      const active = requireActiveRoute({ tasksDir: ctx.tasksDir, routeId: args.routeId });
      const task = requireTaskInContext(ctx, active);
      const mode = Object.hasOwn(ctx.lib.modes ?? {}, task.mode) ? ctx.lib.modes[task.mode] : null;
      if (!mode) throw new UserError(`Задача ссылается на неизвестный режим "${task.mode}"`, 'CORRUPT_TASK');
      const stages = mode.stages ?? [];
      const stageIndex = stages.findIndex((item) => item.id === task.stage);
      if (stageIndex < 0) throw new UserError(`Задача ссылается на неизвестный этап "${task.stage}"`, 'CORRUPT_TASK');
      const stage = stages[stageIndex];
      const nextStage = stages[stageIndex + 1] ?? null;
      const requiredIds = Array.isArray(task.requiredSkills)
        ? task.requiredSkills
        : [...new Set(Array.isArray(mode.skillRefs) ? mode.skillRefs : [])];
      const loadedSkills = Array.isArray(task.loadedSkills) ? task.loadedSkills : [];
      const loadedBefore = new Set(loadedSkills);
      const byId = new Map(listLocalSkills({ skillsDir: ctx.skillsDir }).map((skill) => [skill.id, skill]));
      const skills = [];
      let loadedInfo = {
        requiredSkills: requiredIds,
        loadedSkills,
        missingSkills: requiredIds.filter((id) => !loadedSkills.includes(id)),
      };
      for (const id of requiredIds) {
        const skill = byId.get(id);
        if (!skill) throw new UserError(`Скилл маршрута "${id}" не найден в каталоге`, 'SKILL_NOT_FOUND');
        if (skill.status && skill.status !== 'verified') {
          throw new UserError(`Скилл "${id}" не verified (${skill.status})`, 'SKILL_NOT_VERIFIED');
        }
        const integrity = verifySkillDirectory(skill.path, { id });
        if (!integrity.ok) {
          const codes = [...new Set(integrity.issues.map((item) => item.code))].join(',');
          throw new UserError(`Скилл "${id}" не прошёл проверку целостности манифеста: ${codes}`, 'SKILL_INTEGRITY_ERROR');
        }
        const manifestFiles = Array.isArray(integrity.record?.files)
          ? integrity.record.files.map((item) => item?.path).filter((item) => typeof item === 'string')
          : [];
        if (!manifestFiles.includes('SKILL.md')) {
          throw new UserError(`У скилла "${id}" в манифесте нет SKILL.md`, 'SKILL_INTEGRITY_ERROR');
        }
        const references = manifestFiles.filter((item) => item.startsWith('references/'));
        if (loadedBefore.has(id)) {
          // Повторный briefing не пересылает уже загруженный SKILL.md:
          // полный текст доступен через get_skill({ id, routeId }).
          skills.push({
            id: skill.id,
            name: skill.name,
            description: skill.description,
            bundled: Boolean(skill.bundled),
            license: skill.license ?? null,
            source: skill.source ?? null,
            file: 'SKILL.md',
            contentOmitted: true,
            contentHint: 'get_skill',
            references,
            loaded: {
              recorded: false,
              alreadyLoaded: true,
              loadedSkills: loadedInfo.loadedSkills,
              missingSkills: loadedInfo.missingSkills,
            },
          });
          continue;
        }
        const content = fs.readFileSync(path.join(skill.path, 'SKILL.md'), 'utf8');
        loadedInfo = recordLoadedSkill({
          tasksDir: ctx.tasksDir,
          routeId: args.routeId,
          skillId: id,
          projectId: ctx.projectId,
        });
        skills.push({
          id: skill.id,
          name: skill.name,
          description: skill.description,
          bundled: Boolean(skill.bundled),
          license: skill.license ?? null,
          source: skill.source ?? null,
          file: 'SKILL.md',
          content: content.slice(0, 200000),
          truncated: content.length > 200000,
          references,
          loaded: {
            recorded: loadedInfo.recorded,
            alreadyLoaded: false,
            loadedSkills: loadedInfo.loadedSkills,
            missingSkills: loadedInfo.missingSkills,
          },
        });
      }
      const catalog = loadMethodCatalog(ctx.lib.root);
      const methods = compactMethods(methodsForMode(catalog, mode, stage.id));
      const optionalSkills = (Array.isArray(mode.optionalSkillRefs) ? mode.optionalSkillRefs : []).map((id) => {
        const skill = byId.get(id);
        return skill
          ? { id: skill.id, name: skill.name, description: skill.description, bundled: Boolean(skill.bundled) }
          : { id };
      });
      const stageEvidence = Array.isArray(stage.requiredEvidence) ? stage.requiredEvidence : [];
      const projectCommands = Object.hasOwn(ctx.lib.projects ?? {}, task.project)
        ? (ctx.lib.projects[task.project]?.commands ?? {})
        : {};
      const evidenceCommands = stageEvidence
        .filter((key) => Object.hasOwn(GATEWAY_RESULT_KEYS, key))
        .map((key) => {
          const allowedCommandIds = GATEWAY_RESULT_KEYS[key];
          return {
            key,
            allowedCommandIds,
            suggestedCommandId: allowedCommandIds.find((id) => Object.hasOwn(projectCommands, id)) ?? null,
          };
        });
      const suggestedCommandId = evidenceCommands.find((item) => item.suggestedCommandId)?.suggestedCommandId ?? null;
      return {
        task: {
          id: task.id,
          project: task.project,
          routeId: task.routeId,
          mode: mode.id,
          modeTitle: mode.title,
          stage: stage.id,
          stageTitle: stage.title,
          stageGoal: stage.goal,
          stageIndex: stageIndex + 1,
          stagesTotal: stages.length,
          requiredEvidence: stageEvidence,
          nextStage: nextStage
            ? {
                id: nextStage.id,
                title: nextStage.title,
                goal: nextStage.goal,
                requiredEvidence: Array.isArray(nextStage.requiredEvidence) ? nextStage.requiredEvidence : [],
              }
            : null,
          docs: Array.isArray(task.route?.docs) ? task.route.docs : [],
        },
        skills,
        optionalSkills,
        methods,
        checklist: {
          requiredSkills: loadedInfo.requiredSkills,
          loadedSkills: loadedInfo.loadedSkills,
          missingSkills: loadedInfo.missingSkills,
          canWrite: (loadedInfo.missingSkills ?? []).length === 0,
        },
        nextStep: {
          action: 'execute_stage',
          stageId: stage.id,
          stageTitle: stage.title,
          requiredEvidence: stageEvidence,
          evidenceCommands,
          advanceWith: {
            tool: 'advance_task',
            taskId: task.id,
            routeId: task.routeId,
            ...(suggestedCommandId ? { commandId: suggestedCommandId } : {}),
            ...(suggestedCommandId
              ? { hint: `Один вызов advance_task с commandId="${suggestedCommandId}": evidence подставится автоматически.` }
              : {}),
          },
        },
      };
    },
  };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError,
  };
}

/**
 * Обрабатывает одно JSON-RPC сообщение MCP. Возвращает ответ или null для уведомлений.
 */
export async function handleJsonRpc(request, ctx) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return jsonRpcError(null, -32600, 'Invalid Request');
  }
  const { id, method, params } = request;
  if (typeof method !== 'string') return jsonRpcError(id, -32600, 'Invalid Request');
  if (method.startsWith('notifications/')) return null;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO,
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  const toolLang = ctx?.language ?? 'ru';
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: toolDefinitions(toolLang) } };
  if (method === 'tools/call') {
    const name = params?.name;
    const handlers = toolHandlers(ctx);
    const handler = typeof name === 'string' && Object.hasOwn(handlers, name) ? handlers[name] : null;
    if (typeof handler !== 'function') return jsonRpcError(id, -32602, `Unknown tool: ${String(name)}`);
    const startedAt = Date.now();
    const recordTool = (response, ok, errorCode = null) => {
      try {
        if (!ctx?.learning?.enabled) return;
        const text = response?.result?.content?.[0]?.text ?? JSON.stringify(response ?? null);
        recordLearningEvent(ctx.learning, {
          tool: typeof name === 'string' ? name : 'unknown',
          ok,
          errorCode,
          ms: Date.now() - startedAt,
          outBytes: Buffer.byteLength(text, 'utf8'),
        });
      } catch {
        // Learning telemetry must never affect the MCP response.
      }
    };
    try {
      const payload = await handler(params?.arguments ?? {});
      const response = { jsonrpc: '2.0', id, result: toolResult(withLanguageMeta({ ok: true, ...payload }, toolLang)) };
      recordTool(response, true);
      return response;
    } catch (error) {
      const isKnown = error instanceof UserError;
      const localized = localizeError(error, toolLang, isKnown);
      const code = isKnown ? error.code ?? 'ERROR' : 'INTERNAL_ERROR';
      const response = {
        jsonrpc: '2.0',
        id,
        result: toolResult(
          withLanguageMeta({
            ok: false,
            error: {
              code,
              message: localized.message,
              ...(isKnown && error.details && typeof error.details === 'object' ? { details: error.details } : {}),
            },
          }, toolLang),
          true,
        ),
      };
      recordTool(response, false, code);
      return response;
    }
  }
  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}

/** Stdio MCP-транспорт: по одному JSON-RPC сообщению на строку. */
export function startStdioServer(ctx, { input = process.stdin, output = process.stdout } = {}) {
  const cleanupHeartbeat = registerHeartbeat({ rootDir: ctx.rootDir });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let chain = Promise.resolve();
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain.then(async () => {
      let request;
      try {
        request = JSON.parse(trimmed);
      } catch {
        output.write(`${JSON.stringify(jsonRpcError(null, -32700, 'Parse error'))}\n`);
        return;
      }
      const response = await handleJsonRpc(request, ctx);
      if (response) output.write(`${JSON.stringify(response)}\n`);
    });
  });
  return { close: () => { rl.close(); cleanupHeartbeat(); }, done: chain };
}
