import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadLibrary, validateLibrary, detectProject, withLocalProjectProfile, initLocalProfile } from './registry.mjs';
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
} from './tasks.mjs';
import { requireActiveRoute, writeFileViaGateway } from './gateway.mjs';
import { searchLocalSkills, listLocalSkills, acquireSkill, ensureSkill, defaultSkillsDir, exportSkillsBundle, importSkillsBundle, verifySkillDirectory } from './skills.mjs';
import { resolvePhase, phaseAllowsBuild } from './phase.mjs';
import { detectCapabilities } from './capabilities.mjs';
import { buildInfo, registerHeartbeat } from './ops.mjs';
import { loadEffectivePolicy, evaluatePath, evaluateCommand, evaluateSecret } from './policy.mjs';
import { getSecrets, listSecretNames, defaultVaultFile, passphraseFromEnv } from './secrets.mjs';
import { detectSandboxBackend, runSandboxedCommand } from './sandbox.mjs';
import { loadMethodCatalog, listMethods, searchMethods, getMethod, revisionReport } from './methods.mjs';
import { loadPreferences } from './preferences.mjs';
import { UserError } from './util.mjs';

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
} = {}) {
  const root = path.resolve(rootDir);
  const localProfileFile = path.join(root, '.agent', 'modes', 'profile.json');
  const runtimeEnv = { ...process.env, ...env };
  const preferences = loadPreferences({ rootDir: root, env: runtimeEnv });
  const autoProfileEnv = env.AGENT_MODES_AUTO_PROFILE;
  const autoProfile = autoProfileEnv !== undefined
    ? String(autoProfileEnv).trim() === '1'
    : preferences.preferences.autoProfile === true;
  if (autoProfile && !env.AGENT_MODES_PROFILE && !fs.existsSync(localProfileFile)) {
    try {
      initLocalProfile({ rootDir: root });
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
    capabilities: capabilities ?? detectCapabilities({ rootDir: root, env }),
    tasksDir: path.resolve(tasksDir ?? env.AGENT_MODES_TASKS_DIR ?? defaultTasksDir(root)),
    skillsDir: path.resolve(skillsDir ?? env.AGENT_MODES_SKILLS_DIR ?? preferences.preferences.skillsDir ?? defaultSkillsDir(env)),
    preferences: preferences.preferences,
    // Проект привязывается к контексту сервера один раз; агент не может подменить его в аргументах.
    projectId: resolvedProject,
    env,
    runtimeEnv,
    vaultFile: path.resolve(env.MODESMITH_VAULT_FILE || runtimeEnv.MODESMITH_VAULT_FILE || defaultVaultFile(env)),
    vaultPassphrase: passphraseFromEnv(runtimeEnv),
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
  if (resolved.external) {
    if (resolved.phase !== 'plan' && policy?.phase?.unknownExternal !== 'allow') {
      throw new UserError(
        `Внешняя фаза (${resolved.owner}) не наблюдаема, а политика phase.unknownExternal=block. Задайте фазу build средствами ${resolved.owner}/AGENT_MODES_PHASE=build или разрешите делегирование: phase.unknownExternal="allow" в .agent/modes/policy.json.`,
        'BUILD_PHASE_REQUIRED',
      );
    }
    throw new UserError(
      `Сейчас фаза "${resolved.phase}" во внешней среде (${resolved.owner}). Переключите Plan/Build средствами ${resolved.owner}; локальный phase set не используется.`,
      'BUILD_PHASE_REQUIRED',
    );
  }
  throw new UserError(
    `Сейчас фаза "${resolved.phase}". Изменяющие инструменты доступны только в Build; пользователь переключает фазу командой "modesmith phase set build" в своём терминале.`,
    'BUILD_PHASE_REQUIRED',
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

function readProjectFile(ctx, args = {}) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const { realRoot, realTarget, rel } = resolveProjectPath(ctx, args.path, { mustExist: true });
  const access = evaluatePath(policy, 'read', rel === '.' ? '' : rel);
  if (!access.allowed) throw new UserError(`Чтение "${rel}" запрещено политикой (${access.reason})`, 'POLICY_DENIED');
  const limit = Math.min(Math.max(Number(args.maxBytes) || 200000, 1), 1024 * 1024);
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
    const readSize = Math.min(fstat.size, limit);
    let buffer = Buffer.alloc(readSize);
    let offset = 0;
    while (offset < readSize) {
      const read = fs.readSync(fd, buffer, offset, readSize - offset, offset);
      if (read <= 0) break;
      offset += read;
    }
    if (offset < readSize) buffer = buffer.subarray(0, offset);
    if (buffer.includes(0)) {
      return { path: rel, binary: true, size: fstat.size };
    }
    return {
      path: rel,
      binary: false,
      size: fstat.size,
      bytesReturned: buffer.length,
      truncated: fstat.size > limit,
      content: buffer.toString('utf8'),
    };
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (error?.code === 'ELOOP') {
      throw new UserError('Чтение через символическую ссылку запрещено', 'PATH_OUTSIDE_ROOT');
    }
    throw error;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function listProjectDir(ctx, args = {}) {
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const relInput = args.path ?? '.';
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

function searchProjectFiles(ctx, args = {}) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length < 2) throw new UserError('search_files требует query длиной от 2 символов', 'BAD_ARGS');
  const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
  const { realTarget: startDir, rel: startRel } = resolveProjectPath(ctx, args.path ?? '.', { mustExist: true });
  if (!fs.statSync(startDir).isDirectory()) throw new UserError('search_files ищет только внутри каталога', 'BAD_ARGS');
  const maxResults = Math.min(Math.max(Number(args.maxResults) || 50, 1), 200);
  const needle = query.toLowerCase();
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
        if (lines[i].toLowerCase().includes(needle)) {
          results.push({ path: rel, line: i + 1, text: lines[i].trim().slice(0, 300) });
          if (results.length >= maxResults) return;
        }
      }
    }
  };
  walk(startDir, startRel);
  return { query, matches: results, truncated: results.length >= maxResults || visitedFiles >= 3000 };
}

