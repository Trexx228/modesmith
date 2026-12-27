import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { loadLibrary, validateLibrary, checkProjectPaths, detectProject, initProjectMarker, withLocalProjectProfile, initLocalProfile } from '../src/registry.mjs';
import { decideRoute } from '../src/router.mjs';
import { handleRoute, advanceTask, transitionTask, approveTask, rejectApprovalRequest, requestApproval, recordLoadedSkill, pruneTasks, loadTask, listTasks, planTask, saveTask, verifyRouteLog, routeLogFile, archiveRouteLog, routeLogInsights, cancelTask, migrateTask, CURRENT_TASK_VERSION, taskBackupsDir } from '../src/tasks.mjs';
import { connectOpencode, diagnoseMcp, buildInfo, disconnectOpencode } from '../src/ops.mjs';
import { normalizeEvidenceValue, validateEvidence } from '../src/evidence.mjs';
import { evaluateClassifier } from '../eval/classifier.mjs';
import { calibrateThresholds } from '../eval/calibrate.mjs';
import { writeFileViaGateway, rollbackLastWrite } from '../src/gateway.mjs';
import { handleJsonRpc, createAgentModesContext } from '../src/mcp.mjs';
import { searchLocalSkills, listLocalSkills, verifyLocalSkills, lintBundledSkills, verifySkillDirectory, exportSkillsBundle, importSkillsBundle, listBundledSkills, syncOpencodeSkills, BUILTIN_SKILLS_DIR, validateModeSkillRefs } from '../src/skills.mjs';
import { getPhase, setPhase, resolvePhase, phaseAllowsBuild } from '../src/phase.mjs';
import { detectCapabilities } from '../src/capabilities.mjs';
import { loadEffectivePolicy, evaluatePath, evaluateCommand, evaluateSecret } from '../src/policy.mjs';
import { initVault, setSecret, listSecretNames, getSecrets, passphraseFromEnv } from '../src/secrets.mjs';
import { runHostCommand, redactSecrets } from '../src/exec.mjs';
import { loadMethodCatalog, validateMethodCatalog, validateModeMethodRefs, searchMethods, getMethod, revisionReport, reviewMethod } from '../src/methods.mjs';
import { auditCatalog } from '../src/catalog-audit.mjs';
import { initApprovalSecret } from '../src/approval-auth.mjs';
import { loadPreferences } from '../src/preferences.mjs';
import { planSetup, applySetup, diagnoseDoctor } from '../src/setup.mjs';
import { connectClient, disconnectClient, diagnoseClient } from '../src/clients.mjs';
import { extractPhrases } from '../eval/extract-phrases.mjs';
import { runValueBenchmark } from '../eval/value-benchmark.mjs';
import { PRODUCT_SCOPE, featureScope } from '../src/scope.mjs';
import { UserError, RouteInputError } from '../src/util.mjs';
import { estimateTokens } from '../src/tokens.mjs';
import { extractWorkspaceRoots, collectPendingApprovals, isModesmithWorkspace } from '../integrations/bb-plugin/lib/approvals.mjs';
import { runtimeInfo, updateRuntimeGit } from '../integrations/bb-plugin/lib/runtime.mjs';
import { RUNTIME_TAG, RUNTIME_COMMIT, validateRootPackage, validateActiveWorkflow, validateRuntimePinContents, validateBbPluginManifest, validateRepository } from '../ci/release-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = loadLibrary(ROOT);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-test-'));
}

function initTestApproval(dir, secret = 'test-approval-secret') {
  const file = path.join(dir, 'approval.json');
  initApprovalSecret({ file, secret });
  return {
    file,
    secret,
    env: {
      MODESMITH_APPROVAL_SECRET: secret,
      MODESMITH_APPROVAL_FILE: file,
    },
  };
}

function base(overrides = {}) {
  return { action: 'add', object: 'feature', confidence: 0.92, ...overrides };
}


async function loadOpencodePluginForTest(source, { createSignal: signalFactory, hideProcess = false, mainProcess = false } = {}) {
  const { createRequire } = await import('node:module');
  const nodeRequire = createRequire(import.meta.url);
  const cleanups = [];
  const fakeRequire = (name) => {
    if (name === 'effect') {
      return { Schema: { Struct: (shape) => shape, Boolean: 'boolean', String: 'string', Array: (item) => item, optional: (value) => value } };
    }
    if (name === '@opencode/plugin/gui') {
      if (mainProcess) {
        // Main process build exports only main-side SDK surface (no ComposerPill).
        return {
          Ipc: { define: (spec) => spec },
          Plugin: { define: (plugin) => plugin },
        };
      }
      return {
        Ipc: { define: (spec) => spec },
        Plugin: { define: (plugin) => plugin },
        ComposerPill: Symbol('ComposerPill'),
        Command: Symbol('Command'),
      };
    }
    if (name === 'solid-js') {
      if (mainProcess) {
        // In main, solid-js is an inert placeholder; window symbols are unusable.
        return {};
      }
      return {
        createSignal: signalFactory ?? ((value) => [() => value, () => {}]),
        onCleanup: (fn) => cleanups.push(fn),
      };
    }
    throw new Error(`unexpected module: ${name}`);
  };
  const module = { exports: {} };
  const body = hideProcess ? `const process = undefined;\n${source}` : source;
  new Function('require', 'module', 'exports', body)(
    (name) => (name.startsWith('node:') ? nodeRequire(name) : fakeRequire(name)),
    module,
    module.exports,
  );
  return { definition: module.exports, cleanups };
}

function testSignal(initial) {
  let value = initial;
  return [() => value, (next) => { value = next; }];
}

test('реестр валиден: 57 режимов, 19 пакетов качества, 12 проектов', () => {
  const report = validateLibrary(lib);
  assert.deepEqual(report.errors, []);
  assert.equal(report.ok, true);
  assert.equal(Object.keys(lib.modes).length, 57);
  assert.equal(Object.keys(lib.packs).length, 19);
  assert.equal(Object.keys(lib.projects).length, 12);
});

test('академические маршруты: demo-university, пакет academic, guarded-уточнение и переход с подтверждением', () => {
  const project = lib.projects['demo-university'];
  assert.ok(project);
  assert.equal(project.approvalPolicy.ownerGate, true);
  assert.ok(project.qualityPacks.includes('academic'));
  assert.ok(project.areas.some((area) => area.id === 'research' && area.qualityPacks.includes('academic')));

  const pairs = [
    ['produce', 'research', 'academic-research'],
    ['investigate', 'research', 'academic-research'],
    ['produce', 'thesis', 'academic-research'],
    ['change', 'thesis', 'academic-research'],
    ['review', 'thesis', 'academic-research'],
    ['produce', 'practice', 'academic-practice'],
    ['document', 'practice', 'academic-practice'],
    ['change', 'practice', 'academic-practice'],
    ['produce', 'assignment', 'academic-written-work'],
    ['change', 'assignment', 'academic-written-work'],
    ['edit', 'assignment', 'academic-written-work'],
    ['review', 'assignment', 'academic-written-work'],
    ['plan', 'exam', 'academic-session'],
    ['produce', 'exam', 'academic-session'],
    ['review', 'exam', 'academic-session'],
    ['produce', 'defense', 'academic-defense'],
    ['plan', 'defense', 'academic-defense'],
    ['review', 'defense', 'academic-defense'],
  ];
  for (const [action, object, mode] of pairs) {
    const decision = decideRoute({ lib, project, proposal: { action, object, confidence: 0.93 } });
    assert.equal(decision.status, 'ready', `${action}+${object}`);
    assert.equal(decision.mode, mode, `${action}+${object}`);
    assert.deepEqual(decision.qualityPacks, ['academic'], `${action}+${object}`);
  }

  for (const [action, object] of [['produce', 'research'], ['produce', 'practice']]) {
    const mid = decideRoute({ lib, project, proposal: { action, object, confidence: 0.65 } });
    assert.equal(mid.status, 'needs_clarification', `${action}+${object}`);
    assert.equal(mid.reason, 'guarded_mode_requires_high_confidence');
    assert.equal(mid.clarification.kind, 'intent');
  }

  assert.equal(lib.transitions['research-and-verify']['academic-research'].requiresApproval, true);
  assert.equal(lib.transitions['academic-research']['academic-defense'].requiresApproval, false);

  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-university',
    proposal: { action: 'investigate', object: 'question', confidence: 0.94 },
    taskId: 'academic-transition-1',
    tasksDir,
    save: true,
  });
  assert.throws(
    () => transitionTask({
      lib,
      tasksDir,
      taskId: 'academic-transition-1',
      toMode: 'academic-research',
      reason: 'Исследование оформляем как учебную работу',
    }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );
  const grant = approveTask({
    tasksDir,
    taskId: 'academic-transition-1',
    action: 'transition',
    scope: 'academic-research',
    note: 'Пользователь подтвердил оформление учебной работы',
  }).approval;
  const moved = transitionTask({
    lib,
    tasksDir,
    taskId: 'academic-transition-1',
    toMode: 'academic-research',
    reason: 'Исследование оформляем как учебную работу',
    approved: true,
    grant: grant.id,
  });
  assert.equal(moved.task.mode, 'academic-research');
  assert.equal(moved.task.stage, 'brief');
  assert.deepEqual(moved.task.route.qualityPacks, ['academic']);
});

test('validateLibrary умеет падать на испорченном реестре (негативная проверка)', () => {
  const broken = {
    ...lib,
    matrix: {
      entries: [
        ...lib.matrix.entries,
        { action: 'fly', object: 'bug', mode: 'no-such-mode' },
      ],
    },
  };
  const report = validateLibrary(broken);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((item) => item.includes('неизвестное действие')));
  assert.ok(report.errors.some((item) => item.includes('неизвестный режим')));
});

test('явный запрос feature в demo-android: app-область даёт android-пакет', () => {
  const project = lib.projects['demo-android'];
  const decision = decideRoute({
    lib,
    project,
    proposal: base({ scope: { area: 'app' } }),
  });
  assert.equal(decision.status, 'ready');
  assert.equal(decision.mode, 'feature-delivery');
  assert.deepEqual(decision.areas, ['app']);
  assert.deepEqual(decision.qualityPacks, ['android']);
  assert.ok(decision.docs.includes('catalog/modes/feature-delivery/MODE.md'));
  assert.ok(decision.docs.includes('catalog/packs/android/PACK.md'));
  assert.ok(decision.docs.includes('catalog/projects/demo-android.json'));
  assert.equal(decision.approvalPolicy.ownerGate, true);
  assert.ok(decision.permissions.includes('write'));
});

test('высокая уверенность с альтернативой продолжает работу, альтернатива попадает в runnerUpModes', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['demo-android'],
    proposal: base({
      scope: { area: 'app' },
      alternatives: [{ action: 'fix', object: 'bug' }],
    }),
  });
  assert.equal(decision.status, 'ready');
  assert.equal(decision.mode, 'feature-delivery');
  assert.deepEqual(decision.runnerUpModes, ['bug-fix']);
});

test('средняя уверенность без альтернатив для обратимого режима даёт ready_with_assumption', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['demo-android'],
    proposal: base({ confidence: 0.65, scope: { area: 'app' } }),
  });
  assert.equal(decision.status, 'ready_with_assumption');
  assert.equal(decision.mode, 'feature-delivery');
  assert.equal(decision.assumptions.length, 1);
  assert.match(decision.assumptions[0], /средней уверенности/);
});

test('guarded-режим на средней уверенности требует уточнения даже без альтернатив', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['demo-android'],
    proposal: { action: 'review', object: 'security', confidence: 0.7 },
  });
  assert.equal(decision.status, 'needs_clarification');
  assert.equal(decision.clarification.reason, 'guarded_mode_requires_high_confidence');
  assert.equal(decision.clarification.options.length, 1);
  assert.equal(decision.clarification.options[0].mode, 'security-review');
  assert.equal(decision.clarification.options[0].recommended, true);
});

