import { RouteInputError, hasValue, toPosix, uniqueStrings } from './util.mjs';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Проверяет структуру карточки маршрута, которую готовит агент-классификатор.
 * Скрипт не угадывает смысл фразы: он принимает слоты (action/object/scope/confidence)
 * и проверяет их по реестру.
 */
export const PROPOSAL_EXAMPLE = Object.freeze({
  action: 'fix',
  object: 'bug',
  confidence: 0.9,
  scope: { area: 'app' },
  inputs: { ticket: 'DEMO-1' },
  alternatives: [{ action: 'investigate', object: 'bug' }],
});

const PROPOSAL_HINT = 'Форма карточки: {"action":"fix|add|review|change|produce|...", "object":"bug|feature|code|docs|config|...", "confidence":0..1, "scope":{"area":"..."} | {"targets":["..."]}, "inputs":{...}, "alternatives":[{"action":"...","object":"..."}]}. Подробности и примеры — в описании инструмента plan_task/route_task.';

function allowedProposalDetails(lib, project = null) {
  const actions = Object.keys(lib?.vocabulary?.actions ?? {});
  const objects = Object.keys(lib?.vocabulary?.objects ?? {});
  const areas = Array.isArray(project?.areas) ? project.areas.map((area) => area.id).filter(Boolean) : [];
  const text = `Допустимые action: ${actions.join(', ') || '(нет)'}. Допустимые object: ${objects.join(', ') || '(нет)'}.${project ? ` Допустимые области проекта ${project.id}: ${areas.join(', ') || '(нет)'}.` : ''}`;
  return { actions, objects, areas, text };
}

export function invalidProposalError(lib, project, message) {
  const allowed = allowedProposalDetails(lib, project);
  return new RouteInputError(
    `${message} ${allowed.text} ${PROPOSAL_HINT}`,
    null,
    { allowedActions: allowed.actions, allowedObjects: allowed.objects, allowedAreas: allowed.areas },
  );
}

function proposalError(lib, project, message) {
  throw invalidProposalError(lib, project, message);
}

export function validateProposal(lib, proposal, { project = null } = {}) {
  if (!isPlainObject(proposal)) proposalError(lib, project, 'Карточка маршрута должна быть JSON-объектом.');

  const { actions, objects } = lib.vocabulary;

  const checkSlot = (name, value, vocabulary) => {
    if (value === undefined || value === null) return;
    if (typeof value !== 'string' || !Object.hasOwn(vocabulary, value)) {
      proposalError(lib, project, `Неизвестное значение ${name}="${String(value)}". Используйте id из словаря (не свободный текст).`);
    }
  };

  checkSlot('action', proposal.action, actions);
  checkSlot('object', proposal.object, objects);

  if (typeof proposal.confidence !== 'number' || !Number.isFinite(proposal.confidence) || proposal.confidence < 0 || proposal.confidence > 1) {
    proposalError(lib, project, 'Поле confidence обязательно и должно быть числом от 0 до 1.');
  }
  if (proposal.ambiguous !== undefined && typeof proposal.ambiguous !== 'boolean') {
    proposalError(lib, project, 'Поле ambiguous должно быть boolean.');
  }
  if (proposal.continuation !== undefined && typeof proposal.continuation !== 'boolean') {
    proposalError(lib, project, 'Поле continuation должно быть boolean.');
  }

  if (proposal.alternatives !== undefined) {
    if (!Array.isArray(proposal.alternatives)) proposalError(lib, project, 'alternatives должно быть массивом объектов {"action":"...","object":"..."}.');
    if (proposal.alternatives.length > 5) proposalError(lib, project, 'alternatives: не более 5 вариантов.');
    proposal.alternatives.forEach((alt, index) => {
      if (!isPlainObject(alt)) proposalError(lib, project, `alternatives[${index}] должно быть объектом {"action":"...","object":"..."}, а не строкой.`);
      checkSlot(`alternatives[${index}].action`, alt.action, actions);
      checkSlot(`alternatives[${index}].object`, alt.object, objects);
      if (!alt.action || !alt.object) {
        proposalError(lib, project, `alternatives[${index}] должен содержать и action, и object.`);
      }
    });
  }

  if (proposal.scope !== undefined) {
    if (!isPlainObject(proposal.scope)) proposalError(lib, project, 'scope должно быть объектом {"area":"..."} или {"targets":["..."]}, а не строкой/массивом.');
    if (proposal.scope.area !== undefined && typeof proposal.scope.area !== 'string') {
      proposalError(lib, project, 'scope.area должно быть строкой.');
    }
    if (proposal.scope.area !== undefined && project && !project.areas.some((area) => area.id === proposal.scope.area)) {
      proposalError(lib, project, `Неизвестная область "${proposal.scope.area}" в проекте ${project.id}.`);
    }
    if (proposal.scope.targets !== undefined) {
      if (!Array.isArray(proposal.scope.targets) || proposal.scope.targets.some((t) => typeof t !== 'string')) {
        proposalError(lib, project, 'scope.targets должно быть массивом строк.');
      }
    }
  }

  if (proposal.inputs !== undefined && !isPlainObject(proposal.inputs)) {
    proposalError(lib, project, 'inputs должно быть объектом {"ключ":"значение"}, а не массивом.');
  }
  if (proposal.assumptions !== undefined) {
    if (!Array.isArray(proposal.assumptions) || proposal.assumptions.some((item) => typeof item !== 'string')) {
      proposalError(lib, project, 'assumptions должно быть массивом строк.');
    }
  }
  return proposal;
}

