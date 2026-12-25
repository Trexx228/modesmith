import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ui } from './i18n.mjs';
import { detectContainerRuntime } from './exec.mjs';

export const CAPABILITY_MODES = ['native', 'adapter', 'fallback', 'unavailable'];

function normalizePath(value) {
  const resolved = path.resolve(value);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function samePath(a, b) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function bbChildEnv(env) {
  const child = {};
  for (const key of [
    'PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT',
    'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL',
  ]) {
    if (typeof env?.[key] === 'string') child[key] = env[key];
  }
  for (const [key, value] of Object.entries(env ?? {})) {
    if (key.startsWith('BB_') && typeof value === 'string') child[key] = value;
  }
  child.BB_CLI_ERROR_LOG = env?.BB_CLI_ERROR_LOG ?? '0';
  return child;
}

function resolvePathExecutable(name, env) {
  const pathValue = String(env?.PATH ?? '');
  const delimiter = process.platform === 'win32' ? ';' : ':';
  const extensions = process.platform === 'win32'
    ? String(env?.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = rawDir.trim();
    if (!dir || dir === '.' || !path.isAbsolute(dir)) continue;
    const base = path.join(dir, name);
    const candidates = process.platform === 'win32'
      ? [base, ...extensions.map((ext) => `${base}${ext.toLowerCase()}`)]
      : [base];
    for (const candidate of candidates) {
      try {
        const lstat = fs.lstatSync(candidate);
        if (lstat.isFile() && !lstat.isSymbolicLink()) return candidate;
      } catch {
        // continue
      }
    }
  }
  return null;
}

function runBb(env, args) {
  const candidates = [];
  const addExecutable = (file) => {
    const absolute = path.resolve(file);
    if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(absolute)) {
      candidates.push({ command: env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', absolute, ...args] });
    } else {
      candidates.push({ command: absolute, args });
    }
  };
  if (typeof env.BB_CLI === 'string' && env.BB_CLI.trim()) {
    const script = env.BB_CLI.trim();
    if (fs.existsSync(script)) {
      if (/\.(?:js|mjs|cjs)$/i.test(script)) candidates.push({ command: process.execPath, args: [script, ...args] });
      else addExecutable(script);
    }
    const shim = `${script}.cmd`;
    if (process.platform === 'win32' && fs.existsSync(shim)) {
      candidates.push({ command: env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', shim, ...args] });
    }
  }
  const resolved = resolvePathExecutable('bb', env);
  if (resolved) addExecutable(resolved);
  for (const candidate of candidates) {
    const result = spawnSync(candidate.command, candidate.args, {
      encoding: 'utf8',
      timeout: 6000,
      windowsHide: true,
      env: bbChildEnv(env),
    });
    if (result.error) continue;
    if (result.status !== 0) {
      return { ok: false, error: (result.stderr || result.stdout || `bb exited ${result.status}`).trim().slice(0, 300) };
    }
    try {
      return { ok: true, data: JSON.parse(result.stdout) };
    } catch {
      return { ok: false, error: 'bb вернул невалидный JSON' };
    }
  }
  return { ok: false, error: 'bb CLI недоступен' };
}

/**
 * Спрашивает у BB фактическое состояние текущего thread: права, окружение и
 * ожидающие interactions. Ничего не меняет; при недоступности BB возвращает
 * available: false, чтобы вызывающий код мог использовать fallback.
 */
export function defaultBbProbe(env = process.env) {
  if (!env || (!env.BB_THREAD_ID && !env.BB_SERVER_URL)) {
    return { available: false, configured: false, reason: 'not-in-bb' };
  }
  const threadRes = runBb(env, ['thread', 'show', '--self', '--json']);
  if (!threadRes.ok) {
    return { available: false, configured: true, reason: threadRes.error };
  }
  const data = threadRes.data ?? {};
  const thread = data.thread ?? {};
  const providerId = thread.providerId ?? null;
  const interactionsRes = runBb(env, ['thread', 'interactions', 'list', '--self', '--json']);
  const interactions = interactionsRes.ok && Array.isArray(interactionsRes.data) ? interactionsRes.data : [];
  // Текущий Session Mode (build/plan) из BB thread options — это и есть внешняя фаза.
  let sessionMode = null;
  const optionsRes = runBb(env, ['thread', 'options', '--self', '--json']);
  if (optionsRes.ok && Array.isArray(optionsRes.data?.options)) {
    const modeOption = optionsRes.data.options.find((option) => option?.id === 'mode' || option?.category === 'mode');
    if (modeOption && ['plan', 'build'].includes(modeOption.value)) sessionMode = modeOption.value;
  }
  let provider = null;
  if (providerId) {
    const providerRes = runBb(env, ['provider', 'list', '--json']);
    if (providerRes.ok && Array.isArray(providerRes.data)) {
      const entry = providerRes.data.find((item) => item.id === providerId);
      if (entry) {
        provider = {
          id: entry.id,
          displayName: entry.displayName ?? entry.id,
          permissionModes: entry.capabilities?.permissionModes ?? [],
          capabilities: entry.capabilities ?? {},
        };
      }
    }
  }
  return {
    available: true,
    configured: true,
    threadId: thread.id ?? env.BB_THREAD_ID ?? null,
    projectId: thread.projectId ?? null,
    providerId,
    permissionMode: data.executionOptions?.permissionMode ?? null,
    sessionMode,
    environmentPath: data.environment?.path ?? null,
    isWorktree: Boolean(data.environment?.isWorktree),
    branchName: data.environment?.branchName ?? null,
    interactions,
    provider,
  };
}

const RESOLVED_INTERACTION_STATUSES = new Set([
  'resolved', 'answered', 'approved', 'denied', 'completed', 'cancelled', 'canceled', 'expired', 'dismissed',
]);

function pendingInteractions(interactions) {
  return (Array.isArray(interactions) ? interactions : []).filter((item) => {
    const status = String(item?.status ?? item?.state ?? 'pending').toLowerCase();
    return !RESOLVED_INTERACTION_STATUSES.has(status);
  });
}

function isPlanInteraction(item) {
  const kind = `${item?.kind ?? ''} ${item?.type ?? ''} ${item?.action ?? ''}`.toLowerCase();
  return kind.includes('plan');
}

function environmentInfo(env) {
  const bbConfigured = Boolean(env?.BB_THREAD_ID || env?.BB_SERVER_URL);
  const opencodeDetected = env?.OPENCODE === '1' || Boolean(env?.OPENCODE_SESSION_ID);
  return { bbConfigured, opencodeDetected };
}

/**
 * Определяет, какие возможности уже предоставляет среда (BB, OpenCode, CLI),
 * и где ModeSmith должен адаптироваться к ним, а не дублировать.
 */
export function detectCapabilities({
  rootDir = process.cwd(),
  env = process.env,
  probe = defaultBbProbe,
  vault = null,
  lang = 'ru',
  containerProbe = detectContainerRuntime,
} = {}) {
  const root = normalizePath(rootDir);
  let bb;
  try {
    bb = probe(env) ?? { available: false, configured: false, reason: 'empty-probe' };
  } catch (error) {
    bb = { available: false, configured: true, reason: error?.message ?? String(error) };
  }
  const { bbConfigured, opencodeDetected } = environmentInfo(env);
  const bbScope = Boolean(bb.available && bb.environmentPath && isInside(root, normalizePath(bb.environmentPath)));
  let cwdScope = false;
  try {
    const cwd = normalizePath(process.cwd());
    cwdScope = samePath(root, cwd) || isInside(root, cwd) || isInside(cwd, root);
  } catch {
    cwdScope = false;
  }
  const externalOwner = bbScope ? 'bb' : (opencodeDetected && cwdScope ? 'opencode' : null);

  const pending = pendingInteractions(bb.interactions);
  const planPending = bbScope && pending.some(isPlanInteraction);
  const envPhase = /^(plan|build)$/.test(env?.AGENT_MODES_PHASE ?? '') ? env.AGENT_MODES_PHASE : null;
  const bbPhase = externalOwner === 'bb' && bbScope && ['plan', 'build'].includes(bb.sessionMode) ? bb.sessionMode : null;

  let phase;
  if (externalOwner) {
    const observed = planPending ? 'plan' : envPhase ?? bbPhase;
    phase = {
      available: true,
      external: true,
      owner: externalOwner,
      mode: planPending ? 'native' : 'adapter',
      phase: observed,
      source: planPending ? 'bb:plan-interaction' : envPhase ? 'env:AGENT_MODES_PHASE' : bbPhase ? 'bb:session-mode' : 'external',
      detail: observed
        ? ui(lang,
          `Фаза "${observed}" взята из внешней среды (${externalOwner}${bbPhase && !envPhase && !planPending ? ': session mode' : ''}); локальный phase.json не используется.`,
          `Phase "${observed}" comes from the external environment (${externalOwner}${bbPhase && !envPhase && !planPending ? ': session mode' : ''}); local phase.json is not used.`)
        : ui(lang,
          `Plan/Build принадлежит среде (${externalOwner}); текущая фаза не наблюдаема. До явного сигнала build (AGENT_MODES_PHASE=build или фаза от среды) изменяющие инструменты заблокированы (fail-closed). Локальный phase.json игнорируется.`,
          `Plan/Build belongs to the environment (${externalOwner}); the current phase is not observable. Until an explicit build signal (AGENT_MODES_PHASE=build or a phase from the environment), mutating tools are blocked (fail-closed). Local phase.json is ignored.`),
    };
  } else {
    phase = {
      available: true,
      external: false,
      owner: 'modesmith',
      mode: 'fallback',
      phase: null,
      source: 'modesmith:phase',
      detail: ui(lang,
        'Внешняя среда не управляет фазой: используется встроенный fallback .agent/modes/phase.json (по умолчанию plan).',
        'No external environment owns the phase: using the built-in fallback .agent/modes/phase.json (plan by default).'),
    };
  }

  const permissionModes = bb.provider?.permissionModes ?? [];
  const bbPermission = bbScope
    ? {
        available: true,
        owner: 'bb',
        mode: 'native',
        permissionMode: bb.permissionMode ?? null,
        supportedModes: permissionModes,
        detail: ui(lang,
          `BB permissionMode=${bb.permissionMode ?? 'неизвестно'}${permissionModes.length ? `; доступно: ${permissionModes.join(', ')}` : ''}.`,
          `BB permissionMode=${bb.permissionMode ?? 'unknown'}${permissionModes.length ? `; available: ${permissionModes.join(', ')}` : ''}.`),
      }
    : {
        available: true,
        owner: 'modesmith',
        mode: 'adapter',
        permissionMode: null,
        supportedModes: [],
        detail: ui(lang,
          'Используются политика ModeSmith (policy.json), routeId и approvals.',
          'ModeSmith policy (policy.json), routeId and approvals are used.'),
      };

  const approvals = bb.available
    ? {
        available: true,
        owner: 'bb',
        mode: 'native',
        pending: pending.length,
        pendingPlan: planPending,
        detail: ui(lang,
          `BB thread interactions: ${pending.length} ожидающих; подтверждения выполняются средствами BB.`,
          `BB thread interactions: ${pending.length} pending; approvals are handled by BB.`),
      }
    : {
        available: true,
        owner: 'modesmith',
        mode: 'fallback',
        pending: 0,
        pendingPlan: false,
        detail: ui(lang,
          'Встроенные approve/grant в журнале задачи (fallback, если среда не даёт approvals).',
          'Built-in approve/grant in the task journal (fallback when the environment provides no approvals).'),
      };

  const vaultAvailable = Boolean(vault?.exists ?? vault?.configured ?? vault?.initialized);
  let containerRuntime;
  try {
    containerRuntime = containerProbe({ env }) ?? { available: false, runtime: null, reason: 'empty-probe' };
  } catch (error) {
    containerRuntime = { available: false, runtime: null, reason: error?.message ?? String(error) };
  }
  const capabilities = {
    phase,
    permissions: bbPermission,
    approvals,
    container: {
      available: Boolean(containerRuntime.available),
      owner: 'modesmith',
      mode: containerRuntime.available ? 'adapter' : 'unavailable',
      runtime: containerRuntime.runtime ?? null,
      version: containerRuntime.version ?? null,
      reason: containerRuntime.reason ?? null,
      detail: containerRuntime.available
        ? ui(lang,
          `Контейнерная изоляция доступна через ${containerRuntime.runtime}; exec.isolation=docker|auto включает её для exec_command.`,
          `Container isolation is available via ${containerRuntime.runtime}; exec.isolation=docker|auto enables it for exec_command.`)
        : ui(lang,
          'Docker/Podman не найден: exec_command выполняется на хосте, container isolation недоступна.',
          'Docker/Podman was not found: exec_command runs on the host, container isolation is unavailable.'),
    },
    secrets: {
      available: vaultAvailable,
      owner: 'modesmith',
      mode: vaultAvailable ? 'adapter' : 'unavailable',
      experimental: vault?.experimental !== false,
      warning: vault?.experimental !== false && vault?.warning
        ? vault.warning
        : (vault?.experimental !== false && vault?.mode === 'vault'
          ? ui(lang, 'Экспериментальный vault — fallback без внешнего аудита; предпочтительны OS keychain или секреты ADE/окружения.', 'Experimental vault — unaudited fallback; prefer OS keychain or ADE/environment secrets.')
          : null),
      ...(vault?.backend ? { backend: vault.backend } : {}),
      detail: vaultAvailable
        ? (vault?.mode === 'keychain'
          ? ui(lang,
            `OS keychain (${vault.backend}) хранит секреты ModeSmith.`,
            `OS keychain (${vault.backend}) stores ModeSmith secrets.`)
          : ui(lang,
            'Экспериментальный локальный AES-256-GCM vault настроен (fallback; без OS keychain).',
            'Experimental local AES-256-GCM vault is configured (fallback; no OS keychain).'))
        : ui(lang,
          'Локальное хранилище секретов не инициализировано; секреты не передаются через ModeSmith.',
          'Local secrets store is not initialized; secrets are not passed through ModeSmith.'),
    },
    skills: {
      available: true,
      owner: 'modesmith',
      mode: 'native',
      detail: ui(lang,
        'Встроенный каталог скиллов и выдача нужных по маршруту.',
        'Bundled skill catalog and route-based skill delivery.'),
    },
    methods: {
      available: true,
      owner: 'modesmith',
      mode: 'native',
      detail: ui(lang,
        'Локальная библиотека методов с привязкой к режимам и ревизионным учётом.',
        'Local method library with mode bindings and revision tracking.'),
    },
    mcp: {
      available: true,
      owner: 'modesmith',
      mode: 'native',
      detail: ui(lang,
        'MCP stdio шлюз с routeId и policy.',
        'MCP stdio gateway with routeId and policy.'),
    },
  };

  const environment = {
    id: externalOwner ?? (bbConfigured || bb.available ? 'bb' : opencodeDetected ? 'opencode' : 'generic'),
    bb: {
      configured: bbConfigured,
      available: Boolean(bb.available),
      inScope: bbScope,
      threadId: bb.threadId ?? null,
      projectId: bb.projectId ?? null,
      providerId: bb.providerId ?? null,
      permissionMode: bb.permissionMode ?? null,
      environmentPath: bb.environmentPath ?? null,
      isWorktree: bb.isWorktree ?? null,
      branchName: bb.branchName ?? null,
      pendingInteractions: pending.length,
      reason: bb.reason ?? null,
    },
    opencode: {
      detected: opencodeDetected,
      inScope: Boolean(opencodeDetected && cwdScope),
      client: env?.OPENCODE_CLIENT ?? null,
    },
  };

  return { ok: true, root, external: Boolean(externalOwner), environment, capabilities };
}

export function capabilitySummary(report) {
  const rows = Object.entries(report?.capabilities ?? {}).map(([id, item]) => ({
    id,
    owner: item.owner,
    mode: item.mode,
    available: Boolean(item.available),
  }));
  return { environment: report?.environment?.id ?? 'generic', external: Boolean(report?.external), rows };
}