function approveOrGateExec(ctx, task, project, commandId) {
  const approvalPolicy = project.approvalPolicy ?? {};
  const requires = approvalPolicy.requiresApprovalFor ?? [];
  const needsApproval = approvalPolicy.ownerGate === true || ['local-exec', 'test', 'build'].some((item) => requires.includes(item));
  if (!needsApproval) return null;
  const grant = (task.approvals ?? []).find(
    (item) => item.action === 'local-exec' && (item.scope === '*' || item.scope === commandId),
  );
  if (!grant) {
    throw new UserError(
      `Запуск команды "${commandId}" требует подтверждения пользователя. Вызовите request_approval с action="local-exec" и scope="${commandId}" или "*", затем попросите пользователя выполнить approve --task ${task.id} ... и повторите.`,
      'APPROVAL_REQUIRED',
    );
  }
  return grant;
}

function toolDefinitions() {
  return [
    {
      name: 'get_phase',
      description: 'Read-only: текущая фаза проекта и её владелец (внешняя среда BB/OpenCode или локальный fallback).',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_capabilities',
      description: 'Read-only: матрица возможностей среды (native / adapter / fallback / unavailable) без изменения состояния.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_audit_status',
      description: 'Read-only: сводка задач и целостность hash-chain route-log.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'list_dir',
      description: 'Read-only: список файлов и каталогов внутри корня проекта с учётом политики чтения.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Относительный путь; по умолчанию "."' } },
      },
    },
    {
      name: 'read_file',
      description: 'Read-only: прочитать текстовый файл внутри корня проекта с учётом политики чтения и лимита байт.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          maxBytes: { type: 'number', description: 'Лимит байт (по умолчанию 200000, максимум 1048576)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: 'Read-only: буквальный поиск подстроки по текстовым файлам проекта с учётом политики чтения.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          path: { type: 'string', description: 'Стартовый каталог, по умолчанию "."' },
          maxResults: { type: 'number', description: 'Максимум совпадений (по умолчанию 50, максимум 200)' },
        },
        required: ['query'],
      },
    },
    {
      name: 'list_methods',
      description: 'Read-only: список методов из курируемой библиотеки (можно фильтровать по domain).',
      inputSchema: { type: 'object', properties: { domain: { type: 'string' } } },
    },
    {
      name: 'search_methods',
      description: 'Read-only: найти методы/чек-листы по запросу и/или домену.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' }, domain: { type: 'string' } },
        required: ['query'],
      },
    },
    {
      name: 'get_method',
      description: 'Read-only: карточка метода с шагами, антипаттернами, критериями качества и источниками.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
    {
      name: 'methods_due',
      description: 'Read-only: ревизионный отчёт по методам (просроченные ревизии и статусы).',
      inputSchema: { type: 'object', properties: { now: { type: 'string', description: 'Дата YYYY-MM-DD' } } },
    },
    {
      name: 'plan_task',
      description: 'Read-only планирование: определяет режим, этап, область, пакеты качества, нужные документы и вопросы. Ничего не пишет и не выдаёт routeId. Вызывайте в Plan mode.',
      inputSchema: {
        type: 'object',
        properties: {
          proposal: { type: 'object', description: 'Карточка слотов: action, object, confidence, scope, inputs, alternatives' },
          project: { type: 'string', description: 'id проекта; обычно определяется из сессии/каталога' },
        },
        required: ['proposal'],
      },
    },
    {
      name: 'route_task',
      description: 'Build mode: валидирует карточку маршрута, сохраняет задачу и выдаёт routeId, без которого шлюз не выполнит побочные действия. Вызывайте первым перед работой.',
      inputSchema: {
        type: 'object',
        properties: {
          proposal: { type: 'object' },
          project: { type: 'string' },
          taskId: { type: 'string', description: 'id существующей задачи при уточнении/продолжении' },
        },
        required: ['proposal'],
      },
    },
    {
      name: 'get_task',
      description: 'Показать состояние задачи по taskId (read-only).',
      inputSchema: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
    },
    {
      name: 'list_tasks',
      description: 'Список задач в каталоге состояния (read-only).',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'advance_task',
      description: 'Сдать текущий этап задачи с evidence. Требует актуальный routeId и taskId.',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          routeId: { type: 'string' },
          evidence: { type: 'object' },
          note: { type: 'string' },
        },
        required: ['taskId', 'routeId', 'evidence'],
      },
    },
    {
      name: 'request_approval',
      description: 'Создать запрос на подтверждение пользователя (pending). Сам ничего не разрешает: grant появляется только после approve пользователем в CLI/UI.',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          routeId: { type: 'string' },
          action: { type: 'string', description: 'write, local-exec, transition, deploy...' },
          scope: { type: 'string', description: 'Что именно разрешено, например src/ или *' },
          note: { type: 'string' },
        },
        required: ['taskId', 'routeId', 'action', 'scope'],
      },
    },
    {
      name: 'transition_task',
      description: 'Перейти в другой режим по таблице transitions. Требует routeId; при requiresApproval также approved=true и grant, подтверждённый пользователем (approve CLI/UI после request_approval).',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          routeId: { type: 'string' },
          toMode: { type: 'string' },
          reason: { type: 'string' },
          approved: { type: 'boolean' },
          grant: { type: 'string' },
          area: { type: 'string' },
          inputs: { type: 'object' },
        },
        required: ['taskId', 'routeId', 'toMode', 'reason'],
      },
    },
    {
      name: 'write_file',
      description: 'Единственная точка записи файлов через шлюз. Требует Build-фазу, активный routeId, разрешение write у режима и policy allow; путь только относительный внутри корня проекта.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          path: { type: 'string', description: 'Относительный путь внутри корня проекта' },
          content: { type: 'string' },
        },
        required: ['routeId', 'path', 'content'],
      },
    },
    {
      name: 'exec_command',
      description: 'Запустить именованную команду из project.commands[key] в песочнице (или host-режиме, если разрешён политикой). Требует Build-фазу, routeId, право local-exec, policy allow и approval, если его требует проект. Секреты передаются именами из vault и редактируются в выводе.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          commandId: { type: 'string', description: 'Ключ из commands профиля проекта' },
          secrets: { type: 'array', items: { type: 'string' }, description: 'Имена секретов из vault для инъекции в окружение процесса' },
        },
        required: ['routeId', 'commandId'],
      },
    },
    {
      name: 'search_skills',
      description: 'Найти проверенные скиллы в локальном Skill Hub и встроенных bundled-скиллов (офлайн).',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
    {
      name: 'list_skills',
      description: 'Read-only: список установленных и встроенных скиллов с признаком bundled.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_skill',
      description: 'Read-only: прочитать SKILL.md или файл из манифеста скилла по id (необязательный file, например references/rubric.md). С routeId фиксирует загрузку SKILL.md в задаче (нужно для write_file/exec_command).',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          file: { type: 'string', description: 'Необязательный файл из манифеста скилла; по умолчанию SKILL.md.' },
          routeId: { type: 'string' },
          taskId: { type: 'string' },
        },
        required: ['id'],
      },
    },
    {
      name: 'ensure_skill',
      description: 'Найти скилл локально; если его нет и указан source GitHub — требует активный routeId, скачивает, проверяет безопасность/лицензию/целевое действие и устанавливает только verified.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          target: { type: 'string' },
          source: {
            type: 'object',
            properties: {
              provider: { const: 'github' },
              repo: { type: 'string' },
              path: { type: 'string' },
              ref: { type: 'string' },
            },
            required: ['provider', 'repo', 'path', 'ref'],
          },
          routeId: { type: 'string' },
        },
        required: ['query'],
      },
    },
    {
      name: 'acquire_skill',
      description: 'Скачать конкретный скилл с GitHub в карантин, проверить безопасность, лицензию и целевое действие. Требует активный routeId. Активирует только verified.',
      inputSchema: {
        type: 'object',
        properties: {
          routeId: { type: 'string' },
          repo: { type: 'string' },
          path: { type: 'string' },
          ref: { type: 'string' },
          target: { type: 'string' },
        },
        required: ['routeId', 'repo', 'path', 'ref', 'target'],
      },
    },
  ];
}

