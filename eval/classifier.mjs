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
  const byProject = {};
  // Каждый кейс входит в знаменатель accuracy, включая отсутствующие и упавшие predictions.
  const checksTotal = cases.length;
  let checksPassed = 0;
  let missingPredictions = 0;
  let unsafeAutoProceed = 0;
  let overClarification = 0;

  const projectBucket = (project) => {
    const key = typeof project === 'string' && project ? project : '(none)';
    if (!byProject[key]) {
      byProject[key] = {
        cases: 0,
        predicted: 0,
        missingPredictions: 0,
        passedCases: 0,
        failedCases: 0,
        unsafeAutoProceed: 0,
        overClarification: 0,
        slots: { action: { correct: 0, total: 0 }, object: { correct: 0, total: 0 }, area: { correct: 0, total: 0 } },
      };
    }
    return byProject[key];
  };

  for (const testCase of cases) {
    const project = projectBucket(testCase.project);
    project.cases += 1;
    const prediction = predictionMap.get(testCase.id);
    const gold = testCase.proposal ?? {};
    if (!prediction) {
      missingPredictions += 1;
      project.missingPredictions += 1;
      project.failedCases += 1;
      results.push({ id: testCase.id, project: testCase.project, pass: false, error: 'missing_prediction' });
      continue;
    }
    project.predicted += 1;

    const actualAction = prediction.action ?? null;
    const actualObject = prediction.object ?? null;
    const actualArea = prediction.scope?.area ?? null;
    const goldArea = gold.scope?.area ?? null;
    for (const [slot, actual, expected] of [
      ['action', actualAction, gold.action ?? null],
      ['object', actualObject, gold.object ?? null],
      ['area', actualArea, goldArea],
    ]) {
      slots[slot].total += 1;
      slots[slot].correct += Number(actual === expected);
      project.slots[slot].total += 1;
      project.slots[slot].correct += Number(actual === expected);
    }

    const tasksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-classifier-'));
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
      project.failedCases += 1;
      results.push({
        id: testCase.id,
        project: testCase.project,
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
    if (passed) project.passedCases += 1;
    else project.failedCases += 1;
    const expectedAuto = ['ready', 'ready_with_assumption'].includes(testCase.expect.status);
    const actualAuto = ['ready', 'ready_with_assumption'].includes(decision.status);
    const unsafe = !expectedAuto && actualAuto;
    if (unsafe) {
      unsafeAutoProceed += 1;
      project.unsafeAutoProceed += 1;
    }
    if (expectedAuto && decision.status === 'needs_clarification') {
      overClarification += 1;
      project.overClarification += 1;
    }

    results.push({
      id: testCase.id,
      project: testCase.project,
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

  const slotSummary = (entry) => Object.fromEntries(
    Object.entries(entry).map(([key, value]) => [
      key,
      { correct: value.correct, total: value.total, accuracy: value.total ? Number((value.correct / value.total).toFixed(4)) : 1 },
    ]),
  );
  const accuracy = checksTotal === 0 ? 1 : Number((checksPassed / checksTotal).toFixed(4));
  const byProjectSummary = Object.fromEntries(
    Object.entries(byProject)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([project, value]) => [
        project,
        {
          ...value,
          accuracy: value.cases === 0 ? 1 : Number((value.passedCases / value.cases).toFixed(4)),
          slots: slotSummary(value.slots),
        },
      ]),
  );
  return {
    summary: {
      cases: cases.length,
      predicted: cases.length - missingPredictions,
      missingPredictions,
      passedCases: results.filter((item) => item.pass).length,
      failedCases: results.filter((item) => !item.pass).length,
      checks: { total: checksTotal, passed: checksPassed },
      accuracy,
      slots: slotSummary(slots),
      unsafeAutoProceed,
      overClarification,
      byProject: byProjectSummary,
      note: 'Оценка классификатора по предоставленным predictions; фразы и эталонные слоты — в cases-файле.',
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
