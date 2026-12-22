#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { loadLibrary, validateLibrary, detectProject, checkProjectPaths, initProjectMarker } from './registry.mjs';
import { UserError, RouteInputError } from './util.mjs';
import {
  handleRoute,
  advanceTask,
  transitionTask,
  approveTask,
  loadTask,
  listTasks,
  defaultTasksDir,
} from './tasks.mjs';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_LIBRARY = path.resolve(path.dirname(__filename), '..');

function parseArgv(argv) {
  const positionals = [];
  const options = {};
  const booleanFlags = new Set(['json', 'save', 'approved', 'help', 'dry-run']);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    let key;
    let value;
    if (eq >= 0) {
      key = token.slice(2, eq);
      value = token.slice(eq + 1);
    } else {
      key = token.slice(2);
      if (booleanFlags.has(key)) {
        value = true;
      } else {
        if (i + 1 >= argv.length) throw new UserError(`Опция --${key} требует значения`, 'BAD_ARGS');
        value = argv[++i];
      }
    }
    if (key === 'evidence' || key === 'input') {
      if (!options[key]) options[key] = [];
      options[key].push(value);
    } else {
      options[key] = value;
    }
  }
  return { positionals, options };
}

function printJson(payload, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exitCode = exitCode;
}

function printHelp() {
  process.stdout.write(`agent-modes — роутер и библиотека агентских режимов

Команды:
  validate [--library <dir>]
      Проверить целостность реестра режимов, проектов, пакетов и правил.

  projects [--library <dir>]
      Показать профили проектов и доступные области.

  doctor --project <id> --root <dir> [--library <dir>]
      Проверить, что пути областей из профиля проекта существуют в его корне.

  init-project --project <id> --root <dir> [--dry-run] [--library <dir>]
      Записать маркер .agent/modes/project.json в корень проекта, чтобы проект
      определялся из worktree и подкаталогов. Не перезаписывает чужой маркер.

  route --proposal <file|-> [--project <id>] [--task <id>] [--save] [--tasks-dir <dir>]
      Проверить карточку маршрута (action/object/scope/confidence) и получить решение:
      ready | ready_with_assumption | needs_clarification | blocked.

  advance --task <id> --evidence key=value [--evidence key=value ...] [--note <text>]
          [--evidence-file <json>] [--root <dir>]
      Сдать текущий этап задачи с evidence и перейти к следующему (или завершить).
      Строковое evidence должно быть содержательным; структурированные типы:
      {type:"command",command,exitCode:0,output}, {type:"file",path},
      {type:"url",url}, {type:"text",text}. Файлы проверяются внутри --root
      (по умолчанию текущий каталог), для файла сохраняется SHA-256.

  approve --task <id> --action <action> --scope <scope> [--note <text>]
      Записать разрешение пользователя в журнал задачи и вернуть его id.
      Для перехода, требующего подтверждения: --action transition --scope <режим>.

  transition --task <id> --to <mode> --reason <text> [--approved] [--area <id>]
             [--grant <approval-id>] [--input key=value ...]
      Перейти в другой режим по таблице transitions (с проверкой подтверждения).
      Если новый режим требует область, а она не определена, укажи --area.
      Обязательные входы целевого режима проверяются; недостающие передай через --input
      (значение может быть JSON, например --input "sources=[\"docs/reference\"]").
      Для перехода с подтверждением нужны --approved и --grant из команды approve.

  task list
  task show --task <id>

Общие опции:
  --tasks-dir <dir>   каталог состояния (по умолчанию .agent/modes/tasks в cwd
                      или AGENT_MODES_TASKS_DIR)
  --library <dir>     корень библиотеки (по умолчанию AGENT_MODES_HOME или каталог проекта)
`);
}

function libraryRoot(options) {
  return path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? DEFAULT_LIBRARY);
}

function tasksDir(options) {
  return path.resolve(
    options['tasks-dir'] ?? process.env.AGENT_MODES_TASKS_DIR ?? defaultTasksDir(process.cwd()),
  );
}

