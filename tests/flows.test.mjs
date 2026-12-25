import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadLibrary, validateLibrary } from '../src/registry.mjs';
import { validateLibrarySchemas } from '../src/schema.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');
const lib = loadLibrary(ROOT);

function runCli(args, env = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, MODESMITH_LANG: 'ru', ...env },
  });
  let payload = null;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    payload = null;
  }
  return { ...result, payload };
}

test('flows: каталог валиден, содержит GitHub, документацию, Хабр, академические и прикладные флоу', () => {
  assert.equal(Object.keys(lib.rulesets).length, 18);
  assert.deepEqual(Object.keys(lib.flows).sort(), [
    'academic-defense',
    'academic-practice',
    'academic-research',
    'academic-session',
    'academic-written-work',
    'book-publishing',
    'client-proposal-tender',
    'content-publishing',
    'contract-negotiation',
    'course-release',
    'data-migration-cutover',
    'documentation-sync',
    'github-repository',
    'grant-application',
    'habr-publication',
    'health-content-publishing',
    'privacy-compliance-launch',
    'product-launch-gtm',
    'release-publication',
    'scientific-publication',
    'security-incident-response',
  ]);
  const report = validateLibrary(lib);
  assert.deepEqual(report.errors, []);
  assert.equal(report.ok, true);

  const schemas = validateLibrarySchemas(ROOT);
  assert.equal(schemas.ok, true, JSON.stringify(schemas.errors));
  assert.equal(schemas.checked.schemas, 7);
  assert.equal(schemas.checked.flows, 21);
  assert.equal(schemas.checked.rulesets, 18);

  for (const flow of Object.values(lib.flows)) {
    assert.ok(flow.stages.length >= 3, `${flow.id}: флоу должен быть проработан по этапам`);
    assert.ok(flow._hasDoc && fs.existsSync(path.join(ROOT, flow._docPath)));
    for (const rulesetId of flow.rulesets ?? []) {
      const ruleset = lib.rulesets[rulesetId];
      assert.ok(ruleset, `${flow.id}: неизвестный ruleset ${rulesetId}`);
      const evidence = new Set(flow.stages.flatMap((stage) => stage.requiredEvidence));
      for (const rule of ruleset.rules) {
        for (const key of rule.evidenceKeys) {
          assert.ok(evidence.has(key), `${flow.id}/${rulesetId}: evidence "${key}" не покрыт этапами`);
        }
      }
    }
    let previousMode = null;
    for (const stage of flow.stages) {
      const modeId = stage.mode ?? previousMode;
      if (previousMode && modeId && modeId !== previousMode) {
        assert.ok(
          lib.transitions?.[previousMode]?.[modeId]?.reason,
          `${flow.id}/${stage.id}: нет перехода ${previousMode} -> ${modeId}`,
        );
      }
      if (modeId) previousMode = modeId;
    }
  }

  const list = runCli(['flows', 'list']);
  assert.equal(list.status, 0, list.stderr);
  assert.equal(list.payload.ok, true);
  assert.equal(list.payload.count, 21);
  assert.ok(list.payload.flows.some((flow) => flow.id === 'habr-publication' && flow.stages.length === 6));
  assert.ok(list.payload.flows.some((flow) => flow.id === 'academic-research' && flow.stages.length === 8));
  assert.ok(list.payload.flows.some((flow) => flow.id === 'academic-session' && flow.stages.length === 5));
  assert.ok(list.payload.flows.some((flow) => flow.id === 'release-publication' && flow.stages.length === 5));
  assert.ok(list.payload.flows.some((flow) => flow.id === 'health-content-publishing' && flow.stages.length === 6));

  const shown = runCli(['flows', 'show', 'habr-publication']);
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.payload.flow.id, 'habr-publication');
  assert.equal(shown.payload.docPath, 'catalog/flows/habr-publication/FLOW.md');
  assert.equal(shown.payload.rulesets.length, 1);
  assert.equal(shown.payload.rulesets[0].id, 'habr-publication');
  assert.ok(shown.payload.flow.templates.length >= 2);

  const missing = runCli(['flows', 'show', 'no-such-flow']);
  assert.equal(missing.status, 2);
  assert.equal(missing.payload.error.code, 'FLOW_NOT_FOUND');
  const missingEn = runCli(['flows', 'show', 'no-such-flow', '--lang', 'en']);
  assert.equal(missingEn.payload.error.message, 'Flow was not found.');
});

