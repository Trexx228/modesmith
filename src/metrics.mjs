import { listTasks, verifyRouteLog } from './tasks.mjs';
import { lockMetrics } from './file-lock.mjs';
import { buildInfo } from './ops.mjs';

function increment(map, key) {
  map[key] = (map[key] ?? 0) + 1;
}

function eventOutcome(event) {
  if (event?.timedOut === true) return 'timeout';
  if (typeof event?.exitCode === 'number') return event.exitCode === 0 ? 'success' : 'error';
  if (typeof event?.status === 'number') return event.status >= 200 && event.status < 300 ? 'success' : 'error';
  return 'success';
}

/**
 * Build a JSON snapshot of observable ModeSmith state for monitoring:
 * task counts, gateway audit events from task history, route-log audit health
 * and process-local lock metrics.
 */
export function buildMetricsSnapshot({ tasksDir, lockStats = lockMetrics(), now = new Date() } = {}) {
  const tasks = listTasks(tasksDir);
  const byStatus = {};
  const byMode = {};
  const byProject = {};
  const gateway = {};
  for (const task of tasks) {
    increment(byStatus, task.status ?? 'unknown');
    increment(byMode, task.mode ?? 'unknown');
    increment(byProject, task.project ?? 'unknown');
    for (const event of Array.isArray(task.history) ? task.history : []) {
      if (typeof event?.event !== 'string' || !event.event.startsWith('gateway_')) continue;
      increment(gateway, `${event.event}\0${eventOutcome(event)}`);
    }
  }
  let audit = { ok: false, code: 'AUDIT_UNAVAILABLE' };
  try {
    const report = verifyRouteLog(tasksDir);
    audit = { ok: report?.ok === true, ...(report?.code ? { code: report.code } : {}) };
  } catch (error) {
    audit = { ok: false, code: error?.code ?? 'AUDIT_ERROR' };
  }
  const gatewayEvents = Object.entries(gateway)
    .map(([key, count]) => {
      const [event, outcome] = key.split('\0');
      return { event, outcome, count };
    })
    .sort((a, b) => a.event.localeCompare(b.event) || a.outcome.localeCompare(b.outcome));
  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    build: buildInfo(),
    tasks: {
      total: tasks.length,
      byStatus,
      byMode,
      byProject,
    },
    gatewayEvents,
    audit,
    locks: {
      acquisitions: Number(lockStats?.acquisitions ?? 0),
      waits: Number(lockStats?.waits ?? 0),
      retries: Number(lockStats?.retries ?? 0),
      staleReclaims: Number(lockStats?.staleReclaims ?? 0),
      timeouts: Number(lockStats?.timeouts ?? 0),
      totalWaitMs: Number(lockStats?.totalWaitMs ?? 0),
      maxWaitMs: Number(lockStats?.maxWaitMs ?? 0),
      byLabel: lockStats?.byLabel && typeof lockStats.byLabel === 'object' ? lockStats.byLabel : {},
    },
  };
}