function pairKey(action, object) {
  return `${action}|${object}`;
}

function matrixMap(lib) {
  const map = new Map();
  for (const entry of lib.matrix.entries) {
    map.set(pairKey(entry.action, entry.object), entry.mode);
  }
  return map;
}

function addCandidate(candidates, lib, pair, modeId, { recommended = false } = {}) {
  if (!modeId) return;
  // Один режим может достигаться несколькими парами (add+feature и add+ui).
  // Для уточнения пользователю достаточно одного варианта на режим.
  const existing = candidates.find((candidate) => candidate.mode === modeId);
  if (existing) {
    if (recommended) existing.recommended = true;
    return;
  }
  candidates.push({
    action: pair.action,
    object: pair.object,
    mode: modeId,
    modeTitle: lib.modes[modeId].title,
    recommended,
  });
}

function areaByPath(project, targets) {
  const normalizedTargets = targets.map(toPosix).filter(Boolean);
  const matched = [];
  for (const area of project.areas) {
    const paths = (area.paths ?? []).map(toPosix).filter(Boolean);
    const byId = normalizedTargets.includes(area.id);
    const byPath = paths.some((areaPath) =>
      normalizedTargets.some((target) => target === areaPath || target.startsWith(`${areaPath}/`)),
    );
    if (byId || byPath) matched.push(area);
  }
  return matched;
}

function resolveAreas(project, scope, lib = null) {
  const safeScope = scope ?? {};
  if (safeScope.area) {
    const byId = project.areas.find((area) => area.id === safeScope.area);
    if (!byId) {
      if (lib) proposalError(lib, project, `Неизвестная область "${safeScope.area}" в проекте ${project.id}.`);
      throw new RouteInputError(
        `Неизвестная область "${safeScope.area}" в проекте ${project.id}. Доступно: ${project.areas.map((a) => a.id).join(', ')}`,
      );
    }
    return [byId];
  }
  const matched = areaByPath(project, safeScope.targets ?? []);
  if (matched.length > 0) return matched;
  if (project.areas.length === 1) return project.areas;
  return [];
}

function buildIntentClarification(lib, candidates, primaryMode, reason) {
  const questions = lib.elicitation.questions;
  const maxOptions = lib.policy.maxClarificationOptions;
  const distinct = candidates;
  const actions = new Set(distinct.map((c) => c.action));
  const objects = new Set(distinct.map((c) => c.object));

  let slot = 'intent';
  let prompt = questions.intent;
  if (distinct.length > 1) {
    if (actions.size === 1 && objects.size > 1) {
      slot = 'object';
      prompt = questions.object;
    } else if (actions.size > 1 && objects.size === 1) {
      slot = 'action';
      const objectLabel = lib.vocabulary.objects[distinct[0].object].label;
      prompt = questions.action.replace('{objectLabel}', objectLabel);
    }
  }

  const optionLabel = (candidate) => {
    const action = lib.vocabulary.actions[candidate.action].label;
    const object = lib.vocabulary.objects[candidate.object].label;
    if (slot === 'action') return `${action} — ${candidate.modeTitle}`;
    if (slot === 'object') return `${object} — ${candidate.modeTitle}`;
    return `${action} · ${object} — ${candidate.modeTitle}`;
  };

  const options = distinct.slice(0, maxOptions).map((candidate, index) => ({
    id: `opt_${index + 1}`,
    label: optionLabel(candidate),
    value: { action: candidate.action, object: candidate.object },
    mode: candidate.mode,
    recommended: Boolean(primaryMode && candidate.mode === primaryMode),
  }));

  return {
    kind: 'intent',
    slot,
    reason,
    prompt: distinct.length === 0 ? questions.intent : prompt,
    options,
    allowFreeText: true,
    truncated: distinct.length > maxOptions,
    ...(primaryMode ? { recommendedMode: primaryMode } : {}),
  };
}