test('flows: негативные проверки ловят неизвестный режим, ruleset, шаблон и непокрытое evidence', () => {
  const clone = () => JSON.parse(JSON.stringify(lib));

  const badMode = clone();
  badMode.flows['github-repository'].modes.push('no-such-mode');
  assert.ok(validateLibrary(badMode).errors.some((item) => item.includes('no-such-mode')));

  const badRuleset = clone();
  badRuleset.flows['documentation-sync'].rulesets.push('no-such-ruleset');
  assert.ok(validateLibrary(badRuleset).errors.some((item) => item.includes('no-such-ruleset')));

  const uncovered = clone();
  uncovered.flows['github-repository'].stages.find((stage) => stage.id === 'docs-sync').requiredEvidence = ['other_evidence'];
  assert.ok(validateLibrary(uncovered).errors.some(
    (item) => item.includes('github-repository') && item.includes('docs_sync') && item.includes('ни один этап'),
  ));

  const badTemplate = clone();
  badTemplate.flows['github-repository'].templates.push('templates/missing.md');
  assert.ok(validateLibrary(badTemplate).errors.some((item) => item.includes('templates/missing.md')));

  const traversal = clone();
  traversal.flows['github-repository'].templates.push('../documentation-sync/FLOW.md');
  assert.ok(validateLibrary(traversal).errors.some((item) => item.includes('недопустимый путь шаблона')));

  const badDate = clone();
  badDate.rulesets['habr-publication'].reviewDueAt = '2026-01-01';
  assert.ok(validateLibrary(badDate).errors.some((item) => item.includes('reviewDueAt')));
});

test('Хабр-флоу: авторство человека, допустимые границы ИИ и ручная публикация', () => {
  const flow = lib.flows['habr-publication'];
  const ruleset = lib.rulesets['habr-publication'];
  assert.equal(flow.rulesets.includes('habr-publication'), true);
  assert.equal(ruleset.source.edition, '2026-07-08');

  const aiRule = ruleset.rules.find((rule) => rule.id === 'habr-authorship-ai');
  assert.ok(aiRule);
  assert.equal(aiRule.kind, 'human');
  assert.deepEqual(aiRule.evidenceKeys, ['habr_authorship', 'habr_ai_use_log', 'habr_ai_compliance']);
  assert.match(aiRule.requirement, /обход детекторов/i);

  const allowedAi = flow.stages.find((stage) => stage.id === 'author-draft').requiredEvidence;
  assert.ok(allowedAi.includes('habr_authorship'));
  assert.ok(allowedAi.includes('habr_ai_use_log'));
  const last = flow.stages[flow.stages.length - 1];
  assert.ok(last.requiredEvidence.includes('habr_owner_approval'));
  assert.ok(last.approvals.includes('publish'));

  const flowDoc = fs.readFileSync(path.join(ROOT, 'catalog/flows/habr-publication/FLOW.md'), 'utf8');
  assert.match(flowDoc, /не генерирует статью/i);
  assert.match(flowDoc, /не помогает обходить детекторы/i);
  assert.match(flowDoc, /только вручную/i);
  const checklist = fs.readFileSync(path.join(ROOT, 'catalog/flows/habr-publication/templates/habr-publication-checklist.md'), 'utf8');
  assert.match(checklist, /ИИ не генерировал/i);
  assert.match(checklist, /политики/i);
});

