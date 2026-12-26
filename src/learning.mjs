import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const LEARNING_VERSION = 1;
export const LEARNING_FILES = {
  sessions: 'sessions.jsonl',
  events: 'tool-events.jsonl',
  prompts: 'prompts.jsonl',
  state: 'state.json',
  config: 'config.json',
};

export function learningDir(env = process.env) {
  const configured = typeof env?.MODESMITH_LEARNING_DIR === 'string' ? env.MODESMITH_LEARNING_DIR.trim() : '';
  return path.resolve(configured || path.join(os.homedir(), '.modesmith', 'learning'));
}

export function ensureLearningDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // chmod may be unavailable on some filesystems.
  }
  return dir;
}

export function learningFile(dir, kind) {
  if (!Object.hasOwn(LEARNING_FILES, kind)) throw new Error(`Unknown learning file kind: ${kind}`);
  return path.join(dir, LEARNING_FILES[kind]);
}

export function hashKey(value, length = 16) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex').slice(0, length);
}

/**
 * Anonymizes local text before persistence: credentials, URLs, e-mail, phones,
 * identifiers and absolute user paths are replaced with placeholders.
 */
export function sanitizeLearningText(text, { maxLength = 1500 } = {}) {
  let value = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<private_key>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '<url>')
    .replace(/\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, '<secret>')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '<secret>')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '<ssn>')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? '<credit_card>' : match;
    })
    .replace(/(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd|pwd)\s*[:=]\s*\S+/gi, '<secret>')
    .replace(/\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd)\b/gi, '<credential>')
    .replace(/\b\d{3}-\d{3}-\d{3}[ -]\d{2}\b/g, '<id>')
    .replace(/(?:\+?\d[\d ()-]{8,}\d)/g, (match) => (match.replace(/\D/g, '').length >= 10 ? '<phone>' : match))
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/[A-Za-z]:\\[^\s]+/g, '<path>')
    .replace(/\b[A-Za-z]:\/[^\s]+/g, '<path>')
    .replace(/\/(?:home|Users|root)\/[^/\s]+(?:\/[^\s]*)?/g, '<path>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (value.length > maxLength) value = `${value.slice(0, maxLength)}…`;
  return value;
}

export function loadLearningState(dir) {
  const file = learningFile(dir, 'state');
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Missing or corrupt state is treated as empty; JSONL remains append-only.
  }
  return {
    version: LEARNING_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    sources: {},
  };
}