function buildInputClarification(lib, mode, key) {
  const config = lib.elicitation.inputs[key];
  return {
    kind: 'input',
    slot: key,
    reason: 'missing_required_input',
    mode: mode.id,
    prompt: config.prompt,
    inputType: config.inputType ?? 'text',
    allowFreeText: true,
    options: [],
    ...(config.hint ? { hint: config.hint } : {}),
  };
}

function buildAreaClarification(lib, project, mode) {
  return {
    kind: 'area',
    slot: 'area',
    reason: 'missing_area',
    mode: mode.id,
    prompt: lib.elicitation.questions.area,
    allowFreeText: true,
    options: project.areas.map((area) => ({
      id: area.id,
      label: area.title,
      value: area.id,
    })),
  };
}

function pickPacks(lib, project, mode, areas) {
  const warnings = [];
  if (mode.relevantPacks?.length) {
    const matching = project.qualityPacks.filter((packId) => mode.relevantPacks.includes(packId));
    if (matching.length > 0) return { packIds: matching, warnings };
    const fallback = mode.relevantPacks.filter((packId) => lib.packs[packId]);
    warnings.push(`В проекте ${project.id} нет пакетов ${mode.relevantPacks.join(', ')}; используются пакеты режима`);
    return { packIds: fallback, warnings };
  }
  if (areas.length > 0) {
    const fromAreas = uniqueStrings(areas.flatMap((area) => area.qualityPacks));
    return { packIds: fromAreas.length > 0 ? fromAreas : project.qualityPacks, warnings };
  }
  return { packIds: project.qualityPacks, warnings };
}

export function selectQualityPacks(lib, project, mode, areas) {
  return pickPacks(lib, project, mode, areas);
}

/**
 * Чистая функция маршрутизации. На вход получает уже извлечённые моделью слоты.
 * Возвращает одно из решений: ready, ready_with_assumption, needs_clarification, blocked.
 */
