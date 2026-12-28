import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { UserError } from './util.mjs';
import { loadEffectivePolicy, policyFile } from './policy.mjs';
import { ui } from './i18n.mjs';

export const RISK_LEVELS = new Set(['reversible', 'guarded']);
export const AREA_POLICIES = new Set(['required', 'project', 'optional']);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Не удалось прочитать JSON ${file}: ${error.message}`);
  }
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function relative(root, file) {
  return toPosix(path.relative(root, file));
}

function listChildDirs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(dir, entry.name))
    .sort();
}

function addCatalogEntry(entries, item, { dir, docPath, root }) {
  const relDir = relative(root, dir);
  if (entries[item.id]) {
    const previous = entries[item.id];
    previous._duplicateDirs = [...new Set([...(previous._duplicateDirs ?? [previous._dir]), relDir])];
    return;
  }
  entries[item.id] = {
    ...item,
    _dir: relDir,
    _docPath: relative(root, docPath),
    _hasDoc: fs.existsSync(docPath),
  };
}

/**
 * Загружает реестр режимов, пакетов качества, проектов и правил маршрутизации.
 * Структура на диске намеренно простая: JSON + Markdown, без внешних зависимостей.
 */
export function loadLibrary(libraryRoot) {
  const root = path.resolve(libraryRoot);
  const catalog = path.join(root, 'catalog');
  const routing = path.join(catalog, 'routing');

  const vocabulary = readJson(path.join(routing, 'vocabulary.json'));
  const matrix = readJson(path.join(routing, 'matrix.json'));
  const policy = readJson(path.join(routing, 'policy.json'));
  const elicitation = readJson(path.join(routing, 'elicitation.json'));
  const transitions = readJson(path.join(routing, 'transitions.json'));

  const modes = {};
  for (const dir of listChildDirs(path.join(catalog, 'modes'))) {
    const file = path.join(dir, 'mode.json');
    if (!fs.existsSync(file)) continue;
    const mode = readJson(file);
    addCatalogEntry(modes, mode, { dir, docPath: path.join(dir, 'MODE.md'), root });
  }

  const packs = {};
  for (const dir of listChildDirs(path.join(catalog, 'packs'))) {
    const file = path.join(dir, 'pack.json');
    if (!fs.existsSync(file)) continue;
    const pack = readJson(file);
    addCatalogEntry(packs, pack, { dir, docPath: path.join(dir, 'PACK.md'), root });
  }

  const projects = {};
  const projectsDir = path.join(catalog, 'projects');
  if (fs.existsSync(projectsDir)) {
    for (const name of fs.readdirSync(projectsDir).sort()) {
      if (!name.endsWith('.json') || name.startsWith('_')) continue;
      const file = path.join(projectsDir, name);
      const project = readJson(file);
      projects[project.id] = {
        ...project,
        _profilePath: relative(root, file),
      };
    }
  }

  const rulesets = {};
  for (const dir of listChildDirs(path.join(catalog, 'rulesets'))) {
    const file = path.join(dir, 'ruleset.json');
    if (!fs.existsSync(file)) continue;
    const ruleset = readJson(file);
    addCatalogEntry(rulesets, ruleset, { dir, docPath: path.join(dir, 'RULESET.md'), root });
  }

  const flows = {};
  for (const dir of listChildDirs(path.join(catalog, 'flows'))) {
    const file = path.join(dir, 'flow.json');
    if (!fs.existsSync(file)) continue;
    const flow = readJson(file);
    addCatalogEntry(flows, flow, { dir, docPath: path.join(dir, 'FLOW.md'), root });
  }

  return {
    root,
    vocabulary,
    matrix,
    policy,
    elicitation,
    transitions,
    modes,
    packs,
    projects,
    rulesets,
    flows,
  };
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value, { allowEmpty = true } = {}) {
  if (!Array.isArray(value) || value.some((item) => !isNonEmptyString(item))) return false;
  return allowEmpty || value.length > 0;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isSafeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || value.includes('\\') || path.isAbsolute(value)) return false;
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/**
 * Проверяет целостность реестра. Возвращает массив ошибок и предупреждений.
 * Проверку можно запустить на намеренно испорченных данных в тестах.
 */
export function validateLibrary(lib) {
  const errors = [];
  const warnings = [];
  const actions = lib.vocabulary?.actions ?? {};
  const objects = lib.vocabulary?.objects ?? {};

  if (!isPlainObject(actions) || Object.keys(actions).length === 0) {
    errors.push('vocabulary: actions должен быть непустым объектом');
  }
  if (!isPlainObject(objects) || Object.keys(objects).length === 0) {
    errors.push('vocabulary: objects должен быть непустым объектом');
  }
  for (const [kind, values] of [['action', actions], ['object', objects]]) {
    for (const [key, value] of Object.entries(values)) {
      if (!isPlainObject(value) || !isNonEmptyString(value.label)) {
        errors.push(`vocabulary: ${kind} "${key}" должен иметь label`);
        continue;
      }
      if (!isNonEmptyString(value.description)) {
        errors.push(`vocabulary: ${kind} "${key}" должен иметь описание (description)`);
      }
      if (!isStringArray(value.aliases, { allowEmpty: false })) {
        errors.push(`vocabulary: ${kind} "${key}" должен иметь непустой массив синонимов (aliases)`);
      }
      if (!isStringArray(value.examples, { allowEmpty: false })) {
        errors.push(`vocabulary: ${kind} "${key}" должен иметь непустой массив примеров (examples)`);
      }
      if (!isStringArray(value.antiExamples, { allowEmpty: false })) {
        errors.push(`vocabulary: ${kind} "${key}" должен иметь непустой массив антипримеров (antiExamples)`);
      }
      if (!isNonEmptyString(value.domain)) {
        errors.push(`vocabulary: ${kind} "${key}" должен иметь домен (domain)`);
      }
    }
  }

  const modes = lib.modes ?? {};
  const packs = lib.packs ?? {};
  const projects = lib.projects ?? {};
  for (const [kind, entries] of [['mode', modes], ['pack', packs], ['ruleset', lib.rulesets ?? {}], ['flow', lib.flows ?? {}]]) {
    for (const [id, entry] of Object.entries(entries)) {
      if (Array.isArray(entry?._duplicateDirs) && entry._duplicateDirs.length > 0) {
        errors.push(`${kind} ${id}: id повторяется в каталогах: ${entry._duplicateDirs.join(', ')}`);
      }
    }
  }

  // Режимы.
  for (const [id, mode] of Object.entries(modes)) {
    const prefix = `mode ${id}`;
    if (mode.id !== id) errors.push(`${prefix}: id не совпадает с ключом`);
    if (!isNonEmptyString(mode.title)) errors.push(`${prefix}: нет title`);
    if (!isNonEmptyString(mode.summary)) errors.push(`${prefix}: нет summary`);
    if (!RISK_LEVELS.has(mode.risk)) errors.push(`${prefix}: risk должен быть reversible или guarded`);
    if (!AREA_POLICIES.has(mode.areaPolicy)) {
      errors.push(`${prefix}: areaPolicy должен быть required, project или optional`);
    }
    if (!isStringArray(mode.permissions, { allowEmpty: false })) {
      errors.push(`${prefix}: permissions должен быть непустым массивом строк`);
    }
    if (mode.approvals !== undefined && !isStringArray(mode.approvals)) {
      errors.push(`${prefix}: approvals должен быть массивом строк`);
    }
    if (mode.requires !== undefined && !isStringArray(mode.requires)) {
      errors.push(`${prefix}: requires должен быть массивом строк`);
    }
    if (mode.relevantPacks !== undefined) {
      if (!isStringArray(mode.relevantPacks, { allowEmpty: false })) {
        errors.push(`${prefix}: relevantPacks должен быть непустым массивом строк`);
      } else {
        for (const packId of mode.relevantPacks) {
          if (!packs[packId]) errors.push(`${prefix}: relevantPacks ссылается на неизвестный пакет "${packId}"`);
        }
      }
    }
    if (!Array.isArray(mode.stages) || mode.stages.length === 0) {
      errors.push(`${prefix}: stages должен быть непустым массивом`);
    } else {
      const stageIds = new Set();
      for (const stage of mode.stages) {
        if (!isNonEmptyString(stage.id)) errors.push(`${prefix}: этап без id`);
        else if (stageIds.has(stage.id)) errors.push(`${prefix}: этап "${stage.id}" повторяется`);
        else stageIds.add(stage.id);
        if (!isNonEmptyString(stage.title)) errors.push(`${prefix}: этап "${stage.id}" без title`);
        if (!isNonEmptyString(stage.goal)) errors.push(`${prefix}: этап "${stage.id}" без goal`);
        if (stage.requiredEvidence !== undefined && !isStringArray(stage.requiredEvidence)) {
          errors.push(`${prefix}: requiredEvidence этапа "${stage.id}" должен быть массивом строк`);
        }
      }
    }
    if (!mode._hasDoc) errors.push(`${prefix}: не найден ${mode._docPath ?? 'MODE.md'}`);
    for (const requirement of mode.requires ?? []) {
      if (!lib.elicitation?.inputs?.[requirement]) {
        errors.push(`${prefix}: для requires "${requirement}" нет шаблона в elicitation.inputs`);
      }
    }
  }

  // Пакеты качества.
  for (const [id, pack] of Object.entries(packs)) {
    const prefix = `pack ${id}`;
    if (pack.id !== id) errors.push(`${prefix}: id не совпадает с ключом`);
    if (!isNonEmptyString(pack.title)) errors.push(`${prefix}: нет title`);
    if (!isNonEmptyString(pack.summary)) errors.push(`${prefix}: нет summary`);
    if (!isStringArray(pack.checks, { allowEmpty: false })) {
      errors.push(`${prefix}: checks должен быть непустым массивом строк`);
    }
    if (!pack._hasDoc) errors.push(`${prefix}: не найден ${pack._docPath ?? 'PACK.md'}`);
  }

  // Матрица маршрутизации.
  if (!Array.isArray(lib.matrix?.entries) || lib.matrix.entries.length === 0) {
    errors.push('matrix: entries должен быть непустым массивом');
  } else {
    const seenPairs = new Set();
    const mappedModes = new Set();
    const usedActions = new Set();
    const usedObjects = new Set();
    for (const entry of lib.matrix.entries) {
      const key = `${entry.action}|${entry.object}`;
      if (!actions[entry.action]) errors.push(`matrix: неизвестное действие "${entry.action}"`);
      else usedActions.add(entry.action);
      if (!objects[entry.object]) errors.push(`matrix: неизвестный объект "${entry.object}"`);
      else usedObjects.add(entry.object);
      if (!modes[entry.mode]) errors.push(`matrix: неизвестный режим "${entry.mode}"`);
      if (seenPairs.has(key)) errors.push(`matrix: пара "${key}" повторяется`);
      seenPairs.add(key);
      if (modes[entry.mode]) mappedModes.add(entry.mode);
    }
    for (const id of Object.keys(modes)) {
      if (!mappedModes.has(id)) errors.push(`matrix: режим "${id}" не привязан ни к одной паре action+object`);
    }
    for (const action of Object.keys(actions)) {
      if (!usedActions.has(action)) errors.push(`vocabulary: действие "${action}" не используется в matrix`);
    }
    for (const object of Object.keys(objects)) {
      if (!usedObjects.has(object)) errors.push(`vocabulary: объект "${object}" не используется в matrix`);
    }
  }

  // Переходы между режимами.
  for (const [from, targets] of Object.entries(lib.transitions ?? {})) {
    if (from.startsWith('_')) continue;
    if (!modes[from]) {
      errors.push(`transitions: неизвестный исходный режим "${from}"`);
      continue;
    }
    if (!isPlainObject(targets)) {
      errors.push(`transitions: для "${from}" ожидается объект`);
      continue;
    }
    for (const [to, rule] of Object.entries(targets)) {
      if (!modes[to]) errors.push(`transitions: "${from}" ссылается на неизвестный режим "${to}"`);
      if (!isPlainObject(rule)) {
        errors.push(`transitions: правило "${from}" -> "${to}" должно быть объектом`);
        continue;
      }
      if (!isNonEmptyString(rule.reason)) {
        errors.push(`transitions: правило "${from}" -> "${to}" должно иметь непустую reason`);
      }
      if (modes[from] && modes[to]) {
        const fromWrites = (modes[from].permissions ?? []).includes('write');
        const toWrites = (modes[to].permissions ?? []).includes('write');
        if (!fromWrites && toWrites && rule.requiresApproval !== true) {
          errors.push(`transitions: переход "${from}" -> "${to}" из режима без права write в изменяющий режим должен иметь requiresApproval: true`);
        }
      }
    }
  }

  // Проекты.
  const directoryNames = new Map();
  for (const [id, project] of Object.entries(projects)) {
    const prefix = `project ${id}`;
    if (project.id !== id) errors.push(`${prefix}: id не совпадает с ключом`);
    if (!isNonEmptyString(project.title)) errors.push(`${prefix}: нет title`);
    if (!isNonEmptyString(project.summary)) errors.push(`${prefix}: нет summary`);
    if (!isStringArray(project.directoryNames, { allowEmpty: false })) {
      errors.push(`${prefix}: directoryNames должен быть непустым массивом строк`);
    } else {
      for (const name of project.directoryNames) {
        if (directoryNames.has(name)) errors.push(`${prefix}: directoryName "${name}" уже занят проектом ${directoryNames.get(name)}`);
        else directoryNames.set(name, id);
      }
    }
    if (!isStringArray(project.qualityPacks, { allowEmpty: false })) {
      errors.push(`${prefix}: qualityPacks должен быть непустым массивом строк`);
    } else {
      for (const packId of project.qualityPacks) {
        if (!packs[packId]) errors.push(`${prefix}: неизвестный пакет качества "${packId}"`);
      }
    }
    if (!Array.isArray(project.areas) || project.areas.length === 0) {
      errors.push(`${prefix}: areas должен быть непустым массивом`);
    } else {
      const areaIds = new Set();
      for (const area of project.areas) {
        if (!isNonEmptyString(area.id)) errors.push(`${prefix}: область без id`);
        else if (areaIds.has(area.id)) errors.push(`${prefix}: область "${area.id}" повторяется`);
        else areaIds.add(area.id);
        if (!isNonEmptyString(area.title)) errors.push(`${prefix}: область "${area.id}" без title`);
        if (!isStringArray(area.paths ?? [])) errors.push(`${prefix}: paths области "${area.id}" должен быть массивом строк`);
        if (area.keywords !== undefined && !isStringArray(area.keywords)) {
          errors.push(`${prefix}: keywords области "${area.id}" должен быть массивом строк`);
        }
        if (!isStringArray(area.qualityPacks, { allowEmpty: false })) {
          errors.push(`${prefix}: qualityPacks области "${area.id}" должен быть непустым массивом строк`);
        } else {
          for (const packId of area.qualityPacks) {
            if (!packs[packId]) errors.push(`${prefix}: область "${area.id}" ссылается на неизвестный пакет "${packId}"`);
          }
        }
      }
    }
    if (!isPlainObject(project.glossary)) errors.push(`${prefix}: glossary должен быть объектом`);
    if (!isPlainObject(project.commands)) errors.push(`${prefix}: commands должен быть объектом`);
    if (!isStringArray(project.criticalScenarios ?? [])) errors.push(`${prefix}: criticalScenarios должен быть массивом строк`);
    if (!isStringArray(project.constraints ?? [])) errors.push(`${prefix}: constraints должен быть массивом строк`);
    if (!isStringArray(project.requiredRules ?? [])) errors.push(`${prefix}: requiredRules должен быть массивом строк`);
    if (project.gitRemoteNames !== undefined && !isStringArray(project.gitRemoteNames)) {
      errors.push(`${prefix}: gitRemoteNames должен быть массивом строк`);
    }
    if (!isPlainObject(project.approvalPolicy)) {
      errors.push(`${prefix}: approvalPolicy должен быть объектом`);
    } else {
      if (typeof project.approvalPolicy.ownerGate !== 'boolean') {
        errors.push(`${prefix}: approvalPolicy.ownerGate должен быть boolean`);
      }
      if (!isStringArray(project.approvalPolicy.requiresApprovalFor ?? [])) {
        errors.push(`${prefix}: approvalPolicy.requiresApprovalFor должен быть массивом строк`);
      }
      if (project.approvalPolicy.reusableCommands !== undefined && !isStringArray(project.approvalPolicy.reusableCommands)) {
        errors.push(`${prefix}: approvalPolicy.reusableCommands должен быть массивом строк`);
      }
      if (!isNonEmptyString(project.approvalPolicy.notes)) {
        errors.push(`${prefix}: approvalPolicy.notes должен быть непустой строкой`);
      }
    }
    if (project.guards !== undefined) {
      if (!Array.isArray(project.guards)) {
        errors.push(`${prefix}: guards должен быть массивом`);
      } else {
        const guardIds = new Set();
        for (const guard of project.guards) {
          const gp = `${prefix} guard ${guard?.id ?? '?'}`;
          if (!isPlainObject(guard)) {
            errors.push(`${gp}: должен быть объектом`);
            continue;
          }
          if (!isNonEmptyString(guard.id)) errors.push(`${gp}: нет id`);
          else if (guardIds.has(guard.id)) errors.push(`${gp}: id повторяется`);
          else guardIds.add(guard.id);
          if (!isStringArray(guard.modes, { allowEmpty: false })) {
            errors.push(`${gp}: modes должен быть непустым массивом`);
          } else {
            for (const modeId of guard.modes) {
              if (modeId !== '*' && !modes[modeId]) errors.push(`${gp}: неизвестный режим "${modeId}"`);
            }
          }
          if (!guard.requiredInput && !guard.requiredEvidence) {
            errors.push(`${gp}: нужен requiredInput или requiredEvidence`);
          }
          if (guard.requiredInput !== undefined) {
            if (!isNonEmptyString(guard.requiredInput)) {
              errors.push(`${gp}: requiredInput должен быть непустой строкой`);
            } else if (!lib.elicitation?.inputs?.[guard.requiredInput]) {
              errors.push(`${gp}: для requiredInput "${guard.requiredInput}" нет шаблона в elicitation.inputs`);
            }
            if (guard.pattern !== undefined) {
              if (!isNonEmptyString(guard.pattern)) errors.push(`${gp}: pattern должен быть непустой строкой`);
              else {
                try {
                  new RegExp(guard.pattern);
                } catch {
                  errors.push(`${gp}: pattern не является корректным регулярным выражением`);
                }
              }
            }
          }
          if (guard.requiredEvidence !== undefined) {
            if (!isStringArray(guard.requiredEvidence, { allowEmpty: false })) {
              errors.push(`${gp}: requiredEvidence должен быть непустым массивом строк`);
            }
            if (!isNonEmptyString(guard.stage)) {
              errors.push(`${gp}: для requiredEvidence нужен stage`);
            } else if (Array.isArray(guard.modes)) {
              if (guard.modes.includes('*')) {
                errors.push(`${gp}: requiredEvidence нельзя применять с modes: ["*"] — укажите конкретные режимы`);
              } else {
                for (const modeId of guard.modes) {
                  const mode = modes[modeId];
                  if (mode && !(mode.stages ?? []).some((stage) => stage.id === guard.stage)) {
                    errors.push(`${gp}: у режима "${modeId}" нет этапа "${guard.stage}"`);
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // Внешние и проектные правила (rulesets) и флоу их композиции.
  const rulesets = lib.rulesets ?? {};
  const flows = lib.flows ?? {};
  const ruleEvidenceKeys = new Map();
  for (const [id, ruleset] of Object.entries(rulesets)) {
    const prefix = `ruleset ${id}`;
    if (ruleset.id !== id) errors.push(`${prefix}: id не совпадает с ключом`);
    if (!isNonEmptyString(ruleset.title)) errors.push(`${prefix}: нет title`);
    if (!isNonEmptyString(ruleset.summary)) errors.push(`${prefix}: нет summary`);
    if (!ruleset._hasDoc) errors.push(`${prefix}: не найден ${ruleset._docPath ?? 'RULESET.md'}`);
    const source = ruleset.source;
    if (!isPlainObject(source)) {
      errors.push(`${prefix}: source должен быть объектом`);
    } else {
      if (typeof source.url !== 'string' || !/^https:\/\//.test(source.url)) errors.push(`${prefix}: source.url должен быть https-ссылкой`);
      if (source.title !== undefined && !isNonEmptyString(source.title)) errors.push(`${prefix}: source.title должен быть непустой строкой`);
      for (const field of ['edition', 'retrievedAt']) {
        if (!isCalendarDate(source[field])) errors.push(`${prefix}: source.${field} должен быть датой YYYY-MM-DD`);
      }
    }
    if (!isCalendarDate(ruleset.reviewDueAt)) {
      errors.push(`${prefix}: reviewDueAt должен быть датой YYYY-MM-DD`);
    } else if (isCalendarDate(source?.retrievedAt) && ruleset.reviewDueAt < source.retrievedAt) {
      errors.push(`${prefix}: reviewDueAt раньше source.retrievedAt`);
    }
    if (!Array.isArray(ruleset.rules) || ruleset.rules.length === 0) {
      errors.push(`${prefix}: rules должен быть непустым массивом`);
    } else {
      const ruleIds = new Set();
      const keys = new Set();
      for (const rule of ruleset.rules) {
        if (!isPlainObject(rule)) {
          errors.push(`${prefix}: правило должно быть объектом`);
          continue;
        }
        const rp = `${prefix} rule ${rule.id ?? '?'}`;
        if (!isNonEmptyString(rule.id)) errors.push(`${rp}: нет id`);
        else if (ruleIds.has(rule.id)) errors.push(`${rp}: id повторяется`);
        else ruleIds.add(rule.id);
        if (!isNonEmptyString(rule.title)) errors.push(`${rp}: нет title`);
        if (!['machine', 'human', 'mixed'].includes(rule.kind)) errors.push(`${rp}: kind должен быть machine|human|mixed`);
        if (!isNonEmptyString(rule.requirement)) errors.push(`${rp}: нет requirement`);
        if (!isStringArray(rule.evidenceKeys, { allowEmpty: false })) {
          errors.push(`${rp}: evidenceKeys должен быть непустым массивом строк`);
        } else {
          for (const key of rule.evidenceKeys) keys.add(key);
        }
        if (rule.sourceSection !== undefined && !isNonEmptyString(rule.sourceSection)) {
          errors.push(`${rp}: sourceSection должен быть непустой строкой`);
        }
      }
      ruleEvidenceKeys.set(id, keys);
    }
  }

  for (const [id, flow] of Object.entries(flows)) {
    const prefix = `flow ${id}`;
    if (flow.id !== id) errors.push(`${prefix}: id не совпадает с ключом`);
    if (!isNonEmptyString(flow.title)) errors.push(`${prefix}: нет title`);
    if (!isNonEmptyString(flow.summary)) errors.push(`${prefix}: нет summary`);
    if (!/^\d+\.\d+\.\d+$/.test(String(flow.version ?? ''))) errors.push(`${prefix}: version должен быть semver`);
    if (flow.risk !== undefined && !RISK_LEVELS.has(flow.risk)) errors.push(`${prefix}: risk должен быть reversible или guarded`);
    if (!isStringArray(flow.modes, { allowEmpty: false })) {
      errors.push(`${prefix}: modes должен быть непустым массивом строк`);
    } else {
      for (const modeId of flow.modes) {
        if (!modes[modeId]) errors.push(`${prefix}: неизвестный режим "${modeId}"`);
      }
    }
    const flowRulesets = flow.rulesets ?? [];
    if (!isStringArray(flowRulesets)) {
      errors.push(`${prefix}: rulesets должен быть массивом строк`);
    } else {
      for (const rulesetId of flowRulesets) {
        if (!rulesets[rulesetId]) errors.push(`${prefix}: неизвестный ruleset "${rulesetId}"`);
      }
    }
    if (!flow._hasDoc) errors.push(`${prefix}: не найден ${flow._docPath ?? 'FLOW.md'}`);
    if (flow.templates !== undefined) {
      if (!isStringArray(flow.templates)) {
        errors.push(`${prefix}: templates должен быть массивом строк`);
      } else {
        const base = path.resolve(lib.root ?? '.', flow._dir ?? '');
        const realBase = fs.existsSync(base) ? fs.realpathSync(base) : base;
        for (const template of flow.templates) {
          if (!isSafeRelativePath(template)) {
            errors.push(`${prefix}: недопустимый путь шаблона "${template}"`);
            continue;
          }
          const full = path.resolve(base, ...template.split('/'));
          if (full !== base && !full.startsWith(`${base}${path.sep}`)) {
            errors.push(`${prefix}: шаблон "${template}" выходит за пределы каталога флоу`);
          } else if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
            errors.push(`${prefix}: шаблон "${template}" не найден`);
          } else {
            const realFull = fs.realpathSync(full);
            if (realFull !== realBase && !realFull.startsWith(`${realBase}${path.sep}`)) {
              errors.push(`${prefix}: шаблон "${template}" выходит за пределы каталога флоу`);
            }
          }
        }
      }
    }
    if (!Array.isArray(flow.stages) || flow.stages.length === 0) {
      errors.push(`${prefix}: stages должен быть непустым массивом`);
    } else {
      const stageIds = new Set();
      const evidenceKeys = new Set();
      let previousStageMode = null;
      for (const stage of flow.stages) {
        const sp = `${prefix} stage ${stage?.id ?? '?'}`;
        if (!isPlainObject(stage)) {
          errors.push(`${sp}: должен быть объектом`);
          continue;
        }
        if (!isNonEmptyString(stage.id)) errors.push(`${sp}: нет id`);
        else if (stageIds.has(stage.id)) errors.push(`${sp}: id повторяется`);
        else stageIds.add(stage.id);
        if (!isNonEmptyString(stage.title)) errors.push(`${sp}: нет title`);
        if (!isNonEmptyString(stage.goal)) errors.push(`${sp}: нет goal`);
        if (stage.mode !== undefined) {
          if (!isNonEmptyString(stage.mode)) errors.push(`${sp}: mode должен быть непустой строкой`);
          else if (!modes[stage.mode]) errors.push(`${sp}: неизвестный режим "${stage.mode}"`);
        }
        const currentStageMode = stage.mode ?? previousStageMode;
        if (previousStageMode && currentStageMode && currentStageMode !== previousStageMode) {
          const transition = lib.transitions?.[previousStageMode]?.[currentStageMode];
          if (!transition || !isNonEmptyString(transition.reason)) {
            errors.push(`${prefix} stage ${stage.id}: нет перехода "${previousStageMode}" -> "${currentStageMode}" в transitions`);
          }
        }
        if (currentStageMode) previousStageMode = currentStageMode;
        if (!isStringArray(stage.requiredEvidence, { allowEmpty: false })) {
          errors.push(`${sp}: requiredEvidence должен быть непустым массивом строк`);
        } else if (new Set(stage.requiredEvidence).size !== stage.requiredEvidence.length) {
          errors.push(`${sp}: requiredEvidence содержит дубли`);
        } else {
          for (const key of stage.requiredEvidence) evidenceKeys.add(key);
        }
        if (stage.approvals !== undefined && !isStringArray(stage.approvals)) {
          errors.push(`${sp}: approvals должен быть массивом строк`);
        }
        if (stage.rulesets !== undefined) {
          if (!isStringArray(stage.rulesets)) {
            errors.push(`${sp}: rulesets должен быть массивом строк`);
          } else {
            for (const rulesetId of stage.rulesets) {
              if (!rulesets[rulesetId]) errors.push(`${sp}: неизвестный ruleset "${rulesetId}"`);
            }
          }
        }
      }
      for (const rulesetId of Array.isArray(flowRulesets) ? flowRulesets : []) {
        const keys = ruleEvidenceKeys.get(rulesetId);
        if (!keys) continue;
        for (const key of keys) {
          if (!evidenceKeys.has(key)) {
            errors.push(`${prefix}: ruleset "${rulesetId}" требует evidence "${key}", но ни один этап флоу его не собирает`);
          }
        }
      }
    }
  }

  // Политика и шаблоны уточнений.
  const policy = lib.policy ?? {};
  for (const key of ['autoProceedConfidence', 'midConfidence', 'maxClarificationRounds']) {
    if (typeof policy[key] !== 'number' || policy[key] < 0) errors.push(`policy: ${key} должен быть неотрицательным числом`);
  }
  if (policy.autoProceedConfidence < policy.midConfidence) {
    errors.push('policy: autoProceedConfidence не может быть меньше midConfidence');
  }
  if (!Number.isInteger(policy.maxClarificationOptions) || policy.maxClarificationOptions < 2) {
    errors.push('policy: maxClarificationOptions должен быть целым числом >= 2');
  }
  if (!Number.isInteger(policy.maxClarificationRounds) || policy.maxClarificationRounds < 0) {
    errors.push('policy: maxClarificationRounds должен быть целым числом >= 0');
  }
  if (policy.evidence !== undefined) {
    if (!isPlainObject(policy.evidence)) {
      errors.push('policy: evidence должен быть объектом');
    } else {
      if (!Number.isInteger(policy.evidence.minTextLength) || policy.evidence.minTextLength < 1) {
        errors.push('policy: evidence.minTextLength должен быть целым числом >= 1');
      }
      if (!isStringArray(policy.evidence.rejectValues ?? [])) {
        errors.push('policy: evidence.rejectValues должен быть массивом строк');
      }
    }
  }
  const questions = lib.elicitation?.questions ?? {};
  for (const key of ['intent', 'action', 'object', 'area']) {
    if (!isNonEmptyString(questions[key])) errors.push(`elicitation.questions: нет "${key}"`);
  }
  if (!isPlainObject(lib.elicitation?.inputs)) errors.push('elicitation.inputs должен быть объектом');

  // Полезные предупреждения, не ломающие загрузку.
  for (const project of Object.values(projects)) {
    for (const packId of project.qualityPacks ?? []) {
      const usedByArea = (project.areas ?? []).some((area) => (area.qualityPacks ?? []).includes(packId));
      if (!usedByArea) warnings.push(`project ${project.id}: пакет "${packId}" не привязан ни к одной области`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function assertValidLibrary(lib) {
  const report = validateLibrary(lib);
  if (!report.ok) {
    throw new Error(`Реестр невалиден:\n- ${report.errors.join('\n- ')}`);
  }
  return report;
}

/**
 * Проверяет, что пути областей из профиля проекта существуют в указанном корне.
 * Это базовая защита от устаревших профилей; команды и документация проверяются отдельно.
 */
export function checkProjectPaths(lib, projectId, rootDir, { lang = 'ru' } = {}) {
  const project = ownValue(lib.projects, projectId);
  if (!project) {
    throw new Error(ui(lang,
      `Неизвестный проект "${projectId}". Доступно: ${Object.keys(lib.projects ?? {}).join(', ') || '(реестр пуст)'}`,
      `Unknown project "${projectId}". Available: ${Object.keys(lib.projects ?? {}).join(', ') || '(empty registry)'}`));
  }
  const root = path.resolve(rootDir);
  const errors = [];
  const warnings = [];
  const checks = [];
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return {
      ok: false,
      project: projectId,
      root,
      checks,
      errors: [ui(lang,
        `Корень проекта не найден или не является каталогом: ${root}`,
        `Project root not found or is not a directory: ${root}`)],
      warnings,
    };
  }
  for (const area of project.areas ?? []) {
    for (const relPath of area.paths ?? []) {
      const normalized = toPosix(relPath);
      const absolute = path.join(root, ...normalized.split('/'));
      const exists = fs.existsSync(absolute);
      checks.push({ area: area.id, path: normalized, exists });
      if (!exists) errors.push(ui(lang,
        `project ${projectId}: путь области "${area.id}" не найден: ${normalized}`,
        `project ${projectId}: area "${area.id}" path not found: ${normalized}`));
    }
  }
  for (const [commandId, command] of Object.entries(project.commands ?? {})) {
    const validId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(commandId);
    const validCommand = typeof command === 'string' && command.trim().length > 0 && command.length <= 8000 && !command.includes('\0');
    checks.push({ kind: 'command', command: commandId, exists: validId && validCommand });
    if (!validId) errors.push(ui(lang,
      `project ${projectId}: некорректный id команды "${commandId}"`,
      `project ${projectId}: invalid command id "${commandId}"`));
    if (!validCommand) errors.push(ui(lang,
      `project ${projectId}: команда "${commandId}" должна быть непустой строкой до 8000 символов без NUL`,
      `project ${projectId}: command "${commandId}" must be a non-empty string up to 8000 chars without NUL`));
  }
  const policyFile = path.join(root, '.agent', 'modes', 'policy.json');
  if (fs.existsSync(policyFile)) {
    try {
      loadEffectivePolicy(root);
      checks.push({ kind: 'policy', path: '.agent/modes/policy.json', exists: true });
    } catch (error) {
      checks.push({ kind: 'policy', path: '.agent/modes/policy.json', exists: false });
      errors.push(ui(lang,
        `project ${projectId}: policy.json невалиден: ${error instanceof Error ? error.message : String(error)}`,
        `project ${projectId}: policy.json is invalid: ${error instanceof Error ? error.message : String(error)}`));
    }
  } else {
    warnings.push(ui(lang,
      `project ${projectId}: .agent/modes/policy.json не задан — используются default policy`,
      `project ${projectId}: .agent/modes/policy.json is not set — default policy is used`));
  }
  const localProfile = path.join(root, '.agent', 'modes', 'profile.json');
  if (!fs.existsSync(localProfile)) {
    warnings.push(ui(lang,
      `project ${projectId}: локальный .agent/modes/profile.json не найден — используется каталог/внешний профиль`,
      `project ${projectId}: local .agent/modes/profile.json not found — catalog/external profile is used`));
  }
  if (checks.length === 0) {
    warnings.push(ui(lang,
      `project ${projectId}: в профиле не описаны пути областей`,
      `project ${projectId}: the profile does not describe any area paths`));
  }
  return { ok: errors.length === 0, project: projectId, root, checks, errors, warnings };
}

function findUp(startDir, relativePath) {
  let dir = path.resolve(startDir);
  for (;;) {
    const candidate = path.join(dir, relativePath);
    if (fs.existsSync(candidate)) return { dir, path: candidate };
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function normalizeRepoName(value) {
  const trimmed = String(value).trim().replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  const base = trimmed.split(/[\\/]/).pop() ?? '';
  return base.replace(/\.git$/i, '').toLowerCase();
}

function readProjectMarker(file) {
  let parsed;
  try {
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 1024 * 1024) {
      throw new Error('файл маркера должен быть обычным файлом до 1 МиБ');
    }
    parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Не удалось прочитать маркер проекта ${file}: ${error.message}`, 'BAD_PROJECT_MARKER');
  }
  if (!parsed || typeof parsed.project !== 'string' || !parsed.project.trim()) {
    throw new UserError(`Маркер проекта ${file} должен содержать поле "project"`, 'BAD_PROJECT_MARKER');
  }
  return parsed.project.trim();
}