function escapeLabel(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function line(name, labels, value) {
  const entries = Object.entries(labels ?? {}).filter(([, item]) => item !== undefined && item !== null);
  const suffix = entries.length > 0
    ? `{${entries.map(([key, item]) => `${key}="${escapeLabel(item)}"`).join(',')}}`
    : '';
  return `${name}${suffix} ${Number.isFinite(Number(value)) ? Number(value) : 0}`;
}

/**
 * Dependency-free Prometheus text exposition format (0.0.4) for the snapshot.
 * ModeSmith has no HTTP server by design (ADR 0001); use the CLI with
 * node_exporter's textfile collector or a cron job.
 */
export function renderPrometheus(snapshot) {
  const lines = [];
  const family = (name, type, help) => {
    lines.push(`# HELP ${name} ${help}`);
    lines.push(`# TYPE ${name} ${type}`);
  };
  family('modesmith_build_info', 'gauge', 'ModeSmith build metadata.');
  lines.push(line('modesmith_build_info', { version: snapshot.build?.version ?? 'unknown', build: snapshot.build?.build ?? 'unknown' }, 1));
  family('modesmith_tasks_total', 'gauge', 'Tasks by status.');
  lines.push(line('modesmith_tasks_total', { status: 'all' }, snapshot.tasks.total));
  for (const [status, count] of Object.entries(snapshot.tasks.byStatus)) {
    lines.push(line('modesmith_tasks_total', { status }, count));
  }
  family('modesmith_tasks_by_mode_total', 'gauge', 'Tasks by mode.');
  for (const [mode, count] of Object.entries(snapshot.tasks.byMode)) {
    lines.push(line('modesmith_tasks_by_mode_total', { mode }, count));
  }
  family('modesmith_tasks_by_project_total', 'gauge', 'Tasks by project.');
  for (const [project, count] of Object.entries(snapshot.tasks.byProject)) {
    lines.push(line('modesmith_tasks_by_project_total', { project }, count));
  }
  family('modesmith_gateway_events_total', 'counter', 'Gateway audit events recorded in task history by event and outcome.');
  if (snapshot.gatewayEvents.length === 0) {
    lines.push(line('modesmith_gateway_events_total', { event: 'none', outcome: 'none' }, 0));
  } else {
    for (const item of snapshot.gatewayEvents) {
      lines.push(line('modesmith_gateway_events_total', { event: item.event, outcome: item.outcome }, item.count));
    }
  }
  family('modesmith_audit_ok', 'gauge', 'Route-log hash-chain integrity (1 ok, 0 failed).');
  lines.push(line('modesmith_audit_ok', {}, snapshot.audit.ok ? 1 : 0));
  family('modesmith_lock_acquisitions_total', 'counter', 'Successful lock acquisitions (label="all" is the process total).');
  lines.push(line('modesmith_lock_acquisitions_total', { label: 'all' }, snapshot.locks.acquisitions));
  family('modesmith_lock_waits_total', 'counter', 'Lock contention observations.');
  lines.push(line('modesmith_lock_waits_total', { label: 'all' }, snapshot.locks.waits));
  family('modesmith_lock_retries_total', 'counter', 'Lock retry attempts after contention.');
  lines.push(line('modesmith_lock_retries_total', { label: 'all' }, snapshot.locks.retries));
  family('modesmith_lock_timeouts_total', 'counter', 'Lock acquisition timeouts.');
  lines.push(line('modesmith_lock_timeouts_total', { label: 'all' }, snapshot.locks.timeouts));
  family('modesmith_lock_stale_reclaims_total', 'counter', 'Stale locks reclaimed after owner check.');
  lines.push(line('modesmith_lock_stale_reclaims_total', { label: 'all' }, snapshot.locks.staleReclaims));
  family('modesmith_lock_wait_duration_ms_sum', 'counter', 'Total lock wait duration in milliseconds.');
  lines.push(line('modesmith_lock_wait_duration_ms_sum', { label: 'all' }, snapshot.locks.totalWaitMs));
  family('modesmith_lock_wait_duration_ms_max', 'gauge', 'Maximum lock wait duration in milliseconds.');
  lines.push(line('modesmith_lock_wait_duration_ms_max', { label: 'all' }, snapshot.locks.maxWaitMs));
  for (const [label, metrics] of Object.entries(snapshot.locks.byLabel)) {
    if (!metrics || typeof metrics !== 'object') continue;
    lines.push(line('modesmith_lock_acquisitions_total', { label }, metrics.acquisitions ?? 0));
    lines.push(line('modesmith_lock_waits_total', { label }, metrics.waits ?? 0));
    lines.push(line('modesmith_lock_retries_total', { label }, metrics.retries ?? 0));
    lines.push(line('modesmith_lock_timeouts_total', { label }, metrics.timeouts ?? 0));
    lines.push(line('modesmith_lock_stale_reclaims_total', { label }, metrics.staleReclaims ?? 0));
    lines.push(line('modesmith_lock_wait_duration_ms_sum', { label }, metrics.totalWaitMs ?? 0));
    lines.push(line('modesmith_lock_wait_duration_ms_max', { label }, metrics.maxWaitMs ?? 0));
  }
  return `${lines.join('\n')}\n`;
}