export function decideRoute({ lib, project, proposal, priorInputs = {}, explain = false }) {
  validateProposal(lib, proposal, { project });
  const matrix = matrixMap(lib);
  const policy = lib.policy;

  const primary = proposal.action && proposal.object
    ? { action: proposal.action, object: proposal.object }
    : null;
  const primaryMode = primary ? matrix.get(pairKey(primary.action, primary.object)) : null;

  const candidates = [];
  if (primaryMode) addCandidate(candidates, lib, primary, primaryMode, { recommended: true });
  for (const alt of proposal.alternatives ?? []) {
    const mode = matrix.get(pairKey(alt.action, alt.object));
    if (!mode) continue;
    addCandidate(candidates, lib, alt, mode, {
      recommended: Boolean(primaryMode && mode === primaryMode),
    });
  }
  // Основной кандидат всегда должен идти первым.
  candidates.sort((a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)));

  const confidence = proposal.confidence;
  const ambiguous = proposal.ambiguous === true;
  const mergedInputs = { ...priorInputs, ...(proposal.inputs ?? {}) };
  const userAssumptions = uniqueStrings(proposal.assumptions ?? []);
  const warnings = [];
  const high = policy.autoProceedConfidence;
  const mid = policy.midConfidence;
  const confidenceBand = confidence >= high ? 'high' : confidence >= mid ? 'mid' : 'low';

  const explainResult = (result, rule) => {
    if (!explain) return result;
    const selectedModeId = result.mode ?? result.candidateMode ?? null;
    const selectedMode = selectedModeId ? lib.modes[selectedModeId] : null;
    let packSource = null;
    if (Array.isArray(result.qualityPacks)) {
      if (selectedMode?.relevantPacks?.length) {
        const matching = project.qualityPacks.filter((packId) => selectedMode.relevantPacks.includes(packId));
        packSource = matching.length > 0 ? 'mode.relevantPacks' : 'mode.relevantPacksFallback';
      } else {
        const areaIds = Array.isArray(result.areas) ? result.areas : [];
        const fromAreas = uniqueStrings(
          areaIds.flatMap((areaId) => project.areas.find((area) => area.id === areaId)?.qualityPacks ?? []),
        );
        packSource = fromAreas.length > 0 ? 'areas.qualityPacks' : 'project.qualityPacks';
      }
    }
    return {
      ...result,
      explanation: {
        rule,
        input: {
          action: proposal.action ?? null,
          object: proposal.object ?? null,
          confidence,
          confidenceBand,
          ambiguous,
          alternatives: (proposal.alternatives ?? []).map((alt) => ({ action: alt.action, object: alt.object })),
          scope: proposal.scope ?? null,
        },
        thresholds: {
          autoProceedConfidence: high,
          midConfidence: mid,
          guardedRequiresHighConfidence: policy.guardedRequiresHighConfidence !== false,
        },
        matrix: {
          primary: primary
            ? { action: primary.action, object: primary.object, supported: Boolean(primaryMode), mode: primaryMode ?? null }
            : null,
          candidates: candidates.map((candidate) => ({
            action: candidate.action,
            object: candidate.object,
            mode: candidate.mode,
            recommended: Boolean(candidate.recommended),
          })),
        },
        outcome: {
          status: result.status,
          reason: result.reason ?? null,
          mode: result.mode ?? result.candidateMode ?? null,
          stage: result.stage ?? null,
          areas: result.areas ?? [],
          qualityPacks: result.qualityPacks ?? [],
          packSource,
          assumptions: result.assumptions ?? [],
          warnings: result.warnings ?? [],
          ...(result.docs ? { docs: result.docs } : {}),
          ...(result.clarification
            ? {
                clarification: {
                  kind: result.clarification.kind,
                  slot: result.clarification.slot,
                  options: Array.isArray(result.clarification.options) ? result.clarification.options.length : 0,
                },
              }
            : {}),
          ...(result.blockers ? { blockers: result.blockers } : {}),
        },
      },
    };
  };

  const clarifyIntent = (reason) => {
    const clarification = buildIntentClarification(lib, candidates, primaryMode, reason);
    return explainResult({
      status: 'needs_clarification',
      project: project.id,
      reason,
      clarification,
      inputs: mergedInputs,
      warnings,
      ...(primaryMode ? { candidateMode: primaryMode } : {}),
    }, reason);
  };

  const proceed = (pair, modeId, extra = {}, rule = 'proceed') => {
    const mode = lib.modes[modeId];
    const assumptions = [...userAssumptions, ...(extra.assumptions ?? [])];
    const routeWarnings = [...warnings, ...(extra.warnings ?? [])];

    // 0. Проектные гаранты на обязательные входы (например, идентификатор задачи).
    const inputGuards = (project.guards ?? []).filter(
      (guard) =>
        guard.requiredInput &&
        (guard.modes.includes('*') || guard.modes.includes(mode.id)),
    );
    for (const guard of inputGuards) {
      const value = mergedInputs[guard.requiredInput];
      let valid = hasValue(value);
      if (valid && guard.pattern) {
        valid = new RegExp(guard.pattern).test(String(value).trim());
      }
      if (!valid) {
        const clarification = {
          ...buildInputClarification(lib, mode, guard.requiredInput),
          reason: 'project_guard_input',
          guardId: guard.id,
          ...(hasValue(value) && guard.pattern ? { pattern: guard.pattern, invalid: true } : {}),
        };
        return explainResult({
          status: 'needs_clarification',
          project: project.id,
          reason: 'project_guard_input',
          candidateMode: mode.id,
          action: pair.action,
          object: pair.object,
          clarification,
          inputs: mergedInputs,
          warnings: routeWarnings,
        }, 'project_guard_input');
      }
    }

    // 1. Обязательные входы режима (например, источники для производства курса).
    for (const requirement of mode.requires ?? []) {
      if (!hasValue(mergedInputs[requirement])) {
        return explainResult({
          status: 'needs_clarification',
          project: project.id,
          reason: 'missing_required_input',
          candidateMode: mode.id,
          action: pair.action,
          object: pair.object,
          clarification: buildInputClarification(lib, mode, requirement),
          inputs: mergedInputs,
          warnings: routeWarnings,
        }, 'missing_required_input');
      }
    }

    // 2. Область проекта и пакеты качества.
    let areas = resolveAreas(project, proposal.scope, lib);
    if (mode.areaPolicy === 'required' && areas.length === 0 && project.areas.length > 1) {
      return explainResult({
        status: 'needs_clarification',
        project: project.id,
        reason: 'missing_area',
        candidateMode: mode.id,
        action: pair.action,
        object: pair.object,
        clarification: buildAreaClarification(lib, project, mode),
        inputs: mergedInputs,
        warnings: routeWarnings,
      }, 'missing_area');
    }
    // Режимы с политикой project (аудит, релиз) работают по всему проекту,
    // поэтому их пакеты качества не сужаются до одной области.
    if (mode.areaPolicy === 'project') areas = [];

    const { packIds, warnings: packWarnings } = pickPacks(lib, project, mode, areas);
    routeWarnings.push(...packWarnings);
    const packObjects = packIds.map((id) => lib.packs[id]).filter(Boolean);
    const docs = uniqueStrings([
      mode._docPath,
      ...packObjects.map((pack) => pack._docPath),
      project._profilePath,
    ]);

    const firstStage = mode.stages[0];
    const result = {
      status: assumptions.length > 0 ? 'ready_with_assumption' : 'ready',
      project: project.id,
      action: pair.action,
      object: pair.object,
      mode: mode.id,
      modeTitle: mode.title,
      modeSummary: mode.summary,
      risk: mode.risk,
      stage: firstStage.id,
      stageTitle: firstStage.title,
      stageGoal: firstStage.goal,
      requiredEvidence: firstStage.requiredEvidence ?? [],
      stages: mode.stages.map((stage) => ({ id: stage.id, title: stage.title })),
      areas: areas.map((area) => area.id),
      qualityPacks: packIds,
      permissions: mode.permissions,
      approvals: mode.approvals ?? [],
      approvalPolicy: project.approvalPolicy ?? null,
      inputs: mergedInputs,
      assumptions,
      warnings: routeWarnings,
      docs,
      runnerUpModes: candidates.length > 1 ? candidates.slice(1).map((c) => c.mode) : [],
    };
    return explainResult(result, rule);
  };

  // --- Случай 1: есть допустимый основной кандидат. ---
  if (primaryMode) {
    const mode = lib.modes[primaryMode];
    const distinctOthers = candidates.length > 1;

    if (ambiguous || confidence < mid) {
      return clarifyIntent(ambiguous ? 'ambiguous_route' : 'low_confidence');
    }

    if (confidence >= high) {
      return proceed(primary, primaryMode, {}, 'confidence_high');
    }

    // Средняя уверенность: [mid, high).
    if (distinctOthers) {
      return clarifyIntent('ambiguous_mid_confidence');
    }
    if (mode.risk === 'guarded' && policy.guardedRequiresHighConfidence !== false) {
      return clarifyIntent('guarded_mode_requires_high_confidence');
    }
    return proceed(primary, primaryMode, {
      assumptions: [
        `Режим «${mode.title}» выбран при средней уверенности (${confidence.toFixed(2)}); альтернатив среди допустимых маршрутов нет.`,
      ],
    }, 'confidence_mid_unique_reversible');
  }

  // --- Случай 2: основной пары нет или она не поддерживается матрицей. ---
  if (candidates.length === 1 && confidence >= high && !ambiguous) {
    const only = candidates[0];
    return proceed(only, only.mode, {
      assumptions: [
        'Основная пара action+object не указана или не поддерживается; выбран единственный допустимый кандидат.',
      ],
    }, 'single_candidate_high_confidence');
  }
  if (candidates.length > 0) {
    return clarifyIntent(primary ? 'unsupported_combination' : 'missing_or_unmapped_intent');
  }
  return clarifyIntent('no_supported_route');
}