export function saveLearningState(dir, state) {
  ensureLearningDir(dir);
  const file = learningFile(dir, 'state');
  const payload = {
    ...state,
    version: LEARNING_VERSION,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return payload;
}

export function appendLearningRecords(dir, kind, records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  ensureLearningDir(dir);
  const file = learningFile(dir, kind);
  const text = `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND, 0o600);
  try {
    fs.writeFileSync(fd, text, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  return records.length;
}

export function truncateLearningFile(dir, kind) {
  ensureLearningDir(dir);
  const file = learningFile(dir, kind);
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC, 0o600);
  fs.closeSync(fd);
}

export function readJsonlRecords(file) {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const records = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record === 'object' && !Array.isArray(record)) records.push(record);
    } catch {
      // Ignore a corrupt tail line; the rest stays usable for diagnostics.
    }
  }
  return records;
}

export function readLearningStateSummary(dir) {
  const state = loadLearningState(dir);
  const countLines = (kind) => {
    const file = learningFile(dir, kind);
    if (!fs.existsSync(file)) return 0;
    let count = 0;
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split(/\r?\n/)) if (line.trim()) count += 1;
    return count;
  };
  return {
    ok: true,
    dir,
    version: state.version ?? LEARNING_VERSION,
    enabledByEnv: null,
    sources: state.sources ?? {},
    files: {
      sessions: countLines('sessions'),
      toolEvents: countLines('events'),
      prompts: countLines('prompts'),
    },
    stateUpdatedAt: state.updatedAt ?? null,
  };
}

export function resolveLearningConfig({ env = process.env, rootDir = process.cwd() } = {}) {
  const enabled = env?.MODESMITH_LEARNING === '1';
  return {
    enabled,
    dir: learningDir(env),
    collectText: env?.MODESMITH_LEARNING_TEXT === '1',
    projectKey: hashKey(path.resolve(rootDir), 12),
    projectName: path.basename(path.resolve(rootDir)),
    source: 'mcp',
  };
}

export function recordLearningEvent(config, event) {
  if (!config?.enabled) return false;
  try {
    const record = {
      k: hashKey(`${Date.now()}:${process.pid}:${Math.random()}`),
      t: 'mcp',
      ts: new Date().toISOString(),
      pk: config.projectKey,
      pn: config.projectName,
      n: String(event?.tool ?? 'unknown').slice(0, 80),
      s: event?.ok ? 'ok' : 'error',
      ec: event?.errorCode ? String(event.errorCode).slice(0, 60) : null,
      ms: Number.isFinite(event?.ms) ? event.ms : null,
      ob: Number.isFinite(event?.outBytes) ? event.outBytes : null,
    };
    appendLearningRecords(config.dir, 'events', [record]);
    return true;
  } catch {
    // Learning telemetry must never fail a tool call.
    return false;
  }
}

function bump(map, key) {
  if (key === null || key === undefined || key === '') return;
  map[key] = (map[key] ?? 0) + 1;
}

/**
 * Local read-only summary of collected history. No raw prompt text is emitted.
 */
export function summarizeLearning(dir) {
  const sessions = new Map();
  for (const record of readJsonlRecords(learningFile(dir, 'sessions'))) {
    if (typeof record.sk !== 'string') continue;
    const previous = sessions.get(record.sk);
    if (!previous || String(record.updatedAt ?? '') >= String(previous.updatedAt ?? '')) sessions.set(record.sk, record);
  }
  const byVersion = {};
  const byTool = {};
  const byError = {};
  const byProject = {};
  let tokensInput = 0;
  let tokensOutput = 0;
  let tokensReasoning = 0;
  let tokensCacheRead = 0;
  let tokensCacheWrite = 0;
  let cost = 0;
  let sessionsWithErrors = 0;
  let toolCallsInSessions = 0;
  const tokenSamples = [];
  for (const session of sessions.values()) {
    bump(byVersion, session.version ?? 'unknown');
    bump(byProject, session.projectName ?? session.pk ?? 'unknown');
    tokensInput += Number(session.tokensInput ?? 0);
    tokensOutput += Number(session.tokensOutput ?? 0);
    tokensReasoning += Number(session.tokensReasoning ?? 0);
    tokensCacheRead += Number(session.tokensCacheRead ?? 0);
    tokensCacheWrite += Number(session.tokensCacheWrite ?? 0);
    cost += Number(session.cost ?? 0);
    toolCallsInSessions += Number(session.toolCalls ?? 0);
    if (Number(session.toolErrors ?? 0) > 0) sessionsWithErrors += 1;
    if (Number(session.toolCalls ?? 0) > 0) tokenSamples.push(Number(session.tokensReasoning ?? 0) / Number(session.toolCalls));
  }
  let eventCount = 0;
  let eventErrors = 0;
  let eventMs = 0;
  let eventOutBytes = 0;
  let eventInBytes = 0;
  for (const record of readJsonlRecords(learningFile(dir, 'events'))) {
    eventCount += 1;
    const name = String(record.n ?? 'unknown');
    if (!byTool[name]) byTool[name] = { calls: 0, errors: 0, totalMs: 0, outBytes: 0 };
    byTool[name].calls += 1;
    if (record.s === 'error') {
      byTool[name].errors += 1;
      eventErrors += 1;
      bump(byError, record.ec ?? 'error');
    }
    if (Number.isFinite(record.ms)) {
      byTool[name].totalMs += record.ms;
      eventMs += record.ms;
    }
    if (Number.isFinite(record.ob)) {
      byTool[name].outBytes += record.ob;
      eventOutBytes += record.ob;
    }
    if (Number.isFinite(record.ib)) eventInBytes += record.ib;
  }
  const promptRecords = readJsonlRecords(learningFile(dir, 'prompts'));
  const reasoningPerCall = tokenSamples.length > 0
    ? Number((tokenSamples.reduce((sum, value) => sum + value, 0) / tokenSamples.length).toFixed(1))
    : null;
  return {
    ok: true,
    dir,
    sessions: sessions.size,
    byVersion,
    byProject: Object.fromEntries(Object.entries(byProject).sort((a, b) => b[1] - a[1]).slice(0, 20)),
    tokens: {
      input: tokensInput,
      output: tokensOutput,
      reasoning: tokensReasoning,
      cacheRead: tokensCacheRead,
      cacheWrite: tokensCacheWrite,
      cost: Number(cost.toFixed(4)),
      reasoningPerToolCallAvg: reasoningPerCall,
    },
    sessionsWithErrors,
    toolCallsInSessions,
    events: {
      total: eventCount,
      errors: eventErrors,
      errorRate: eventCount === 0 ? 0 : Number((eventErrors / eventCount).toFixed(4)),
      totalMs: eventMs,
      inputBytes: eventInBytes,
      outputBytes: eventOutBytes,
      byTool: Object.fromEntries(Object.entries(byTool).sort((a, b) => b[1].calls - a[1].calls)),
      byError: Object.fromEntries(Object.entries(byError).sort((a, b) => b[1] - a[1])),
    },
    prompts: {
      total: promptRecords.length,
      uniqueSessions: new Set(promptRecords.map((item) => item.sk).filter(Boolean)).size,
    },
  };
}

const SUGGEST_SEVERITY_ORDER = { high: 0, medium: 1, low: 2, info: 3 };

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function percent(part, total) {
  if (!total) return 0;
  return Number(((part / total) * 100).toFixed(2));
}

function rate4(part, total) {
  if (!total) return 0;
  return Number((part / total).toFixed(4));
}

function topEntries(map, limit = 3) {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1] || compareStrings(a[0], b[0]))
    .slice(0, limit)
    .map(([code, count]) => ({ code, count }));
}

function concreteToolHint(tool) {
  if (/^(edit|write|apply_patch|patch)$/.test(tool)) {
    return 'Для атомарных правок через MCP доступен edit_file (policy/approval/backup/rollback/audit); для shell-правок проверьте preflight и понятность ошибок.';
  }
  if (/^read/.test(tool)) {
    return 'Проверьте ошибки чтения (путь/политика/размер); для диапазонов строк доступен read_range.';
  }
  if (/^(grep|glob|search)/.test(tool)) {
    return 'Проверьте ошибки поиска (regex/glob); для сужения выдачи доступен search_regex (glob, contextLines).';
  }
  if (/^(shell|bash|execute)$/.test(tool)) {
    return 'Проверьте частые коды ошибок shell/execute (permission/execution) и добавьте preflight/подсказки в скилл.';
  }
  return 'Проверьте типовые ошибки инструмента и добавьте preflight/подсказку в скилл или валидацию MCP-инструмента.';
}

/**
 * Deterministic, read-only suggestions derived from local learning statistics.
 * Never writes files and never changes policy, approvals, strict mode or permissions.
 * Raw prompt text is never included in the report.
 */
export function suggestLearning(dir, options = {}) {
  const thresholds = {
    minToolCalls: Math.floor(positiveNumber(options.minToolCalls, 20)),
    minErrorCalls: Math.floor(positiveNumber(options.minErrorCalls, 10)),
    minErrorRate: positiveNumber(options.minErrorRate, 0.02),
    minErrorCodeCount: Math.floor(positiveNumber(options.minErrorCodeCount, 50)),
    minErrorCodeShare: positiveNumber(options.minErrorCodeShare, 0.001),
    minPermissionErrors: Math.floor(positiveNumber(options.minPermissionErrors, 10)),
    minPermissionShare: positiveNumber(options.minPermissionShare, 0.001),
    minReadAvgBytes: Math.floor(positiveNumber(options.minReadAvgBytes, 8192)),
    minSearchAvgBytes: Math.floor(positiveNumber(options.minSearchAvgBytes, 2048)),
    minProjectCalls: Math.floor(positiveNumber(options.minProjectCalls, 200)),
    minMcpCalls: Math.floor(positiveNumber(options.minMcpCalls, 5)),
  };
  const limit = Math.max(1, Math.floor(positiveNumber(options.limit, 20)));
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();

  const sessionsByKey = new Map();
  for (const record of readJsonlRecords(learningFile(dir, 'sessions'))) {
    if (typeof record.sk !== 'string') continue;
    const previous = sessionsByKey.get(record.sk);
    if (!previous || String(record.updatedAt ?? '') >= String(previous.updatedAt ?? '')) sessionsByKey.set(record.sk, record);
  }
  const events = readJsonlRecords(learningFile(dir, 'events'));
  const promptsCount = readJsonlRecords(learningFile(dir, 'prompts')).length;

  const tools = new Map();
  const errorCodeCounts = {};
  const mcpTools = {};
  const projectStats = new Map();
  const permissionCodes = {};
  let permissionCount = 0;
  let mcpTotal = 0;
  let totalCalls = 0;
  let totalErrors = 0;
  const permissionPattern = /permission|approval|policy|denied|unauthorized|forbidden|rejected/i;

  for (const record of events) {
    const tool = String(record.n ?? 'unknown');
    const isError = record.s === 'error';
    const errorCode = isError ? String(record.ec ?? 'error') : null;
    const isMcp = record.t === 'mcp';
    totalCalls += 1;
    if (isError) totalErrors += 1;
    if (isMcp) {
      mcpTotal += 1;
      bump(mcpTools, tool);
    }
    if (!tools.has(tool)) {
      tools.set(tool, { calls: 0, errors: 0, outBytes: 0, outSamples: 0, errorCodes: {} });
    }
    const toolStat = tools.get(tool);
    toolStat.calls += 1;
    if (Number.isFinite(record.ob)) {
      toolStat.outBytes += record.ob;
      toolStat.outSamples += 1;
    }
    if (isError) {
      toolStat.errors += 1;
      bump(errorCodeCounts, errorCode);
      bump(toolStat.errorCodes, errorCode);
      if (permissionPattern.test(errorCode)) {
        permissionCount += 1;
        bump(permissionCodes, errorCode);
      }
    }
    const projectName = record.pn ?? sessionsByKey.get(record.sk)?.projectName ?? null;
    if (typeof projectName === 'string' && projectName) {
      if (!projectStats.has(projectName)) projectStats.set(projectName, { calls: 0, errors: 0 });
      const projectStat = projectStats.get(projectName);
      projectStat.calls += 1;
      if (isError) projectStat.errors += 1;
    }
  }

  const suggestions = [];
  const addSuggestion = (suggestion) => {
    suggestions.push({
      id: `sug_${hashKey(`${suggestion.kind}:${suggestion.key}`, 12)}`,
      kind: suggestion.kind,
      severity: suggestion.severity,
      title: suggestion.title,
      detail: suggestion.detail,
      evidence: suggestion.evidence,
      action: suggestion.action,
    });
  };

  // Rule 1: per-tool reliability hotspots.
  for (const [tool, stat] of [...tools.entries()].sort((a, b) => compareStrings(a[0], b[0]))) {
    if (stat.calls < thresholds.minToolCalls || stat.errors < thresholds.minErrorCalls) continue;
    const errorRate = stat.errors / stat.calls;
    if (errorRate < thresholds.minErrorRate) continue;
    const topCodes = topEntries(stat.errorCodes, 3);
    const severity = errorRate >= 0.1 ? 'high' : errorRate >= 0.05 ? 'medium' : 'low';
    addSuggestion({
      kind: 'tool-reliability',
      severity,
      key: `tool:${tool}`,
      title: `Ошибки инструмента ${tool}: ${percent(stat.errors, stat.calls)}%`,
      detail: `${stat.errors} из ${stat.calls} вызовов завершились ошибкой${topCodes.length > 0 ? `; частые коды: ${topCodes.map((item) => `${item.code} (${item.count})`).join(', ')}` : ''}.`,
      evidence: {
        tool,
        calls: stat.calls,
        errors: stat.errors,
        errorRate: rate4(stat.errors, stat.calls),
        topErrorCodes: topCodes,
      },
      action: `${concreteToolHint(tool)} Изменения вносятся вручную после проверки.`,
    });
  }

  // Rule 2: globally frequent non-permission error codes.
  for (const [code, count] of Object.entries(errorCodeCounts).sort((a, b) => b[1] - a[1] || compareStrings(a[0], b[0]))) {
    if (count < thresholds.minErrorCodeCount) continue;
    const share = totalCalls > 0 ? count / totalCalls : 0;
    if (share < thresholds.minErrorCodeShare) continue;
    if (permissionPattern.test(code)) continue;
    let action = 'Разберите частый код ошибки и улучшите его диагностику/обработку вручную.';
    let severity = share >= 0.01 ? 'medium' : 'low';
    if (/unknown/i.test(code)) {
      action = 'Улучшите нормализацию ошибок (структурированные коды вместо unknown) и проверьте, какие инструменты их порождают.';
    } else if (/(execution|timeout|aborted)/i.test(code)) {
      action = 'Проверьте долгие/падающие операции и добавьте preflight, таймауты и понятные сообщения об ошибках в скиллы.';
    }
    addSuggestion({
      kind: 'error-codes',
      severity,
      key: `code:${code}`,
      title: `Частый код ошибки ${code}: ${count}`,
      detail: `${count} событий (${percent(count, totalCalls)}% всех вызовов).`,
      evidence: { code, count, share: rate4(count, totalCalls) },
      action,
    });
  }

  // Rule 3: permission/approval rejection friction.
  if (permissionCount >= thresholds.minPermissionErrors) {
    const share = totalCalls > 0 ? permissionCount / totalCalls : 0;
    if (share >= thresholds.minPermissionShare) {
      addSuggestion({
        kind: 'permissions',
        severity: share >= 0.005 ? 'high' : 'medium',
        key: 'permission-friction',
        title: `Отказы approval/permission: ${permissionCount}`,
        detail: `${permissionCount} событий (${percent(permissionCount, totalCalls)}% всех вызовов); коды: ${topEntries(permissionCodes, 3).map((item) => `${item.code} (${item.count})`).join(', ')}.`,
        evidence: {
          count: permissionCount,
          share: rate4(permissionCount, totalCalls),
          topCodes: topEntries(permissionCodes, 3),
        },
        action: 'Разберите причины отказов. Для повторяемых безопасных локальных команд владелец может вручную объявить approvalPolicy.reusableCommands в профиле проекта; approvals/policy автоматически не меняются.',
      });
    }
  }

  // Rule 4: context economy for read/search tools with large outputs.
  for (const [tool, stat] of [...tools.entries()].sort((a, b) => compareStrings(a[0], b[0]))) {
    if (stat.calls < thresholds.minToolCalls || stat.outSamples === 0) continue;
    const averageOutputBytes = Math.round(stat.outBytes / stat.outSamples);
    if (/^(read|read_file|read_range)$/.test(tool) && averageOutputBytes >= thresholds.minReadAvgBytes) {
      addSuggestion({
        kind: 'context-economy',
        severity: averageOutputBytes >= thresholds.minReadAvgBytes * 4 ? 'medium' : 'low',
        key: `context:${tool}`,
        title: `Большой вывод ${tool}: ~${Math.round(averageOutputBytes / 1024)} КБ на вызов`,
        detail: `${stat.calls} вызовов, средний вывод ${Math.round(averageOutputBytes / 1024)} КБ (всего ${(stat.outBytes / (1024 * 1024)).toFixed(1)} МБ).`,
        evidence: {
          tool,
          calls: stat.calls,
          averageOutputBytes,
          totalOutputBytes: stat.outBytes,
          thresholdBytes: thresholds.minReadAvgBytes,
        },
        action: 'Для больших файлов используйте read_range (startLine/endLine/maxBytes), чтобы не отдавать файл целиком в контекст; обновите подсказки в скилле вручную.',
      });
    } else if (/^(grep|glob|search|search_files|search_regex)$/.test(tool) && averageOutputBytes >= thresholds.minSearchAvgBytes) {
      addSuggestion({
        kind: 'context-economy',
        severity: 'low',
        key: `context:${tool}`,
        title: `Большой вывод ${tool}: ~${Math.round(averageOutputBytes / 1024)} КБ на вызов`,
        detail: `${stat.calls} вызовов, средний вывод ${Math.round(averageOutputBytes / 1024)} КБ (всего ${(stat.outBytes / (1024 * 1024)).toFixed(1)} МБ).`,
        evidence: {
          tool,
          calls: stat.calls,
          averageOutputBytes,
          totalOutputBytes: stat.outBytes,
          thresholdBytes: thresholds.minSearchAvgBytes,
        },
        action: 'Для поиска используйте search_regex с glob/caseSensitive/contextLines (0..5), чтобы сузить выдачу; обновите подсказки в скилле вручную.',
      });
    }
  }

  // Rule 5: project-specific error hotspots (advisory profile review).
  const overallRate = totalCalls > 0 ? totalErrors / totalCalls : 0;
  for (const [project, stat] of [...projectStats.entries()].sort((a, b) => compareStrings(a[0], b[0]))) {
    if (stat.calls < thresholds.minProjectCalls || stat.errors < 20) continue;
    const projectRate = stat.errors / stat.calls;
    if (projectRate < 0.03 || projectRate < overallRate * 2) continue;
    addSuggestion({
      kind: 'project-profile',
      severity: projectRate >= 0.1 ? 'high' : 'medium',
      key: `project:${project}`,
      title: `Повышенная доля ошибок в проекте ${project}: ${percent(stat.errors, stat.calls)}%`,
      detail: `${stat.errors} из ${stat.calls} вызовов (в целом ${percent(totalErrors, totalCalls)}%).`,
      evidence: {
        project,
        calls: stat.calls,
        errors: stat.errors,
        errorRate: rate4(stat.errors, stat.calls),
        overallErrorRate: rate4(totalErrors, totalCalls),
      },
      action: 'Вручную проверьте профиль проекта (strict/allow-пути/approvalPolicy) и подсказки скиллов; ничего не меняется автоматически.',
    });
  }

  // Rule 6: adoption of additive B tools based on MCP telemetry.
  if (mcpTotal < thresholds.minMcpCalls) {
    addSuggestion({
      kind: 'telemetry',
      severity: 'info',
      key: 'mcp:insufficient',
      title: 'MCP-телеметрии пока недостаточно для оценки adoption',
      detail: `Событий MCP: ${mcpTotal}, требуется минимум ${thresholds.minMcpCalls}; событий импортированной истории: ${events.length}.`,
      evidence: { mcpEvents: mcpTotal, needed: thresholds.minMcpCalls, historyEvents: events.length },
      action: 'Убедитесь, что локальный MCP запущен из обновлённой сборки с MODESMITH_LEARNING=1; импорт истории OpenCode уже работает автоматически.',
    });
  } else {
    const pairs = [
      { newer: 'edit_file', older: 'write_file' },
      { newer: 'read_range', older: 'read_file' },
      { newer: 'search_regex', older: 'search_files' },
    ];
    for (const pair of pairs) {
      const olderCalls = mcpTools[pair.older] ?? 0;
      const newerCalls = mcpTools[pair.newer] ?? 0;
      if (olderCalls <= 0 || newerCalls > 0) continue;
      addSuggestion({
        kind: 'adoption',
        severity: 'low',
        key: `adoption:${pair.newer}`,
        title: `Новый инструмент ${pair.newer} пока не используется`,
        detail: `${pair.older}: ${olderCalls} вызовов MCP, ${pair.newer}: 0.`,
        evidence: { olderTool: pair.older, olderCalls, newerTool: pair.newer, newerCalls },
        action: `Проверьте, что скилл/локальный рантайм упоминает ${pair.newer}; изменения в скиллах вносите вручную.`,
      });
    }
  }

  suggestions.sort((a, b) => (
    (SUGGEST_SEVERITY_ORDER[a.severity] - SUGGEST_SEVERITY_ORDER[b.severity])
    || compareStrings(a.kind, b.kind)
    || compareStrings(a.title, b.title)
    || compareStrings(a.id, b.id)
  ));
  const bySeverity = {};
  const byKind = {};
  for (const suggestion of suggestions) {
    bump(bySeverity, suggestion.severity);
    bump(byKind, suggestion.kind);
  }
  const limited = suggestions.slice(0, limit);
  return {
    ok: true,
    dir,
    readOnly: true,
    autoApply: false,
    policy: 'Suggestions are advisory and read-only. Nothing is applied automatically: policy, approvals, strict mode, permissions and skill files are never changed by learn suggest.',
    generatedAt: now.toISOString(),
    thresholds,
    inputs: {
      sessions: sessionsByKey.size,
      events: events.length,
      mcpEvents: mcpTotal,
      prompts: promptsCount,
    },
    summary: {
      total: suggestions.length,
      returned: limited.length,
      bySeverity: Object.fromEntries(Object.entries(bySeverity).sort((a, b) => (SUGGEST_SEVERITY_ORDER[a[0]] ?? 9) - (SUGGEST_SEVERITY_ORDER[b[0]] ?? 9))),
      byKind: Object.fromEntries(Object.entries(byKind).sort((a, b) => compareStrings(a[0], b[0]))),
    },
    suggestions: limited,
  };
}

export function learningPolicyText(dir) {
  return [
    `# ModeSmith local learning store`,
    '',
    `Directory: ${dir}`,
    '',
    'Contents: local-only JSONL files written with mode 0600.',
    '- sessions.jsonl: session metadata and aggregate counters (no raw prompts/file contents).',
    '- tool-events.jsonl: normalized tool call metadata (name, status, error code, duration, sizes).',
    '- prompts.jsonl: only with explicit text collection; anonymized local task phrases.',
    '- state.json: import cursors and counters.',
    '',
    'learn suggest is read-only and advisory: it never changes policy, approvals, strict mode, permissions or skill files.',
    'Never commit this directory or copy it into the repository. Reset with: node scripts/learn.mjs reset --yes',
    '',
  ].join('\n');
}