function matchDirectoryName(lib, name) {
  const base = String(name ?? '').toLowerCase();
  if (!base) return null;
  for (const project of Object.values(lib.projects ?? {})) {
    if ((project.directoryNames ?? []).some((item) => item.toLowerCase() === base)) return project;
  }
  return null;
}

function matchGitRemote(lib, remote) {
  const name = normalizeRepoName(remote);
  if (!name) return null;
  for (const project of Object.values(lib.projects ?? {})) {
    const hints = [...(project.gitRemoteNames ?? []), ...(project.directoryNames ?? [])]
      .map((item) => item.toLowerCase())
      .filter(Boolean);
    if (hints.includes(name)) return project;
  }
  return null;
}

/**
 * Определяет проект по рабочему каталогу. Поддерживает:
 * 1) AGENT_MODES_PROJECT; 2) маркер .agent/modes/project.json вверх по дереву
 * (работает в worktree, потому что файл лежит в репозитории);
 * 3) git remote origin и имя корня репозитория; 4) имя каталога как запасной вариант.
 */
export function projectProfileFile(rootDir) {
  return path.join(path.resolve(rootDir), '.agent', 'modes', 'profile.json');
}

/**
 * Подмешивает профиль проекта в библиотеку. Явный путь из
 * AGENT_MODES_PROFILE имеет приоритет (удобно для worktree/BB); иначе
 * используется <root>/.agent/modes/profile.json.
 */
