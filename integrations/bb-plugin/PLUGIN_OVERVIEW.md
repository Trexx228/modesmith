# ModeSmith

ModeSmith is a portable layer of agent modes, routing, policy and skills for
AI development environments. This BB plugin is the thin adapter that brings
ModeSmith into BB threads and configures the ModeSmith MCP server for OpenCode-backed BB threads; OpenCode is one equal adapter alongside BB, Claude Code, Cursor, Codex and universal/generic clients, and the BB UI uses neutral ModeSmith MCP labels.

## What you get

- A **ModeSmith** page in the sidebar with a compact fixed-size window and tabs
  («Проект» / «Подтверждения» / «Политика» / «Библиотека» / «Диагностика»):
  feature/strict controls, BB workspace selector, project readiness checklist
  (MCP, project profile, skills, `doctor`) with one-click actions, active and
  collapsible recent tasks, approval requests with approve/reject, effective
  policy and audit summary, modes/methods/skills browser,
  and diagnostics with on-demand JSON. The page header always shows the runtime
  version/commit and the single **Update runtime** action (pulls
  `~/.modesmith/runtime` from the pinned commit `RUNTIME_UPDATE_COMMIT`; the
  release tag is a label). A leftover `runtime.previous` backup is healed
  automatically (a healthy runtime discards it, a broken one is restored from
  it), and the status badge shows `Требует внимания` instead of `Degraded` with
  the strict badge only when strict rules are actually connected.
- A **ModeSmith ON/OFF** switch in the composer action row and a
  `bb modesmith status|pending|approve|reject|enable|disable|connect|disconnect` CLI.
- Automatic configuration of `mcp.servers.modesmith` in OpenCode: new OpenCode
  threads can call ModeSmith tools for capabilities, planning, routing,
  approvals, gateway writes/commands and evidence.
- A bundled `modesmith-router` skill that tells agents to use the ModeSmith MCP
  tools and read mode/context-selected skills.
- Strict mode: deny-rules for native OpenCode shell, edit, network, subagent,
  read, glob, grep and external_directory tools, while preserving unrelated
  permissions (`execute` Code Mode remains the MCP transport; nested tools obey
  the same deny rules).
- Resilient host integration: bootstrap and settings/RPC/CLI registration are
  guarded; an unavailable BB API degrades the plugin instead of failing load and
  writes diagnostics to `~/.modesmith/bb-plugin-health.json`; page and composer registrations
  are feature-detected and isolated so one missing app API does not break the other.

## How it works

The plugin is intentionally thin: it invokes the ModeSmith CLI from a ModeSmith
checkout or from the automatically cloned runtime in `~/.modesmith/runtime`
(fetched from GitHub on first use when no checkout is found). No account, API
key or external service is required for the adapter itself.

## Install

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

Or from a local checkout:

```powershell
bb plugin install path:<modesmith-repo> --plugin modesmith
```

The plugin can also be discovered on the BB community marketplace once release
tag `bb-plugin/vX.Y.Z` is pushed.

## Update

- Runtime: use **Update runtime** in the ModeSmith page header or rerun the installer.
- OpenCode GUI plugin: updates itself from the pinned release on client startup (`MODESMITH_PLUGIN_AUTO_UPDATE=0` disables), or use **Update plugin from GitHub** in the pill menu.
- User installation guide: see the main README section "Installing plugins (user guide)".

## For agents

The bundled skill tells an agent to check `get_capabilities` and `get_phase`,
plan with `plan_task`, route with `route_task`, use `get_skill` for skills
selected for the current task context, and close stages with evidence.