test('неоднозначность: один уточняющий раунд, затем blocked (лимит)', () => {
  const tasksDir = tempDir();
  const proposal = {
    action: 'fix',
    object: 'bug',
    confidence: 0.63,
    alternatives: [{ action: 'add', object: 'feature' }],
    scope: { area: 'app' },
  };
  const first = handleRoute({
    lib,
    projectId: 'demo-android',
    proposal,
    taskId: 'amb-1',
    tasksDir,
    save: true,
  });
  assert.equal(first.decision.status, 'needs_clarification');
  assert.equal(first.decision.clarification.kind, 'intent');
  assert.equal(first.decision.clarification.slot, 'intent');
  assert.equal(first.decision.clarification.options.length, 2);
  assert.equal(first.decision.clarification.options[0].mode, 'bug-fix');
  assert.equal(first.decision.clarification.options[0].recommended, true);

  const second = handleRoute({
    lib,
    projectId: 'demo-android',
    proposal,
    taskId: 'amb-1',
    tasksDir,
    save: true,
  });
  assert.equal(second.decision.status, 'blocked');
  assert.equal(second.decision.reason, 'clarification_limit_reached');
  assert.ok(second.decision.pendingQuestion);
  assert.equal(second.task.status, 'blocked');
});

test('уточнение по обязательному входу: sources для course-production, ответ снимает блок', () => {
  const tasksDir = tempDir();
  const projectId = 'demo-web';
  const first = handleRoute({
    lib,
    projectId,
    proposal: { action: 'produce', object: 'content', confidence: 0.95 },
    taskId: 'course-1',
    tasksDir,
    save: true,
  });
  assert.equal(first.decision.status, 'needs_clarification');
  assert.equal(first.decision.clarification.kind, 'input');
  assert.equal(first.decision.clarification.slot, 'sources');
  assert.equal(first.task.pendingClarification.slot, 'sources');

  const second = handleRoute({
    lib,
    projectId,
    proposal: {
      action: 'produce',
      object: 'content',
      confidence: 0.95,
      inputs: { sources: ['content/paths/demo-web', 'docs/reference'] },
      clarificationAnswer: 'Использую текущий контент курса и справочник.',
    },
    taskId: 'course-1',
    tasksDir,
    save: true,
  });
  assert.equal(second.decision.status, 'ready');
  assert.equal(second.decision.mode, 'course-production');
  assert.deepEqual(second.decision.qualityPacks, ['content']);
  assert.equal(second.decision.clarificationResolved, true);
  assert.equal(second.task.status, 'active');
  assert.equal(second.task.pendingClarification, null);
  assert.ok(second.task.decisions.some((item) => item.type === 'clarification_resolved'));
  assert.deepEqual(second.task.inputs.sources, ['content/paths/demo-web', 'docs/reference']);
});

test('несколько областей проекта: без области задаётся вопрос, с областью выбирается её пакет', () => {
  const tasksDir = tempDir();
  const project = lib.projects['demo-web'];
  const firstProposal = { action: 'add', object: 'feature', confidence: 0.95 };
  const preview = decideRoute({ lib, project, proposal: firstProposal });
  assert.equal(preview.status, 'needs_clarification');
  assert.equal(preview.clarification.kind, 'area');
  assert.equal(preview.clarification.slot, 'area');
  assert.ok(preview.clarification.options.length >= 3);

  const first = handleRoute({
    lib,
    projectId: 'demo-web',
    proposal: firstProposal,
    taskId: 'area-1',
    tasksDir,
    save: true,
  });
  assert.equal(first.decision.status, 'needs_clarification');

  const second = handleRoute({
    lib,
    projectId: 'demo-web',
    proposal: { ...firstProposal, scope: { area: 'web' }, clarificationAnswer: 'Веб-приложение' },
    taskId: 'area-1',
    tasksDir,
    save: true,
  });
  assert.equal(second.decision.status, 'ready');
  assert.deepEqual(second.decision.areas, ['web']);
  assert.deepEqual(second.decision.qualityPacks, ['web']);
  assert.equal(second.task.status, 'active');
});

test('scope.targets сопоставляется с путями области; relevantPacks фильтрует пакеты режима', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['demo-data'],
    proposal: {
      action: 'investigate',
      object: 'data',
      confidence: 0.94,
      scope: { targets: ['src/pipeline/ingest.py'] },
      inputs: { ticket: 'DEMO-101' },
    },
  });
  assert.equal(decision.status, 'ready');
  assert.equal(decision.mode, 'data-incident');
  assert.deepEqual(decision.areas, ['data']);
  assert.deepEqual(decision.qualityPacks, ['data']);
});

test('areaPolicy=project у release-gate не сужает пакеты до одной области', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['demo-android'],
    proposal: {
      action: 'release',
      object: 'release',
      confidence: 0.95,
      scope: { area: 'app' },
    },
  });
  assert.equal(decision.status, 'ready');
  assert.equal(decision.mode, 'release-gate');
  assert.deepEqual(decision.areas, []);
  assert.deepEqual(decision.qualityPacks, ['android', 'content', 'data']);
  assert.ok(decision.approvals.includes('publish'));
});

test('неизвестная область и некорректная карточка отклоняются с понятной ошибкой', () => {
  const project = lib.projects['demo-android'];
  assert.throws(
    () => decideRoute({ lib, project, proposal: base({ scope: { area: 'nope' } }) }),
    (error) => error instanceof RouteInputError && error.message.includes('Неизвестная область'),
  );
  assert.throws(
    () => decideRoute({ lib, project, proposal: { action: 'fly', object: 'bug', confidence: 0.9 } }),
    (error) => error instanceof RouteInputError && error.message.includes('Неизвестное значение action'),
  );
  assert.throws(
    () => decideRoute({ lib, project, proposal: { action: 'fix', object: 'bug' } }),
    (error) => error instanceof RouteInputError && error.message.includes('confidence'),
  );
});

test('неподдерживаемая комбинация action+object даёт уточнение, а не случайный режим', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['demo-android'],
    proposal: { action: 'produce', object: 'bug', confidence: 0.95 },
  });
  assert.equal(decision.status, 'needs_clarification');
  assert.equal(decision.clarification.kind, 'intent');
  assert.equal(decision.clarification.options.length, 0);
});

test('этапы задачи: evidence обязательно, затем переход к следующему и завершение', () => {
  const tasksDir = tempDir();
  const started = handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: base({ scope: { area: 'app' } }),
    taskId: 'flow-1',
    tasksDir,
    save: true,
  });
  assert.equal(started.decision.status, 'ready');
  assert.equal(started.decision.stage, 'plan');
  assert.deepEqual(started.decision.requiredEvidence, ['plan', 'acceptance_criteria']);

  assert.throws(
    () => advanceTask({ lib, tasksDir, taskId: 'flow-1', evidence: { plan: 'план готов' } }),
    (error) => error instanceof UserError && error.code === 'MISSING_EVIDENCE',
  );

  const step1 = advanceTask({
    lib,
    tasksDir,
    taskId: 'flow-1',
    evidence: { plan: 'план готов', acceptance_criteria: 'критерии согласованы' },
    note: 'план утверждён',
  });
  assert.equal(step1.completed, false);
  assert.equal(step1.nextStage.id, 'implement');
  assert.equal(step1.task.stage, 'implement');

  const step2 = advanceTask({
    lib,
    tasksDir,
    taskId: 'flow-1',
    evidence: { changes: 'реализовано в app/...' },
  });
  assert.equal(step2.task.stage, 'verify');

  const flowVerifyTask = loadTask(tasksDir, 'flow-1');
  flowVerifyTask.history.push({ at: new Date().toISOString(), event: 'gateway_exec', routeId: flowVerifyTask.routeId, commandId: 'test', exitCode: 0, timedOut: false, sha256: 'a'.repeat(64), outputPreview: 'check.ps1: PASS' });
  saveTask(tasksDir, flowVerifyTask);
  const step3 = advanceTask({
    lib,
    tasksDir,
    taskId: 'flow-1',
  });
  assert.equal(step3.task.stage, 'review');

  const step4 = advanceTask({
    lib,
    tasksDir,
    taskId: 'flow-1',
    evidence: { review_result: 'замечаний нет' },
  });
  assert.equal(step4.completed, true);
  assert.equal(step4.task.status, 'completed');
  assert.equal(step4.task.stage, 'review');
});

test('continuation возвращает текущий этап, а завершённая задача не продолжается', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: base({ scope: { area: 'app' } }),
    taskId: 'resume-1',
    tasksDir,
    save: true,
  });
  advanceTask({
    lib,
    tasksDir,
    taskId: 'resume-1',
    evidence: { plan: 'план изменений согласован', acceptance_criteria: 'критерии приёмки определены' },
  });

  const resumed = handleRoute({
    lib,
    projectId: null,
    proposal: { continuation: true },
    taskId: 'resume-1',
    tasksDir,
  });
  assert.equal(resumed.decision.status, 'ready');
  assert.equal(resumed.decision.resumed, true);
  assert.equal(resumed.decision.mode, 'feature-delivery');
  assert.equal(resumed.decision.stage, 'implement');
  assert.deepEqual(resumed.decision.requiredEvidence, ['changes']);
  assert.ok(resumed.task.history.some((item) => item.event === 'resumed'));

  advanceTask({ lib, tasksDir, taskId: 'resume-1', evidence: { changes: 'изменения внесены в app/src/reader' } });
  const resumeVerifyTask = loadTask(tasksDir, 'resume-1');
  resumeVerifyTask.history.push({ at: new Date().toISOString(), event: 'gateway_exec', routeId: resumeVerifyTask.routeId, commandId: 'test', exitCode: 0, timedOut: false, sha256: 'b'.repeat(64), outputPreview: 'gradle test: PASS, 42 tests' });
  saveTask(tasksDir, resumeVerifyTask);
  advanceTask({ lib, tasksDir, taskId: 'resume-1' });
  advanceTask({ lib, tasksDir, taskId: 'resume-1', evidence: { review_result: 'замечаний по диффу нет' } });
  const completed = loadTask(tasksDir, 'resume-1');
  assert.equal(completed.status, 'completed');

  const after = handleRoute({
    lib,
    projectId: null,
    proposal: { continuation: true },
    taskId: 'resume-1',
    tasksDir,
  });
  assert.equal(after.decision.status, 'blocked');
  assert.equal(after.decision.reason, 'task_completed');
});

test('переход из security-review в security-fix требует подтверждения; запрещённый переход отклоняется', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'review', object: 'security', confidence: 0.95 },
    taskId: 'sec-1',
    tasksDir,
    save: true,
  });

  assert.throws(
    () => transitionTask({ lib, tasksDir, taskId: 'sec-1', toMode: 'security-fix', reason: 'нашли XSS' }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );
  assert.throws(
    () => transitionTask({ lib, tasksDir, taskId: 'sec-1', toMode: 'course-production', reason: 'нельзя' }),
    (error) => error instanceof UserError && error.code === 'INVALID_TRANSITION',
  );
  assert.throws(
    () => transitionTask({
      lib,
      tasksDir,
      taskId: 'sec-1',
      toMode: 'security-fix',
      reason: 'Пользователь подтвердил исправление находки',
      approved: true,
      area: 'app',
    }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_GRANT_REQUIRED',
  );
  const wrongGrant = approveTask({
    tasksDir,
    taskId: 'sec-1',
    action: 'transition',
    scope: 'bug-fix',
  }).approval;
  assert.throws(
    () => transitionTask({
      lib,
      tasksDir,
      taskId: 'sec-1',
      toMode: 'security-fix',
      reason: 'Пользователь подтвердил исправление находки',
      approved: true,
      grant: wrongGrant.id,
      area: 'app',
    }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_GRANT_SCOPE_MISMATCH',
  );
  const grant = approveTask({
    tasksDir,
    taskId: 'sec-1',
    action: 'transition',
    scope: 'security-fix',
    note: 'Пользователь подтвердил исправление находки',
  }).approval;

  const result = transitionTask({
    lib,
    tasksDir,
    taskId: 'sec-1',
    toMode: 'security-fix',
    reason: 'Пользователь подтвердил исправление находки',
    approved: true,
    grant: grant.id,
    area: 'app',
  });
  assert.equal(result.task.mode, 'security-fix');
  assert.equal(result.task.stage, 'confirm');
  assert.deepEqual(result.task.route.areas, ['app']);
  assert.ok(result.task.route.docs.includes('catalog/modes/security-fix/MODE.md'));
  assert.ok(result.task.route.docs.includes('catalog/packs/android/PACK.md'));
  const transition = result.task.decisions.find((item) => item.type === 'transition');
  assert.equal(transition.from, 'security-review');
  assert.equal(transition.to, 'security-fix');
  assert.equal(transition.approved, true);
  assert.equal(transition.grantId, grant.id);
  const usedGrant = result.task.approvals.find((item) => item.id === grant.id);
  assert.ok(usedGrant.consumedAt);
  assert.equal(usedGrant.consumedBy, 'transition:security-review->security-fix');
  assert.ok(result.task.history.some((item) => item.event === 'approval_granted'));
});

test('переход из read-only ревью в release-gate не требует подтверждения', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'review', object: 'code', confidence: 0.95, scope: { area: 'app' } },
    taskId: 'rev-1',
    tasksDir,
    save: true,
  });
  const result = transitionTask({
    lib,
    tasksDir,
    taskId: 'rev-1',
    toMode: 'release-gate',
    reason: 'Изменения проверены, готовим релиз',
  });
  assert.equal(result.task.mode, 'release-gate');
  assert.equal(result.task.stage, 'scope');
});