function collectVaultSecretValues(ctx) {
  try {
    const names = listSecretNames({ file: ctx.vaultFile, passphrase: ctx.vaultPassphrase });
    if (names.length === 0) return [];
    const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
    const allowed = names.filter((name) => evaluateSecret(policy, name).allowed);
    if (allowed.length === 0) return [];
    const values = getSecrets({ file: ctx.vaultFile, passphrase: ctx.vaultPassphrase, names: allowed });
    return Object.values(values).filter((value) => typeof value === 'string' && value.length > 0);
  } catch {
    return [];
  }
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
      };
    },
    async list_methods(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      return { methods: listMethods(catalog, { domain: args.domain ?? null }) };
    },
    async search_methods(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      return { methods: searchMethods(catalog, { query: args.query ?? '', domain: args.domain ?? null }) };
    },
    async get_method(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      const method = getMethod(catalog, args.id);
      if (!method) throw new UserError(`Метод "${args.id}" не найден`, 'METHOD_NOT_FOUND');
      const authorities = method.authorityIds
        .map((authorityId) => catalog.authorities.find((item) => item.id === authorityId))
        .filter(Boolean);
      const { _packFile, ...clean } = method;
      return { method: clean, authorities };
    },
    async methods_due(args = {}) {
      const catalog = loadMethodCatalog(ctx.lib.root);
      return revisionReport(catalog, { now: args.now });
    },
    async list_dir(args = {}) {
      return listProjectDir(ctx, args);
    },
    async read_file(args = {}) {
      return readProjectFile(ctx, args);
    },
    async search_files(args = {}) {
      return searchProjectFiles(ctx, args);
    },
    async plan_task(args = {}) {
      const proposal = args.proposal;
      if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
        throw new UserError('plan_task требует proposal (объект)', 'BAD_ARGS');
      }
      const projectId = requireProjectId(ctx, args.project, proposal);
      const decision = planTask({ lib: ctx.lib, projectId, proposal, skillsDir: ctx.skillsDir });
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
      });
      return { decision: result.decision, saved: result.saved };
    },
    async get_task(args = {}) {
      if (!args.taskId) throw new UserError('get_task требует taskId', 'BAD_ARGS');
      const task = loadTask(ctx.tasksDir, args.taskId);
      return { task: requireTaskInContext(ctx, task) };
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
      return advanceTask({
        lib: ctx.lib,
        tasksDir: ctx.tasksDir,
        taskId: args.taskId,
        evidence: args.evidence ?? {},
        note: args.note,
        root: ctx.rootDir,
        forbiddenValues: collectVaultSecretValues(ctx),
      });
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
        forbiddenValues: collectVaultSecretValues(ctx),
      });
      const cli = path.join(ctx.lib.root ?? ROOT, 'src', 'cli.mjs');
      return {
        taskId: args.taskId,
        request: result.request,
        duplicate: Boolean(result.duplicate),
        instruction:
          `Попросите пользователя подтвердить запрос: node "${cli}" approve --task ${args.taskId} --request ${result.request.id} --action ${result.request.action} --scope "${result.request.scope}"`,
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
    async exec_command(args = {}) {
      requireBuildPhase(ctx);
      const task = requireActiveRoute({ tasksDir: ctx.tasksDir, routeId: args.routeId, permission: 'local-exec' });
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
      const { policy } = loadEffectivePolicy(ctx.rootDir, ctx.runtimeEnv);
      const commandAccess = evaluateCommand(policy, { commandId, command });
      if (!commandAccess.allowed) {
        throw new UserError(`Команда "${commandId}" запрещена политикой (${commandAccess.reason}).`, 'POLICY_DENIED');
      }
      const grant = approveOrGateExec(ctx, task, project, commandId);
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
        }));
      }

      let backend = null;
      const backendPref = policy.sandbox.backend;
      if (!['none', 'host'].includes(backendPref)) {
        const detectEnv = backendPref === 'auto'
          ? ctx.runtimeEnv
          : { ...ctx.runtimeEnv, MODESMITH_SANDBOX_BACKEND: backendPref };
        backend = detectSandboxBackend({ env: detectEnv });
      }
      const run = await runSandboxedCommand({
        command,
        rootDir: ctx.rootDir,
        backend,
        allowedUnsandboxed: policy.exec.allowUnsandboxed === true,
        secretEnv,
        secretNames,
        image: policy.sandbox.image,
        network: policy.sandbox.network,
        workspaceWritable: policy.sandbox.workspaceWritable === true,
        timeoutMs: policy.exec.timeoutMs,
        maxOutputBytes: policy.exec.maxOutputBytes,
        sourceEnv: ctx.runtimeEnv,
      });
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
          event: 'gateway_exec',
          routeId: args.routeId,
          commandId,
          exitCode: run.exitCode,
          timedOut: run.timedOut,
          sha256: outputSha256,
          outputPreview: outputText.slice(0, 4000),
          sandbox: run.sandbox,
          isolation: run.isolation,
          ...(secretNames.length > 0 ? { secretNames } : {}),
          ...(grant ? { grantId: grant.id } : {}),
        });
        saveTask(ctx.tasksDir, fresh);
        return fresh.id;
      });
      return {
        taskId: savedId,
        commandId,
        ...run,
        ...(grant ? { grantId: grant.id } : {}),
      };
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
    async ensure_skill(args = {}) {
      if (args.source) {
        requireBuildPhase(ctx);
        requireActiveRoute({ tasksDir: ctx.tasksDir, routeId: args.routeId });
      }
      return ensureSkill({
        skillsDir: ctx.skillsDir,
        query: args.query ?? '',
        target: args.target ?? args.query ?? '',
        source: args.source ?? null,
      });
    },
    async acquire_skill(args = {}) {
      requireBuildPhase(ctx);
      requireActiveRoute({ tasksDir: ctx.tasksDir, routeId: args.routeId });
      return acquireSkill({
        skillsDir: ctx.skillsDir,
        repo: args.repo,
        path: args.path,
        ref: args.ref,
        target: args.target,
      });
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
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: toolDefinitions() } };
  if (method === 'tools/call') {
    const name = params?.name;
    const handlers = toolHandlers(ctx);
    const handler = typeof name === 'string' && Object.hasOwn(handlers, name) ? handlers[name] : null;
    if (typeof handler !== 'function') return jsonRpcError(id, -32602, `Unknown tool: ${String(name)}`);
    try {
      const payload = await handler(params?.arguments ?? {});
      return { jsonrpc: '2.0', id, result: toolResult({ ok: true, ...payload }) };
    } catch (error) {
      const isKnown = error instanceof UserError;
      return {
        jsonrpc: '2.0',
        id,
        result: toolResult(
          {
            ok: false,
            error: {
              code: isKnown ? error.code ?? 'ERROR' : 'INTERNAL_ERROR',
              message: error?.message ?? String(error),
            },
          },
          true,
        ),
      };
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

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (origin === 'null') return false;
  try {
    const url = new URL(origin);
    if (url.protocol === 'oc:' || url.protocol === 'file:') return true;
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname)
      || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname));
  } catch {
    return false;
  }
}

