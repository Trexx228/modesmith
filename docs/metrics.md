# Metrics and monitoring

ModeSmith keeps the root dependency-free and stdio-only (no HTTP server, ADR
0001). It therefore exports monitoring data in the Prometheus text exposition
format through the CLI instead of embedding an HTTP `/metrics` endpoint or a
third-party client library.

## Export

```powershell
node src/cli.mjs metrics --tasks-dir .agent/modes/tasks
node src/cli.mjs metrics --tasks-dir .agent/modes/tasks --format json
```

Schedule the Prometheus format into a node_exporter textfile collector:

```powershell
# cron example (Linux): every minute
* * * * * cd /opt/modesmith && AGENT_MODES_TASKS_DIR=/data/project/.agent/modes/tasks \
  node src/cli.mjs metrics > /var/lib/node_exporter/textfile_collector/modesmith.prom.tmp \
  && mv /var/lib/node_exporter/textfile_collector/modesmith.prom.tmp \
        /var/lib/node_exporter/textfile_collector/modesmith.prom
```

`deploy/monitoring/` contains a minimal `docker-compose.yml` (node_exporter
textfile collector, Prometheus, Grafana), `prometheus.yml` and `alerts.yml`.
Copy `deploy/monitoring` to the monitoring host and write `modesmith.prom` into
`./textfile/`. The compose stack is optional and not part of CI; the exporter
itself is covered by tests.

## Metrics

| Metric | Type | Meaning |
|---|---|---|
| `modesmith_build_info{version,build}` | gauge | Build metadata (always 1) |
| `modesmith_tasks_total{status}` / `{status="all"}` | gauge | Tasks by status (and total) |
| `modesmith_tasks_by_mode_total{mode}` | gauge | Tasks by mode |
| `modesmith_tasks_by_project_total{project}` | gauge | Tasks by project |
| `modesmith_gateway_events_total{event,outcome}` | counter | `gateway_*` events from task history grouped by outcome (`success`/`error`/`timeout`) |
| `modesmith_audit_ok` | gauge | 1 when `route-log` hash-chain verifies, else 0 |
| `modesmith_lock_acquisitions_total{label}` | counter | Successful lock acquisitions |
| `modesmith_lock_waits_total{label}` | counter | Lock contention observations |
| `modesmith_lock_retries_total{label}` | counter | Lock retries after backoff |
| `modesmith_lock_timeouts_total{label}` | counter | Lock timeouts (`TASK_LOCKED`/`AUDIT_LOCK_TIMEOUT`) |
| `modesmith_lock_stale_reclaims_total{label}` | counter | Stale locks reclaimed after owner check |
| `modesmith_lock_wait_duration_ms_sum{label}` | counter | Total lock wait time |
| `modesmith_lock_wait_duration_ms_max{label}` | gauge | Maximum lock wait time |

`label="all"` is the process total; per-label series (`task lock <id>`,
`route-log.lock`, `audit`, etc.) are emitted for labels observed in the
process. The CLI runs in a fresh process per export, so lock metrics from a
long-lived MCP server are not carried across processes: the lock counters in a
one-shot CLI snapshot reflect that invocation. Gateway event and task counts
are read from persisted state and are complete across processes.

## Alerting thresholds

`deploy/monitoring/alerts.yml` implements the baseline thresholds:

- lock contention rate > 5% (warning),
- any lock timeout (critical),
- maximum wait > 1 s (warning),
- audit chain failure (critical),
- gateway error/timeout events in the last 15 minutes (warning).

Grafana dashboard panels recommended: task counts by status/mode, gateway event
rate by event/outcome, audit status, lock contention/timeout rate and maximum
wait time.