test('академические флоу: evidence, границы ИИ/экзамена и подтверждения сдачи', () => {
  const expected = {
    'academic-research': 'academic-work',
    'academic-practice': 'academic-work',
    'academic-written-work': 'academic-work',
    'academic-session': 'academic-study',
    'academic-defense': 'academic-work',
  };
  for (const [flowId, rulesetId] of Object.entries(expected)) {
    const flow = lib.flows[flowId];
    const ruleset = lib.rulesets[rulesetId];
    assert.ok(flow, `${flowId} missing`);
    assert.ok(ruleset, `${rulesetId} missing`);
    assert.equal(flow.rulesets.includes(rulesetId), true, `${flowId}: ruleset ${rulesetId}`);
    assert.equal(flow.templates.length >= 2, true, `${flowId}: templates`);
    for (const mode of flow.modes) assert.ok(lib.modes[mode], `${flowId}: unknown mode ${mode}`);
    for (const mode of flow.modes) {
      if (lib.modes[mode].id.startsWith('academic-')) {
        assert.equal(lib.modes[mode].relevantPacks.includes('academic'), true, `${mode}: academic pack`);
      }
    }
    const evidence = new Set(flow.stages.flatMap((stage) => stage.requiredEvidence));
    for (const rule of ruleset.rules) {
      for (const key of rule.evidenceKeys) {
        assert.ok(evidence.has(key), `${flowId}/${rulesetId}: evidence ${key} not covered`);
      }
    }
    assert.ok(
      flow.stages.some((stage) => stage.approvals.includes('submit') || stage.approvals.includes('publish')),
      `${flowId}: submission/publish approval`,
    );
  }
  assert.equal(lib.flows['academic-research'].risk, 'guarded');
  assert.equal(lib.flows['academic-practice'].risk, 'guarded');

  const authorshipRule = lib.rulesets['academic-work'].rules.find((rule) => rule.id === 'academic-authorship-ai');
  assert.match(authorshipRule.requirement, /не выдаётся за собственный/i);
  assert.match(authorshipRule.requirement, /не обходятся/i);
  const integrityRule = lib.rulesets['academic-study'].rules.find((rule) => rule.id === 'study-readiness-integrity');
  assert.match(integrityRule.requirement, /подсказки/i);

  const researchDoc = fs.readFileSync(path.join(ROOT, 'catalog/flows/academic-research/FLOW.md'), 'utf8');
  assert.match(researchDoc, /не помогать обходить антиплагиат/i);
  const sessionDoc = fs.readFileSync(path.join(ROOT, 'catalog/flows/academic-session/FLOW.md'), 'utf8');
  assert.match(sessionDoc, /подсказки[\s\S]*недопустимы/i);

  const broken = JSON.parse(JSON.stringify(lib));
  broken.flows['academic-research'].stages.find((stage) => stage.id === 'format').requiredEvidence = ['format_check'];
  assert.ok(validateLibrary(broken).errors.some(
    (item) => item.includes('academic-research') && item.includes('submission_bundle'),
  ));
});

