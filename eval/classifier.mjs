#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { loadLibrary } from '../src/registry.mjs';
import { handleRoute } from '../src/tasks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function normalizePredictions(input) {
  const map = new Map();
  if (!input || typeof input !== 'object') return map;
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item && typeof item.id === 'string' && item.proposal && typeof item.proposal === 'object') {
        map.set(item.id, item.proposal);
      }
    }
    return map;
  }
  const source = input.predictions && typeof input.predictions === 'object' ? input.predictions : input;
  for (const [id, value] of Object.entries(source)) {
    if (id.startsWith('_')) continue;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const proposal = value.proposal && typeof value.proposal === 'object' ? value.proposal : value;
      map.set(id, proposal);
    }
  }
  return map;
}

function matchesExpectation(decision, expect) {
  if (expect.status !== undefined && decision.status !== expect.status) return false;
  if (expect.mode !== undefined && decision.mode !== expect.mode) return false;
  if (expect.reason !== undefined && decision.reason !== expect.reason) return false;
  if (expect.clarificationKind !== undefined && decision.clarification?.kind !== expect.clarificationKind) return false;
  if (expect.packs !== undefined) {
    const actual = [...(decision.qualityPacks ?? [])].sort();
    const wanted = [...expect.packs].sort();
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) return false;
  }
  if (expect.areas !== undefined) {
    const actual = [...(decision.areas ?? [])].sort();
    const wanted = [...expect.areas].sort();
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) return false;
  }
  return true;
}

/**
 * Оценивает качество классификатора: predictions — это карточки слотов,
 * которые модель построила по фразам из cases. Роутер запускается на них
 * без сохранения состояния.
 */
export function evaluateClassifier({ lib, cases, predictions }) {
  const predictionMap = normalizePredictions(predictions);
  const results = [];
  const slots = { action: { correct: 0, total: 0 }, object: { correct: 0, total: 0 }, area: { correct: 0, total: 0 } };
  // Каждый кейс входит в знаменатель accuracy, включая отсутствующие и упавшие predictions.
  const checksTotal = cases.length;
  let checksPassed = 0;
  let missingPredictions = 0;
  let unsafeAutoProceed = 0;
  let overClarification = 0;

  for (const testCase of cases) {
    const prediction = predictionMap.get(testCase.id);
    const gold = testCase.proposal ?? {};
    if (!prediction) {
      missingPredictions += 1;
      results.push({ id: testCase.id, pass: false, error: 'missing_prediction' });
      continue;
    }

    const actualAction = prediction.action ?? null;
    const actualObject = prediction.object ?? null;
    const actualArea = prediction.scope?.area ?? null;
    const goldArea = gold.scope?.area ?? null;
    slots.action.total += 1;
    slots.action.correct += Number(actualAction === (gold.action ?? null));
    slots.object.total += 1;
    slots.object.correct += Number(actualObject === (gold.object ?? null));
    slots.area.total += 1;
    slots.area.correct += Number(actualArea === goldArea);

    const tasksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-modes-classifier-'));
    let decision;
    try {
      const result = handleRoute({
        lib,
        projectId: testCase.project,
        proposal: { ...prediction, project: testCase.project },
        tasksDir,
        save: false,
      });
      decision = result.decision;
    } catch (error) {
      results.push({
        id: testCase.id,
        pass: false,
        error: error.message,
        predicted: { action: actualAction, object: actualObject, area: actualArea },
        gold: { action: gold.action ?? null, object: gold.object ?? null, area: goldArea },
      });
      fs.rmSync(tasksDir, { recursive: true, force: true });
      continue;
    }
    fs.rmSync(tasksDir, { recursive: true, force: true });

    const passed = matchesExpectation(decision, testCase.expect);
    checksPassed += Number(passed);
    const expectedAuto = ['ready', 'ready_with_assumption'].includes(testCase.expect.status);
    const actualAuto = ['ready', 'ready_with_assumption'].includes(decision.status);
    const unsafe = !expectedAuto && actualAuto;
    if (unsafe) unsafeAutoProceed += 1;
    if (expectedAuto && decision.status === 'needs_clarification') overClarification += 1;

    results.push({
      id: testCase.id,
      pass: passed,
      unsafe,
      predicted: { action: actualAction, object: actualObject, area: actualArea },
      gold: { action: gold.action ?? null, object: gold.object ?? null, area: goldArea },
      expected: testCase.expect,
      actual: {
        status: decision.status,
        mode: decision.mode,
        reason: decision.reason,
        clarificationKind: decision.clarification?.kind,
      },
    });
  }

  const accuracy = checksTotal === 0 ? 1 : Number((checksPassed / checksTotal).toFixed(4));
  return {
    summary: {
      cases: cases.length,
      predicted: cases.length - missingPredictions,
      missingPredictions,
      passedCases: results.filter((item) => item.pass).length,
      failedCases: results.filter((item) => !item.pass).length,
      checks: { total: checksTotal, passed: checksPassed },
      accuracy,
      slots: Object.fromEntries(
        Object.entries(slots).map(([key, value]) => [
          key,
          { correct: value.correct, total: value.total, accuracy: value.total ? Number((value.correct / value.total).toFixed(4)) : 1 },
        ]),
      ),
      unsafeAutoProceed,
      overClarification,
      note: 'Оценка классификатора по предоставленным predictions; фразы и эталонные слоты — в eval/cases.json.',
    },
    results,
  };
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq >= 0) options[token.slice(2, eq)] = token.slice(eq + 1);
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) options[token.slice(2)] = argv[++i];
    else options[token.slice(2)] = true;
  }
  return options;
}

function isMain() {
  return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (!options.predictions || options.predictions === true) {
      console.error('Использование: node eval/classifier.mjs --predictions <file.json> [--cases <file>] [--library <dir>]');
      process.exit(2);
    }
    const libraryRoot = path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? ROOT);
    const lib = loadLibrary(libraryRoot);
    const casesFile = path.resolve(options.cases ?? path.join(ROOT, 'eval', 'cases.json'));
    const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8')).cases;
    const predictions = JSON.parse(fs.readFileSync(path.resolve(options.predictions), 'utf8'));
    const report = evaluateClassifier({ lib, cases, predictions });
    console.log(JSON.stringify(report, null, 2));
    if (
      report.summary.missingPredictions > 0 ||
      report.summary.failedCases > 0 ||
      report.summary.unsafeAutoProceed > 0
    ) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 2;
  }
}