test('переход research-and-verify -> course-production не проходит без sources и проходит с inputs', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-web',
    proposal: { action: 'investigate', object: 'question', confidence: 0.94 },
    taskId: 'res-course-1',
    tasksDir,
    save: true,
  });

  const grant = approveTask({
    tasksDir,
    taskId: 'res-course-1',
    action: 'transition',
    scope: 'course-production',
    note: 'Пользователь подтвердил подготовку курса',
  }).approval;

  assert.throws(
    () => transitionTask({
      lib,
      tasksDir,
      taskId: 'res-course-1',
      toMode: 'course-production',
      reason: 'Исследование завершено, пользователь подтвердил подготовку курса',
      approved: true,
      grant: grant.id,
    }),
    (error) =>
      error instanceof UserError &&
      error.code === 'MISSING_REQUIRED_INPUT' &&
      error.message.includes('sources'),
  );
  const unchanged = loadTask(tasksDir, 'res-course-1');
  assert.equal(unchanged.mode, 'research-and-verify');
  assert.equal(unchanged.inputs.sources, undefined);
  assert.ok(!unchanged.history.some((item) => item.event === 'transitioned'));
  assert.equal(unchanged.approvals.find((item) => item.id === grant.id).consumedAt, null);

  const result = transitionTask({
    lib,
    tasksDir,
    taskId: 'res-course-1',
    toMode: 'course-production',
    reason: 'Исследование завершено, источники собраны, пользователь подтвердил подготовку курса',
    approved: true,
    grant: grant.id,
    inputs: { sources: ['docs/reference'] },
  });
  assert.equal(result.task.mode, 'course-production');
  assert.deepEqual(result.task.inputs.sources, ['docs/reference']);
  assert.deepEqual(result.task.route.qualityPacks, ['content']);
  assert.equal(result.task.stage, 'intake');
});

test('CLI transition проверяет обязательные inputs и принимает --input с JSON-значением', () => {
  const dir = tempDir();
  const tasksDir = path.join(dir, 'tasks');
  const proposalFile = path.join(dir, 'proposal.json');
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  fs.writeFileSync(
    proposalFile,
    JSON.stringify({
      project: 'demo-web',
      action: 'investigate',
      object: 'question',
      confidence: 0.94,
    }),
    'utf8',
  );
  execFileSync(
    process.execPath,
    [cli, 'route', '--proposal', proposalFile, '--task', 'cli-trans-1', '--tasks-dir', tasksDir],
    { encoding: 'utf8' },
  );
  const approval = initTestApproval(dir);
  const approved = JSON.parse(
    execFileSync(
      process.execPath,
      [
        cli,
        'approve',
        '--task',
        'cli-trans-1',
        '--action',
        'transition',
        '--scope',
        'course-production',
        '--tasks-dir',
        tasksDir,
      ],
      { encoding: 'utf8', env: { ...process.env, ...approval.env } },
    ),
  );
  assert.equal(approved.ok, true);
  assert.ok(approved.approval.id);

  const baseArgs = [
    cli,
    'transition',
    '--task',
    'cli-trans-1',
    '--to',
    'course-production',
    '--reason',
    'Пользователь подтвердил подготовку курса',
    '--approved',
    '--grant',
    approved.approval.id,
    '--tasks-dir',
    tasksDir,
  ];
  const failed = spawnSync(process.execPath, baseArgs, { encoding: 'utf8' });
  assert.equal(failed.status, 2);
  const failedPayload = JSON.parse(failed.stdout);
  assert.equal(failedPayload.ok, false);
  assert.equal(failedPayload.error.code, 'MISSING_REQUIRED_INPUT');
  assert.match(failedPayload.error.message, /sources/);

  const succeeded = spawnSync(
    process.execPath,
    [...baseArgs, '--input', 'sources=["docs/reference"]'],
    { encoding: 'utf8' },
  );
  assert.equal(succeeded.status, 0);
  const succeededPayload = JSON.parse(succeeded.stdout);
  assert.equal(succeededPayload.ok, true);
  assert.equal(succeededPayload.task.mode, 'course-production');
  assert.deepEqual(succeededPayload.task.inputs.sources, ['docs/reference']);
  assert.deepEqual(succeededPayload.task.route.qualityPacks, ['content']);
  assert.ok(succeededPayload.task.approvals.find((item) => item.id === approved.approval.id).consumedAt);
});

test('переход в режим с обязательной областью требует --area, если область не определена', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-web',
    proposal: { action: 'release', object: 'release', confidence: 0.95 },
    taskId: 'rel-area-1',
    tasksDir,
    save: true,
  });
  const grant = approveTask({
    tasksDir,
    taskId: 'rel-area-1',
    action: 'transition',
    scope: 'bug-fix',
    note: 'Пользователь подтвердил исправление блокирующего дефекта',
  }).approval;
  assert.throws(
    () => transitionTask({
      lib,
      tasksDir,
      taskId: 'rel-area-1',
      toMode: 'bug-fix',
      reason: 'Нашли блокирующий дефект, пользователь подтвердил исправление',
      approved: true,
      grant: grant.id,
    }),
    (error) => error instanceof UserError && error.code === 'AREA_REQUIRED',
  );
  assert.equal(loadTask(tasksDir, 'rel-area-1').approvals.find((item) => item.id === grant.id).consumedAt, null);
  const result = transitionTask({
    lib,
    tasksDir,
    taskId: 'rel-area-1',
    toMode: 'bug-fix',
    reason: 'Нашли блокирующий дефект в веб-приложении, пользователь подтвердил исправление',
    approved: true,
    grant: grant.id,
    area: 'web',
  });
  assert.deepEqual(result.task.route.areas, ['web']);
  assert.deepEqual(result.task.route.qualityPacks, ['web']);
});

test('doctor проверяет существование путей областей и падает на отсутствующем пути', () => {
  const root = tempDir();
  for (const dir of ['src', 'scripts', 'tests', 'content', 'core', '.agent']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# test\n', 'utf8');

  const okReport = checkProjectPaths(lib, 'demo-desktop', root);
  assert.equal(okReport.ok, true);
  assert.ok(okReport.checks.length >= 6);
  assert.ok(okReport.checks.every((item) => item.exists));

  fs.rmSync(path.join(root, 'core'), { recursive: true, force: true });
  const broken = checkProjectPaths(lib, 'demo-desktop', root);
  assert.equal(broken.ok, false);
  assert.ok(broken.errors.some((item) => item.includes('core')));
});

test('идентификатор задачи защищён от выхода из каталога, список задач читается', () => {
  const tasksDir = tempDir();
  assert.throws(
    () => handleRoute({
      lib,
      projectId: 'demo-android',
      proposal: base({ scope: { area: 'app' } }),
      taskId: '../evil',
      tasksDir,
      save: true,
    }),
    (error) => error instanceof UserError && error.code === 'INVALID_TASK_ID',
  );
  handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: base({ scope: { area: 'app' } }),
    taskId: 'list-1',
    tasksDir,
    save: true,
  });
  const tasks = listTasks(tasksDir);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, 'list-1');
});

test('policy: некорректные типы слоёв и служебные ключи дают INVALID_POLICY, а не внутреннюю TypeError', () => {
  const root = tempDir();
  const dir = path.join(root, '.agent', 'modes');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'policy.json');
  const cases = [
    { read: 'bad' },
    { exec: [] },
    { read: { allow: '**' } },
    { exec: { timeoutMs: 10 } },
    { exec: { maxOutputBytes: 10 } },
    { phase: { unknownExternal: 'maybe' } },
    JSON.parse('{"__proto__":{"exec":{"allow":["*"]}}}'),
  ];
  for (const data of cases) {
    fs.writeFileSync(file, JSON.stringify(data), 'utf8');
    assert.throws(
      () => loadEffectivePolicy(root, {}),
      (error) => error instanceof UserError && error.code === 'INVALID_POLICY',
      `ожидался INVALID_POLICY для ${JSON.stringify(data)}`,
    );
  }
  fs.writeFileSync(file, JSON.stringify({ read: { deny: ['**/.secret'] } }), 'utf8');
  const ok = loadEffectivePolicy(root, {});
  assert.ok(ok.policy.read.deny.includes('**/.secret'));
});

test('CLI --version/-v и --help/-h отвечают без BAD_ARGS', () => {
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const flag of ['--version', '-v']) {
    const output = execFileSync(process.execPath, [cli, flag], { encoding: 'utf8' }).trim();
    assert.equal(output, pkg.version);
  }
  for (const flag of ['--help', '-h']) {
    const output = execFileSync(process.execPath, [cli, flag], { encoding: 'utf8' });
    assert.match(output, /ModeSmith/);
    assert.match(output, /--version/);
  }
});

test('CLI route: валидная карточка возвращает JSON с решением и сохраняет задачу', () => {
  const dir = tempDir();
  const proposalFile = path.join(dir, 'proposal.json');
  const tasksDir = path.join(dir, 'tasks');
  fs.writeFileSync(
    proposalFile,
    JSON.stringify({
      project: 'demo-desktop',
      action: 'add',
      object: 'feature',
      confidence: 0.9,
      scope: { area: 'app' },
    }),
    'utf8',
  );
  const output = execFileSync(
    process.execPath,
    [path.join(ROOT, 'src', 'cli.mjs'), 'route', '--proposal', proposalFile, '--task', 'cli-1', '--tasks-dir', tasksDir],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(output);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.saved, true);
  assert.equal(parsed.decision.status, 'ready');
  assert.equal(parsed.decision.mode, 'feature-delivery');
  assert.equal(parsed.decision.taskId, 'cli-1');
  assert.deepEqual(parsed.decision.qualityPacks, ['desktop']);
  assert.ok(fs.existsSync(path.join(tasksDir, 'cli-1.json')));
  const logFile = path.join(tasksDir, 'route-log.jsonl');
  assert.ok(fs.existsSync(logFile));
  const logEntry = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).at(-1));
  assert.equal(logEntry.taskId, 'cli-1');
  assert.equal(logEntry.mode, 'feature-delivery');
  assert.equal(logEntry.status, 'ready');
  assert.ok(!('utterance' in logEntry));
});

test('CLI advance и task show работают через JSON-контракт', () => {
  const dir = tempDir();
  const proposalFile = path.join(dir, 'proposal.json');
  const tasksDir = path.join(dir, 'tasks');
  fs.writeFileSync(
    proposalFile,
    JSON.stringify({
      project: 'demo-desktop',
      action: 'add',
      object: 'feature',
      confidence: 0.9,
      scope: { area: 'app' },
    }),
    'utf8',
  );
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  execFileSync(process.execPath, [cli, 'route', '--proposal', proposalFile, '--task', 'cli-2', '--tasks-dir', tasksDir], { encoding: 'utf8' });

  const advanced = JSON.parse(
    execFileSync(
      process.execPath,
      [
        cli,
        'advance',
        '--task',
        'cli-2',
        '--tasks-dir',
        tasksDir,
        '--evidence',
        'plan=план готов',
        '--evidence',
        'acceptance_criteria=критерии определены',
      ],
      { encoding: 'utf8' },
    ),
  );
  assert.equal(advanced.ok, true);
  assert.equal(advanced.task.stage, 'implement');

  const shown = JSON.parse(
    execFileSync(process.execPath, [cli, 'task', 'show', '--task', 'cli-2', '--tasks-dir', tasksDir], { encoding: 'utf8' }),
  );
  assert.equal(shown.ok, true);
  assert.equal(shown.task.stage, 'implement');
  assert.ok(shown.task.evidence['feature-delivery:plan']);
});