test('прикладные и отраслевые флоу: rulesets, шаблоны, границы и негативная проверка', () => {
  const expected = [
    'book-publishing',
    'client-proposal-tender',
    'content-publishing',
    'contract-negotiation',
    'course-release',
    'data-migration-cutover',
    'grant-application',
    'health-content-publishing',
    'privacy-compliance-launch',
    'product-launch-gtm',
    'release-publication',
    'scientific-publication',
    'security-incident-response',
  ];
  const approvalActions = ['publish', 'submit', 'deploy', 'production-write', 'budget', 'spend', 'tag', 'destructive'];
  for (const flowId of expected) {
    const flow = lib.flows[flowId];
    const ruleset = lib.rulesets[flowId];
    assert.ok(flow, `${flowId}: flow missing`);
    assert.ok(ruleset, `${flowId}: ruleset missing`);
    assert.equal(flow.risk, 'guarded', `${flowId}: risk`);
    assert.equal(flow.rulesets.includes(flowId), true, `${flowId}: own ruleset`);
    assert.ok(flow.stages.length >= 5, `${flowId}: stages`);
    assert.ok(flow.templates.length >= 2, `${flowId}: templates`);
    for (const template of flow.templates) {
      assert.ok(fs.existsSync(path.join(ROOT, 'catalog', 'flows', flowId, template)), `${flowId}: template ${template}`);
    }
    for (const stage of flow.stages) {
      assert.ok(lib.modes[stage.mode], `${flowId}/${stage.id}: unknown mode ${stage.mode}`);
    }
    assert.ok(
      flow.stages.some((stage) => stage.approvals.some((action) => approvalActions.includes(action))),
      `${flowId}: guarded approval on an action stage`,
    );
    const evidence = new Set(flow.stages.flatMap((stage) => stage.requiredEvidence));
    for (const rule of ruleset.rules) {
      for (const key of rule.evidenceKeys) {
        assert.ok(evidence.has(key), `${flowId}: evidence ${key} not covered`);
      }
    }
    assert.ok(fs.existsSync(path.join(ROOT, 'catalog', 'flows', flowId, 'FLOW.md')), `${flowId}: FLOW.md`);
    assert.ok(fs.existsSync(path.join(ROOT, 'catalog', 'rulesets', flowId, 'RULESET.md')), `${flowId}: RULESET.md`);
  }

  const releaseRule = lib.rulesets['release-publication'].rules.find((rule) => rule.id === 'release-publish');
  assert.match(releaseRule.requirement, /approval/i);
  const incidentRule = lib.rulesets['security-incident-response'].rules.find((rule) => rule.id === 'incident-notify');
  assert.match(incidentRule.requirement, /approval/i);
  const contentRule = lib.rulesets['content-publishing'].rules.find((rule) => rule.id === 'content-authorship');
  assert.match(contentRule.requirement, /не выдаётся за собственное/i);
  const privacyRule = lib.rulesets['privacy-compliance-launch'].rules.find((rule) => rule.id === 'privacy-signoff');
  assert.match(privacyRule.requirement, /approval/i);
  const contractRule = lib.rulesets['contract-negotiation'].rules.find((rule) => rule.id === 'contract-approve');
  assert.match(contractRule.requirement, /approval/i);
  const scienceRule = lib.rulesets['scientific-publication'].rules.find((rule) => rule.id === 'science-authorship');
  assert.match(scienceRule.requirement, /COI|конфликт/i);
  const grantRule = lib.rulesets['grant-application'].rules.find((rule) => rule.id === 'grant-budget');
  assert.match(grantRule.requirement, /лимит/i);
  const healthRule = lib.rulesets['health-content-publishing'].rules.find((rule) => rule.id === 'health-safety');
  assert.match(healthRule.requirement, /диагноз/i);
  assert.match(healthRule.requirement, /дозировок/i);

  const releaseDoc = fs.readFileSync(path.join(ROOT, 'catalog/flows/release-publication/FLOW.md'), 'utf8');
  assert.match(releaseDoc, /CI/i);
  const incidentDoc = fs.readFileSync(path.join(ROOT, 'catalog/flows/security-incident-response/FLOW.md'), 'utf8');
  assert.match(incidentDoc, /Секреты/i);
  assert.match(incidentDoc, /Публичное раскрытие/i);
  const healthDoc = fs.readFileSync(path.join(ROOT, 'catalog/flows/health-content-publishing/FLOW.md'), 'utf8');
  assert.match(healthDoc, /не заменяет диагностику/i);

  const requiredSkills = {
    'release-gate': 'release-publishing',
    'root-cause-analysis': 'incident-response',
    'migration': 'data-migration',
    'contract-risk-review': 'contract-negotiation',
  };
  for (const [modeId, skillId] of Object.entries(requiredSkills)) {
    assert.ok(lib.modes[modeId].skillRefs.includes(skillId), `${modeId}: ${skillId} must be required`);
    assert.ok(fs.existsSync(path.join(ROOT, 'catalog', 'skills', skillId, 'SKILL.md')), `${skillId}: SKILL.md`);
    assert.ok(fs.existsSync(path.join(ROOT, 'catalog', 'skills', skillId, 'record.json')), `${skillId}: record.json`);
  }
  const optionalSkills = {
    'security-review': 'incident-response',
    'data-incident': 'incident-response',
    'communication-materials': 'proposal-tender',
    'requirements-and-specification': 'proposal-tender',
    'research-and-verify': 'scientific-publication',
    'finance-review': 'grant-application',
    'planning-and-okr': 'grant-application',
  };
  for (const [modeId, skillId] of Object.entries(optionalSkills)) {
    assert.ok((lib.modes[modeId].optionalSkillRefs ?? []).includes(skillId), `${modeId}: ${skillId} must be optional`);
  }

  const broken = JSON.parse(JSON.stringify(lib));
  broken.flows['release-publication'].stages.find((stage) => stage.id === 'publish').requiredEvidence = ['release_scope'];
  assert.ok(validateLibrary(broken).errors.some(
    (item) => item.includes('release-publication') && item.includes('publication_smoke'),
  ));
});

