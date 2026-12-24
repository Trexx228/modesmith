#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { loadLibrary } from '../src/registry.mjs';
import { evaluateClassifier } from './classifier.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_AUTO_GRID = [0.70, 0.78, 0.85];
export const DEFAULT_MID_GRID = [0.45, 0.55, 0.65];

function normalizeGrid(grid, label) {
  if (!Array.isArray(grid) || grid.length === 0) {
    throw new Error(`${label} должен быть непустым массивом чисел от 0 до 1`);
  }
  const normalized = [...new Set(grid.map((value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`${label}: значение "${String(value)}" должно быть числом от 0 до 1`);
    }
    return Number(value.toFixed(4));
  }))].sort((a, b) => a - b);
  return normalized;
}

function metricRow({ autoProceedConfidence, midConfidence, summary }) {
  return {
    autoProceedConfidence,
    midConfidence,
    cases: summary.cases,
    predicted: summary.predicted,
    missingPredictions: summary.missingPredictions,
    passedCases: summary.passedCases,
    failedCases: summary.failedCases,
    accuracy: summary.accuracy,
    slots: summary.slots,
    unsafeAutoProceed: summary.unsafeAutoProceed,
    overClarification: summary.overClarification,
  };
}

function compareRows(a, b, baseline) {
  return (
    a.unsafeAutoProceed - b.unsafeAutoProceed
    || a.overClarification - b.overClarification
    || a.missingPredictions - b.missingPredictions
    || b.accuracy - a.accuracy
    || Math.abs(a.autoProceedConfidence - baseline.autoProceedConfidence) - Math.abs(b.autoProceedConfidence - baseline.autoProceedConfidence)
    || Math.abs(a.midConfidence - baseline.midConfidence) - Math.abs(b.midConfidence - baseline.midConfidence)
  );
}

/**
 * Перебирает пороги autoProceedConfidence/midConfidence на predictions модели.
 * Ничего не пишет: возвращает baseline, строки сетки и рекомендуемую комбинацию.
 */
export function calibrateThresholds({
  lib,
  cases,
  predictions,
  autoGrid = DEFAULT_AUTO_GRID,
  midGrid = DEFAULT_MID_GRID,
  project = null,
} = {}) {
  if (!lib || !Array.isArray(cases)) throw new Error('calibrateThresholds требует lib и массив cases');
  if (!predictions || typeof predictions !== 'object') throw new Error('calibrateThresholds требует predictions');
  if (project !== null && (typeof project !== 'string' || !project.trim())) {
    throw new Error('project должен быть непустой строкой или null');
  }
  const autos = normalizeGrid(autoGrid, 'autoGrid');
  const mids = normalizeGrid(midGrid, 'midGrid');
  const filteredCases = project ? cases.filter((testCase) => testCase.project === project) : cases;
  if (filteredCases.length === 0) {
    throw new Error(project ? `Нет кейсов для проекта "${project}"` : 'Нет кейсов для оценки');
  }

  const evaluate = (autoProceedConfidence, midConfidence) => {
    const trialLib = {
      ...lib,
      policy: {
        ...lib.policy,
        autoProceedConfidence,
        midConfidence,
      },
    };
    return evaluateClassifier({ lib: trialLib, cases: filteredCases, predictions });
  };

  const baselineAuto = lib.policy?.autoProceedConfidence;
  const baselineMid = lib.policy?.midConfidence;
  if (typeof baselineAuto !== 'number' || typeof baselineMid !== 'number') {
    throw new Error('В policy библиотеки отсутствуют autoProceedConfidence/midConfidence');
  }
  const baseline = metricRow({
    autoProceedConfidence: baselineAuto,
    midConfidence: baselineMid,
    summary: evaluate(baselineAuto, baselineMid).summary,
  });

  const rows = [];
  for (const autoProceedConfidence of autos) {
    for (const midConfidence of mids) {
      if (midConfidence >= autoProceedConfidence) continue;
      const report = evaluate(autoProceedConfidence, midConfidence);
      rows.push({
        ...metricRow({ autoProceedConfidence, midConfidence, summary: report.summary }),
        isBaseline: autoProceedConfidence === baselineAuto && midConfidence === baselineMid,
      });
    }
  }
  if (rows.length === 0) {
    throw new Error('Нет допустимых комбинаций порогов: требуется midConfidence < autoProceedConfidence');
  }
  const ranked = [...rows].sort((a, b) => compareRows(a, b, { autoProceedConfidence: baselineAuto, midConfidence: baselineMid }));
  return {
    ok: true,
    project: project ?? null,
    cases: filteredCases.length,
    baseline,
    recommended: ranked[0],
    rows: ranked,
    note: 'Калибровка оценивает predictions на заданных случаях; пороги меняются только в локальной копии policy, файлы не изменяются. Перед переносом порогов в каталог проверьте выборку и повторите classifier/eval.',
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

function parseGridOption(value, fallback, label) {
  if (value === undefined) return fallback;
  const parts = String(value).split(',').map((item) => item.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error(`${label}: пустая сетка`);
  return parts.map((item) => {
    const number = Number(item);
    if (!Number.isFinite(number)) throw new Error(`${label}: "${item}" не число`);
    return number;
  });
}

function isMain() {
  return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (!options.predictions || options.predictions === true) {
      console.error('Использование: node eval/calibrate.mjs --predictions <file.json> [--cases <file>] [--library <dir>] [--project <id>] [--auto-grid 0.70,0.78,0.85] [--mid-grid 0.45,0.55,0.65]');
      process.exit(2);
    }
    const libraryRoot = path.resolve(options.library ?? process.env.AGENT_MODES_HOME ?? ROOT);
    const lib = loadLibrary(libraryRoot);
    const casesFile = path.resolve(options.cases ?? path.join(ROOT, 'eval', 'cases.json'));
    const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8')).cases;
    if (!Array.isArray(cases)) throw new Error(`В ${casesFile} нет массива cases`);
    const predictions = JSON.parse(fs.readFileSync(path.resolve(options.predictions), 'utf8'));
    const report = calibrateThresholds({
      lib,
      cases,
      predictions,
      project: typeof options.project === 'string' && options.project.trim() ? options.project.trim() : null,
      autoGrid: parseGridOption(options['auto-grid'], DEFAULT_AUTO_GRID, 'auto-grid'),
      midGrid: parseGridOption(options['mid-grid'], DEFAULT_MID_GRID, 'mid-grid'),
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.recommended?.unsafeAutoProceed > 0 || report.baseline?.unsafeAutoProceed > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 2;
  }
}