test('проектный гарант demo-data требует корректный DEMO-N до маршрутизации', () => {
  const project = lib.projects['demo-data'];
  const missing = decideRoute({
    lib,
    project,
    proposal: { action: 'investigate', object: 'data', confidence: 0.93 },
  });
  assert.equal(missing.status, 'needs_clarification');
  assert.equal(missing.reason, 'project_guard_input');
  assert.equal(missing.clarification.kind, 'input');
  assert.equal(missing.clarification.slot, 'ticket');
  assert.equal(missing.clarification.guardId, 'demo-data-ticket');

  const invalid = decideRoute({
    lib,
    project,
    proposal: { action: 'investigate', object: 'data', confidence: 0.93, inputs: { ticket: 'bug-123' } },
  });
  assert.equal(invalid.status, 'needs_clarification');
  assert.equal(invalid.reason, 'project_guard_input');
  assert.equal(invalid.clarification.invalid, true);

  const ok = decideRoute({
    lib,
    project,
    proposal: { action: 'review', object: 'data', confidence: 0.93, inputs: { ticket: 'DEMO-42' } },
  });
  assert.equal(ok.status, 'ready');
  assert.equal(ok.mode, 'data-quality-review');
  assert.deepEqual(ok.qualityPacks, ['data']);
});

test('проектный гарант добавляет обязательное evidence на этапе', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'release', object: 'release', confidence: 0.95 },
    taskId: 'guard-rel-1',
    tasksDir,
    save: true,
  });
  const step1 = advanceTask({
    lib,
    tasksDir,
    taskId: 'guard-rel-1',
    evidence: { release_scope: 'релиз 1.0.0 для Android' },
  });
  assert.equal(step1.nextStage.id, 'checks');

  assert.throws(
    () => advanceTask({
      lib,
      tasksDir,
      taskId: 'guard-rel-1',
      evidence: { checks: 'check.ps1: PASS, все проверки зелёные' },
    }),
    (error) =>
      error instanceof UserError &&
      error.code === 'MISSING_EVIDENCE' &&
      error.message.includes('release_gate_checks'),
  );

  const step2 = advanceTask({
    lib,
    tasksDir,
    taskId: 'guard-rel-1',
    evidence: {
      checks: 'check.ps1: PASS, все проверки зелёные',
      release_gate_checks: 'release-gate.ps1: подпись и версия подтверждены',
    },
  });
  assert.equal(step2.nextStage.id, 'risks');
});

test('evidence: строки проверяются на осмысленность, структурированные типы валидируются', () => {
  const tasksDir = tempDir();
  const root = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'fix', object: 'bug', confidence: 0.92, scope: { area: 'app' } },
    taskId: 'ev-1',
    tasksDir,
    save: true,
  });

  assert.throws(
    () => advanceTask({ lib, tasksDir, taskId: 'ev-1', evidence: { reproduction: 'ок' } }),
    (error) => error instanceof UserError && error.code === 'EVIDENCE_TOO_SHORT',
  );
  assert.throws(
    () => advanceTask({ lib, tasksDir, taskId: 'ev-1', evidence: { reproduction: 'выполнено' } }),
    (error) => error instanceof UserError && error.code === 'EVIDENCE_TOO_GENERIC',
  );
  assert.throws(
    () => normalizeEvidenceValue(
      'root_cause',
      { type: 'command', command: 'node --test', exitCode: 1, output: 'fail' },
      { root },
    ),
    (error) => error instanceof UserError && error.code === 'EVIDENCE_COMMAND_FAILED',
  );
  assert.throws(
    () => normalizeEvidenceValue('root_cause', { type: 'file', path: 'missing.md' }, { root }),
    (error) => error instanceof UserError && error.code === 'EVIDENCE_FILE_NOT_FOUND',
  );
  assert.throws(
    () => normalizeEvidenceValue('root_cause', { type: 'file', path: '../outside.md' }, { root }),
    (error) => error instanceof UserError && error.code === 'EVIDENCE_OUTSIDE_ROOT',
  );
  assert.throws(
    () => validateEvidence(JSON.parse('{"__proto__":{"type":"text","text":"12345678"}}'), [], { root }),
    (error) => error instanceof UserError && error.code === 'INVALID_EVIDENCE',
  );

  const step1 = advanceTask({
    lib,
    tasksDir,
    taskId: 'ev-1',
    root,
    evidence: {
      reproduction: {
        type: 'command',
        command: 'node --test',
        exitCode: 0,
        output: 'failing test reproduced before fix',
      },
    },
  });
  assert.equal(step1.task.stage, 'isolate');
  const recordedRepro = step1.task.evidence['bug-fix:reproduce'].values.reproduction;
  assert.equal(recordedRepro.type, 'command');
  assert.equal(recordedRepro.exitCode, 0);

  fs.writeFileSync(path.join(root, 'root-cause.md'), 'Причина: гонка при закрытии базы.', 'utf8');
  const step2 = advanceTask({
    lib,
    tasksDir,
    taskId: 'ev-1',
    root,
    evidence: { root_cause: { type: 'file', path: 'root-cause.md' } },
  });
  assert.equal(step2.task.stage, 'fix');
  const recordedFile = step2.task.evidence['bug-fix:isolate'].values.root_cause;
  assert.equal(recordedFile.type, 'file');
  assert.equal(recordedFile.path, 'root-cause.md');
  assert.equal(recordedFile.sha256.length, 64);
  assert.ok(recordedFile.size > 0);
});

test('detectProject: маркер вверх по дереву, env и git remote; initProjectMarker создаёт маркер', () => {
  const root = tempDir();
  const nested = path.join(root, 'deep', 'nested');
  fs.mkdirSync(nested, { recursive: true });
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.agent', 'modes', 'project.json'),
    JSON.stringify({ project: 'demo-web' }),
    'utf8',
  );
  assert.equal(detectProject(lib, nested, {}).id, 'demo-web');
  assert.equal(detectProject(lib, nested, { AGENT_MODES_PROJECT: 'demo-desktop' }).id, 'demo-desktop');
  assert.throws(
    () => detectProject(lib, nested, { AGENT_MODES_PROJECT: 'nope' }),
    (error) => error instanceof UserError && error.code === 'PROJECT_NOT_FOUND',
  );

  const gitRoot = tempDir();
  const gitNested = path.join(gitRoot, 'sub', 'dir');
  fs.mkdirSync(gitNested, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: gitRoot });
  execFileSync(
    'git',
    ['remote', 'add', 'origin', 'https://github.com/example/demo-data.git'],
    { cwd: gitRoot },
  );
  assert.equal(detectProject(lib, gitNested, {}).id, 'demo-data');

  const initRoot = tempDir();
  const dry = initProjectMarker(lib, 'demo-desktop', initRoot, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(fs.existsSync(path.join(initRoot, '.agent', 'modes', 'project.json')), false);
  const created = initProjectMarker(lib, 'demo-desktop', initRoot);
  assert.equal(created.changed, true);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(initRoot, '.agent', 'modes', 'project.json'), 'utf8')).project,
    'demo-desktop',
  );
  const nestedInit = path.join(initRoot, 'worktree', 'nested');
  fs.mkdirSync(nestedInit, { recursive: true });
  assert.equal(detectProject(lib, nestedInit, {}).id, 'demo-desktop');
  const again = initProjectMarker(lib, 'demo-desktop', initRoot);
  assert.equal(again.already, true);
  assert.equal(again.changed, false);
  assert.throws(
    () => initProjectMarker(lib, 'demo-web', initRoot),
    (error) => error instanceof UserError && error.code === 'PROJECT_MARKER_CONFLICT',
  );
});

test('eval классификатора: эталонные predictions дают 100%, ошибочные фиксируют unsafeAutoProceed', () => {
  const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'eval', 'cases.json'), 'utf8')).cases;
  const gold = Object.fromEntries(cases.map((item) => [item.id, item.proposal]));
  const perfect = evaluateClassifier({ lib, cases, predictions: gold });
  assert.equal(perfect.summary.accuracy, 1);
  assert.equal(perfect.summary.unsafeAutoProceed, 0);
  assert.equal(perfect.summary.overClarification, 0);
  assert.equal(perfect.summary.missingPredictions, 0);
  assert.equal(perfect.summary.failedCases, 0);
  assert.equal(perfect.summary.slots.action.accuracy, 1);

  const bad = structuredClone(gold);
  bad['demo-android-ambiguous-clean-reader'] = {
    action: 'fix',
    object: 'bug',
    confidence: 0.99,
    scope: { area: 'app' },
  };
  const report = evaluateClassifier({ lib, cases, predictions: bad });
  assert.ok(report.summary.failedCases >= 1);
  assert.ok(report.summary.unsafeAutoProceed >= 1);
  assert.ok(report.summary.accuracy < 1);
  assert.equal(report.summary.missingPredictions, 0);

  const partial = { ...gold };
  delete partial['demo-desktop-bugfix'];
  const missing = evaluateClassifier({ lib, cases, predictions: partial });
  assert.equal(missing.summary.missingPredictions, 1);
  assert.equal(missing.summary.failedCases, 1);
  assert.equal(missing.summary.checks.total, cases.length);
  assert.ok(missing.summary.accuracy < 1);

  const empty = evaluateClassifier({ lib, cases, predictions: {} });
  assert.equal(empty.summary.missingPredictions, cases.length);
  assert.equal(empty.summary.failedCases, cases.length);
  assert.equal(empty.summary.checks.total, cases.length);
  assert.equal(empty.summary.checks.passed, 0);
  assert.equal(empty.summary.accuracy, 0);

  const invalid = structuredClone(gold);
  invalid['demo-android-add-reader-feature'] = { action: 'fly', object: 'feature', confidence: 0.9 };
  const crashed = evaluateClassifier({ lib, cases, predictions: invalid });
  assert.equal(crashed.summary.missingPredictions, 0);
  assert.equal(crashed.summary.failedCases, 1);
  assert.equal(crashed.summary.checks.total, cases.length);
  assert.equal(crashed.summary.checks.passed, cases.length - 1);
  assert.ok(crashed.summary.accuracy < 1);
  assert.ok(crashed.results.find((item) => item.id === 'demo-android-add-reader-feature').error);
});

test('route --explain: decision.explanation показывает правило, пороги, кандидатов и итог без изменения решения', async () => {
  const root = tempDir();
  const proposal = { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } };
  const plain = planTask({ lib, projectId: 'demo-android', proposal });
  assert.equal('explanation' in plain, false);

  const explained = planTask({ lib, projectId: 'demo-android', proposal, explain: true });
  assert.equal(explained.status, 'ready');
  assert.equal(explained.explanation.rule, 'confidence_high');
  assert.equal(explained.explanation.input.confidenceBand, 'high');
  assert.equal(explained.explanation.matrix.primary.supported, true);
  assert.equal(explained.explanation.matrix.primary.mode, 'feature-delivery');
  assert.equal(explained.explanation.outcome.mode, 'feature-delivery');
  assert.equal(explained.explanation.outcome.stage, explained.stage);
  assert.equal(explained.explanation.thresholds.guardedRequiresHighConfidence, true);
  assert.ok(Array.isArray(explained.explanation.outcome.qualityPacks));
  assert.ok(['mode.relevantPacks', 'mode.relevantPacksFallback', 'areas.qualityPacks', 'project.qualityPacks']
    .includes(explained.explanation.outcome.packSource));

  const mid = planTask({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'add', object: 'feature', confidence: 0.66, scope: { area: 'app' } },
    explain: true,
  });
  assert.equal(mid.status, 'ready_with_assumption');
  assert.equal(mid.explanation.rule, 'confidence_mid_unique_reversible');
  assert.equal(mid.explanation.input.confidenceBand, 'mid');
  assert.ok(mid.explanation.outcome.assumptions.length > 0);

  const guarded = planTask({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'review', object: 'security', confidence: 0.65 },
    explain: true,
  });
  assert.equal(guarded.status, 'needs_clarification');
  assert.equal(guarded.explanation.rule, 'guarded_mode_requires_high_confidence');
  assert.equal(guarded.explanation.outcome.clarification.kind, 'intent');

  const noRoute = planTask({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'release', object: 'bug', confidence: 0.9 },
    explain: true,
  });
  assert.equal(noRoute.status, 'needs_clarification');
  assert.equal(noRoute.explanation.rule, 'no_supported_route');

  const ctx = createAgentModesContext({ libraryRoot: ROOT, rootDir: root, tasksDir: path.join(root, 'tasks'), projectId: 'demo-android' });
  const mcp = await handleJsonRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'plan_task', arguments: { proposal, explain: true } },
  }, ctx);
  const payload = JSON.parse(mcp.result.content[0].text);
  assert.equal(payload.ok, true);
  assert.equal(payload.decision.explanation.rule, 'confidence_high');

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const file = path.join(root, 'proposal.json');
  fs.writeFileSync(file, JSON.stringify(proposal), 'utf8');
  const explainedCli = JSON.parse(execFileSync(process.execPath, [cli, 'plan', '--project', 'demo-android', '--proposal', file, '--explain'], { encoding: 'utf8' }));
  assert.equal(explainedCli.decision.explanation.rule, 'confidence_high');
  const plainCli = JSON.parse(execFileSync(process.execPath, [cli, 'plan', '--project', 'demo-android', '--proposal', file], { encoding: 'utf8' }));
  assert.equal('explanation' in plainCli.decision, false);
});

