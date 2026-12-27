import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { UserError } from './util.mjs';
import { listBundledSkills, lintBundledSkills, BUILTIN_SKILLS_DIR } from './skills.mjs';
import { revisionReport } from './methods.mjs';

function modeFeatureSet(mode) {
  const features = new Set();
  for (const id of mode.skillRefs ?? []) features.add(`skill:${id}`);
  for (const id of mode.optionalSkillRefs ?? []) features.add(`skill:${id}`);
  for (const id of mode.methodRefs ?? []) features.add(`method:${id}`);
  for (const stage of mode.stages ?? []) {
    for (const id of stage.methodRefs ?? []) features.add(`method:${id}`);
  }
  for (const id of mode.relevantPacks ?? []) features.add(`pack:${id}`);
  return features;
}

function modeMethodIds(mode) {
  const ids = new Set(mode.methodRefs ?? []);
  for (const stage of mode.stages ?? []) {
    for (const id of stage.methodRefs ?? []) ids.add(id);
  }
  return ids;
}

function walkFiles(dir, rel = '') {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink?.()) continue;
    if (entry.isDirectory()) out.push(...walkFiles(full, childRel));
    else if (entry.isFile()) out.push({ rel: childRel, full });
  }
  return out;
}

function skillFileDuplicates(skillsDir) {
  const files = walkFiles(skillsDir);
  const byHash = new Map();
  for (const file of files) {
    const data = fs.readFileSync(file.full);
    const hash = createHash('sha256').update(data).digest('hex');
    const current = byHash.get(hash);
    if (current) {
      current.count += 1;
      if (current.files.length < 3) current.files.push(file.rel);
    } else {
      byHash.set(hash, { hash, bytes: data.length, count: 1, files: [file.rel] });
    }
  }
  const groups = [...byHash.values()].filter((group) => group.count > 1);
  const duplicateFileCount = groups.reduce((sum, group) => sum + (group.count - 1), 0);
  const duplicateBytes = groups.reduce((sum, group) => sum + group.bytes * (group.count - 1), 0);
  return {
    scannedFiles: files.length,
    duplicateFileCount,
    duplicateBytes,
    duplicateGroups: groups.length,
    topGroups: groups
      .map((group) => ({
        bytesEach: group.bytes,
        copies: group.count,
        wastedBytes: group.bytes * (group.count - 1),
        files: group.files,
      }))
      .sort((a, b) => b.wastedBytes - a.wastedBytes || b.copies - a.copies)
      .slice(0, 10),
  };
}