test('flows: дубли id каталогов и symlink-шаблоны отклоняются валидатором', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-flow-'));
  try {
    const routing = path.join(temp, 'catalog', 'routing');
    fs.mkdirSync(routing, { recursive: true });
    for (const name of ['vocabulary', 'matrix', 'policy', 'elicitation', 'transitions']) {
      fs.writeFileSync(path.join(routing, `${name}.json`), '{}\n', 'utf8');
    }
    for (const name of ['one', 'two']) {
      const flowDir = path.join(temp, 'catalog', 'flows', name);
      fs.mkdirSync(flowDir, { recursive: true });
      fs.writeFileSync(path.join(flowDir, 'flow.json'), JSON.stringify({
        id: 'dup-flow',
        title: 'Dup',
        summary: 'Dup',
        version: '1.0.0',
        modes: ['bug-fix'],
        stages: [{ id: 'stage', title: 'Stage', goal: 'Goal', requiredEvidence: ['evidence'] }],
      }), 'utf8');
      const rulesetDir = path.join(temp, 'catalog', 'rulesets', name);
      fs.mkdirSync(rulesetDir, { recursive: true });
      fs.writeFileSync(path.join(rulesetDir, 'ruleset.json'), JSON.stringify({
        id: 'dup-ruleset',
        title: 'Dup',
        summary: 'Dup',
        source: { url: 'https://example.com/', edition: '2026-12-25', retrievedAt: '2026-12-25' },
        reviewDueAt: '2027-03-25',
        rules: [{ id: 'rule', title: 'Rule', kind: 'human', requirement: 'Requirement', evidenceKeys: ['evidence'] }],
      }), 'utf8');
    }
    const loaded = loadLibrary(temp);
    assert.equal(loaded.flows['dup-flow']._dir, 'catalog/flows/one');
    assert.equal(loaded.flows['dup-flow']._duplicateDirs.includes('catalog/flows/two'), true);
    assert.equal(loaded.rulesets['dup-ruleset']._duplicateDirs.includes('catalog/rulesets/two'), true);

    const duplicateClone = JSON.parse(JSON.stringify(lib));
    duplicateClone.flows['release-publication']._duplicateDirs = ['catalog/flows/release-publication-copy'];
    assert.ok(validateLibrary(duplicateClone).errors.some(
      (item) => item.includes('flow release-publication') && item.includes('повторяется'),
    ));

    const noTransition = JSON.parse(JSON.stringify(lib));
    delete noTransition.transitions['text-editing']['academic-defense'];
    assert.ok(validateLibrary(noTransition).errors.some(
      (item) => item.includes('academic-research') && item.includes('text-editing') && item.includes('academic-defense'),
    ));

    const flowDir = path.join(temp, 'symlink-flow');
    fs.mkdirSync(path.join(flowDir, 'templates'), { recursive: true });
    const outside = path.join(temp, 'outside.md');
    fs.writeFileSync(outside, 'outside', 'utf8');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outside, path.join(flowDir, 'templates', 'link.md'), 'file');
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (!symlinkCreated) return;
    const symlinkClone = JSON.parse(JSON.stringify(lib));
    const flow = symlinkClone.flows['release-publication'];
    flow._dir = flowDir;
    flow.templates = ['templates/link.md'];
    assert.ok(validateLibrary(symlinkClone).errors.some(
      (item) => item.includes('release-publication') && item.includes('templates/link.md') && item.includes('выходит за пределы'),
    ));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