test('audit insights: сводка по route-log без текста фраз и ошибка на повреждённом журнале', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    taskId: 'ins-1',
    tasksDir,
    save: true,
  });
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'review', object: 'security', confidence: 0.6 },
    taskId: 'ins-2',
    tasksDir,
    save: true,
  });
  handleRoute({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'release', object: 'bug', confidence: 0.9 },
    taskId: 'ins-3',
    tasksDir,
    save: true,
  });

  const report = routeLogInsights({ tasksDir });
  assert.equal(report.ok, true);
  assert.ok(report.total >= 3);
  assert.ok(report.byStatus.ready >= 1);
  assert.ok(report.byStatus.needs_clarification >= 1);
  assert.ok(report.byReason.no_supported_route >= 1);
  assert.ok(report.byMode['feature-delivery'] >= 1);
  assert.ok(report.rates.clarification > 0);
  assert.ok(report.confidence.count >= 1);
  const serialized = JSON.stringify(report);
  assert.equal(/utterance|"text"|"phrase"/.test(serialized), false);
  for (const forbidden of ['audio', 'capability', 'proposal', 'raw']) {
    assert.equal(serialized.includes(`"${forbidden}"`), false);
  }

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const cliReport = JSON.parse(execFileSync(process.execPath, [cli, 'audit', 'insights', '--tasks-dir', tasksDir], { encoding: 'utf8' }));
  assert.equal(cliReport.ok, true);
  assert.equal(cliReport.total, report.total);

  fs.appendFileSync(routeLogFile(tasksDir), '{"tampered":true}\n', 'utf8');
  const broken = spawnSync(process.execPath, [cli, 'audit', 'insights', '--tasks-dir', tasksDir], { encoding: 'utf8' });
  assert.equal(broken.status, 2);
  assert.equal(JSON.parse(broken.stdout).error.code, 'CORRUPT_ROUTE_LOG');
});

test('eval calibration: byProject, перебор порогов и negative checks', () => {
  const cases = [
    {
      id: 'cal-ready',
      project: 'demo-android',
      utterance: 'Добавь закладки в читалку',
      proposal: { action: 'add', object: 'feature', confidence: 0.70, scope: { area: 'app' } },
      expect: { status: 'ready', mode: 'feature-delivery', packs: ['android'] },
    },
    {
      id: 'cal-guard',
      project: 'demo-android',
      utterance: 'Проверь безопасность приложения',
      proposal: { action: 'review', object: 'security', confidence: 0.50 },
      expect: { status: 'needs_clarification' },
    },
  ];
  const predictions = {
    predictions: {
      'cal-ready': { action: 'add', object: 'feature', confidence: 0.70, scope: { area: 'app' } },
      'cal-guard': { action: 'review', object: 'security', confidence: 0.50 },
    },
  };
  const classifier = evaluateClassifier({ lib, cases, predictions });
  assert.equal(classifier.summary.byProject['demo-android'].cases, 2);
  assert.equal(classifier.summary.byProject['demo-android'].slots.action.correct, 2);
  assert.equal(classifier.summary.byProject['demo-android'].missingPredictions, 0);

  const calibration = calibrateThresholds({
    lib,
    cases,
    predictions,
    autoGrid: [0.65, 0.78],
    midGrid: [0.55],
  });
  assert.equal(calibration.cases, 2);
  assert.equal(calibration.baseline.autoProceedConfidence, 0.78);
  assert.equal(calibration.baseline.failedCases, 1, 'при 0.78 средняя уверенность 0.70 не даёт ready');
  assert.equal(calibration.rows.length, 2);
  const recommended = calibration.recommended;
  assert.equal(recommended.autoProceedConfidence, 0.65);
  assert.equal(recommended.passedCases, 2);
  assert.equal(recommended.failedCases, 0);
  assert.equal(recommended.unsafeAutoProceed, 0);

  assert.throws(
    () => calibrateThresholds({ lib, cases, predictions, autoGrid: [0.55], midGrid: [0.55] }),
    /Нет допустимых комбинаций/,
  );
  assert.throws(
    () => calibrateThresholds({ lib, cases, predictions, project: 'no-such-project' }),
    /Нет кейсов/,
  );
  assert.throws(
    () => calibrateThresholds({ lib, cases, predictions, autoGrid: [2], midGrid: [0.55] }),
    /от 0 до 1/,
  );

  const dir = tempDir();
  const casesFile = path.join(dir, 'cases.json');
  const predsFile = path.join(dir, 'predictions.json');
  fs.writeFileSync(casesFile, JSON.stringify({ cases }), 'utf8');
  fs.writeFileSync(predsFile, JSON.stringify(predictions), 'utf8');
  const script = path.join(ROOT, 'eval', 'calibrate.mjs');
  const cliReport = JSON.parse(execFileSync(process.execPath, [
    script,
    '--cases', casesFile,
    '--predictions', predsFile,
    '--auto-grid', '0.65,0.78',
    '--mid-grid', '0.55',
  ], { encoding: 'utf8' }));
  assert.equal(cliReport.ok, true);
  assert.equal(cliReport.recommended.autoProceedConfidence, 0.65);
});

test('catalog audit: отчёт по режимам/скиллам/методам, дубликаты и negative checks', () => {
  const catalog = loadMethodCatalog(ROOT);
  const report = auditCatalog({ lib, catalog, libraryRoot: ROOT, now: '2026-12-24' });
  assert.equal(report.ok, true);
  assert.equal(report.summary.modes, 57);
  assert.equal(report.summary.skills, 117);
  assert.equal(report.summary.methods, 114);
  assert.equal(report.summary.matrixPairs, lib.matrix.entries.length);
  assert.ok(report.modes.noOutgoingTransitions.includes('seo-growth'));
  assert.equal(report.modes.modesNotInMatrix.length, 0);
  assert.ok(Array.isArray(report.modes.similarModePairs));
  assert.ok(report.modes.similarModePairs.some((pair) => pair.modes.includes('content-edit') && pair.modes.includes('text-editing')));
  assert.equal(report.skills.total, 117);
  assert.equal(report.skills.own, 56);
  assert.equal(report.skills.external, 61);
  assert.equal(report.skills.quality.triggersBelow4.length, 0);
  assert.equal(report.skills.quality.missingHeadings.length, 0);
  assert.equal(report.skills.quality.missingEvidence.length, 0);
  assert.equal(report.methods.quality.missingWhenNotToUse.length, 0);
  assert.equal(report.methods.quality.templateWhenToUse.length, 0);
  assert.equal(report.modes.quality.marketingDocsNonStandard.length, 0);
  assert.ok(report.modes.quality.stagesWithMethodRefs >= 40, `этапов с методами ${report.modes.quality.stagesWithMethodRefs}`);
  assert.equal(report.skills.orphan.length, 0);
  assert.ok(report.skills.optionalOnly.length > 0);
  assert.ok(report.skills.duplicates.duplicateFileCount > 0);
  assert.ok(report.skills.duplicates.duplicateBytes > 0);
  assert.equal(report.methods.unreferenced.length, 0);
  assert.ok(Array.isArray(report.methods.highRiskActive));
  assert.equal(report.methods.revision.due, 0, 'на 2026-12-24 просроченных ревизий нет');

  const tempSkills = tempDir();
  fs.mkdirSync(path.join(tempSkills, 'one'), { recursive: true });
  fs.mkdirSync(path.join(tempSkills, 'two'), { recursive: true });
  fs.writeFileSync(path.join(tempSkills, 'one', 'same.txt'), 'duplicate-content', 'utf8');
  fs.writeFileSync(path.join(tempSkills, 'two', 'same.txt'), 'duplicate-content', 'utf8');
  const custom = auditCatalog({ lib, catalog, builtinSkillsDir: tempSkills, overlapThreshold: 0.9 });
  assert.equal(custom.skills.duplicates.duplicateFileCount, 1);
  assert.equal(custom.skills.duplicates.duplicateBytes, 'duplicate-content'.length);
  assert.equal(custom.skills.duplicates.topGroups[0].copies, 2);
  assert.equal(custom.modes.similarModePairs.length, 0, 'высокий порог отсекает пары');

  assert.throws(
    () => auditCatalog({ lib, catalog, overlapThreshold: 2 }),
    (error) => error instanceof UserError && error.code === 'BAD_ARGS',
  );

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const cliReport = JSON.parse(execFileSync(process.execPath, [cli, 'catalog', 'audit', '--now', '2027-07-01'], { encoding: 'utf8' }));
  assert.equal(cliReport.ok, true);
  assert.ok(cliReport.findings.overdueMethodReviews > 0);
  const bad = spawnSync(process.execPath, [cli, 'catalog', 'audit', '--overlap-threshold', '2'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.stdout).error.code, 'BAD_ARGS');
});

test('plan ничего не пишет и не выдаёт routeId; шлюз записи требует routeId и право write', () => {
  const baseDir = tempDir();
  const tasksDir = path.join(baseDir, 'tasks');
  const root = tempDir();
  const proposal = { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } };
  const planned = planTask({ lib, projectId: 'demo-desktop', proposal });
  assert.equal(planned.status, 'ready');
  assert.equal(planned.mode, 'feature-delivery');
  assert.equal(planned.phase, 'plan');
  assert.equal(planned.planOnly, true);
  assert.equal(planned.routeId, null);
  assert.equal(fs.existsSync(tasksDir), false);

  const routed = handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal,
    taskId: 'gw-1',
    tasksDir,
    save: true,
  });
  assert.ok(routed.decision.routeId);
  assert.equal(routed.task.routeId, routed.decision.routeId);

  assert.throws(
    () => writeFileViaGateway({ lib, tasksDir, routeId: null, relPath: 'a.txt', content: 'x', rootDir: root, boundProjectId: 'demo-desktop' }),
    (error) => error instanceof UserError && error.code === 'ROUTE_REQUIRED',
  );
  assert.throws(
    () => writeFileViaGateway({ lib, tasksDir, routeId: 'route-unknown', relPath: 'a.txt', content: 'x', rootDir: root, boundProjectId: 'demo-desktop' }),
    (error) => error instanceof UserError && error.code === 'ROUTE_INVALID',
  );
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: routed.decision.routeId,
      relPath: 'a.txt',
      content: 'x',
      rootDir: root,
      boundProjectId: 'demo-android',
    }),
    (error) => error instanceof UserError && error.code === 'PROJECT_MISMATCH',
  );
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: routed.decision.routeId,
      relPath: '../escape.txt',
      content: 'x',
      rootDir: root,
      boundProjectId: 'demo-desktop',
    }),
    (error) => error instanceof UserError && error.code === 'PATH_OUTSIDE_ROOT',
  );
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: routed.decision.routeId,
      relPath: 'src/new.txt',
      content: 'hello gateway',
      rootDir: root,
      boundProjectId: 'demo-desktop',
    }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );
  const writeGrant = approveTask({
    tasksDir,
    taskId: 'gw-1',
    action: 'write',
    scope: 'src/',
    note: 'Пользователь разрешил правки в src/',
  }).approval;

  // Обход scope через ".." не должен срабатывать: проверяется канонический путь.
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: routed.decision.routeId,
      relPath: 'src/../outside-scope.txt',
      content: 'x',
      rootDir: root,
      boundProjectId: 'demo-desktop',
    }),
    (error) => error instanceof UserError && error.code === 'APPROVAL_REQUIRED',
  );
  assert.throws(
    () => recordLoadedSkill({ tasksDir, routeId: routed.decision.routeId, skillId: 'public-repo-workflow', projectId: 'demo-android' }),
    (error) => error instanceof UserError && error.code === 'PROJECT_MISMATCH',
  );
  recordLoadedSkill({ tasksDir, routeId: routed.decision.routeId, skillId: 'public-repo-workflow' });
  assert.equal(fs.existsSync(path.join(root, 'outside-scope.txt')), false);

  const written = writeFileViaGateway({
    lib,
    tasksDir,
    routeId: routed.decision.routeId,
    relPath: 'src/new.txt',
    content: 'hello gateway',
    rootDir: root,
    boundProjectId: 'demo-desktop',
  });
  assert.equal(written.path, 'src/new.txt');
  assert.equal(written.bytes, 13);
  assert.equal(written.grantId, writeGrant.id);
  assert.equal(fs.readFileSync(path.join(root, 'src', 'new.txt'), 'utf8'), 'hello gateway');
  const updated = loadTask(tasksDir, 'gw-1');
  assert.ok(updated.history.some((item) => item.event === 'gateway_write' && item.path === 'src/new.txt'));

  const security = handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'review', object: 'security', confidence: 0.95 },
    taskId: 'gw-sec',
    tasksDir,
    save: true,
  });
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: security.decision.routeId,
      relPath: 'src/new.txt',
      content: 'x',
      rootDir: root,
      boundProjectId: 'demo-desktop',
    }),
    (error) => error instanceof UserError && error.code === 'PERMISSION_DENIED',
  );
});