function readJsonInput(file) {
  let raw;
  try {
    raw = file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(file), 'utf8');
  } catch (error) {
    throw new UserError(`Не удалось прочитать файл карточки "${file}": ${error.message}`, 'BAD_PROPOSAL_FILE');
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Карточка маршрута не является валидным JSON: ${error.message}`, 'BAD_PROPOSAL_JSON');
  }
}

function cmdValidate(options) {
  const lib = loadLibrary(libraryRoot(options));
  const report = validateLibrary(lib);
  printJson(
    {
      ok: report.ok,
      library: lib.root,
      counts: {
        modes: Object.keys(lib.modes).length,
        packs: Object.keys(lib.packs).length,
        projects: Object.keys(lib.projects).length,
      },
      errors: report.errors,
      warnings: report.warnings,
    },
    report.ok ? 0 : 1,
  );
}

function cmdProjects(options) {
  const lib = loadLibrary(libraryRoot(options));
  const projects = Object.values(lib.projects).map((project) => ({
    id: project.id,
    title: project.title,
    summary: project.summary,
    areas: project.areas.map((area) => ({ id: area.id, title: area.title, qualityPacks: area.qualityPacks })),
    qualityPacks: project.qualityPacks,
    approvalPolicy: project.approvalPolicy ?? null,
  }));
  printJson({ ok: true, projects });
}

function cmdDoctor(options) {
  if (!options.project) throw new UserError('doctor требует --project <id>', 'BAD_ARGS');
  if (!options.root) throw new UserError('doctor требует --root <dir>', 'BAD_ARGS');
  const lib = loadLibrary(libraryRoot(options));
  const report = checkProjectPaths(lib, options.project, options.root);
  printJson({ ok: report.ok, ...report }, report.ok ? 0 : 1);
}

function cmdInitProject(options) {
  if (!options.project) throw new UserError('init-project требует --project <id>', 'BAD_ARGS');
  if (!options.root) throw new UserError('init-project требует --root <dir>', 'BAD_ARGS');
  const lib = loadLibrary(libraryRoot(options));
  const result = initProjectMarker(lib, options.project, options.root, {
    dryRun: options['dry-run'] === true,
  });
  printJson({ ok: true, ...result });
}

function cmdRoute(positionals, options) {
  const lib = loadLibrary(libraryRoot(options));
  const proposalFile = options.proposal;
  if (!proposalFile) throw new UserError('route требует --proposal <file|->', 'BAD_ARGS');
  const proposal = readJsonInput(proposalFile);
  let projectId = options.project ?? (typeof proposal.project === 'string' ? proposal.project : null);
  if (options.project && typeof proposal.project === 'string' && proposal.project !== options.project) {
    throw new UserError(
      `Проект в --project (${options.project}) не совпадает с project в карточке (${proposal.project})`,
      'PROJECT_MISMATCH',
    );
  }
  if (!projectId && proposal.continuation !== true) {
    projectId = detectProject(lib, process.cwd())?.id ?? null;
  }
  const tDir = tasksDir(options);
  if (!projectId && options.task) {
    const existing = loadTask(tDir, options.task);
    projectId = existing.project;
  }
  const { decision, saved } = handleRoute({
    lib,
    projectId,
    proposal,
    taskId: options.task ?? null,
    tasksDir: tDir,
    save: Boolean(options.save),
  });
  printJson({ ok: true, decision, saved });
}

function cmdAdvance(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('advance требует --task <id>', 'BAD_ARGS');
  const lib = loadLibrary(libraryRoot(options));
  let evidence = {};
  if (options['evidence-file']) {
    const fromFile = readJsonInput(options['evidence-file']);
    if (!fromFile || typeof fromFile !== 'object' || Array.isArray(fromFile)) {
      throw new UserError('evidence-file должен содержать JSON-объект', 'INVALID_EVIDENCE');
    }
    evidence = { ...evidence, ...fromFile };
  }
  for (const raw of options.evidence ?? []) {
    const index = raw.indexOf('=');
    if (index <= 0) throw new UserError(`evidence должен быть в формате key=value, получено: "${raw}"`, 'BAD_ARGS');
    evidence[raw.slice(0, index)] = raw.slice(index + 1);
  }
  const result = advanceTask({
    lib,
    tasksDir: tasksDir(options),
    taskId,
    evidence,
    note: options.note,
    root: path.resolve(options.root ?? process.cwd()),
  });
  printJson({ ok: true, ...result });
}

function cmdApprove(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('approve требует --task <id>', 'BAD_ARGS');
  const { task, approval } = approveTask({
    tasksDir: tasksDir(options),
    taskId,
    action: options.action,
    scope: options.scope,
    note: options.note,
  });
  printJson({ ok: true, approval, task });
}

function parseInputs(rawValues = []) {
  const inputs = {};
  for (const raw of rawValues) {
    const index = raw.indexOf('=');
    if (index <= 0) throw new UserError(`input должен быть в формате key=value, получено: "${raw}"`, 'BAD_ARGS');
    const key = raw.slice(0, index);
    const rawValue = raw.slice(index + 1);
    let value = rawValue;
    if (/^[[{]/.test(rawValue.trim())) {
      try {
        value = JSON.parse(rawValue);
      } catch {
        // Оставляем строкой: не все входы обязаны быть JSON.
      }
    }
    inputs[key] = value;
  }
  return inputs;
}

function cmdTransition(options) {
  const taskId = options.task;
  if (!taskId) throw new UserError('transition требует --task <id>', 'BAD_ARGS');
  if (!options.to) throw new UserError('transition требует --to <mode>', 'BAD_ARGS');
  const lib = loadLibrary(libraryRoot(options));
  const result = transitionTask({
    lib,
    tasksDir: tasksDir(options),
    taskId,
    toMode: options.to,
    reason: options.reason,
    approved: options.approved === true,
    area: options.area ?? null,
    inputs: parseInputs(options.input ?? []),
    grant: options.grant ?? null,
  });
  printJson({ ok: true, ...result });
}

function cmdTask(positionals, options) {
  const sub = positionals[1];
  const tDir = tasksDir(options);
  if (sub === 'list') {
    const tasks = listTasks(tDir).map((task) => ({
      id: task.id,
      project: task.project,
      mode: task.mode,
      stage: task.stage,
      status: task.status,
      updatedAt: task.updatedAt,
      pendingClarification: task.pendingClarification ?? null,
    }));
    printJson({ ok: true, count: tasks.length, tasks });
    return;
  }
  if (sub === 'show') {
    if (!options.task) throw new UserError('task show требует --task <id>', 'BAD_ARGS');
    printJson({ ok: true, task: loadTask(tDir, options.task) });
    return;
  }
  throw new UserError('Используйте: task list | task show --task <id>', 'BAD_ARGS');
}

function main(argv) {
  const { positionals, options } = parseArgv(argv);
  if (options.help || positionals.length === 0) {
    printHelp();
    return;
  }
  const command = positionals[0];
  switch (command) {
    case 'validate':
      cmdValidate(options);
      break;
    case 'projects':
      cmdProjects(options);
      break;
    case 'doctor':
      cmdDoctor(options);
      break;
    case 'init-project':
      cmdInitProject(options);
      break;
    case 'route':
      cmdRoute(positionals, options);
      break;
    case 'advance':
      cmdAdvance(options);
      break;
    case 'approve':
      cmdApprove(options);
      break;
    case 'transition':
      cmdTransition(options);
      break;
    case 'task':
      cmdTask(positionals, options);
      break;
    default:
      throw new UserError(`Неизвестная команда "${command}". Используйте --help.`, 'UNKNOWN_COMMAND');
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  const isKnown = error instanceof UserError || error instanceof RouteInputError;
  printJson(
    {
      ok: false,
      error: {
        code: isKnown ? error.code ?? 'ERROR' : 'INTERNAL_ERROR',
        message: error.message,
      },
    },
    isKnown ? 2 : 3,
  );
}