function tokenEquals(header, token) {
  if (!token) return true;
  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  const actual = Buffer.from(String(header ?? ''), 'utf8');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function readLimitedBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        finish(new UserError('Тело запроса слишком большое', 'BODY_TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
    req.on('error', (error) => finish(error));
  });
}

/** Минимальный HTTP JSON-RPC транспорт для MCP-совместимых инструментов (POST /mcp). */
export function createHttpServer(ctx, { token = process.env.AGENT_MODES_MCP_TOKEN || null } = {}) {
  return http.createServer(async (req, res) => {
    const sendJson = (status, payload, headers = {}) => {
      const body = JSON.stringify(payload);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...headers,
      });
      res.end(body);
    };
    const authOk = () => tokenEquals(req.headers.authorization, token);

    if (!isAllowedOrigin(req.headers.origin)) {
      sendJson(403, { ok: false, error: 'Forbidden origin' });
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      sendJson(200, { ok: true, name: MCP_SERVER_INFO.name, version: MCP_SERVER_INFO.version });
      return;
    }
    if (req.method === 'GET' && req.url === '/skills/bundle') {
      if (!authOk()) {
        sendJson(401, { ok: false, error: 'Unauthorized' });
        return;
      }
      sendJson(200, exportSkillsBundle({ skillsDir: ctx.skillsDir }));
      return;
    }
    if (req.method === 'POST' && req.url === '/skills/import') {
      if (!authOk()) {
        sendJson(401, { ok: false, error: 'Unauthorized' });
        return;
      }
      try {
        const raw = await readLimitedBody(req, 12 * 1024 * 1024);
        const bundle = JSON.parse(raw);
        const report = importSkillsBundle({ skillsDir: ctx.skillsDir, bundle });
        const errors = report.skipped.filter((item) => item.reason !== 'ALREADY_INSTALLED');
        const alreadyInstalled = report.skipped.filter((item) => item.reason === 'ALREADY_INSTALLED').map((item) => item.id);
        sendJson(200, { ok: errors.length === 0, ...report, alreadyInstalled, errors });
      } catch (error) {
        const status = error?.code === 'BODY_TOO_LARGE' ? 413 : error instanceof UserError ? 400 : 500;
        sendJson(status, { ok: false, error: error?.message ?? 'Import failed', code: error?.code });
      }
      return;
    }
    if (req.method === 'GET' && req.url === '/mcp') {
      sendJson(405, { ok: false, error: 'GET /mcp SSE не поддерживается; используйте POST /mcp (JSON-RPC)' }, { Allow: 'POST' });
      return;
    }
    if (req.method !== 'POST' || req.url !== '/mcp') {
      sendJson(404, { ok: false, error: 'POST /mcp, GET /health, GET /skills/bundle or POST /skills/import' });
      return;
    }
    if (!authOk()) {
      sendJson(401, { ok: false, error: 'Unauthorized' });
      return;
    }
    let raw;
    try {
      raw = await readLimitedBody(req, 2 * 1024 * 1024);
    } catch (error) {
      const tooLarge = error?.code === 'BODY_TOO_LARGE';
      sendJson(
        tooLarge ? 413 : 400,
        jsonRpcError(null, -32600, tooLarge ? 'Request body too large' : error?.message ?? 'Bad request'),
        tooLarge ? { Connection: 'close' } : {},
      );
      if (tooLarge) req.resume();
      return;
    }
    let request;
    try {
      request = JSON.parse(raw);
    } catch {
      sendJson(400, jsonRpcError(null, -32700, 'Parse error'));
      return;
    }
    try {
      const response = await handleJsonRpc(request, ctx);
      if (response === null) {
        res.writeHead(202);
        res.end();
      } else {
        sendJson(200, response);
      }
    } catch (error) {
      sendJson(500, jsonRpcError(request?.id, -32603, error?.message ?? 'Internal error'));
    }
  });
}

export async function startHttpServer(ctx, { host = '127.0.0.1', port = 3737, token = process.env.AGENT_MODES_MCP_TOKEN || null } = {}) {
  if (!isLoopbackHost(host) && !token) {
    throw new UserError('HTTP MCP нельзя слушать на не-loopback адресе без AGENT_MODES_MCP_TOKEN', 'TOKEN_REQUIRED');
  }
  const server = createHttpServer(ctx, { token });
  const cleanupHeartbeat = registerHeartbeat({ rootDir: ctx.rootDir });
  server.once('close', cleanupHeartbeat);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return { server, address: server.address(), close: () => new Promise((resolve) => server.close(resolve)) };
}