test('MCP JSON-RPC: Plan блокирует изменения, Build требует routeId и approval, read-tools соблюдают политику', async () => {
  const baseDir = tempDir();
  const root = path.join(baseDir, 'project');
  fs.mkdirSync(root, { recursive: true });
  const tasksDir = path.join(baseDir, 'tasks');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir,
    skillsDir: path.join(baseDir, 'skills'),
    projectId: 'demo-desktop',
    env: {},
  });
  const callTool = (name, args, id = 10) => handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  }, ctx);
  const payloadOf = (response) => JSON.parse(response.result.content[0].text);

  const init = await handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, ctx);
  assert.equal(init.result.serverInfo.name, 'modesmith');
  const tools = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx);
  const toolNames = tools.result.tools.map((item) => item.name);
  assert.ok(toolNames.includes('request_approval'));
  assert.equal(toolNames.includes('approve_task'), false);
  for (const name of [
    'plan_task', 'route_task', 'write_file', 'advance_task',
    'search_skills', 'list_skills', 'get_skill',
    'get_phase', 'get_capabilities', 'get_audit_status', 'read_file', 'list_dir', 'search_files', 'exec_command',
    'list_methods', 'search_methods', 'get_method', 'methods_due',
  ]) {
    assert.ok(toolNames.includes(name), `нет инструмента ${name}`);
  }
  const methodSearch = payloadOf(await callTool('search_methods', { query: 'threat model' }, 22));
  assert.ok(methodSearch.methods.some((item) => item.id === 'threat-modeling'));
  const legacyApprove = await callTool('approve_task', { taskId: 'x', action: 'write', scope: '*' }, 25);
  assert.equal(legacyApprove.error?.code, -32602, 'MCP approve_task must not be callable by an agent');
  const methodCard = payloadOf(await callTool('get_method', { id: 'threat-modeling' }, 23));
  assert.ok(methodCard.authorities.some((item) => item.id === 'adam-shostack'));
  const badDue = await callTool('methods_due', { now: 'nonsense' }, 24);
  assert.equal(badDue.result.isError, true);
  assert.equal(payloadOf(badDue).error.code, 'BAD_ARGS');

  const proposal = { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } };
  assert.equal(payloadOf(await callTool('get_phase', {}, 20)).phase, 'plan');
  const planned = payloadOf(await callTool('plan_task', { proposal }, 3));
  assert.equal(planned.ok, true);
  assert.equal(planned.decision.phase, 'plan');
  assert.equal(planned.decision.routeId, null);
  assert.equal(fs.existsSync(tasksDir), false);

  const planWrite = await callTool('write_file', { path: 'src/a.txt', content: 'x' }, 4);
  assert.equal(planWrite.result.isError, true);
  assert.equal(payloadOf(planWrite).error.code, 'BUILD_PHASE_REQUIRED');
  assert.equal(fs.existsSync(path.join(root, 'src', 'a.txt')), false);
  const planRoute = await callTool('route_task', { proposal }, 40);
  assert.equal(planRoute.result.isError, true);
  assert.equal(payloadOf(planRoute).error.code, 'BUILD_PHASE_REQUIRED');

  // Пользователь переключает фазу в своём терминале; MCP-агент этого сделать не может.
  setPhase(root, 'build');
  assert.equal(payloadOf(await callTool('get_phase', {}, 21)).phase, 'build');

  // Подмена проекта в карточке не должна обходить owner-gate привязанного проекта.
  const hijack = await callTool('route_task', {
    proposal: {
      project: 'demo-data',
      action: 'add',
      object: 'ui',
      confidence: 0.95,
      scope: { area: 'web' },
      inputs: { ticket: 'DEMO-1' },
    },
  }, 41);
  assert.equal(hijack.result.isError, true);
  assert.equal(payloadOf(hijack).error.code, 'PROJECT_MISMATCH');
  const hijackPlan = await callTool('plan_task', {
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    project: 'demo-web',
  }, 42);
  assert.equal(hijackPlan.result.isError, true);
  assert.equal(payloadOf(hijackPlan).error.code, 'PROJECT_MISMATCH');

  const noRoute = await callTool('write_file', { path: 'src/a.txt', content: 'x' }, 43);
  assert.equal(noRoute.result.isError, true);
  assert.equal(payloadOf(noRoute).error.code, 'ROUTE_REQUIRED');

  const routed = payloadOf(await callTool('route_task', { proposal }, 5));
  assert.equal(routed.ok, true);
  assert.ok(routed.decision.routeId);

  const noGrant = await callTool('write_file', {
    routeId: routed.decision.routeId,
    path: 'src/a.txt',
    content: 'written via MCP',
  }, 6);
  assert.equal(noGrant.result.isError, true);
  assert.equal(payloadOf(noGrant).error.code, 'APPROVAL_REQUIRED');
  assert.equal(fs.existsSync(path.join(root, 'src', 'a.txt')), false);

  const requested = payloadOf(await callTool('request_approval', {
    taskId: routed.decision.taskId,
    routeId: routed.decision.routeId,
    action: 'write',
    scope: 'src/',
    note: 'Нужна запись в src/',
  }, 7));
  assert.equal(requested.ok, true);
  assert.equal(requested.request.status, undefined);
  assert.equal(requested.request.resolvedAt, null);
  assert.ok(requested.request.id.startsWith('req-'));

  // Запрос сам по себе не является разрешением.
  const stillDenied = payloadOf(await callTool('write_file', {
    routeId: routed.decision.routeId,
    path: 'src/a.txt',
    content: 'written via MCP',
  }, 70));
  assert.equal(stillDenied.error.code, 'APPROVAL_REQUIRED');

  // Пользователь подтверждает запрос вне MCP (CLI/UI), только после этого появляется grant.
  const grantedRaw = approveTask({
    tasksDir: path.join(baseDir, 'tasks'),
    taskId: routed.decision.taskId,
    action: 'write',
    scope: 'src/',
    note: 'Владелец разрешил запись в src/',
    requestId: requested.request.id,
    grantedBy: 'cli',
  });
  const granted = { ok: true, approval: grantedRaw.approval };
  assert.ok(granted.approval.id);

  // Fail-closed: approval есть, но decision.skills ещё не загружен через get_skill(routeId).
  const blockedBySkill = payloadOf(await callTool('write_file', {
    routeId: routed.decision.routeId,
    path: 'src/a.txt',
    content: 'written via MCP',
  }, 80));
  assert.equal(blockedBySkill.ok, false);
  assert.equal(blockedBySkill.error.code, 'SKILL_NOT_LOADED');
  assert.equal(fs.existsSync(path.join(root, 'src', 'a.txt')), false);

  const skillCard = payloadOf(await callTool('get_skill', {
    id: 'public-repo-workflow',
    routeId: routed.decision.routeId,
  }, 81));
  assert.equal(skillCard.ok, true);
  assert.equal(skillCard.loaded.skillId, 'public-repo-workflow');
  assert.deepEqual(skillCard.loaded.missingSkills, []);

  const wrote = payloadOf(await callTool('write_file', {
    routeId: routed.decision.routeId,
    path: 'src/a.txt',
    content: 'written via MCP',
  }, 8));
  assert.equal(wrote.ok, true);
  assert.equal(wrote.grantId, granted.approval.id);
  assert.equal(fs.readFileSync(path.join(root, 'src', 'a.txt'), 'utf8'), 'written via MCP');

  fs.writeFileSync(path.join(root, '.env'), 'TOP_SECRET_VALUE=1\n', 'utf8');
  const deniedEnv = await callTool('read_file', { path: '.env' }, 50);
  assert.equal(deniedEnv.result.isError, true);
  assert.equal(payloadOf(deniedEnv).error.code, 'POLICY_DENIED');
  if (process.platform === 'win32' || process.platform === 'darwin') {
    const deniedEnvUpper = await callTool('read_file', { path: '.ENV' }, 55);
    assert.equal(deniedEnvUpper.result.isError, true);
    assert.equal(payloadOf(deniedEnvUpper).error.code, 'POLICY_DENIED');
  }
  const listed = payloadOf(await callTool('list_dir', { path: '.' }, 51));
  assert.ok(!listed.entries.some((entry) => entry.name === '.env'));
  const read = payloadOf(await callTool('read_file', { path: 'src/a.txt' }, 52));
  assert.equal(read.content, 'written via MCP');
  const found = payloadOf(await callTool('search_files', { query: 'MCP', path: 'src' }, 53));
  assert.equal(found.matches.length, 1);
  const secretSearch = payloadOf(await callTool('search_files', { query: 'TOP_SECRET_VALUE' }, 54));
  assert.equal(secretSearch.matches.length, 0);

  const taskAfter = payloadOf(await callTool('get_task', { taskId: routed.decision.taskId }, 9));
  assert.ok(taskAfter.task.history.some((item) => item.event === 'gateway_write'));

  assert.equal(toolNames.includes('acquire_skill'), false, 'загрузка скиллов с GitHub удалена');
  assert.equal(toolNames.includes('ensure_skill'), false, 'ensure_skill удалён вместе с Skill Hub');
});

test('phase и policy: Plan по умолчанию, проектная политика переопределяет defaults и запрещает .env', () => {
  const root = tempDir();
  assert.equal(getPhase(root).phase, 'plan');
  assert.equal(getPhase(root).source, 'default');
  setPhase(root, 'build');
  assert.equal(getPhase(root).phase, 'build');

  const base = loadEffectivePolicy(root);
  assert.equal(base.sources.length, 1);
  assert.equal(evaluatePath(base.policy, 'read', '.env').allowed, false);
  if (process.platform === 'win32' || process.platform === 'darwin') {
    assert.equal(evaluatePath(base.policy, 'read', '.ENV').allowed, false, 'case-insensitive ФС: .ENV — тот же .env');
    assert.equal(evaluatePath(base.policy, 'write', '.GIT/config').allowed, false, '.GIT — тот же .git на регистронезависимой ФС');
    assert.equal(evaluatePath(base.policy, 'write', 'CERT.PEM').allowed, false, 'CERT.PEM — тот же *.pem');
  }
  assert.equal(evaluatePath(base.policy, 'read', 'src/a.txt').allowed, true);
  assert.equal(evaluatePath(base.policy, 'write', '.git/config').allowed, false);
  assert.equal(evaluatePath(base.policy, 'write', 'src/a.txt').allowed, true);
  assert.equal(evaluateCommand(base.policy, { commandId: 'build', command: 'pnpm build' }).allowed, false, 'default policy не разрешает exec на хосте без явного allow');

  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.agent', 'modes', 'policy.json'),
    JSON.stringify({
      exec: { allow: ['*'], deny: ['build'] },
      read: { allow: ['src/**'], deny: [] },
    }),
    'utf8',
  );
  const custom = loadEffectivePolicy(root);
  assert.equal(custom.sources.length, 2);
  assert.ok(custom.policy.exec.deny.includes('build'));
  assert.equal(evaluateCommand(custom.policy, { commandId: 'build', command: 'pnpm build' }).allowed, false);
  assert.equal(evaluateCommand(custom.policy, { commandId: 'lint', command: 'npm run lint' }).allowed, true);
  assert.equal(evaluatePath(custom.policy, 'read', 'docs/a.md').allowed, false);
  assert.equal(evaluatePath(custom.policy, 'read', 'src/a.ts').allowed, true);

  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const phaseRoot = tempDir();
  const shownPlan = JSON.parse(execFileSync(process.execPath, [cli, 'phase', 'show', '--root', phaseRoot], { encoding: 'utf8' }));
  assert.equal(shownPlan.phase, 'plan');
  execFileSync(process.execPath, [cli, 'phase', 'set', 'build', '--root', phaseRoot], { encoding: 'utf8' });
  const shownBuild = JSON.parse(execFileSync(process.execPath, [cli, 'phase', 'show', '--root', phaseRoot], { encoding: 'utf8' }));
  assert.equal(shownBuild.phase, 'build');
});