function rootMatchesProfile(profile, rootDir) {
  const root = path.resolve(rootDir);
  const dirName = path.basename(root).toLowerCase();
  if (Array.isArray(profile.directoryNames) && profile.directoryNames.some((name) => String(name).toLowerCase() === dirName)) return true;
  try {
    const pkgFile = path.join(root, 'package.json');
    const lstat = fs.lstatSync(pkgFile);
    if (!lstat.isSymbolicLink() && lstat.isFile() && lstat.size <= 1024 * 1024) {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8').replace(/^\uFEFF/, ''));
      if (typeof pkg?.name === 'string' && pkg.name.trim() === profile.id) return true;
    }
  } catch {
    // package.json отсутствует или повреждён — проверяем другие признаки.
  }
  try {
    const result = spawnSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
    });
    if (result.status === 0) {
      const url = String(result.stdout ?? '').trim().toLowerCase();
      if (url && Array.isArray(profile.gitRemoteNames) && profile.gitRemoteNames.some((name) => url.includes(String(name).toLowerCase()))) return true;
    }
  } catch {
    // git недоступен — признаков принадлежности не найдено.
  }
  return false;
}

export function withLocalProjectProfile(lib, rootDir) {
  const root = path.resolve(rootDir);
  const override = typeof process.env.AGENT_MODES_PROFILE === 'string' && process.env.AGENT_MODES_PROFILE.trim()
    ? process.env.AGENT_MODES_PROFILE.trim()
    : null;
  const profileScope = String(process.env.AGENT_MODES_PROFILE_SCOPE ?? 'strict').trim().toLowerCase();
  if (!['strict', 'off'].includes(profileScope)) {
    throw new UserError('AGENT_MODES_PROFILE_SCOPE должен быть strict или off', 'BAD_ARGS');
  }
  const file = override ? path.resolve(override) : projectProfileFile(root);
  if (!fs.existsSync(file)) return lib;
  let profile;
  try {
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 4 * 1024 * 1024) {
      throw new Error('профиль должен быть обычным файлом до 4 МиБ');
    }
    profile = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Не удалось прочитать профиль проекта ${file}: ${error.message}`, 'INVALID_PROJECT_PROFILE');
  }
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) || typeof profile.id !== 'string' || !profile.id.trim()) {
    throw new UserError(`Профиль проекта ${file} должен быть объектом с непустым id`, 'INVALID_PROJECT_PROFILE');
  }
  if (override && profileScope === 'strict' && !rootMatchesProfile(profile, root)) {
    throw new UserError(
      `Профиль "${profile.id}" из AGENT_MODES_PROFILE не относится к корню ${root}: совпадения по directoryNames, gitRemoteNames или package.json нет. Запустите MCP/CLI в репозитории или worktree этого проекта либо явно задайте AGENT_MODES_PROFILE_SCOPE=off.`,
      'PROJECT_SCOPE_MISMATCH',
    );
  }
  const relToRoot = path.relative(root, path.resolve(file));
  const insideRoot = relToRoot && !relToRoot.startsWith('..') && !path.isAbsolute(relToRoot);
  const localProfile = {
    ...profile,
    _profilePath: insideRoot ? relToRoot.split(path.sep).join('/') : path.resolve(file),
  };
  const merged = {
    ...lib,
    projects: { ...lib.projects, [profile.id]: localProfile },
    _localProfileId: profile.id,
    _localProfileRoot: root,
  };
  const report = validateLibrary(merged);
  if (!report.ok) {
    throw new UserError(
      `Профиль проекта ${file} невалиден: ${report.errors.join('; ')}`,
      'INVALID_PROJECT_PROFILE',
    );
  }
  return merged;
}

function sanitizeProjectId(value) {
  const id = String(value ?? '').trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return id || 'local-project';
}

function assertSafeRepoWriteTarget(root, target) {
  const realRoot = fs.realpathSync(path.resolve(root));
  let current = path.resolve(target);
  while (true) {
    try {
      const lstat = fs.lstatSync(current);
      if (lstat.isSymbolicLink()) {
        throw new UserError(`Путь ${target} проходит через символическую ссылку; запись отменена.`, 'PATH_OUTSIDE_ROOT');
      }
    } catch (error) {
      if (error instanceof UserError) throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  let ancestor = path.dirname(path.resolve(target));
  while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
  const realAncestor = fs.realpathSync(ancestor);
  const canonical = path.join(realAncestor, path.relative(ancestor, path.resolve(target)));
  if (canonical !== realRoot && !canonical.startsWith(`${realRoot}${path.sep}`)) {
    throw new UserError(`Путь ${target} выходит за пределы корня проекта; запись отменена.`, 'PATH_OUTSIDE_ROOT');
  }
  return canonical;
}

/**
 * Создаёт стартовую .agent/modes/policy.json для авто-профиля: exec.allow
 * получает ключи команд профиля, чтобы `exec_command test` не падал
 * POLICY_DENIED (not_in_allowlist) сразу после авто-создания профиля.
 * Существующую политику не перезаписывает.
 */
export function ensureLocalProfilePolicy({ rootDir = process.cwd(), profile = null, dryRun = false } = {}) {
  const root = path.resolve(rootDir);
  const file = policyFile(root);
  if (fs.existsSync(file)) {
    return { ok: true, created: false, dryRun: Boolean(dryRun), path: file, reason: 'EXISTS', allow: [] };
  }
  let data = profile;
  if (!data) {
    try {
      data = JSON.parse(fs.readFileSync(projectProfileFile(root), 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      return { ok: true, created: false, dryRun: Boolean(dryRun), path: file, reason: 'NO_PROFILE', allow: [] };
    }
  }
  const rawCommands = data && typeof data.commands === 'object' && data.commands && !Array.isArray(data.commands)
    ? data.commands
    : {};
  const allow = Object.keys(rawCommands).filter((key) => typeof key === 'string' && key.trim()).sort();
  if (allow.length === 0) {
    return { ok: true, created: false, dryRun: Boolean(dryRun), path: file, reason: 'NO_COMMANDS', allow };
  }
  assertSafeRepoWriteTarget(root, file);
  if (!dryRun) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    const fd = fs.openSync(
      tmp,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    try {
      fs.writeFileSync(fd, `${JSON.stringify({ exec: { allow } }, null, 2)}\n`, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  }
  return { ok: true, created: !dryRun, wouldCreate: true, dryRun: Boolean(dryRun), path: file, allow };
}

export function initLocalProfile({ rootDir = process.cwd(), projectId = null, dryRun = false } = {}) {
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new UserError(`Корень проекта не найден: ${root}`, 'NO_PROJECT');
  }
  const target = projectProfileFile(root);
  assertSafeRepoWriteTarget(root, target);
  if (fs.existsSync(target)) {
    let existing = null;
    try {
      const lstat = fs.lstatSync(target);
      if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > 4 * 1024 * 1024) {
        throw new Error('профиль должен быть обычным файлом');
      }
      existing = JSON.parse(fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      throw new UserError(`Существующий профиль ${target} повреждён; исправьте его вручную`, 'INVALID_PROJECT_PROFILE');
    }
    const policy = ensureLocalProfilePolicy({ rootDir: root, profile: existing, dryRun });
    return { ok: true, created: false, dryRun, path: target, projectId: existing.id ?? null, policy };
  }
  let pkg = {};
  let hasPackageJson = false;
  try {
    const pkgFile = path.join(root, 'package.json');
    const lstat = fs.lstatSync(pkgFile);
    if (!lstat.isSymbolicLink() && lstat.isFile() && lstat.size <= 1024 * 1024) {
      pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8').replace(/^\uFEFF/, ''));
      hasPackageJson = true;
    }
  } catch {
    hasPackageJson = false;
  }
  const baseName = path.basename(root);
  const id = sanitizeProjectId(projectId ?? pkg.name ?? baseName);
  const gitRemoteNames = [];
  try {
    const result = spawnSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8', timeout: 2000, windowsHide: true });
    if (result.status === 0) {
      const url = String(result.stdout ?? '').trim();
      const name = url.split(/[\\/:]/).filter(Boolean).pop()?.replace(/\.git$/i, '');
      if (name) gitRemoteNames.push(name);
    }
  } catch {
    // git недоступен — только directoryNames.
  }
  const commands = {};
  if (hasPackageJson && pkg.scripts && typeof pkg.scripts === 'object') {
    const standard = ['validate', 'test', 'eval', 'lint', 'typecheck', 'build', 'check', 'dev', 'start', 'publish', 'deploy'];
    for (const name of standard) {
      if (typeof pkg.scripts[name] !== 'string') continue;
      commands[name] = name === 'test' ? 'npm test' : name === 'start' ? 'npm start' : `npm run ${name}`;
    }
    for (const [name, script] of Object.entries(pkg.scripts)) {
      if (typeof script !== 'string') continue;
      const key = name.replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
      if (commands[key]) continue;
      commands[key] = `npm run ${name}`;
    }
    for (const [wanted, pattern] of [['publish', /^publish(?:[:._-]|$)/i], ['deploy', /^deploy(?:[:._-]|$)/i]]) {
      if (commands[wanted]) continue;
      const match = Object.keys(pkg.scripts).find((name) => pattern.test(name) && typeof pkg.scripts[name] === 'string');
      if (match) commands[wanted] = `npm run ${match}`;
    }
    // Авто-профиль всегда даёт publish/deploy как именованные команды, чтобы
    // шлюз мог маршрутизировать их в publish_command/deploy_command после approval.
    if (!commands.publish) commands.publish = 'npm run publish';
    if (!commands.deploy) commands.deploy = 'npm run deploy';
  }
  const qualityPacks = hasPackageJson ? ['node-cli'] : ['content'];
  const profile = {
    id,
    title: pkg.description ? `${id} — ${String(pkg.description).slice(0, 80)}` : id,
    summary: `Локальный автопрофиль для ${root}; создан ModeSmith init-profile. Отредактируйте области, команды и правила под проект.`,
    directoryNames: [baseName],
    gitRemoteNames,
    qualityPacks,
    areas: [
      {
        id: 'root',
        title: 'Основная область проекта',
        paths: ['.'],
        qualityPacks,
        keywords: [],
      },
    ],
    approvalPolicy: {
      ownerGate: true,
      requiresApprovalFor: ['write', 'delete', 'git', 'network', 'publish', 'secrets'],
      notes: 'Автопрофиль: запись, удаление, git, сеть, публикация и секреты требуют подтверждения владельца; разрешённые policy.exec.allow локальные команды запускаются без отдельного approval.',
    },
    guards: [],
    glossary: {
      профиль: 'Локальный профиль проекта, созданный автоматически и не коммитящийся в публичный репозиторий.',
    },
    commands,
    criticalScenarios: [
      'Изменения подтверждаются прохождением команд проверки из commands.',
      'Секреты и персональные данные не попадают в код, логи и отчёты.',
    ],
    constraints: [
      'Профиль создан автоматически; проверьте области, пакеты качества и команды.',
      'Секреты не коммитятся; побочные действия — после подтверждения владельца.',
    ],
    requiredRules: [
      'Перед работой прочитать правила проекта и актуальное состояние задачи.',
      'После изменений прогнать доступные команды проверки.',
    ],
  };
  if (!dryRun) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  }
  const policy = ensureLocalProfilePolicy({ rootDir: root, profile, dryRun });
  return { ok: true, created: true, dryRun, path: target, projectId: id, profile, policy };
}

function ownValue(obj, key) {
  return Object.hasOwn(obj ?? {}, key) ? obj[key] : undefined;
}

export function detectProject(lib, cwd, env = process.env) {
  const projects = Object.values(lib.projects ?? {});
  const envProject = typeof env?.AGENT_MODES_PROJECT === 'string' ? env.AGENT_MODES_PROJECT.trim() : '';
  if (envProject) {
    const project = ownValue(lib.projects, envProject);
    if (!project) {
      throw new UserError(
        `AGENT_MODES_PROJECT="${envProject}" не найден. Доступно: ${Object.keys(lib.projects ?? {}).join(', ') || '(реестр пуст)'}`,
        'PROJECT_NOT_FOUND',
      );
    }
    return project;
  }

  const start = path.resolve(cwd);
  const marker = findUp(start, path.join('.agent', 'modes', 'project.json'));
  if (marker) {
    const projectId = readProjectMarker(marker.path);
    const project = ownValue(lib.projects, projectId);
    if (!project) {
      throw new UserError(
        `Маркер ${marker.path} ссылается на неизвестный проект "${projectId}". Доступно: ${Object.keys(lib.projects ?? {}).join(', ')}`,
        'PROJECT_NOT_FOUND',
      );
    }
    return project;
  }

  if (lib._localProfileId && lib._localProfileRoot) {
    const rel = path.relative(path.resolve(lib._localProfileRoot), start);
    const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    if (inside && ownValue(lib.projects, lib._localProfileId)) return lib.projects[lib._localProfileId];
  }

  const gitEntry = findUp(start, '.git');
  if (gitEntry) {
    const rootNameProject = matchDirectoryName(lib, path.basename(gitEntry.dir));
    if (rootNameProject) return rootNameProject;
    try {
      const remote = execFileSync('git', ['-C', gitEntry.dir, 'remote', 'get-url', 'origin'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const remoteProject = matchGitRemote(lib, remote);
      if (remoteProject) return remoteProject;
    } catch {
      // Нет git, remote origin или репозиторий без remote — идём к запасному варианту.
    }
  }

  const byBase = matchDirectoryName(lib, path.basename(start));
  if (byBase) return byBase;
  if (projects.length === 1) return projects[0];
  return null;
}

/**
 * Записывает маркер .agent/modes/project.json в корень проекта.
 * По умолчанию не перезаписывает существующий маркер другого проекта.
 */
export function initProjectMarker(lib, projectId, rootDir, { dryRun = false } = {}) {
  const project = ownValue(lib.projects, projectId);
  if (!project) {
    throw new UserError(
      `Неизвестный проект "${projectId}". Доступно: ${Object.keys(lib.projects ?? {}).join(', ') || '(реестр пуст)'}`,
      'PROJECT_NOT_FOUND',
    );
  }
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new UserError(`Корень проекта не найден или не является каталогом: ${root}`, 'BAD_ROOT');
  }
  const target = path.join(root, '.agent', 'modes', 'project.json');
  assertSafeRepoWriteTarget(root, target);
  if (fs.existsSync(target)) {
    const existing = readProjectMarker(target);
    if (existing === projectId) {
      return { ok: true, changed: false, already: true, project: projectId, path: target };
    }
    throw new UserError(
      `В ${target} уже указан проект "${existing}", а не "${projectId}". Маркер не перезаписан.`,
      'PROJECT_MARKER_CONFLICT',
    );
  }
  if (dryRun) return { ok: true, changed: false, dryRun: true, project: projectId, path: target };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({ project: projectId }, null, 2)}\n`, 'utf8');
  return { ok: true, changed: true, dryRun: false, project: projectId, path: target };
}
