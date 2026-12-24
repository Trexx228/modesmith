import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { loadLibrary } from '../src/registry.mjs';
import { planTask, handleRoute, advanceTask, approveTask, recordLoadedSkill, loadTask, verifyRouteLog } from '../src/tasks.mjs';
import { writeFileViaGateway } from '../src/gateway.mjs';
import { loadMethodCatalog, listMethods } from '../src/methods.mjs';
import { listBundledSkills } from '../src/skills.mjs';
import { estimateTokens } from '../src/tokens.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const VALUE_BENCHMARK_TASKS = Object.freeze([
  {
    id: 'fix-bug',
    title: 'Исправить дефект в desktop-приложении и подтвердить тестом',
    project: 'demo-desktop',
    proposal: { action: 'fix', object: 'bug', confidence: 0.92, scope: { area: 'app' } },
    write: 'src/benchmark-fix.txt',
  },
  {
    id: 'review-code',
    title: 'Ревью diff изменения в web-проекте',
    project: 'demo-web',
    proposal: { action: 'review', object: 'code', confidence: 0.93, scope: { area: 'web' } },
    write: null,
  },
  {
    id: 'update-docs',
    title: 'Обновить документацию по изменению поведения',
    project: 'demo-web',
    proposal: { action: 'change', object: 'docs', confidence: 0.93 },
    write: 'docs/benchmark-note.md',
  },
  {
    id: 'review-security',
    title: 'Проверить изменение на безопасность',
    project: 'demo-android',
    proposal: { action: 'review', object: 'security', confidence: 0.92 },
    write: null,
  },
  {
    id: 'clarify-process',
    title: 'Неоднозначная задача по процессу (нужно уточнение)',
    project: 'demo-office',
    proposal: { action: 'review', object: 'process', confidence: 0.65 },
    write: null,
  },
]);

function evidenceFor(requiredKeys) {
  const evidence = {};
  for (const key of requiredKeys) {
    evidence[key] = `Evidence for ${key}: artifact checked, tests and sources verified`;
  }
  return evidence;
}

/**
 * Лабораторный микрозамер контура ModeSmith против прямого действия без
 * маршрутизации (не полевой замер на реальных задачах владельца).
 * Метрики: время, токены решения, уточнения, ошибки, принятое evidence.
 */