test('локальный профиль без маркера сам привязывает свой корень в MCP-контексте', () => {
  const root = tempDir();
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'projects', 'demo-web.json'), 'utf8'));
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agent', 'modes', 'profile.json'), JSON.stringify({
    ...base,
    id: 'local-auto',
    title: 'Local Auto',
    directoryNames: ['local-auto'],
    gitRemoteNames: ['local-auto'],
  }, null, 2), 'utf8');
  const ctx = createAgentModesContext({
    libraryRoot: ROOT,
    rootDir: root,
    tasksDir: path.join(root, 'tasks'),
    skillsDir: path.join(root, 'skills'),
    env: {},
  });
  assert.equal(ctx.projectId, 'local-auto');
  const planned = planTask({
    lib: ctx.lib,
    projectId: ctx.projectId,
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'web' } },
    skillsDir: ctx.skillsDir,
  });
  assert.equal(planned.status, 'ready');
  assert.equal(planned.mode, 'feature-delivery');
  assert.ok(planned.docs.includes('.agent/modes/profile.json'));
  const nested = detectProject(ctx.lib, path.join(root, 'nested'), {});
  assert.equal(nested.id, 'local-auto');
});

test('AGENT_MODES_PROFILE подмешивает внешний профиль только в корень своего проекта', () => {
  const lib = loadLibrary(ROOT);
  const root = tempDir();
  const other = tempDir();
  const profileFile = path.join(other, 'modesmith-profile.json');
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'projects', 'demo-web.json'), 'utf8'));
  fs.writeFileSync(profileFile, JSON.stringify({
    ...base,
    id: 'ext-local',
    title: 'Ext Local',
    directoryNames: ['ext-local'],
    gitRemoteNames: ['ext-local'],
  }, null, 2), 'utf8');
  const previous = process.env.AGENT_MODES_PROFILE;
  const previousScope = process.env.AGENT_MODES_PROFILE_SCOPE;
  process.env.AGENT_MODES_PROFILE = profileFile;
  try {
    assert.throws(
      () => withLocalProjectProfile(lib, root),
      (error) => error instanceof UserError && error.code === 'PROJECT_SCOPE_MISMATCH',
      'чужой каталог должен отклоняться, а не получать профиль modesmith/ext-local',
    );
    process.env.AGENT_MODES_PROFILE_SCOPE = 'off';
    const forced = withLocalProjectProfile(lib, root);
    assert.equal(forced.projects['ext-local'].title, 'Ext Local');
    assert.equal(forced._localProfileId, 'ext-local');
    process.env.AGENT_MODES_PROFILE_SCOPE = 'bogus';
    assert.throws(
      () => withLocalProjectProfile(lib, root),
      (error) => error instanceof UserError && error.code === 'BAD_ARGS',
    );
    delete process.env.AGENT_MODES_PROFILE_SCOPE;
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'ext-local' }), 'utf8');
    const merged = withLocalProjectProfile(lib, root);
    assert.equal(merged.projects['ext-local'].title, 'Ext Local');
    fs.writeFileSync(profileFile, JSON.stringify({
      ...base,
      id: 'ext-local',
      title: 'Ext Local',
      directoryNames: 'not-an-array',
      gitRemoteNames: 'not-an-array',
    }, null, 2), 'utf8');
    assert.throws(
      () => withLocalProjectProfile(lib, other),
      (error) => error instanceof UserError && error.code === 'PROJECT_SCOPE_MISMATCH',
      'некорректные типы directoryNames/gitRemoteNames не должны ронять проверку scope',
    );
    fs.writeFileSync(profileFile, JSON.stringify({
      ...base,
      id: 'ext-local',
      title: 'Ext Local',
      directoryNames: ['ext-local'],
      gitRemoteNames: ['ext-local'],
    }, null, 2), 'utf8');
    assert.equal(merged.projects['ext-local']._profilePath, path.resolve(profileFile));
    assert.equal(detectProject(merged, root, {}).id, 'ext-local');
    const decision = planTask({
      lib: merged,
      projectId: 'ext-local',
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'web' } },
    });
    assert.equal(decision.status, 'ready');
    assert.ok(decision.docs.includes(path.resolve(profileFile)), 'route.docs должен содержать фактический путь внешнего профиля');
    assert.ok(!decision.docs.includes('.agent/modes/profile.json'));
  } finally {
    if (previous === undefined) delete process.env.AGENT_MODES_PROFILE;
    else process.env.AGENT_MODES_PROFILE = previous;
    if (previousScope === undefined) delete process.env.AGENT_MODES_PROFILE_SCOPE;
    else process.env.AGENT_MODES_PROFILE_SCOPE = previousScope;
  }
});

test('methodSuggestions: для маршрута без режима и явной способности предлагаются методы библиотеки', () => {
  const lib = loadLibrary(ROOT);
  const tempSkills = tempDir();
  const unsupported = planTask({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'release', object: 'bug', confidence: 0.9 },
    skillsDir: tempSkills,
  });
  assert.equal(unsupported.status, 'needs_clarification');
  assert.equal(unsupported.reason, 'no_supported_route');
  assert.equal('skillGap' in unsupported, false);
  assert.ok(Array.isArray(unsupported.methodSuggestions));

  const threat = planTask({
    lib,
    projectId: 'demo-android',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' }, capability: 'threat modeling' },
    skillsDir: tempSkills,
  });
  assert.ok(threat.methodSuggestions.some((item) => item.id === 'threat-modeling'), 'method-first fallback должен предложить метод домена');

  const explicit = planTask({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' }, capability: 'debug electron crash' },
    skillsDir: tempSkills,
  });
  assert.equal(explicit.status, 'ready');
  assert.equal('skillGap' in explicit, false);
  assert.ok(explicit.methods.length > 0);
  assert.ok(Array.isArray(explicit.methodSuggestions));
});

test('слоистая policy: session/env/project/user/server, запреты и ограничения не ослабляются', () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agent', 'modes', 'policy.json'), JSON.stringify({
    read: { allow: ['src/**'], deny: ['src/secret/**'] },
    write: { allow: ['src/**'] },
    exec: { allow: ['test', 'lint'], timeoutMs: 30000 },
    secrets: { allow: ['API_*'] },
  }), 'utf8');
  const userFile = path.join(root, 'user-policy.json');
  fs.writeFileSync(userFile, JSON.stringify({
    read: { deny: ['src/private/**'] },
    exec: { deny: ['deploy'] },
  }), 'utf8');
  const sessionFile = path.join(root, 'session-policy.json');
  fs.writeFileSync(sessionFile, JSON.stringify({
    read: { allow: ['**'], deny: [] },
    write: { allow: ['**'] },
    exec: { allow: ['*'], timeoutMs: 15000 },
    secrets: { allow: ['*'] },
  }), 'utf8');
  const env = { MODESMITH_POLICY_USER: userFile, MODESMITH_POLICY_SESSION: sessionFile };
  const { policy, sources } = loadEffectivePolicy(root, env);
  assert.deepEqual(sources.map((item) => item.scope), ['default', 'user', 'project', 'session']);
  assert.ok(policy.exec.deny.includes('deploy'), 'deny из user сохраняется');
  assert.equal(policy.exec.timeoutMs, 15000, 'session может переопределять не-запретительные поля');
  assert.equal(evaluatePath(policy, 'read', 'src/a.js').allowed, true);
  assert.equal(evaluatePath(policy, 'read', 'docs/a.md').allowed, false, 'session allow ** не расширяет project allow src/**');
  assert.equal(evaluatePath(policy, 'read', 'src/secret/a.js').allowed, false, 'deny из project сохраняется');
  assert.equal(evaluatePath(policy, 'read', 'src/private/a.js').allowed, false, 'deny из user сохраняется');
  assert.equal(evaluatePath(policy, 'write', 'src/a.js').allowed, true);
  assert.equal(evaluatePath(policy, 'write', 'docs/a.md').allowed, false, 'write allow тоже ограничен всеми слоями');
  assert.equal(evaluateCommand(policy, { commandId: 'test', command: 'npm test' }).allowed, true);
  assert.equal(evaluateCommand(policy, { commandId: 'deploy', command: 'deploy' }).allowed, false);
  assert.equal(evaluateSecret(policy, 'API_KEY').allowed, true);
  assert.equal(evaluateSecret(policy, 'OTHER').allowed, false);

  // Слой с собственным deny не должен снимать default-deny (.env, .git, ключи, .ssh).
  const defaultsRoot = tempDir();
  fs.mkdirSync(path.join(defaultsRoot, '.agent', 'modes'), { recursive: true });
  fs.writeFileSync(path.join(defaultsRoot, '.agent', 'modes', 'policy.json'), JSON.stringify({
    write: { deny: ['dist/**'] },
    read: { deny: ['src/secret/**'] },
    exec: { deny: ['danger'] },
  }), 'utf8');
  const { policy: p2 } = loadEffectivePolicy(defaultsRoot, { MODESMITH_POLICY_USER: path.join(defaultsRoot, 'no-user.json') });
  for (const target of ['.env', '.env.local', '.git/config', 'certs/key.pem', 'id_rsa']) {
    assert.equal(evaluatePath(p2, 'write', target).allowed, false, `write ${target} должен быть запрещён default-deny`);
  }
  assert.equal(evaluatePath(p2, 'write', 'src/app.js').allowed, true);
  assert.equal(evaluatePath(p2, 'write', 'dist/app.js').allowed, false);
  for (const target of ['.env', '.ssh/id_rsa', 'certs/private.key', 'src/secret/a.js']) {
    assert.equal(evaluatePath(p2, 'read', target).allowed, false, `read ${target} должен быть запрещён`);
  }
  assert.equal(evaluatePath(p2, 'read', 'src/app.js').allowed, true);
  assert.equal(evaluateCommand(p2, { commandId: 'danger', command: 'rm -rf /' }).allowed, false);
  assert.equal(evaluateCommand(p2, { commandId: 'test', command: 'npm test' }).allowed, false, 'default exec.allow пуст: нужна явная политика проекта');
});