function countSorted(map) {
  return Object.fromEntries(Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

/**
 * Аудит каталога режимов, скиллов и методов. Только читает данные и
 * возвращает структурированный отчёт для принятия решений о чистке каталога.
 */
export function auditCatalog({
  lib,
  catalog,
  libraryRoot = lib?.root ?? process.cwd(),
  builtinSkillsDir = BUILTIN_SKILLS_DIR,
  now = new Date(),
  overlapThreshold = 0.5,
} = {}) {
  if (!lib || !catalog) throw new UserError('auditCatalog требует lib и catalog', 'BAD_ARGS');
  if (typeof overlapThreshold !== 'number' || !Number.isFinite(overlapThreshold) || overlapThreshold < 0 || overlapThreshold > 1) {
    throw new UserError('overlapThreshold должен быть числом от 0 до 1', 'BAD_ARGS');
  }
  const modeIds = Object.keys(lib.modes ?? {}).sort();
  const modes = lib.modes ?? {};
  const matrixEntries = Array.isArray(lib.matrix?.entries) ? lib.matrix.entries : [];
  const matrixModes = new Set(matrixEntries.map((entry) => entry.mode).filter(Boolean));
  const matrixPairs = new Set(matrixEntries.map((entry) => `${entry.action}|${entry.object}`));

  const transitions = lib.transitions ?? {};
  const transitionKeys = Object.keys(transitions).filter((key) => !key.startsWith('_'));
  const outgoingCount = new Map();
  const incomingCount = new Map();
  let transitionEdges = 0;
  for (const from of transitionKeys) {
    const targets = transitions[from];
    if (!targets || typeof targets !== 'object') continue;
    const targetIds = Object.keys(targets).filter((id) => !id.startsWith('_'));
    outgoingCount.set(from, targetIds.length);
    transitionEdges += targetIds.length;
    for (const to of targetIds) incomingCount.set(to, (incomingCount.get(to) ?? 0) + 1);
  }
  const noOutgoingTransitions = modeIds.filter((id) => (outgoingCount.get(id) ?? 0) === 0);
  const noIncomingTransitions = modeIds.filter((id) => (incomingCount.get(id) ?? 0) === 0);
  const modesNotInMatrix = modeIds.filter((id) => !matrixModes.has(id));

  // Похожие режимы: Jaccard по набору скиллов/методов/пакетов.
  const features = new Map(modeIds.map((id) => [id, modeFeatureSet(modes[id])]));
  const similarModePairs = [];
  for (let i = 0; i < modeIds.length; i += 1) {
    for (let j = i + 1; j < modeIds.length; j += 1) {
      const left = features.get(modeIds[i]);
      const right = features.get(modeIds[j]);
      let intersection = 0;
      for (const item of left) if (right.has(item)) intersection += 1;
      const union = left.size + right.size - intersection;
      if (union === 0) continue;
      const similarity = Number((intersection / union).toFixed(3));
      if (similarity >= overlapThreshold) {
        similarModePairs.push({
          modes: [modeIds[i], modeIds[j]],
          similarity,
          shared: intersection,
          union,
        });
      }
    }
  }
  similarModePairs.sort((a, b) => b.similarity - a.similarity || a.modes[0].localeCompare(b.modes[0]));

  const configGroups = new Map();
  for (const id of modeIds) {
    const mode = modes[id];
    const key = JSON.stringify({
      skillRefs: [...(mode.skillRefs ?? [])].sort(),
      optionalSkillRefs: [...(mode.optionalSkillRefs ?? [])].sort(),
      methodRefs: [...(mode.methodRefs ?? [])].sort(),
      relevantPacks: [...(mode.relevantPacks ?? [])].sort(),
      stages: (mode.stages ?? []).map((stage) => ({
        id: stage.id,
        requiredEvidence: stage.requiredEvidence ?? [],
      })),
    });
    if (!configGroups.has(key)) configGroups.set(key, []);
    configGroups.get(key).push(id);
  }
  const identicalModeConfigs = [...configGroups.values()].filter((group) => group.length > 1);

  const requiredSkillRefs = new Set();
  const optionalSkillRefs = new Set();
  const referencedMethods = new Set();
  for (const id of modeIds) {
    const mode = modes[id];
    for (const ref of mode.skillRefs ?? []) requiredSkillRefs.add(ref);
    for (const ref of mode.optionalSkillRefs ?? []) optionalSkillRefs.add(ref);
    for (const ref of modeMethodIds(mode)) referencedMethods.add(ref);
  }

  let bundledSkills = [];
  try {
    bundledSkills = listBundledSkills({ builtinSkillsDir });
  } catch {
    bundledSkills = [];
  }
  const skillIds = bundledSkills.map((skill) => skill.id).sort();
  const requiredSkills = skillIds.filter((id) => requiredSkillRefs.has(id));
  const optionalOnlySkills = skillIds.filter((id) => !requiredSkillRefs.has(id) && optionalSkillRefs.has(id));
  const orphanSkills = skillIds.filter((id) => !requiredSkillRefs.has(id) && !optionalSkillRefs.has(id));
  const externalSkills = bundledSkills.filter((skill) => skill.source?.provider === 'github' || Boolean(skill.source?.repo));
  const ownSkills = bundledSkills.filter((skill) => !externalSkills.includes(skill));
  const duplicates = skillFileDuplicates(builtinSkillsDir);
  let lint = { issues: 0, warnings: 0, topCore: [] };
  try {
    const lintReport = lintBundledSkills({ builtinSkillsDir });
    lint = {
      issues: lintReport.issues.length,
      warnings: lintReport.warnings.length,
      topCore: [...(lintReport.stats ?? [])]
        .sort((a, b) => b.coreChars - a.coreChars)
        .slice(0, 10),
    };
  } catch {
    // Аудит не должен падать из-за нечитаемого манифеста; это покажет validate.
  }

  const methodValues = Object.values(catalog.methods ?? {});
  const methodStatus = {};
  for (const method of methodValues) {
    const key = method.status ?? 'unknown';
    methodStatus[key] = (methodStatus[key] ?? 0) + 1;
  }
  const unreferencedMethods = methodValues
    .filter((method) => !referencedMethods.has(method.id))
    .map((method) => ({ id: method.id, domain: method.domain, status: method.status }));
  const highRiskActiveMethods = methodValues
    .filter((method) => method.risk === 'high' && method.status === 'active')
    .map((method) => ({ id: method.id, domain: method.domain }))
    .sort((a, b) => a.id.localeCompare(b.id));
  let revision = null;
  try {
    const report = revisionReport(catalog, { now });
    revision = {
      today: report.today,
      due: report.summary.due,
      dueIds: report.due.map((item) => item.id),
    };
  } catch (error) {
    throw new UserError(`Не удалось построить ревизионный отчёт каталога методов: ${error.message}`, error.code ?? 'BAD_ARGS');
  }

  const ownSkillQuality = { triggersBelow4: [], missingHeadings: [], missingEvidence: [] };
  for (const skill of ownSkills) {
    const skillFile = path.join(builtinSkillsDir, skill.id, 'SKILL.md');
    const text = fs.existsSync(skillFile) ? fs.readFileSync(skillFile, 'utf8') : '';
    const triggers = Array.isArray(skill.triggers) ? skill.triggers : [];
    if (triggers.length < 4) ownSkillQuality.triggersBelow4.push(skill.id);
    if (!/##\s+Когда использовать/i.test(text)) ownSkillQuality.missingHeadings.push(skill.id);
    if (!/##\s+Связь с evidence/i.test(text)) ownSkillQuality.missingEvidence.push(skill.id);
  }
  const templateWhenToUse = 'Есть входные данные, доступ и владелец решения для проверяемого результата.';
  const methodQuality = {
    missingWhenNotToUse: methodValues.filter((method) => !Array.isArray(method.whenNotToUse) || method.whenNotToUse.length === 0).map((method) => method.id),
    templateWhenToUse: methodValues.filter((method) => Array.isArray(method.whenToUse) && method.whenToUse.includes(templateWhenToUse)).map((method) => method.id),
    stepsBelow5: methodValues.filter((method) => (method.steps ?? []).length < 5).length,
    antiPatternsBelow4: methodValues.filter((method) => (method.antiPatterns ?? []).length < 4).length,
    criteriaBelow4: methodValues.filter((method) => (method.qualityCriteria ?? []).length < 4).length,
  };
  const marketingDocsNonStandard = modeIds.filter((id) => {
    const mode = modes[id];
    if (!(mode.relevantPacks ?? []).includes('digital-marketing')) return false;
    const docFile = path.join(libraryRoot, 'catalog', 'modes', id, 'MODE.md');
    if (!fs.existsSync(docFile)) return true;
    const doc = fs.readFileSync(docFile, 'utf8');
    return !/##\s+Когда применять/i.test(doc) || !/##\s+Метод по этапам/i.test(doc) || !/##\s+(Планка качества|Критерий готовности)/i.test(doc);
  });
  const modeQuality = {
    stagesTotal: modeIds.reduce((sum, id) => sum + (modes[id].stages ?? []).length, 0),
    stagesWithMethodRefs: modeIds.reduce((sum, id) => sum + (modes[id].stages ?? []).filter((stage) => (stage.methodRefs ?? []).length > 0).length, 0),
    modesWithStageMethods: modeIds.filter((id) => (modes[id].stages ?? []).some((stage) => (stage.methodRefs ?? []).length > 0)).length,
    marketingDocsNonStandard,
  };

  const report = {
    ok: true,
    library: lib.root ?? path.resolve(libraryRoot),
    summary: {
      modes: modeIds.length,
      packs: Object.keys(lib.packs ?? {}).length,
      projects: Object.keys(lib.projects ?? {}).length,
      matrixPairs: matrixPairs.size,
      transitions: transitionEdges,
      skills: skillIds.length,
      ownSkills: ownSkills.length,
      externalSkills: externalSkills.length,
      methods: methodValues.length,
      domains: catalog.domains?.length ?? 0,
      authorities: catalog.authorities?.length ?? 0,
    },
    modes: {
      noOutgoingTransitions,
      noIncomingTransitions,
      modesNotInMatrix,
      identicalModeConfigs,
      similarModePairs: similarModePairs.slice(0, 30),
      overlapThreshold,
      quality: modeQuality,
    },
    skills: {
      total: skillIds.length,
      own: ownSkills.length,
      external: externalSkills.length,
      required: requiredSkills.length,
      optionalOnly: optionalOnlySkills,
      orphan: orphanSkills,
      duplicates,
      lint,
      quality: ownSkillQuality,
    },
    methods: {
      total: methodValues.length,
      byStatus: countSorted(methodStatus),
      unreferenced: unreferencedMethods,
      highRiskActive: highRiskActiveMethods,
      revision,
      quality: methodQuality,
    },
  };
  report.findings = {
    modesWithoutOutgoingTransitions: noOutgoingTransitions.length,
    optionalOnlySkills: optionalOnlySkills.length,
    unreferencedMethods: unreferencedMethods.length,
    highRiskActiveMethods: highRiskActiveMethods.length,
    overdueMethodReviews: revision?.due ?? 0,
    duplicateSkillFiles: duplicates.duplicateFileCount,
    duplicateSkillBytes: duplicates.duplicateBytes,
    skillLintIssues: lint.issues,
    skillLintWarnings: lint.warnings,
    skillTriggersBelow4: ownSkillQuality.triggersBelow4.length,
    skillHeadingsMissing: ownSkillQuality.missingHeadings.length,
    skillEvidenceSectionsMissing: ownSkillQuality.missingEvidence.length,
    methodsMissingWhenNotToUse: methodQuality.missingWhenNotToUse.length,
    methodsTemplateWhenToUse: methodQuality.templateWhenToUse.length,
    marketingDocsNonStandard: modeQuality.marketingDocsNonStandard.length,
  };
  return report;
}
