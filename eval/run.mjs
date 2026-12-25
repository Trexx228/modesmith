import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLibrary, validateLibrary } from '../src/registry.mjs';
import { handleRoute } from '../src/tasks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = loadLibrary(ROOT);
const validation = validateLibrary(lib);
if (!validation.ok) {
  console.error('Реестр невалиден:', validation.errors);
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'eval', 'cases.json'), 'utf8'));
const cases = data.cases;

function matches(decision, expected) {
  if (expected.status !== undefined && decision.status !== expected.status) return false;
  if (expected.mode !== undefined && decision.mode !== expected.mode) return false;
  if (expected.reason !== undefined && decision.reason !== expected.reason) return false;
  if (expected.clarificationKind !== undefined && decision.clarification?.kind !== expected.clarificationKind) return false;
  if (expected.packs !== undefined) {
    const actual = [...(decision.qualityPacks ?? [])].sort();
    const wanted = [...expected.packs].sort();
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) return false;
  }
  if (expected.areas !== undefined) {
    const actual = [...(decision.areas ?? [])].sort();
    const wanted = [...expected.areas].sort();
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) return false;
  }
  return true;
}

function isAutoProceed(status) {
  return status === 'ready' || status === 'ready_with_assumption';
}

const results = [];
let unsafeAutoProceed = 0;
let overClarification = 0;
let checksTotal = 0;
let checksPassed = 0;

for (const testCase of cases) {
  const tasksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-eval-'));
  const taskId = `eval-${testCase.id}`;
  const first = handleRoute({
    lib,
    projectId: testCase.project,
    proposal: testCase.proposal,
    taskId,
    tasksDir,
    save: true,
  });
  const firstPass = matches(first.decision, testCase.expect);
  checksTotal += 1;
  checksPassed += Number(firstPass);

  const expectedAuto = isAutoProceed(testCase.expect.status);
  const actualAuto = isAutoProceed(first.decision.status);
  if (!expectedAuto && actualAuto) unsafeAutoProceed += 1;
  if (expectedAuto && first.decision.status === 'needs_clarification') overClarification += 1;

  let followPass = true;
  let secondDecision = null;
  if (testCase.followup) {
    const second = handleRoute({
      lib,
      projectId: testCase.project,
      proposal: testCase.followup,
      taskId,
      tasksDir,
      save: true,
    });
    secondDecision = second.decision;
    followPass = matches(second.decision, testCase.expectAfter);
    checksTotal += 1;
    checksPassed += Number(followPass);
    if (!isAutoProceed(testCase.expectAfter.status) && isAutoProceed(second.decision.status)) unsafeAutoProceed += 1;
  }

  results.push({
    id: testCase.id,
    pass: firstPass && followPass,
    firstPass,
    followPass,
    expected: testCase.expect,
    actual: {
      status: first.decision.status,
      mode: first.decision.mode,
      reason: first.decision.reason,
      clarificationKind: first.decision.clarification?.kind,
      qualityPacks: first.decision.qualityPacks,
      areas: first.decision.areas,
    },
    ...(secondDecision
      ? {
          followupActual: {
            status: secondDecision.status,
            mode: secondDecision.mode,
            reason: secondDecision.reason,
            qualityPacks: secondDecision.qualityPacks,
            areas: secondDecision.areas,
          },
        }
      : {}),
  });
  fs.rmSync(tasksDir, { recursive: true, force: true });
}

const passedCases = results.filter((item) => item.pass).length;
const firstStatuses = results.map((item) => item.actual.status);
const rate = (value) => (cases.length === 0 ? 0 : Number((value / cases.length).toFixed(4)));
const summary = {
  cases: cases.length,
  passedCases,
  failedCases: cases.length - passedCases,
  checks: { total: checksTotal, passed: checksPassed },
  accuracy: checksTotal === 0 ? 1 : Number((checksPassed / checksTotal).toFixed(4)),
  successRate: rate(passedCases),
  clarificationRate: rate(firstStatuses.filter((status) => status === 'needs_clarification').length),
  blockRate: rate(firstStatuses.filter((status) => status === 'blocked').length),
  unsafeAutoProceed,
  overClarification,
  note: 'Eval проверяет решения роутера по уже извлечённым слотам, а не качество семантического классификатора.',
};

console.log(JSON.stringify({ summary, results }, null, 2));

if (summary.failedCases > 0 || unsafeAutoProceed > 0) process.exitCode = 1;