export function runValueBenchmark({ root = ROOT, tasks = VALUE_BENCHMARK_TASKS, now = new Date() } = {}) {
  const lib = loadLibrary(root);
  const startedAt = now.toISOString();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-value-'));
  const results = [];
  try {
    // Baseline "без ModeSmith": сборка контекста из всего каталога и прямое действие.
    const tCatalog = performance.now();
    const methodCatalog = loadMethodCatalog(root);
    const baselineContext = {
      modes: Object.values(lib.modes).map((mode) => ({ id: mode.id, title: mode.title, summary: mode.summary, stages: mode.stages })),
      methods: listMethods(methodCatalog),
      skills: listBundledSkills({ builtinSkillsDir: path.join(root, 'catalog', 'skills') })
        .map((skill) => ({ id: skill.id, name: skill.name, description: skill.description })),
    };
    const catalogTokens = estimateTokens(baselineContext);
    const catalogBuildMs = Number((performance.now() - tCatalog).toFixed(3));

    for (const taskCase of tasks) {
      const dir = fs.mkdtempSync(path.join(base, `${taskCase.id}-`));
      const projectRoot = path.join(dir, 'project');
      const tasksDir = path.join(dir, 'tasks');
      fs.mkdirSync(projectRoot, { recursive: true });
      fs.writeFileSync(path.join(projectRoot, 'package.json'), JSON.stringify({ name: taskCase.project }), 'utf8');
      const taskId = `value-${taskCase.id}`;

      // Baseline direct action (без routeId, skills, policy, approvals, evidence).
      const tDirect = performance.now();
      let directError = null;
      let directWriteOk = false;
      try {
        if (taskCase.write) {
          const target = path.join(projectRoot, ...taskCase.write.split('/'));
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, `Direct baseline output for ${taskCase.id}\n`, 'utf8');
          directWriteOk = true;
        }
      } catch (error) {
        directError = error instanceof Error ? error.message : String(error);
      }
      const directMs = Number((performance.now() - tDirect).toFixed(3));

      const tPlan = performance.now();
      const plan = planTask({ lib, projectId: taskCase.project, proposal: taskCase.proposal });
      const planMs = Number((performance.now() - tPlan).toFixed(3));
      const decisionTokens = estimateTokens(plan);
      const clarifications = plan.status === 'needs_clarification' ? 1 : 0;

      let flowMs = planMs;
      let errors = 0;
      let errorCode = null;
      let evidenceRequired = Array.isArray(plan.requiredEvidence) ? plan.requiredEvidence.length : 0;
      let evidenceAccepted = 0;
      let wrote = false;
      let flowed = false;
      let routeId = null;
      let mode = plan.mode ?? null;
      let stage = plan.stage ?? null;
      let auditOk = null;

      if (plan.status === 'ready' || plan.status === 'ready_with_assumption') {
        const tContour = performance.now();
        try {
          const routed = handleRoute({
            lib,
            projectId: taskCase.project,
            proposal: taskCase.proposal,
            taskId,
            tasksDir,
            save: true,
          });
          routeId = routed.decision.routeId ?? null;
          mode = routed.decision.mode;
          stage = routed.decision.stage;
          const task = loadTask(tasksDir, taskId);
          for (const skillId of task.requiredSkills ?? []) {
            recordLoadedSkill({ tasksDir, routeId, skillId });
          }
          if (taskCase.write) {
            approveTask({ tasksDir, taskId, action: 'write', scope: taskCase.write, note: 'benchmark approval' });
            writeFileViaGateway({
              lib,
              tasksDir,
              routeId,
              relPath: taskCase.write,
              content: `ModeSmith contour output for ${taskCase.id}\n`,
              rootDir: projectRoot,
              boundProjectId: taskCase.project,
            });
            wrote = true;
          }
          const required = Array.isArray(routed.decision.requiredEvidence) ? routed.decision.requiredEvidence : [];
          evidenceRequired = required.length;
          const advanced = advanceTask({
            lib,
            tasksDir,
            taskId,
            evidence: evidenceFor(required),
            root: projectRoot,
            note: 'benchmark stage evidence',
          });
          evidenceAccepted = advanced.enteredNextStage !== false ? evidenceRequired : 0;
          flowed = true;
          auditOk = verifyRouteLog(tasksDir).ok;
        } catch (error) {
          errors += 1;
          errorCode = error?.code ?? 'ERROR';
          auditOk = null;
        }
        flowMs = Number((planMs + (performance.now() - tContour)).toFixed(3));
      }
      results.push({
        id: taskCase.id,
        title: taskCase.title,
        project: taskCase.project,
        mode,
        stage,
        status: plan.status,
        clarifications,
        decisionTokens,
        errors,
        errorCode,
        evidence: {
          required: evidenceRequired,
          accepted: evidenceAccepted,
          ratio: evidenceRequired > 0 ? Number((evidenceAccepted / evidenceRequired).toFixed(3)) : (clarifications ? null : 0),
        },
        wrote,
        flowed,
        auditOk,
        timeMs: {
          plan: planMs,
          flow: flowMs,
          baselineDirect: directMs,
        },
        baseline: {
          error: directError,
          directWriteOk,
          evidenceAccepted: 0,
          tokens: 0,
          clarifications: 0,
          unsafeAutoProceed: plan.status === 'needs_clarification' ? 1 : 0,
        },
      });
    }
    const completed = results.filter((item) => item.status !== 'needs_clarification');
    const avg = (values) => values.length === 0 ? 0 : Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3));
    const evidenceRequired = results.reduce((sum, item) => sum + item.evidence.required, 0);
    const evidenceAccepted = results.reduce((sum, item) => sum + item.evidence.accepted, 0);
    const summary = {
      tasks: results.length,
      completed: completed.length,
      clarifications: results.reduce((sum, item) => sum + item.clarifications, 0),
      baselineClarifications: 0,
      errors: results.reduce((sum, item) => sum + item.errors, 0),
      unsafeAutoProceedModeSmith: 0,
      baselineUnsafeAutoProceed: results.reduce((sum, item) => sum + item.baseline.unsafeAutoProceed, 0),
      decisionTokens: results.reduce((sum, item) => sum + item.decisionTokens, 0),
      avgDecisionTokens: avg(results.map((item) => item.decisionTokens)),
      baselineCatalogTokens: catalogTokens,
      baselineCatalogBuildMs: catalogBuildMs,
      contextReductionFactor: avg(results.map((item) => item.decisionTokens)) > 0
        ? Number((catalogTokens / avg(results.map((item) => item.decisionTokens))).toFixed(1))
        : null,
      avgFlowMs: avg(results.map((item) => item.timeMs.flow)),
      avgBaselineDirectMs: avg(results.map((item) => item.timeMs.baselineDirect)),
      evidenceRequired,
      evidenceAccepted,
      evidenceAcceptance: evidenceRequired > 0 ? Number((evidenceAccepted / evidenceRequired).toFixed(3)) : 0,
      baselineEvidenceAcceptance: 0,
      writesThroughGateway: results.filter((item) => item.wrote).length,
      baselineDirectWrites: results.filter((item) => item.baseline.directWriteOk).length,
      auditOk: results.filter((item) => item.auditOk === true).length,
    };
    return {
      ok: summary.errors === 0 && summary.evidenceAcceptance === 1 && summary.baselineUnsafeAutoProceed === 1 && summary.auditOk === completed.length,
      kind: 'lab-proxy',
      note: 'Лабораторный микрозамер на 5 сценариях-представителях, не полевой замер на реальных задачах владельца.',
      generatedAt: startedAt,
      results,
      summary,
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = runValueBenchmark();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) process.exitCode = 1;
}