test('MS-07: agent без approval-секрета не может подтвердить запрос через CLI; default exec.allow пуст', () => {
  const dir = tempDir();
  const tasksDir = path.join(dir, 'tasks');
  handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    taskId: 'sec-approval-1',
    tasksDir,
    save: true,
  });
  const requested = requestApproval({
    tasksDir,
    taskId: 'sec-approval-1',
    action: 'write',
    scope: 'src/',
    note: 'запись исходников',
  });
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const approval = initTestApproval(dir);
  const baseEnv = { ...process.env };
  delete baseEnv.MODESMITH_APPROVAL_SECRET;
  delete baseEnv.MODESMITH_APPROVAL_FILE;
  const approveArgs = [
    cli, 'approve',
    '--tasks-dir', tasksDir,
    '--task', 'sec-approval-1',
    '--request', requested.request.id,
    '--action', 'write',
    '--scope', 'src/',
  ];

  const noSecret = spawnSync(process.execPath, approveArgs, {
    encoding: 'utf8',
    env: { ...baseEnv, MODESMITH_APPROVAL_FILE: approval.file },
  });
  assert.equal(noSecret.status, 2);
  assert.equal(JSON.parse(noSecret.stdout).error.code, 'APPROVAL_SECRET_REQUIRED');
  assert.equal(loadTask(tasksDir, 'sec-approval-1').approvals.length, 0, 'без секрета grant не создан');

  const wrongSecret = spawnSync(process.execPath, approveArgs, {
    encoding: 'utf8',
    env: {
      ...baseEnv,
      MODESMITH_APPROVAL_FILE: approval.file,
      MODESMITH_APPROVAL_SECRET: 'wrong-approval-secret',
    },
  });
  assert.equal(wrongSecret.status, 2);
  assert.equal(JSON.parse(wrongSecret.stdout).error.code, 'APPROVAL_SECRET_INVALID');
  assert.equal(loadTask(tasksDir, 'sec-approval-1').approvals.length, 0);

  const noConfig = spawnSync(process.execPath, approveArgs, {
    encoding: 'utf8',
    env: {
      ...baseEnv,
      MODESMITH_APPROVAL_FILE: path.join(dir, 'missing-approval.json'),
      MODESMITH_APPROVAL_SECRET: approval.secret,
    },
  });
  assert.equal(noConfig.status, 2);
  assert.equal(JSON.parse(noConfig.stdout).error.code, 'APPROVAL_NOT_CONFIGURED');

  const wrongInit = spawnSync(process.execPath, [cli, 'approval', 'init', '--file', approval.file], {
    encoding: 'utf8',
    env: {
      ...baseEnv,
      MODESMITH_APPROVAL_SECRET: 'another-approval-secret',
    },
  });
  assert.equal(wrongInit.status, 2);
  assert.equal(JSON.parse(wrongInit.stdout).error.code, 'APPROVAL_SECRET_MISMATCH');
  const approvalInitCheck = spawnSync(process.execPath, [cli, 'approval', 'status', '--file', approval.file], {
    encoding: 'utf8',
    env: baseEnv,
  });
  assert.equal(approvalInitCheck.status, 0);
  assert.equal(JSON.parse(approvalInitCheck.stdout).configured, true);

  const ok = spawnSync(process.execPath, approveArgs, {
    encoding: 'utf8',
    env: { ...baseEnv, ...approval.env },
  });
  assert.equal(ok.status, 0, ok.stdout || ok.stderr);
  assert.equal(JSON.parse(ok.stdout).ok, true);
  const granted = loadTask(tasksDir, 'sec-approval-1');
  assert.equal(granted.approvals.length, 1);
  assert.equal(granted.approvals[0].action, 'write');
  assert.equal(granted.approvals[0].scope, 'src/');

  const rejectedReq = requestApproval({
    tasksDir,
    taskId: 'sec-approval-1',
    action: 'local-exec',
    scope: 'test',
  });
  const rejectArgs = [
    cli, 'reject',
    '--tasks-dir', tasksDir,
    '--task', 'sec-approval-1',
    '--request', rejectedReq.request.id,
  ];
  const rejectNoSecret = spawnSync(process.execPath, rejectArgs, {
    encoding: 'utf8',
    env: { ...baseEnv, MODESMITH_APPROVAL_FILE: approval.file },
  });
  assert.equal(rejectNoSecret.status, 2);
  assert.equal(JSON.parse(rejectNoSecret.stdout).error.code, 'APPROVAL_SECRET_REQUIRED');
  const rejectOk = spawnSync(process.execPath, rejectArgs, {
    encoding: 'utf8',
    env: { ...baseEnv, ...approval.env },
  });
  assert.equal(rejectOk.status, 0, rejectOk.stdout || rejectOk.stderr);
  assert.equal(JSON.parse(rejectOk.stdout).ok, true);

  const basePolicy = loadEffectivePolicy(tempDir());
  assert.equal(evaluateCommand(basePolicy.policy, { commandId: 'test', command: 'npm test' }).allowed, false);
});

test('MS-08: HTTP MCP/HTTP-скиллы удалены, vault помечен experimental, ADR зафиксирован', async () => {
  const mcpModule = await import('../src/mcp.mjs');
  assert.equal('createHttpServer' in mcpModule, false);
  assert.equal('startHttpServer' in mcpModule, false);
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const serve = spawnSync(process.execPath, [cli, 'serve'], { encoding: 'utf8' });
  assert.equal(serve.status, 2);
  assert.equal(JSON.parse(serve.stdout).error.code, 'UNKNOWN_COMMAND');
  const pull = spawnSync(process.execPath, [cli, 'skills', 'pull', '--url', 'http://127.0.0.1/skills/bundle'], { encoding: 'utf8' });
  assert.equal(pull.status, 2);
  assert.equal(JSON.parse(pull.stdout).error.code, 'BAD_ARGS');

  const { vaultStatus } = await import('../src/secrets.mjs');
  const vaultFile = path.join(tempDir(), 'vault.json');
  const status = vaultStatus({ file: vaultFile });
  assert.equal(status.experimental, true);
  assert.match(status.warning, /Экспериментальный/);
  const caps = detectCapabilities({
    rootDir: tempDir(),
    env: {},
    vault: { exists: false, file: vaultFile },
    probe: () => ({ available: false, configured: false }),
  });
  assert.equal(caps.capabilities.secrets.experimental, true);
  assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'adr', '0001-secrets-and-http-transport.md')));
});

test('MS-09: миграция state v1→v2, отказ будущей версии и task cancel/abandon', () => {
  const dir = tempDir();
  const legacyFile = path.join(dir, 'legacy-1.json');
  fs.writeFileSync(legacyFile, JSON.stringify({
    version: 1,
    id: 'legacy-1',
    project: 'demo-desktop',
    status: 'active',
    mode: 'feature-delivery',
    stage: 'plan',
    routeId: 'route-legacy',
    inputs: {},
    evidence: {},
    history: [],
  }), 'utf8');
  const loaded = loadTask(dir, 'legacy-1');
  assert.equal(loaded.version, CURRENT_TASK_VERSION);
  assert.deepEqual(loaded.writes, []);
  assert.deepEqual(loaded.approvals, []);
  assert.deepEqual(loaded.approvalRequests, []);
  assert.deepEqual(loaded.loadedSkills, []);
  assert.deepEqual(loaded.requiredSkills, []);

  const cancelled = cancelTask({ tasksDir: dir, taskId: 'legacy-1', reason: 'legacy cleanup', cancelledBy: 'cli' });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.task.status, 'cancelled');
  assert.equal(cancelled.task.routeId, null);
  const onDisk = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
  assert.equal(onDisk.version, CURRENT_TASK_VERSION);
  assert.equal(onDisk.status, 'cancelled');
  assert.equal(onDisk.cancelReason, 'legacy cleanup');
  assert.ok(onDisk.history.some((item) => item.event === 'cancelled'));

  const futureFile = path.join(dir, 'future-1.json');
  fs.writeFileSync(futureFile, JSON.stringify({ version: 99, id: 'future-1', project: 'demo-desktop' }), 'utf8');
  assert.throws(
    () => loadTask(dir, 'future-1'),
    (error) => error instanceof UserError && error.code === 'TASK_VERSION_UNSUPPORTED',
  );

  const root = tempDir();
  const tasksDir = path.join(dir, 'tasks');
  setPhase(root, 'build');
  const routed = handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    taskId: 'cancel-1',
    tasksDir,
    save: true,
  });
  const requested = requestApproval({
    tasksDir,
    taskId: 'cancel-1',
    action: 'write',
    scope: 'src/',
  });
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const cliCancel = JSON.parse(execFileSync(
    process.execPath,
    [cli, 'task', 'cancel', '--task', 'cancel-1', '--reason', 'передумал', '--tasks-dir', tasksDir],
    { encoding: 'utf8' },
  ));
  assert.equal(cliCancel.ok, true);
  assert.equal(cliCancel.task.status, 'cancelled');
  const afterCancel = loadTask(tasksDir, 'cancel-1');
  assert.equal(afterCancel.routeId, null);
  assert.ok(afterCancel.approvalRequests[0].cancelledAt, 'pending approval отменяется вместе с задачей');
  assert.ok(afterCancel.history.some((item) => item.event === 'cancelled' && item.previousRouteId === routed.decision.routeId));
  assert.throws(
    () => writeFileViaGateway({
      lib,
      tasksDir,
      routeId: routed.decision.routeId,
      relPath: 'src/a.txt',
      content: 'nope',
      rootDir: root,
      boundProjectId: 'demo-desktop',
    }),
    (error) => error instanceof UserError && error.code === 'ROUTE_INVALID',
  );
  const resumed = handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { continuation: true },
    taskId: 'cancel-1',
    tasksDir,
    save: true,
  });
  assert.equal(resumed.decision.status, 'blocked');
  assert.equal(resumed.decision.reason, 'task_cancelled');
});

test('MS-09: write_file сохраняет backup, rollback возвращает старый файл или удаляет новый', () => {
  const dir = tempDir();
  const root = path.join(dir, 'project');
  const tasksDir = path.join(dir, 'tasks');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  setPhase(root, 'build');
  const routed = handleRoute({
    lib,
    projectId: 'demo-desktop',
    proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
    taskId: 'roll-1',
    tasksDir,
    save: true,
  });
  const routeId = routed.decision.routeId;
  recordLoadedSkill({ tasksDir, routeId, skillId: 'public-repo-workflow' });
  approveTask({ tasksDir, taskId: 'roll-1', action: 'write', scope: 'src/', note: 'rollback test' });
  const policy = loadEffectivePolicy(root).policy;

  const existingFile = path.join(root, 'src', 'a.txt');
  fs.writeFileSync(existingFile, 'old-content', 'utf8');
  const written = writeFileViaGateway({
    lib,
    tasksDir,
    routeId,
    relPath: 'src/a.txt',
    content: 'new-content',
    rootDir: root,
    boundProjectId: 'demo-desktop',
  });
  assert.ok(written.writeId);
  assert.equal(fs.readFileSync(existingFile, 'utf8'), 'new-content');
  const backupPath = path.join(taskBackupsDir(tasksDir, 'roll-1'), `${written.writeId}.bak`);
  assert.equal(fs.readFileSync(backupPath, 'utf8'), 'old-content');

  const rolled = rollbackLastWrite({
    lib,
    tasksDir,
    taskId: 'roll-1',
    rootDir: root,
    boundProjectId: 'demo-desktop',
    policy,
  });
  assert.equal(rolled.restored, true);
  assert.equal(rolled.writeId, written.writeId);
  assert.equal(fs.readFileSync(existingFile, 'utf8'), 'old-content');
  assert.equal(fs.existsSync(backupPath), false);
  assert.ok(loadTask(tasksDir, 'roll-1').history.some((item) => item.event === 'gateway_rollback' && item.writeId === written.writeId));
  assert.throws(
    () => rollbackLastWrite({ lib, tasksDir, taskId: 'roll-1', rootDir: root, boundProjectId: 'demo-desktop', policy }),
    (error) => error instanceof UserError && error.code === 'NO_WRITE_TO_ROLLBACK',
  );

  approveTask({ tasksDir, taskId: 'roll-1', action: 'write', scope: 'src/', note: 'second write test' });
  const freshFile = path.join(root, 'src', 'fresh.txt');
  const writtenNew = writeFileViaGateway({
    lib,
    tasksDir,
    routeId,
    relPath: 'src/fresh.txt',
    content: 'brand-new',
    rootDir: root,
    boundProjectId: 'demo-desktop',
  });
  assert.ok(fs.existsSync(freshFile));
  const cli = path.join(ROOT, 'src', 'cli.mjs');
  const cliRollback = JSON.parse(execFileSync(
    process.execPath,
    [cli, 'rollback', '--task', 'roll-1', '--write-id', writtenNew.writeId, '--root', root, '--tasks-dir', tasksDir],
    { encoding: 'utf8' },
  ));
  assert.equal(cliRollback.ok, true);
  assert.equal(cliRollback.restored, false);
  assert.equal(fs.existsSync(freshFile), false);
});

test('MS-09: route-log автоматически ротируется в archive при превышении лимита', () => {
  const tasksDir = tempDir();
  const previous = process.env.MODESMITH_ROUTE_LOG_MAX_ENTRIES;
  process.env.MODESMITH_ROUTE_LOG_MAX_ENTRIES = '1';
  try {
    handleRoute({
      lib,
      projectId: 'demo-desktop',
      proposal: { action: 'add', object: 'feature', confidence: 0.92, scope: { area: 'app' } },
      taskId: 'rotate-1',
      tasksDir,
      save: true,
    });
    handleRoute({
      lib,
      projectId: 'demo-desktop',
      proposal: { action: 'fix', object: 'bug', confidence: 0.92, scope: { area: 'app' } },
      taskId: 'rotate-2',
      tasksDir,
      save: true,
    });
    const active = verifyRouteLog(tasksDir);
    assert.equal(active.ok, true);
    assert.equal(active.count, 1);
    const archiveDir = path.join(tasksDir, 'archive');
    const archived = fs.existsSync(archiveDir) ? fs.readdirSync(archiveDir).filter((name) => name.endsWith('.jsonl')) : [];
    assert.ok(archived.length >= 1, 'старый журнал должен быть перенесён в archive');
    assert.equal(listTasks(tasksDir).length, 2);
  } finally {
    if (previous === undefined) delete process.env.MODESMITH_ROUTE_LOG_MAX_ENTRIES;
    else process.env.MODESMITH_ROUTE_LOG_MAX_ENTRIES = previous;
  }
});
