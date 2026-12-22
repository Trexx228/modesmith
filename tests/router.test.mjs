import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadLibrary, validateLibrary, checkProjectPaths, detectProject, initProjectMarker } from '../src/registry.mjs';
import { decideRoute } from '../src/router.mjs';
import { handleRoute, advanceTask, transitionTask, approveTask, loadTask, listTasks } from '../src/tasks.mjs';
import { normalizeEvidenceValue } from '../src/evidence.mjs';
import { evaluateClassifier } from '../eval/classifier.mjs';
import { UserError, RouteInputError } from '../src/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = loadLibrary(ROOT);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-modes-test-'));
}

function base(overrides = {}) {
  return { action: 'add', object: 'feature', confidence: 0.92, ...overrides };
}

test('реестр валиден: 14 режимов, 5 пакетов качества, 4 проекта', () => {
  const report = validateLibrary(lib);
  assert.deepEqual(report.errors, []);
  assert.equal(report.ok, true);
  assert.equal(Object.keys(lib.modes).length, 14);
  assert.equal(Object.keys(lib.packs).length, 5);
  assert.equal(Object.keys(lib.projects).length, 4);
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

test('явный запрос feature в marxism-academy: app-область даёт android-пакет', () => {
  const project = lib.projects['marxism-academy'];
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
  assert.ok(decision.docs.includes('catalog/projects/marxism-academy.json'));
  assert.equal(decision.approvalPolicy.ownerGate, true);
  assert.ok(decision.permissions.includes('write'));
});

test('высокая уверенность с альтернативой продолжает работу, альтернатива попадает в runnerUpModes', () => {
  const decision = decideRoute({
    lib,
    project: lib.projects['marxism-academy'],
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
    project: lib.projects['marxism-academy'],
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
    project: lib.projects['marxism-academy'],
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
    projectId: 'marxism-academy',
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
    projectId: 'marxism-academy',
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
  const projectId = 'devops-academy';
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
      inputs: { sources: ['content/paths/devops', 'docs/reference'] },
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
  assert.deepEqual(second.task.inputs.sources, ['content/paths/devops', 'docs/reference']);
});

test('несколько областей проекта: без области задаётся вопрос, с областью выбирается её пакет', () => {
  const tasksDir = tempDir();
  const project = lib.projects['devops-academy'];
  const firstProposal = { action: 'add', object: 'feature', confidence: 0.95 };
  const preview = decideRoute({ lib, project, proposal: firstProposal });
  assert.equal(preview.status, 'needs_clarification');
  assert.equal(preview.clarification.kind, 'area');
  assert.equal(preview.clarification.slot, 'area');
  assert.ok(preview.clarification.options.length >= 3);

  const first = handleRoute({
    lib,
    projectId: 'devops-academy',
    proposal: firstProposal,
    taskId: 'area-1',
    tasksDir,
    save: true,
  });
  assert.equal(first.decision.status, 'needs_clarification');

  const second = handleRoute({
    lib,
    projectId: 'devops-academy',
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
    project: lib.projects['causal-crisis-analysis'],
    proposal: {
      action: 'investigate',
      object: 'data',
      confidence: 0.94,
      scope: { targets: ['src/pipeline/ingest.py'] },
      inputs: { ticket: 'CCA-101' },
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
    project: lib.projects['marxism-academy'],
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
  const project = lib.projects['marxism-academy'];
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
    project: lib.projects['marxism-academy'],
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
    projectId: 'marxism-academy',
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

  const step3 = advanceTask({
    lib,
    tasksDir,
    taskId: 'flow-1',
    evidence: { test_result: 'check.ps1: PASS' },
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
    projectId: 'marxism-academy',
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
  advanceTask({ lib, tasksDir, taskId: 'resume-1', evidence: { test_result: 'gradle test: PASS, 42 tests' } });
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
    projectId: 'marxism-academy',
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
    projectId: 'artel',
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
    projectId: 'devops-academy',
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
      project: 'devops-academy',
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
      { encoding: 'utf8' },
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
    projectId: 'devops-academy',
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

  const okReport = checkProjectPaths(lib, 'artel', root);
  assert.equal(okReport.ok, true);
  assert.ok(okReport.checks.length >= 6);
  assert.ok(okReport.checks.every((item) => item.exists));

  fs.rmSync(path.join(root, 'core'), { recursive: true, force: true });
  const broken = checkProjectPaths(lib, 'artel', root);
  assert.equal(broken.ok, false);
  assert.ok(broken.errors.some((item) => item.includes('core')));
});

test('идентификатор задачи защищён от выхода из каталога, список задач читается', () => {
  const tasksDir = tempDir();
  assert.throws(
    () => handleRoute({
      lib,
      projectId: 'marxism-academy',
      proposal: base({ scope: { area: 'app' } }),
      taskId: '../evil',
      tasksDir,
      save: true,
    }),
    (error) => error instanceof UserError && error.code === 'INVALID_TASK_ID',
  );
  handleRoute({
    lib,
    projectId: 'artel',
    proposal: base({ scope: { area: 'app' } }),
    taskId: 'list-1',
    tasksDir,
    save: true,
  });
  const tasks = listTasks(tasksDir);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, 'list-1');
});

test('CLI route: валидная карточка возвращает JSON с решением и сохраняет задачу', () => {
  const dir = tempDir();
  const proposalFile = path.join(dir, 'proposal.json');
  const tasksDir = path.join(dir, 'tasks');
  fs.writeFileSync(
    proposalFile,
    JSON.stringify({
      project: 'artel',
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
      project: 'artel',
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

test('проектный гарант causal требует корректный CCA-N до маршрутизации', () => {
  const project = lib.projects['causal-crisis-analysis'];
  const missing = decideRoute({
    lib,
    project,
    proposal: { action: 'investigate', object: 'data', confidence: 0.93 },
  });
  assert.equal(missing.status, 'needs_clarification');
  assert.equal(missing.reason, 'project_guard_input');
  assert.equal(missing.clarification.kind, 'input');
  assert.equal(missing.clarification.slot, 'ticket');
  assert.equal(missing.clarification.guardId, 'cca-ticket');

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
    proposal: { action: 'review', object: 'data', confidence: 0.93, inputs: { ticket: 'CCA-42' } },
  });
  assert.equal(ok.status, 'ready');
  assert.equal(ok.mode, 'data-quality-review');
  assert.deepEqual(ok.qualityPacks, ['data']);
});

test('проектный гарант добавляет обязательное evidence на этапе', () => {
  const tasksDir = tempDir();
  handleRoute({
    lib,
    projectId: 'marxism-academy',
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
    projectId: 'marxism-academy',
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
    JSON.stringify({ project: 'devops-academy' }),
    'utf8',
  );
  assert.equal(detectProject(lib, nested, {}).id, 'devops-academy');
  assert.equal(detectProject(lib, nested, { AGENT_MODES_PROJECT: 'artel' }).id, 'artel');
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
    ['remote', 'add', 'origin', 'https://github.com/Trexx228/causal-crisis-analysis.git'],
    { cwd: gitRoot },
  );
  assert.equal(detectProject(lib, gitNested, {}).id, 'causal-crisis-analysis');

  const initRoot = tempDir();
  const dry = initProjectMarker(lib, 'artel', initRoot, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(fs.existsSync(path.join(initRoot, '.agent', 'modes', 'project.json')), false);
  const created = initProjectMarker(lib, 'artel', initRoot);
  assert.equal(created.changed, true);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(initRoot, '.agent', 'modes', 'project.json'), 'utf8')).project,
    'artel',
  );
  const nestedInit = path.join(initRoot, 'worktree', 'nested');
  fs.mkdirSync(nestedInit, { recursive: true });
  assert.equal(detectProject(lib, nestedInit, {}).id, 'artel');
  const again = initProjectMarker(lib, 'artel', initRoot);
  assert.equal(again.already, true);
  assert.equal(again.changed, false);
  assert.throws(
    () => initProjectMarker(lib, 'devops-academy', initRoot),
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
  bad['marxism-ambiguous-clean-reader'] = {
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
  delete partial['artel-bugfix'];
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
  invalid['marxism-add-reader-feature'] = { action: 'fly', object: 'feature', confidence: 0.9 };
  const crashed = evaluateClassifier({ lib, cases, predictions: invalid });
  assert.equal(crashed.summary.missingPredictions, 0);
  assert.equal(crashed.summary.failedCases, 1);
  assert.equal(crashed.summary.checks.total, cases.length);
  assert.equal(crashed.summary.checks.passed, cases.length - 1);
  assert.ok(crashed.summary.accuracy < 1);
  assert.ok(crashed.results.find((item) => item.id === 'marxism-add-reader-feature').error);
});
