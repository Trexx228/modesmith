# ModeSmith reference

This is the long-form English reference for [ModeSmith](../README.md). It covers installation details, CLI and MCP reference, modes, quality packs, project profiles, state/evidence, standalone runtime, bundled skills, methods, eval, environment variables, repository layout, checks, roadmap, and current limitations.

Language versions: [English](../README.md) | [Русский](../README.ru.md) | [हिन्दी](../README.hi.md) | [中文](../README.zh.md)

## What already works in 1.4.4

| Capability | State |
|---|---|
| Routing `action + object → mode` | Implemented: 57 modes, 19 quality packs, 12 project profiles; vocabulary 15 actions × 62 objects |
| Clarifications | One question with options, limit of one round per attempt |
| Project guards | Implemented: `DEMO-N`, `content_validation`, `scope_check`, `release_gate_checks` |
| Evidence | Implemented: strings and structured types `command`, `file`, `url`, `text`; `verify_evidence` preflight and opt-in `evidencePolicy` (freshness after writes, secret-pattern scanning) |
| Approvals | Implemented: `approve` journal, one-time `grant` for transitions |
| Plan / Build and environment | Implemented: capability detection — checking BB/OpenCode features (Plan/Build, approvals, permissions), matrix `native`/`adapter`/`fallback`/`unavailable`; own `phase.json` only as fallback |
| Policy engine | Implemented: built-in policy + `.agent/modes/policy.json` (paths, commands, secrets, exec) |
| Read tools | Implemented: `list_dir`, `read_file`, `read_range`, `search_files`, `search_regex`, `project_map`, `search_snippets` with policy and containment awareness; large regex searches run in a timeout-bounded worker |
| Action gateway | Implemented: `write_file`, `edit_file`, `preview_changes` (dry-run) + `apply_changes` (atomic change set), `exec_command`, `deploy_command`/`publish_command` for named profile commands, and `network_request` HTTP gateway with `routeId`, permissions, policy, approvals and audit |
| Commands | Implemented: `exec_command`, `deploy_command` and `publish_command` run named profile commands under `routeId`, permissions, mandatory deploy/publish approvals, policy and audit; container isolation defaults to `exec.isolation: auto` (Docker/Podman when available, host fallback with a warning), explicit `docker` is fail-closed (`CONTAINER_REQUIRED`), invalid modes fail with `BAD_POLICY`; `migrate-isolation` updates existing project policies |
| Secrets | OS keychain (`secret-tool` Linux / `security` macOS) when available; otherwise experimental fallback: local AES-256-GCM vault with first-use warning, `secrets` CLI, injection into a process by name, output redaction, capabilities warning |
| MCP | Implemented: stdio only (HTTP transport removed, ADR 0001) |
| Skill catalog | Implemented: 117 bundled skills (56 own and 61 external) with manifests and licenses; the route returns `decision.skills` (`skillRefs`/`optionalSkillRefs`); there is no on-demand GitHub loading |
| Methods library | Implemented: 18 domains, 114 methods, 110 authoritative sources, revision tracking; the route returns the stage's `methods` |
| Eval | Implemented: 500 router scenarios (504 checks) and classifier eval based on predictions |
| Plugins and updates | Implemented: BB adapter; OpenCode Psychoscript plugin (Desktop GUI pill, server part in the server/web plugin list, TUI `/modesmith`), approvals, "Update plugin from GitHub" and auto-update on Desktop startup; Claude Code native plugin marketplace (`.claude-plugin/`); installer, runtime bootstrap and runtime update |
| ADE integration, installer, layered config | Partially: BB/OpenCode plugins, the universal cross-platform plugin `integrations/universal-plugin` and `connect claude\|cursor\|codex\|generic` connect MCP and the `modesmith-router` skill to any MCP-capable ADE; layered policy and local project profiles |

## Quick start

Node.js 22+ is required (tested on 26; CI matrix: 22/24/26), there are no external dependencies.
Status 1.4.4: CI checks Ubuntu and Windows × Node 22/24/26, including the `plugin` job with the OpenCode plugin smoke; the release tag `bb-plugin/v1.4.4` is placed on `HEAD` after green CI, verify with `npm run release:guard`; release notes are in [docs/release-notes-1.4.4.md](release-notes-1.4.4.md).

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

Documentation:

- [ROUTER.md](../ROUTER.md) — protocol for the agent;
- [catalog/routing/classifier-guide.md](../catalog/routing/classifier-guide.md) — how to fill the slots;
- [docs/integration.md](integration.md) — connecting to working projects;
- [docs/mcp-gateway-skills.md](mcp-gateway-skills.md) — MCP, gateway and skill catalog;
- [docs/architecture.md](architecture.md) — architecture and decisions;
- [docs/adding-a-mode.md](adding-a-mode.md) — adding a mode.

## Installing plugins (user guide)

### Claude Code (native plugin marketplace)

Node.js 22+ is required. Add the marketplace from GitHub and install the `modesmith` plugin:

```powershell
claude plugin marketplace add Trexx228/modesmith
claude plugin install modesmith@modesmith
```

The plugin manifests are `.claude-plugin/marketplace.json` and `.claude-plugin/plugin.json`. Claude Code starts the stdio MCP server with `node ${CLAUDE_PLUGIN_ROOT}/src/cli.mjs mcp --root ${CLAUDE_PROJECT_DIR}` and `AGENT_MODES_HOME=${CLAUDE_PLUGIN_ROOT}`, and loads the bundled `modesmith-router` skill from `integrations/modesmith-router/SKILL.md`. For a project-local `.mcp.json` without the marketplace, use `node src/cli.mjs connect claude --root <project> --library <library>` (see [docs/support-matrix.md](support-matrix.md)).

### OpenCode (ModeSmith Psychoscript plugin: GUI, server and TUI)

Requirements: OpenCode 2.6.5 (Psychoscript GUI contract 1.22), Node.js 22+, `git` in `PATH` and GitHub access on first install (or an existing runtime). The composer pill runs in Desktop apps; the server web version does not run external GUI plugins from a remote server, so it lists ModeSmith as a server plugin in Settings → Plugins and `/api/plugin`, while the TUI provides `/modesmith` with the plugin status.

1. **From a repository checkout:**

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

Without a checkout, download the standalone installer — it fetches plugin files and runtime from GitHub:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs
node install-modesmith.mjs
opencode reload
```

2. **What the installer does:** copies `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs` and `package.json` to `~/.config/opencode/plugins/modesmith` (a legacy install exporting `./gui-experimental.cjs` is migrated and its old `gui-experimental*.cjs` files are removed); writes `~/.modesmith/opencode-plugin.json` (`root`, `target`, `skillsDir`); installs `modesmith-router` to `~/.config/opencode/skills/modesmith-router/SKILL.md`; keeps the native `modesmith/` catalog minimal by default (route skills are loaded on demand via MCP `get_skill`) while `--all-skills` enables full sync; configures `opencode.json` via `connect opencode --strict` (adds `mcp.servers.modesmith` with `AGENT_MODES_PHASE=build`, `OPENCODE=1` and strict deny rules for native `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`, auto-initializes the approval secret; `--no-connect` skips this step, manual opt-out is `connect opencode --no-strict`); if no runtime exists, clones `~/.modesmith/runtime` from the pinned commit (tag `bb-plugin/v1.4.4` is the release label; needs `node` and `git`; overrides: `MODESMITH_NODE`, `MODESMITH_GIT`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`, `MODESMITH_REPO_COMMIT` (alias `MODESMITH_REPO_REF`), `MODESMITH_RAW_BASE`, `MODESMITH_UPDATE_REF` (plugin update source overrides require `MODESMITH_TRUST_UPDATE_OVERRIDE=1`; by default the pinned release tag and SHA-256 from `checksums.json` are used), `MODESMITH_PLUGIN_AUTO_UPDATE` (`0`/`false`/`off`/`no` disables startup auto-update), `OPENCODE_CONFIG`, `OPENCODE_SKILLS_DIR`).

3. **First run and verification:** fully close and reopen OpenCode Desktop (or click Reload for `modesmith` in Extensions → Plugins) and run `opencode reload`. On first run or after plugin files change, OpenCode resets trust by SHA and shows **Enable plugin "ModeSmith"?** — click **Enable** (or enable ModeSmith in Settings → Extensions → Plugins), otherwise the pill stays hidden. Once enabled, Desktop shows the `ModeSmith ON`/`OFF` pill above the composer with a menu for the MCP toggle, pending approvals, **“Update plugin from GitHub”** and status; palette commands and `/modesmith on|off|update|status|pending` are available. On Desktop startup the plugin also checks GitHub for a newer pinned release in the background and updates its files when needed (a toast asks to restart OpenCode/Reload; offline errors are ignored; disable with `MODESMITH_PLUGIN_AUTO_UPDATE=0`). The strict config also denies `glob`, `grep` and `external_directory` (verified on OpenCode 2.6.7) so native search/code reading cannot bypass MCP policy on `.env`; `execute` (Code Mode) remains the MCP transport and nested tools still obey the deny rules. The server/web version has no pill button (OpenCode web does not load external GUI plugins), but lists the plugin in Settings → Plugins, `opencode plugin list` and `/api/plugin` with `features: { server: true, tui: true, gui: true }`; in the TUI, `/modesmith` shows the status. On `ModeSmith !`, check `~/.modesmith/opencode-plugin-health.json`, `~/.local/share/opencode/log/opencode.log` and `node src/cli.mjs doctor --client opencode`.

4. **Updating from GitHub:** on Desktop startup the plugin runs a background `autoUpdate` check (fast path downloads only `checksums.json` and skips when installed files already match; an installed version equal to or newer than the pinned release is not overwritten, so a `main` install is not downgraded; `MODESMITH_PLUGIN_AUTO_UPDATE=0` opts out). Manually, choose **“Update plugin from GitHub”** in the pill menu (or rerun `install.mjs` — the installer is idempotent). The helper downloads `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json`, `checksums.json` and `SKILL.md` from the pinned release tag (`PLUGIN_UPDATE_REF`, currently `bb-plugin/v1.4.4`) on `raw.githubusercontent.com/Trexx228/modesmith`, validates SHA-256 checksums, the manifest and exports, CommonJS syntax of `init.js`/`helper.js` and ESM syntax of `server.mjs`/`tui.mjs`, atomically replaces installed files via temp files with rollback on failure, removes stale `gui-experimental*.cjs` and syncs skills. Restart OpenCode or run Reload afterwards and confirm **Enable** if OpenCode asks for plugin trust again (file hashes changed). Without network the installer keeps an existing valid install and never installs an incompatible legacy bundle. Flags: `--dry-run`, `--root <root>`, `--target <dir>`, `--skills-dir <dir>`, `--all-skills`, `--no-bootstrap`; uninstall by removing the plugin directory and `modesmith-router`, then `opencode reload` (and run `node src/cli.mjs disconnect opencode` if needed).

### BB (ModeSmith adapter)

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

Or from a local checkout: `bb plugin install path:<modesmith-root> --plugin modesmith`. Open the **ModeSmith** page in the BB sidebar: the always-visible header shows the runtime version/commit and the single **Update runtime** button (updates `~/.modesmith/runtime` from the pinned `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT`, verifies the commit and rolls back on mismatch; a leftover `runtime.previous` backup from an interrupted update is healed automatically — a healthy current runtime discards it, a broken one is restored from it); Project shows MCP/profile/skills readiness, Approvals lists pending requests (auto-refreshed), Diagnostics shows runtime path, warnings and on-demand JSON. If runtime is missing, the BB plugin clones the pinned commit (release label `bb-plugin/v1.4.4`).

### Any ADE (universal cross-platform plugin)

`integrations/universal-plugin/` (Windows, macOS, Linux; Node.js 22+) connects ModeSmith to any MCP-capable ADE:

```powershell
node integrations/universal-plugin/install.mjs                         # auto: BB/OpenCode/Claude/Cursor/Codex/Windsurf/Gemini/VS Code
node integrations/universal-plugin/install.mjs --client cursor --root <project>
node integrations/universal-plugin/install.mjs --client generic --config <file> --format json --top-key mcpServers
node integrations/universal-plugin/install.mjs status --root <project>
node integrations/universal-plugin/install.mjs uninstall --root <project>
```

The plugin idempotently writes the MCP config (JSON `mcpServers`/`servers` via `--top-key` or a managed TOML block) and the `modesmith-router` skill, creates backups, supports `--dry-run`, `--skill <file>`, `--no-bootstrap`; without a local runtime it clones `~/.modesmith/runtime` from the pinned commit (release label `bb-plugin/v1.4.4`). Details: [integrations/universal-plugin/README.md](../integrations/universal-plugin/README.md).

## How to use it now

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor [--root <dir>] [--project <id>] [--client <claude|cursor|codex|opencode>]
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs capabilities [--root <dir>]
node src/cli.mjs phase show [--root <dir>]
node src/cli.mjs phase set <plan|build> [--root <dir>]
node src/cli.mjs status [--root <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs approval init|status [--file <path>]
node src/cli.mjs transition --task <id> --to <mode> --reason "<reason>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs secrets init|set <name>|list|remove <name> [--vault <file>]   # OS keychain or experimental fallback, ADR 0001
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs task pending
node src/cli.mjs task prune --older-than-days 90 [--apply]   # переносит старые задачи в archive/tasks/
node src/cli.mjs task cancel --task <id> [--reason "<reason>"]
node src/cli.mjs rollback --task <id> [--write-id <id>] [--root <dir>]
node src/cli.mjs preferences show
node src/cli.mjs setup plan --root <path>
node src/cli.mjs setup apply --root <path> [--apply] [--connect]
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode [--root <dir>] [--dry-run] [--all]
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs mcp-config --client <claude|cursor|codex|generic> [--root <dir>] [--library <dir>]
node src/cli.mjs connect <claude|cursor|codex|generic> [--root <dir>] [--library <dir>] [--dry-run]
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node integrations/universal-plugin/install.mjs [--client auto|bb|opencode|claude|cursor|codex|generic] [--root <project>] [--dry-run]
```

`plan` is a read-only mode for Plan mode: it returns the route, documents and questions, but writes nothing and does not issue a `routeId`. `route --save`/`route_task` — Build: creates a task and issues a `routeId`, which is required by the action gateway.

All commands print JSON. Errors are also printed as JSON (`{ "ok": false, "error": { "code", "message" } }`).

Local learning store (metadata-only, outside the repo, default `~/.modesmith/learning`, override `MODESMITH_LEARNING_DIR` or `--dir`):

```text
node scripts/learn.mjs import opencode [--with-text] [--full] [--dry-run]
node scripts/learn.mjs summary
node scripts/learn.mjs status
node scripts/learn.mjs suggest [--format json|md] [--min-calls <n>] [--limit <n>]
node scripts/learn.mjs evaluate [--since <date>] [--until <date>] [--format json|md]
node scripts/learn.mjs reset --yes
node scripts/ab-benchmark.mjs [--baseline <runtime dir>] [--only <id,id>] [--format json|md] [--out <file>]
```

`learn suggest` is deterministic and read-only: it derives advisory suggestions from local statistics (tool error hotspots, frequent error codes, permission/approval friction, context economy for read/search, project error hotspots, MCP tool adoption) and never changes policy, approvals, strict mode, permissions or skill files. Raw prompt text is never included in the report; MCP telemetry is opt-in via `MODESMITH_LEARNING=1`.

`learn evaluate` is also read-only: it returns a snapshot of errors/permissions/tool output economics, splits events into baseline (before `--since`) and current windows with deltas for A/B measurement after rollout, and reports deterministic counterfactual opportunity estimates (read/search context caps, permission friction, edit failures) with explicit assumptions.

`ab-benchmark.mjs` runs deterministic MCP scenarios on temporary fixtures against a baseline runtime copy (default `~/.modesmith/runtime`) and the current repository, comparing response bytes, request bytes, briefing dedupe, `advance_task` preflight behavior and grants consumed. It does not modify either runtime.

UI language: `--lang en` or `MODESMITH_LANG=en` makes CLI/MCP help, errors and messages English. The mode/method/skill catalog stays Russian; with an English UI every response carries a `language` block (`ui`, `catalog`, `mixed`, `note`). See [docs/mcp-gateway-skills.md](mcp-gateway-skills.md#язык-интерфейса-и-каталога-i18n).

Route card example:

```json
{
  "project": "demo-android",
  "action": "add",
  "object": "feature",
  "confidence": 0.92,
  "scope": { "area": "app" },
  "alternatives": [],
  "assumptions": [],
  "inputs": {}
}
```

```powershell
node src/cli.mjs route --proposal proposal.json --save
```

On the first call with `--save`, a task is created, its id is returned in `decision.taskId`, and `routeId` in `decision.routeId`. Further clarifications, continuation and transitions use `--task <id>`. By default, state lives in `.agent/modes/tasks` of the current directory (or in `--tasks-dir` / `AGENT_MODES_TASKS_DIR`).

### MCP

- stdio: `node src/cli.mjs mcp --root <project> --project <id>`;
- tools: `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `read_range`, `search_files`, `search_regex`, `project_map`, `search_snippets`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `edit_file`, `preview_changes`, `apply_changes`, `verify_evidence`, `exec_command`, `network_request`, `search_skills`, `list_skills`, `get_skill`, `get_stage_briefing`.

Details are in [docs/mcp-gateway-skills.md](mcp-gateway-skills.md).

**BB and OpenCode plugins.** For BB: `bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith` (or `bb plugin install path:<repo> --plugin modesmith`) — configures MCP, adds the ModeSmith composer toggle and the `modesmith-router` skill; if there is no checkout, the runtime is cloned into `~/.modesmith/runtime`. For OpenCode: `node integrations/opencode-plugin/install.mjs` installs the Psychoscript plugin (`plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json`): the GUI pill in Desktop apps, the server part for the server/web plugin list and `/api/plugin`, and the TUI `/modesmith` command; it also installs the `modesmith-router` skill and bootstraps the runtime when needed; by default the native `modesmith` catalog stays minimal (skills are loaded by route via MCP `get_skill`), while `--all-skills` or `skills sync opencode --all` enables full native sync; `disconnect opencode` removes that managed directory. `plan_task`/`route_task` return `decision.skills`: bundled mode skills plus the user's local skills (`~/.modesmith/skills`) matched to the task context; the agent must load required skills via `get_skill({ id, routeId })` before edits: the `write_file`/`exec_command` gateway returns `SKILL_NOT_LOADED` until every route skill is loaded. There is no on-demand GitHub loading; if the direction is outside the 57 modes, the route returns `methodSuggestions` from the methods library. Details: [integrations/bb-plugin/README.md](../integrations/bb-plugin/README.md) and [integrations/opencode-plugin/README.md](../integrations/opencode-plugin/README.md).

**Other MCP clients.** Claude Code, Codex and Cursor are supported by the `connect claude|cursor|codex` generator (or `mcp-config --client ...` without writing): it creates the project MCP config (`.mcp.json`, `.cursor/mcp.json`, a managed `.codex/config.toml` block) and the `modesmith-router` skill with backups and without losing other keys; `disconnect` removes only its own entries. Any other MCP-capable ADE connects via `connect generic --config <file>` (`--format json|toml`, `--top-key`, `--type stdio`, `--skill`) or the universal plugin `integrations/universal-plugin/install.mjs --client auto` (Windsurf, Gemini, VS Code, BB/OpenCode, etc.). `doctor [--client <id>]` checks OS/Node, project, phase, environment capabilities and each MCP client; every warning includes the exact repair command. See the OS/ADE support matrix in [docs/support-matrix.md](support-matrix.md).

## Project detection

`detectProject` supports worktrees and nested directories:

1. the `AGENT_MODES_PROJECT` environment variable;
2. the `.agent/modes/project.json` marker upward the tree;
3. the git remote `origin` (compared with the profile's `gitRemoteNames`);
4. the root/current directory name as a fallback.

Creating a marker in a project: `node src/cli.mjs init-project --project <id> --root <path>` (there is `--dry-run`; someone else's marker is not overwritten).

## Router decisions

| Status | When it occurs | What the agent does |
|---|---|---|
| `ready` | A single valid mode, confidence not below the threshold, required inputs and project guards passed | Reads `docs`, works through the stages |
| `ready_with_assumption` | A mode is selected at medium confidence or with assumptions | Works, reports a significant assumption |
| `needs_clarification` | Ambiguous route, low confidence, missing area, required input or project input (e.g. `DEMO-N`) | Asks one question with options and returns the answer to the router |
| `blocked` | Clarification limit exhausted, unsupported combination with no alternatives, completed task | Does not start work, explains the reason |

Default policy (`catalog/routing/policy.json`):

- `autoProceedConfidence: 0.78`, `midConfidence: 0.55`;
- for "guarded" modes (`risk: "guarded"`) medium confidence is not enough — a high threshold or clarification is required;
- no more than one clarification round per route attempt: if the route is still ambiguous after the answer, the task is blocked;
- a clarification has at most four options; if there are more candidates, the extras are dropped with the `truncated` flag.

## Modes

| Mode | Purpose | Risk | Area policy | Packs |
|---|---|---|---|---|
| `bug-fix` | Reproduce the defect, find the cause, fix, confirm with a test | reversible | required | from area/project |
| `feature-delivery` | Plan, vertical slices, verification, review | reversible | required | from area/project |
| `security-review` | Read-only audit: attack surface, baseline, manual analysis, verification | guarded | project | all of the project's |
| `security-fix` | Vulnerability patch, verification, re-audit | guarded | required | from area/project |
| `code-review` | Diff review: defects, contracts, tests, verdict | reversible | optional | from area/project |
| `data-pipeline` | Changing data collection/processing with quality checks and rollback | guarded | optional | `data` |
| `data-incident` | Data failure investigation and recovery | guarded | optional | `data` |
| `course-production` | From sources to engaging learning material, engagement/quality review, rewrite and packaging | guarded | project | `content` |
| `content-edit` | Targeted edit of existing learning material without rewriting the course | reversible | project | `content` |
| `data-quality-review` | Audit of data quality, provenance and temporal correctness without changing the pipeline | reversible | optional | `data` |
| `ui-prototype` | From scenario to interactive prototype and handover to implementation | reversible | required | from area/project |
| `research-and-verify` | Questions, sources, evidence table, report | reversible | project | all of the project's |
| `docs-update` | Reconciling documentation with code and updating it | reversible | optional | from area/project |
| `release-gate` | Release checks and a go/no-go verdict | guarded | project | all of the project's |
| `communication-materials` | Business texts and communications: letters, articles, presentations, reports, digests | reversible | optional | `office` |
| `text-editing` | Editing, proofreading and shortening of existing text | reversible | optional | `office` |
| `translation-localization` | Translation and localization with glossary and QA | reversible | optional | `office` |
| `meeting-and-protocol` | Meetings, agendas, minutes, decisions and follow-up | reversible | optional | `office` |
| `planning-and-okr` | Plan, OKR, schedule, roadmap and checkpoints | reversible | optional | `office` |
| `comparison-and-decision` | Comparing options by criteria and a justified recommendation | reversible | optional | `office` |
| `book-package` | Book package: import, TOC, footnotes, integrity, packaging | guarded | optional | `publishing` |
| `content-review` | Content review, fact-check, logic and prioritized fix list | reversible | project | `content` |
| `assessment-design` | Tests, assignments, exams, answer keys and rubrics | reversible | optional | `content` |
| `engineering-standards-check` | Checking nomenclature and designations against GOST/ESKD/ESTD/DIN | guarded | optional | `engineering` |
| `finance-review` | Budget, estimate, unit economics, plan vs actual and sensitivity | guarded | project | `finance` |
| `refactor` | Behavior-preserving refactoring: baseline, steps, verification | reversible | optional | from area/project |
| `dependency-upgrade` | Dependency upgrade: changelog, compatibility, lockfile, rollback | guarded | optional | from area/project |
| `performance-improvement` | Performance improvement: baseline, bottleneck, before/after metrics | reversible | optional | from area/project |
| `migration` | Data or platform migration: plan, dry-run, integrity, rollback | guarded | optional | from area/project |
| `config-and-ci` | Configuration, CI and infrastructure: diff, validation, rollback, secrets | guarded | optional | from area/project |
| `test-authoring` | Designing and adding tests: risks, data, failure proof | reversible | optional | from area/project |
| `root-cause-analysis` | Incident review: timeline, root cause, actions, verification | guarded | optional | from area/project |
| `contract-risk-review` | Contract risk review: clauses, gaps, questions for counsel | guarded | project | `legal` |
| `compliance-and-privacy-review` | Compliance and privacy: data map, requirements, gaps, plan | guarded | project | `legal` |
| `requirements-and-specification` | Requirements and spec: scope, scenarios, acceptance criteria, traceability | guarded | optional | `engineering` |
| `process-quality-review` | Process and quality audit: map, risks, findings, corrective actions | guarded | project | `management` |
| `marketing-and-brand` | Marketing and brand: audience, positioning, offer, naming | reversible | optional | `marketing` |
| `health-information-review` | Health information: evidence, clarity, safety | guarded | project | `health` |
| `creative-brief` | Creative brief and media: idea, structure, script, rights and accessibility | reversible | optional | `creative` |
| `article-writing` | Article writing: angle and stakes, dossier, structure, draft, review, voice, rubric, fact-check, packaging | reversible | optional | `editorial` |
| `academic-research` | Academic research: term paper, thesis, research project — requirements, sources, method, draft, verification, formatting, defense | guarded | optional | `academic` |
| `academic-practice` | Internship/practice and report: assignment, diary, report, appendices, verification, defense | guarded | optional | `academic` |
| `academic-written-work` | Academic written work: abstract, essay, report, talk — sources, outline, author draft, verification, submission | reversible | optional | `academic` |
| `academic-session` | Exam session: exam map, study plan, materials, self-test, readiness and integrity | reversible | optional | `academic` |
| `academic-defense` | Work defense: talk, slides, speech, Q&A, rehearsal and package | reversible | optional | `academic` |
| `b2b-demand-gen` | B2B demand generation: ICP and accounts, ABM, MQL/SQL, lead scoring, outbound, webinars, partners | reversible | optional | `digital-marketing` |
| `content-marketing` | Content marketing: funnel, editorial plan, briefs, production, distribution, repurposing | reversible | optional | `digital-marketing` |
| `email-lifecycle` | Email and lifecycle: segments, triggered flows, onboarding, win-back, deliverability, consent | reversible | optional | `digital-marketing` |
| `landing-cro` | Landing conversion and CRO: audit, offer, proof, forms, speed, hypotheses, A/B test | reversible | optional | `digital-marketing` |
| `marketing-analytics` | Marketing analytics: KPI tree, UTM/events, attribution, data quality, reports, dashboards | reversible | optional | `digital-marketing` |
| `marketing-strategy` | Marketing strategy: market and ICP, offer, channels, media plan, funnel, KPI | reversible | project | `digital-marketing` |
| `marketplace-growth` | Marketplaces and e-commerce: product cards, keywords, prices and promos, ads, reviews, sales | reversible | optional | `digital-marketing`, `ecommerce` |
| `paid-acquisition` | Paid acquisition: unit economics, campaign structure, audiences, creatives, budget, tracking | guarded | optional | `digital-marketing` |
| `product-marketing` | Product marketing and launch: positioning, messaging map, battlecards, launch plan, sales enablement | reversible | optional | `digital-marketing` |
| `retention-loyalty` | Retention and loyalty: cohorts and churn, onboarding, win-back, loyalty, referrals, NPS | reversible | optional | `digital-marketing`, `ecommerce` |
| `seo-growth` | SEO and organic growth: technical SEO, keywords and intent, content plan, migrations, measurement | reversible | optional | `digital-marketing` |
| `social-media-pr` | Social media, PR and reputation: strategy, content, community, influencers, PR, monitoring, crisis | reversible | optional | `digital-marketing` |

Full mode methodologies are in `catalog/modes/<id>/MODE.md`; bundled skills add execution checklists, and the gateway requires loading the route's skills before changes.

## Quality packs

`academic`, `android`, `web`, `desktop`, `data`, `content`, `digital-marketing`, `ecommerce`, `editorial`, `node-cli`, `office`, `publishing`, `engineering`, `finance`, `legal`, `health`, `marketing`, `management`, `creative` — in `catalog/packs/<id>/PACK.md`. The pack is selected by the project area (`areas[].qualityPacks`); if the area is not defined — by the project's `qualityPacks`; for modes with `relevantPacks` (e.g. `course-production` → `content`) the selection is narrowed to the relevant packs.

## Project profiles and privacy

The public repository contains only synthetic demo profiles `catalog/projects/demo-*.json`. A real project keeps its profile in `<project>/.agent/modes/profile.json`; it is mixed into the library and automatically binds its root (and nested directories) when CLI/MCP is launched in that project. The `.agent/modes/project.json` marker contains `{"project":"<id>"}` and is needed for explicit project selection, for example when working with an external `AGENT_MODES_PROFILE`. This way the public repository does not depend on specific working projects.

| Demo profile | Areas | Quality packs | Owner gate | Project guards |
|---|---|---|---|---|
| `demo-android` | `app` (Android), `content` (content and book pipeline) | `android`, `content`, `data` | yes | `release-gate/checks` additionally requires `release_gate_checks` |
| `demo-web` | `web`, `content`, `data` | `web`, `content`, `data` | yes | `course-production/package` additionally requires `content_validation` |
| `demo-desktop` | `app`, `content`, `harness` | `desktop`, `content` | yes | `scope_check` on the final stages of code changes; `scope_check`, `port_check`, `verify` on `release-gate/checks` |
| `demo-data` | `data`, `web` | `data`, `web` | no; approvals for production data, backfill, deploy, manual verification | any route requires `inputs.ticket` in `DEMO-N` format |
| `demo-office` | `documents`, `books`, `learning` | `office`, `publishing`, `content` | yes | — |
| `demo-publishing` | `books`, `courses` | `publishing`, `content` | yes | — |
| `demo-engineering` | `standards`, `docs` | `engineering`, `office` | yes | — |
| `demo-finance` | `finance`, `reports` | `finance`, `office` | yes | — |
| `demo-editorial` | `articles` | `editorial`, `office` | yes | — |
| `demo-marketing` | `strategy`, `seo`, `ads`, `email`, `analytics`, `social` | `digital-marketing`, `marketing`, `web`, `content`, `data` | yes | — |
| `demo-ecommerce` | `storefront`, `marketplace`, `promo`, `retention`, `analytics` | `ecommerce`, `digital-marketing`, `marketing`, `web`, `data` | yes | — |
| `demo-university` | `assignments`, `research`, `practice`, `session`, `defense` | `academic`, `content`, `office` | yes | — |

Guards are defined in `project.guards` and checked by the script: input guards — during routing (otherwise `project_guard_input`), evidence guards — during `advance` (added to the stage's `requiredEvidence`). Connecting a real project is described in [docs/integration.md](integration.md).

## State, evidence and approvals

The file `.agent/modes/tasks/<id>.json` stores status, mode, stage, area, packs, permissions, approvals, inputs, assumptions, decisions, evidence, history, `routeId` and the clarification counter.

**Evidence.** `advance` checks not only the presence of keys but also the content:

- a string — at least 8 characters and not "ok/done/finished";
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }`;
- `{ "type": "file", "path": "..." }` — a file inside `--root`, size and SHA-256 are stored;
- `{ "type": "url", "url": "https://..." }`, `{ "type": "text", "text": "..." }`.

**Evidence verification.** `verify_evidence` (read-only) checks candidate evidence before advancing: required keys, `gateway_exec` machine evidence, vault secret values and common token patterns, file hashes, and freshness of file artifacts relative to the last gateway write/edit/change set/rollback. Project profiles can opt in to `evidencePolicy.requireFreshAfterWrite` and `evidencePolicy.scanSecretPatterns`; the same checks then run in `advance_task` preflight before any command or approval grant is consumed.

**Approvals.** `approve` writes a permission to the task journal. A transition with `requiresApproval: true` requires `--approved` and a one-time `--grant <approval.id>`. For `write_file` in projects with an owner gate or write approval, an `approve` with `action: "write"` and a covering `scope` is required. For `exec_command`, an approval is required only when `approvalPolicy.requiresApprovalFor` explicitly includes `local-exec` (deploy/publish always require their own approvals); `ownerGate` and legacy `test`/`build` entries do not gate `local-exec` commands allowed by `exec.allow`, so routine development commands are not blocked. A `test` grant (`action: "test"` or `local-exec` with scope `test`) is reusable for `commandId="test"` within its routeId/stage and must be re-approved after the stage or route changes. A project profile can opt in to additional stage-reusable command grants via `approvalPolicy.reusableCommands` (for example `["lint"]`); the same routeId/stage boundary applies. `connect opencode --strict` auto-initializes the approval secret (from `MODESMITH_APPROVAL_SECRET` or a generated `approval.secret` next to `approval.json`, mode 0600; `--dry-run` writes nothing).

**Transitions.** Allowed only per `catalog/routing/transitions.json`; approval and grant, required inputs of the target mode (`MISSING_REQUIRED_INPUT`), area (`AREA_REQUIRED`) and project guards are checked. Missing inputs are passed via `--input key=value`.

**Decision log.** When tasks are saved, `route-log.jsonl` is written: time, taskId, project, status, mode, reason, clarification kind, confidence. The phrase text and secrets do not go there.

## Standalone runtime: phases, policy and secrets

These capabilities allow using ModeSmith in an ADE without its own Plan/Build, secrets and policies. The guarantees apply to actions passing through ModeSmith MCP tools.

### Plan / Build phases and environment check

- First run `node src/cli.mjs capabilities --root <project>`: BB (thread, permissionMode, interactions, provider capabilities), OpenCode and vault are checked. The result is an `owner` + `mode` matrix (`native` / `adapter` / `fallback` / `unavailable`).
- If the phase is managed by BB/OpenCode, `phase show` returns `external: true` and the owner, and `phase set` is rejected with `PHASE_MANAGED_EXTERNALLY`; Plan/Build are switched by the environment's means. An external phase can be reported via `AGENT_MODES_PHASE=plan|build`; it is honored even when the client is not detected (`owner: "env"`), and `connect opencode` also writes `OPENCODE=1` into the MCP environment so OpenCode 2.6.x detection works. With an unknown phase ModeSmith works fail-closed by default. If the environment itself guarantees Plan/Build and delegation is needed, set `"phase": { "unknownExternal": "allow" }` in `.agent/modes/policy.json` (default `block`; an explicit external `plan` is always blocked). Blocked mutating calls return `BUILD_PHASE_REQUIRED` with `error.details` (`blocked`, `retryable: false`, `operatorAction`/`operatorCommand`); do not retry in a loop.
- Built-in fallback: the phase is stored in `.agent/modes/phase.json`, default `plan`; the user switches it with `phase set build` / `phase set plan`. There is no MCP tool for changing the phase, and writing to `.agent/modes/**` is forbidden by policy.
- In **Plan** read-only tools are allowed: `plan_task`, `get_task`, `list_tasks`, `search_skills`, `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `read_range`, `search_files`, `search_regex`, `project_map`, `search_snippets`, `list_methods`, `search_methods`, `get_method`, `methods_due`.
- In **Build** additionally available: `route_task`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `edit_file`, `preview_changes`, `apply_changes`, `verify_evidence`, `exec_command`, `deploy_command`, `publish_command`, `network_request`. Every mutating call still requires a valid `routeId` and the mode's permissions.
- Limitation: if the environment does not report the current phase (e.g. OpenCode without an observable signal), set `AGENT_MODES_PHASE=build` for a Build session; `connect opencode` does this automatically together with `OPENCODE=1`. Without an explicit build, mutating MCP tools are blocked, even if the environment has already allowed changes; `error.details` gives `retryable:false` and the operator command/action.

### Project policy

The built-in policy is extended by `.agent/modes/policy.json`:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": [],
    "isolation": "auto"
  },
  "secrets": { "allow": ["*"] }
}
```

- The policy checks reads and writes by path, `exec` commands and secret names.
- `list_dir` and `search_files` do not show or index files whose reading is forbidden.
- By default reading `.env`, keys and `.ssh` is forbidden, writing to `.git/**` and `.agent/modes/**` is forbidden.
- `exec.isolation` defaults to `auto`: the container runtime is used when available (probing both `--version` and daemon availability via `info`), otherwise the host with a warning. Explicit `docker` is fail-closed (`CONTAINER_REQUIRED` when Docker or its daemon is unavailable; Podman does not substitute for docker); an invalid mode is `BAD_POLICY`. Existing projects can run `node src/cli.mjs migrate-isolation [--root <dir>] [--mode auto|docker|none]` (dry-run by default; add `--apply` to write `.agent/modes/policy.json` without overwriting an explicit mode); `init-project`/`setup apply` offer the choice in an interactive terminal.

### Tool gateway and `exec_command`

- `write_file` requires Build, `routeId`, `write` permission, policy allow, a path inside the root and a write approval if the project requires it. `edit_file` adds targeted `edits: [{oldText,newText,all?}]` on an existing file with the same gates, backup/rollback and `gateway_edit` audit; an edit error does not consume the approval grant.
- `exec_command`, `deploy_command` and `publish_command` run **only a named command from `project.commands[commandId]`** — the agent cannot pass an arbitrary shell string. `args` is an optional string array, shell-quoted when appended to the command line; container execution always uses POSIX quoting (`/bin/sh -lc`) even on a Windows host, and Windows host + container adds a warning that the profile command must be POSIX-compatible.
- Requirements: Build, `routeId`, mode permission (`local-exec`, or `deploy` / `publish` respectively), policy allow (`exec.allow/deny` matches both `commandId` and the full command line with args), loaded required skills and, when the project requires it, an `approve` with the matching action (`local-exec`, `deploy`, `publish`) and `scope: "<commandId>"` or `"*"`; `local-exec` approval is opt-in via `requiresApprovalFor`, while `deploy`/`publish` always require it. `deploy`/`publish` approvals are mandatory even without an owner gate and are never interchangeable with `local-exec` grants. The `test` grant is reusable for `commandId="test"` within the bound routeId/stage; after advancing the stage a new approval is required.
- Secrets are passed in `secrets: ["NAME"]`, taken from the vault and substituted into the process environment; in output and task history the values are replaced with `***`.
- `exec.isolation` defaults to `auto`: when Docker/Podman is available (CLI + working daemon probe `info`) commands run in a restricted container (only the project root mounted, non-root `--user uid:gid` on POSIX, `--cap-drop ALL`, `no-new-privileges`, resource/network limits, secrets via `-e NAME`); if the runtime is unavailable in `auto` (or `none` is set) they run on the host with a warning. Explicit `docker` requires a usable Docker runtime and fails closed with `CONTAINER_REQUIRED`; invalid modes fail with `BAD_POLICY`.
- Returns `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated`, `isolation`, `containerRuntime` (and `warnings` when isolation is unavailable, on Windows+container, or container cleanup failed); `gateway_exec` / `gateway_deploy` / `gateway_publish` events are written to the task history (secret names, not values). On timeout the process tree is killed and the container is cleaned up with `docker kill`, then `docker rm -f`; if both fail a warning with the container name is returned.
- `network_request` performs `GET|POST|PUT|DELETE` through the gateway with mode permission `network-request`/`network`, `network.allow/deny` policy, private-network guard (`allowPrivateNetworks`, DNS resolution of all addresses, IPv4-mapped/6to4/NAT64/Teredo embedded-IPv4 checks, local-use NAT64 `64:ff9b:1::/48` block, plus pinned-IP lookup), one-time approval when required and redacted `gateway_network` history; redirects are not followed and response size is capped.

### Secrets

- When an OS keychain is available (`secret-tool` on Linux/libsecret or `security` on macOS), secrets are stored there; pin the backend with `MODESMITH_SECRETS_BACKEND=keychain|vault` or disable the keychain with `MODESMITH_KEYCHAIN_BACKEND=none`. Fallback vault: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), AES-256-GCM encryption, key via scrypt from `MODESMITH_VAULT_PASSPHRASE`.
- CLI: `node src/cli.mjs secrets init`, `secrets set NAME` (the value is read from stdin and not printed), `secrets list` (names only), `secrets remove NAME`.
- First use of the experimental vault prints a warning: an interactive terminal asks `Continue with experimental vault? [y/N]` (declining exits with `VAULT_DECLINED`), non-interactive runs print the warning to stderr once and record `~/.modesmith/vault-warning.json`; `MODESMITH_VAULT_ACCEPT=1` suppresses it and `MODESMITH_VAULT_WARNING_ACK_FILE` overrides the marker file. `capabilities`/`status` expose `secrets.experimental: true` and `secrets.warning`.
- There is no MCP tool for reading a secret value: the agent handles only names, the value is injected into the child process.
- Limitation: the fallback vault without an OS keychain keeps the master phrase in the process environment; Windows still uses the fallback vault; strict protection requires running MCP without a native shell for the agent.

## MCP, Plan/Build and the action gateway

- **Phase and Build:** `plan_task` does not write to disk, does not create a task and does not issue a `routeId`; `route_task` and other mutating tools are available only in the `build` phase (otherwise `BUILD_PHASE_REQUIRED`). `routeId` changes when transitioning to another mode and is reset on clarification/blocking.
- **Write gateway:** `write_file` requires Build, an active `routeId`, the mode's `write` permission, policy allow, a path inside the project root (no `..` or symlinks) and a write approval if the project requires it. Errors: `BUILD_PHASE_REQUIRED`, `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `PATH_OUTSIDE_ROOT`.
- **Command gateway:** `exec_command` runs only named `project.commands[commandId]` commands; requires Build, `routeId`, `local-exec` permission, policy allow and, when `approvalPolicy.requiresApprovalFor` explicitly includes `local-exec`, a `local-exec` approval (an owner gate alone does not gate allowed local commands). Approval matching accepts `local-exec` as well as `exec`/`command`/the `commandId` alias (e.g. `test`), and scope may list commandIds separated by commas; scope equal to the commandId or command line matches. `exec_command` with commandId `publish`/`deploy` when that command exists routes to `publish_command`/`deploy_command` (publish/deploy permission, mandatory approval, `gateway_publish`/`gateway_deploy` event). `deploy_command`/`publish_command` use the same gateway with `deploy`/`publish` permissions and mandatory one-time `deploy`/`publish` approvals. Vault secrets are injected by name and redacted in the output. Container isolation is controlled by `exec.isolation` (default `auto`).
- **Network gateway:** `network_request` requires Build, `routeId`, `network-request`/`network` permission, `network.allow/deny` policy and a one-time `network-request` approval when required; request/response previews in history are redacted.
- **Project binding:** the MCP context fixes the project at creation; a `project`/`proposal.project` with a different value is rejected with `PROJECT_MISMATCH`, without binding — `PROJECT_REQUIRED`. `write_file` additionally checks that the task belongs to the bound project.
- **Guarantee boundary:** "the agent cannot forget" works for actions passing through the gateway. ADE native write/shell tools must be disabled or also go through the gateway. The gateway covers files, reading, named commands (including `deploy_command`/`publish_command`) and HTTP requests; production data and arbitrary shell remain outside it.

## Bundled skill catalog

`catalog/skills/` contains 117 verified skills: 56 original (37 `internal` and 19 MIT marketing) and 61 external with pinned manifests and licenses; attribution is in `catalog/skills/README.md`. There is no on-demand GitHub download anymore: the catalog is available offline from any project via `search_skills`/`list_skills`/`get_skill`.

- `plan_task` and `route_task` return bundled mode skills (`skillRefs`/`optionalSkillRefs`) plus local user skills from the store (`skillsDir` / `~/.modesmith/skills`, `contextMatch: true`) in `decision.skills`.
- Bundled skills are marked `bundled: true`, read-only and cannot be shadowed by a local record with the same `id`.
- `get_skill({ id, routeId })` verifies manifest integrity and records loading; the gateway `write_file`/`exec_command` returns `SKILL_NOT_LOADED` until required route skills are loaded; `transition_task` resets loaded skills. `get_skill({ id, file })` reads manifest files (`references/*.md`) without loading the whole reference.
- `skills sync opencode` is minimal by default (skills are loaded per route via `get_skill`); `--all` (`skills sync opencode --all`, `connect opencode` with `nativeSkills: "all"`, `install.mjs --all-skills`, `MODESMITH_NATIVE_SKILLS=all`) copies verified bundled and local skills into `~/.config/opencode/skills/modesmith/<id>/SKILL.md`; `disconnect opencode` removes the managed directory.
- Local store and offline exchange: `skills list/search/verify` work without network; `skills export/import` move verified skills as a bundle with manifest verification and rescanning; HTTP sync was removed (ADR 0001). There is no on-demand GitHub download or quarantine.

## Methods library and revision

`catalog/methods/` contains a complete map of **18 domains**, **114 curated methods** and `catalog/authorities/sources.json` — **110 authoritative sources and schools** (people, organizations, standards). The method texts are an independent retelling with references to sources; they are not copies of books and not a claim of endorsement by the authors.

```powershell
node src/cli.mjs methods domains
node src/cli.mjs methods list --domain security-privacy
node src/cli.mjs methods search --query "threat model"
node src/cli.mjs methods show threat-modeling
node src/cli.mjs methods due --now 2027-07-01
node src/cli.mjs methods review threat-modeling --note "sources and steps verified" --interval-days 180
```

Each method contains: purpose, when to apply and when not to apply, steps, antipatterns, quality criteria, `authorityIds`, risk, status and revision dates (`addedAt`, `reviewedAt`, `reviewDueAt`, `reviewedBy`, `notes` history). `methods due` shows overdue revisions; `methods review` updates the review date, next date and status and accepts one or more ids or `--due` to select all overdue methods (`--dry-run` previews the selection and writes nothing). MCP tools `list_methods`, `search_methods`, `get_method`, `methods_due` are available in Plan and Build as read-only; they return a compact index/report (one warning per method, `detail: "get_method"`), and `get_method(id)` loads the full method. `get_stage_briefing` likewise returns compact method cards.

Modes are linked to methods via `methodRefs`: `plan`, `route`, `task advance`, `transition` and task continuation return `decision.methods` / `methods` — a compact set of steps, antipatterns and quality criteria for the current stage. `validate` checks that all mode references point to existing methods. The full method card can be obtained via `get_method` or `methods show`.

Statuses: `active`, `stale`, `deprecated`, `draft`. Initial curation is marked `reviewedBy: "baseline-curation-v0.5"`. High-risk methods (`risk: "high"`, including medicine, law, finance, engineering and security) without expert review are moved to `draft`: `validate` rejects `active` without `reviewedBy: "owner-review"`/`expert-review*`, `methods due` returns `policyViolations` and exit 1, and the route shows `status`/`warning`. Expert review: `methods review <id> --note "..." --status active` (see `catalog/methods/README.md`).

## Classifier eval

- `eval/cases.json` - 500 labeled phrases (including multilingual en/hi/zh; matrix cases plus template-generated variants, needs expansion with live queries).
- `npm run eval` — checks router decisions against reference cards, including follow-up answers to clarifications.
- `npm run eval:value` — lab micro-benchmark of the ModeSmith contour vs a direct action (time, tokens, clarifications, evidence, audit); report and field-measurement protocol — [docs/value-report.md](value-report.md), wedge decision — [ADR 0002](adr/0002-value-wedge-and-scope.md).
- `npm run eval:classifier -- --predictions predictions.json` — evaluates cards the model built from phrases: accuracy of `action`/`object`/`area`, decisions, `unsafeAutoProceed`, `overClarification`, missed predictions.
- File format: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` or an array `[{ "id": "...", "proposal": {...} }]`.
- `catalog/routing/classifier-guide.md` — examples, counterexamples and confidence calibration.

## Environment variables

- `AGENT_MODES_HOME` — library root;
- `AGENT_MODES_PROJECT` — project id;
- `AGENT_MODES_TASKS_DIR` — state directory;
- `AGENT_MODES_SKILLS_DIR` — local skill store directory;
- `MODESMITH_VAULT_FILE` — path to the encrypted vault (default `~/.modesmith/vault.json`);
- `MODESMITH_VAULT_PASSPHRASE` — vault master phrase (minimum 8 characters);
- `MODESMITH_SECRETS_BACKEND` — `auto` (default, OS keychain when available), `keychain` or `vault`;
- `MODESMITH_KEYCHAIN_BACKEND` — `auto`/`macos`/`secret-tool`/`none`.

## Repository structure

```text
ROUTER.md                     agent protocol
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
catalog/flows/<id>/           flow.json + FLOW.md + templates (21 flows)
catalog/rulesets/<id>/        ruleset.json + RULESET.md (18 versioned rulesets)
src/
  cli.mjs                     CLI
  registry.mjs                registry validation, detectProject, doctor, init-project
  router.mjs                  pure routing logic
  evidence.mjs                evidence validation and normalization
  gateway.mjs                 routeId, requireActiveRoute, write_file/network_request gateway + policy check
  capabilities.mjs            environment capability check (BB/OpenCode) and native/adapter/fallback matrix
  phase.mjs                   Plan/Build: external owner or fallback phase.json
  policy.mjs                  path, command and secret policy
  exec.mjs                    host runner for named commands, secret redaction
  secrets.mjs                 OS keychain (secret-tool/security) + experimental AES-256-GCM vault (ADR 0001)
  skills.mjs                  bundled skill catalog, search, integrity, sync
  mcp.mjs                     MCP JSON-RPC (stdio) and tools: plan/route/tools/exec/secrets
  tasks.mjs                   state, planTask, stages, transitions, approvals, route-log
  methods.mjs                 methods library, search, revision report, review
  util.mjs                    errors and utilities
catalog/
  methods/taxonomy.json       map of 18 domains
  methods/<domain>/pack.json  domain methods (114 in total)
  authorities/sources.json    registry of 110 authoritative sources and schools
  modes/<id>/                 mode.json + MODE.md (57 modes)
  packs/<id>/                 pack.json + PACK.md (19 packs)
  projects/demo-*.json        synthetic demo profiles for examples and tests
tests/*.test.mjs           profile unit/CLI tests (routing, onboarding, ops, catalog, mcp-stdio, engineering)
eval/cases.json               labeled phrases and reference decisions
eval/run.mjs                  router decision eval
eval/classifier.mjs           classifier eval based on predictions
docs/                         architecture, adding a mode, integration, MCP/gateway/skills
```

## Checks

- `npm test` - full test suite: matrix, confidence and risk, clarifications and round limit, areas, required inputs, project guards, state, structured evidence, transitions and grant journal, detectProject/init-project, doctor, classifier eval, CLI, Plan/routeId, write gateway and policy, project binding and AGENT_MODES_PROFILE, MCP JSON-RPC (stdio), state v1→v2 migration, task cancel, write_file backup/rollback, route-log rotation, phases/policy and external phase, capability detection and BB adapter, route fuzz, secrets vault, host runner and MCP `exec_command`, bundled skill catalog, route --explain, audit insights, eval calibration, catalog audit, methods library and revision.
- `npm run eval` - 500 scenarios (504 checks); `unsafeAutoProceed` and `overClarification` must be 0; summary reports `successRate`, `clarificationRate` and `blockRate`.
- `node src/cli.mjs validate` — registry integrity.
- `node src/cli.mjs doctor [--root <path>] [--project <id>] [--client <claude|cursor|codex|opencode>]` — environment check: OS/Node, library, project, phase, ADE capabilities and MCP clients; warnings explain what is not configured and include the repair command. Support matrix — [docs/support-matrix.md](support-matrix.md).
- `npm run check` — validate + test + eval + `check:cjs`.
- `npm run lint` — JS syntax (`node --check`), JSON, trailing spaces/tabs/line endings/conflict markers; `npm run format:check` / `npm run format` — dependency-free check/format (`scripts/format.mjs`); `npm run coverage` — Node.js built-in test coverage.
- `node src/cli.mjs validate` validates JSON Schemas (`catalog/schemas/*.schema.json`) for mode/profile/policy/proposal/flow/ruleset and prints `schemas`.
- `npm run typecheck` — TypeScript check for the BB plugin (after `npm --prefix integrations/bb-plugin ci --ignore-scripts`); `npm run release:check` — root zero-deps, workflow sync, runtime pin, BB plugin manifest and (when `bb` is installed) build/publish-check.

## Target architecture and roadmap

The roadmap discussion below is a historical snapshot from 2026-12-23 and is kept for context; it is not a statement of current 0.17.3 behavior. Current behavior is described in [CHANGELOG.md](../CHANGELOG.md) and [docs/support-matrix.md](support-matrix.md).

### 1. Portable software and auto-discovery

Goal: the software can live anywhere, and the agent finds it through one thin anchor.

- **Bootstrap installer/launcher**: a thin permanent `modesmith` command in PATH or an MCP connection; the library itself — in any directory.
- **Installation registry** (`~/.modesmith/...`): the launcher knows where the active version lives and can switch/pin a version.
- **Project lookup**: the `.agent/modes/project.json` marker stores an alias/version, not an absolute path; the project remains portable.
- **`locate`/`status` commands**: show which installation, library, project, profile and configuration are actually in use.
- **Trust check**: software found by path is verified against a manifest/version/source before launch.

### 2. Agent-driven initial setup and tuning

Goal: the user does not edit configs by hand; the agent guides setup through a dialogue, but a deterministic engine applies the changes.

- **Setup plan**: the agent collects intent, proposes a structured plan (library path, project profile, state directory, skill catalog, MCP connection), shows it and applies it after confirmation.
- **Idempotent apply**: `--dry-run`, backups, rollback, post-apply verification.
- **Ongoing tuning**: the agent notices new areas/commands/terms, proposes a profile or glossary patch, shows the diff; no silent self-editing.
- **Setup check**: read-only smoke via `plan_task`/`list_tasks`/`get_task`; `route_task` runs only on a temporary project and a separate temporary tasks directory with subsequent cleanup, so as not to leave a test task and `route-log.jsonl` in the working project.

### 3. Layered configuration

Area precedence order: **session → environment → project → user → server**.

| Area | What it defines | Examples |
|---|---|---|
| Session | one-off overrides | temporary project/area, Plan/Build |
| Environment | specific working environment | bound project, state directory, offline cache, MCP URL |
| Project | project rules | profile, areas, commands, guards, owner gate, library version |
| User | personal preferences | language, status verbosity, local skill store directory |
| Server | shared policies and catalog | shared rules, audit, retention |

Rule: **preferences** are overridden by a closer level, **policies and prohibitions** — by a stricter/higher one; the user and session cannot relax a server or project prohibition. `status` shows the effective value and source of each parameter.

### 4. User-friendly interface

- Chat instead of CLI: the agent calls tools itself, the user writes tasks in plain words.
- Short status line: project, mode, stage, checks.
- Clarifications — one question with 2–4 clear options without internal names.
- Approvals — cards with a clear description of consequences; the approvals journal is kept automatically.
- Clear errors with a next action instead of JSON codes for the user.

### 5. Server, offline and synchronization

- Local mode is the primary one: stdio MCP/CLI, files/SQLite, bundled skill catalog.
- Server is optional: a shared catalog of verified skills, team policies, audit, approvals sync, centralized MCP.
- Offline: bundled skills and the policy cache work; local skills are exchanged via a bundle (`skills export/import`).

### 6. Extending the gateway and compositions

- The gateway covers `write_file`, `exec_command` for named profile commands and `network_request`; what remains is to extend the single principle `routeId + permission + approval` to deploy, publishing and production data.
- Strict mode in ADE: native mutating tools are disabled or proxied through the gateway.
- Full-cycle recipes: mode compositions (`webapp-fullcycle`: discovery → feature-delivery → security-review → release-gate; `content-from-books`; `security-audit-and-fix`).
- New atomic modes as requests repeat: e.g. `refactor`, `dependency-upgrade`.
- Eval expansion: 50–100+ real phrases from project history, shadow runs, metrics from `route-log`.

### 7. State and local skills reliability

- Locking under concurrent calls, state version migrations, archiving and retention of completed tasks.
- Secrets are already redacted in `exec_command` output and do not get into history; the OS keychain adapter is added (`secret-tool`/`security`, vault fallback); secret scanning in evidence/tasks remains.
- Local skills: manifest integrity checks, offline bundle exchange and native OpenCode sync.

## Current limitations

- **The methods library is initial curation**, not expert certification: 18 domains, 114 methods, 110 sources; high-risk domains need extra expert confirmation, revisions are manual (`methods review`/`due`, batch `--due`/`--dry-run` automation). An expert review board/certification levels are not established.
- **Only demo profiles are public**: real projects keep profiles locally (`.agent/modes/profile.json`); writing to other repositories requires the owner's permission.
- **Approvals**: the agent creates a pending request with `request_approval` and the user confirms via `modesmith approve --task <id> --request <req-id> --action ... --scope ...` in the CLI or buttons in the BB panel/OpenCode menu. Scope accepts one element or a comma/space-separated list (e.g. `"src/a.txt, test/a.txt"`); a single-element scope grant is consumed once, while a multi-item scope is consumed item-by-item until all are used. The `test` grant (`action: "test"` or `local-exec` with scope `test`) is reusable for `commandId="test"` in the bound routeId/stage and is not consumed; after a stage/route change `APPROVAL_REQUIRED` asks for a new grant. `request_approval` returns `scopeHint` and, if the approval secret is not initialized, an `approvalSetupRequired` step with `approval init` in `instruction`; `connect opencode --strict` auto-initializes it (env secret or generated `approval.secret`, mode 0600; `--dry-run` writes nothing) and `get_capabilities` reports `capabilities.policy` (project policy/exec.allow) and `capabilities.approvals.secret` diagnostics. Auto-profile `init-profile` writes an initial `.agent/modes/policy.json` with `exec.allow` from the profile commands (never overwriting an existing policy) and always includes named `publish`/`deploy` commands when package.json is present; feature-delivery mode grants `deploy`/`publish` permissions and approvals. Machine evidence stages: `advance_task` supports `commandId` to run the check in one call (briefing exposes `nextStep.advanceWith.commandId`), and reuses the last successful `gateway_exec` of the same route if no `write_file` happened after it. Headless/CI `question` calls return a stub hint in the OpenCode server plugin; record assumptions as text/evidence. `connect opencode` and the OpenCode plugin installer default to strict mode (deny rules for native `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`) and set `AGENT_MODES_PHASE=build` plus `OPENCODE=1`; the server plugin additionally hides native tools whose effective permission is `deny` from the model context. `--no-strict` / `--no-connect` opt out. If the agent has native shell access without strict mode, the approvals guarantee does not hold. OpenCode strict deny-rule schema was verified on 2.6.7 (`opencode debug agents`); re-check native tools are unavailable on other versions/threads. `execute` (Code Mode) is the MCP transport and not a separate permission action; nested read/grep/glob/shell are denied. INVALID_PROPOSAL errors list allowed actions/objects/project areas in the message and in `error.details` (`allowedActions`, `allowedObjects`, `allowedAreas`).
- **The gateway** covers `write_file`, read-only file tools, `exec_command`/`deploy_command`/`publish_command` for named profile commands and `network_request` HTTP calls; production data and ADE native tools bypassing the gateway are not controlled. `network_request` enforces `network.allow/deny`, blocks private networks by default (including DNS names resolving to private addresses) and does not follow redirects.
- **Commands**: `exec.isolation` defaults to `auto`, running commands in a restricted Docker/Podman container when available and falling back to the host with a warning; `exec.isolation: none` forces the host. Explicit `docker` is fail-closed: unavailable Docker (or only Podman) returns `CONTAINER_REQUIRED` without executing the command; invalid modes return `BAD_POLICY`. Existing projects can add the setting with `migrate-isolation` (dry-run by default). CI runs live Docker isolation scenarios in job `container-e2e` (`npm run test:container-live`, `MODESMITH_CONTAINER_LIVE=1`). Vault/keychain secrets ≥4 chars are checked in evidence, notes, approvals and `write_file`; the OS keychain is used when `secret-tool`/`security` is available, Windows keeps the experimental fallback vault with a first-use warning. Vault crypto details and audit preparation are in [docs/security/vault-audit.md](security/vault-audit.md); `MODESMITH_SECRETS_BACKEND=none` fully disables vault/keychain (`SECRETS_BACKEND_DISABLED`).
- **Skill catalog** is fully bundled (117 skills, manifests and licenses); there is no on-demand GitHub download anymore. The 61 external skills are frozen at commit SHAs with no auto-update; licenses have an explicit `licenseStatus` (MIT/Apache-2.0/internal — `allowed`, `NOASSERTION` `doc-coauthoring` — `unverified`), provenance and catalog budget (12 MiB, current ~10.2 MiB; fonts and XSD kept for offline use) are documented in [catalog/skills/README.md](../catalog/skills/README.md). The local store remains for manual/offline skills.
- **Eval**: 500 scenarios (504 checks), including matrix coverage for all 177 pairs and guarded clarifications; `security-fix` and multilingual contexts are represented. Real user phrases require explicit owner consent and stay local: `scripts/extract-consent-phrases.mjs` + `eval/anonymize.mjs` (`eval/privacy-policy.md`) fail closed without consent, enforce ≤90-day retention and an anonymized `*.local.json` output; 100+ consented phrases and threshold calibration on real data remain owner-dependent (no synthetic substitution).
- **Plugins**: BB installs from git/path (`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`), OpenCode via `integrations/opencode-plugin/install.mjs`, and Claude Code via the native plugin marketplace (`.claude-plugin/marketplace.json` + `.claude-plugin/plugin.json`); runtime bootstrap is pinned to the release commit (label `bb-plugin/v1.4.4`) and needs git/network on first run. There is no CD/auto-publish: tags, versions and `bb plugin publish` are owner-run manual operations after green CI and `npm run release:guard`. OpenCode Psychoscript plugin is verified on 2.6.5 (GUI contract 1.22; Desktop pill, server/web plugin list and `/api/plugin` with `server: true`, TUI `/modesmith`; self-update runs on Desktop startup in the background and manually from the menu, checks SHA-256 `checksums.json`, validates manifest, exports and CommonJS/ESM syntax, writes via temp files with rollback; `MODESMITH_PLUGIN_AUTO_UPDATE=0` disables startup checks; OpenCode 2.6.5 no longer supports legacy `.cjs`; strict actions verified on 2.6.7 include glob/grep/external_directory); BB marketplace: the `bb-plugin` topic and release tags are published (`bb plugin publish --check` reports `tagPushed: true`; the crawler picks the listing up within ~30 min and can lag behind the newest release); CI/CD status is visible in GitHub Actions.
- **1.0 contracts**: 23 original MCP tools and their JSON schemas remain frozen; the additive `network_request`, `deploy_command`, `publish_command`, `edit_file`, `read_range`, `search_regex`, `project_map`, `search_snippets`, `preview_changes`, `apply_changes` and `verify_evidence` tools extend the contract fixture to 34 tools (`tests/fixtures/contracts/mcp-tools.v1.json`), along with top-level CLI JSON keys, `opencode-state` (`schemaVersion: 1`), `plugin.toml` (contract 1.22 for OpenCode 2.6.5) and task state v2 with 0.17.x migration; the fallback secrets vault (when no OS keychain is available), the OpenCode GUI part and research eval stay experimental — decisions and consequences in [ADR 0003](adr/0003-1.0-contracts-and-scope.md).
- **Observability**: `node src/cli.mjs metrics [--format prometheus|json]` exports tasks, `gateway_*` event counts, audit health and lock metrics in Prometheus text format for a node_exporter textfile collector; `deploy/monitoring/` has an optional Prometheus/Grafana compose stack and alert rules, see [docs/metrics.md](metrics.md). No HTTP `/metrics` endpoint is added by design (ADR 0001); lock metrics are per-process and CLI exports reflect the one-shot invocation. Prometheus alerting/dashboards are not wired to an external server in this repository.
- **Still open**: live ADE smoke is scheduled. Implemented: automatic route-log rotation into `archive/` at `MODESMITH_ROUTE_LOG_MAX_BYTES`/`MODESMITH_ROUTE_LOG_MAX_ENTRIES` with archive retention at `MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS` (180) / `MODESMITH_ROUTE_LOG_ARCHIVE_KEEP` (50), task cancellation (`task cancel`) and `write_file` rollback (`rollback`), auto-profile bootstrap (`AGENT_MODES_AUTO_PROFILE` / `autoProfile`), layered preferences (`preferences show`), `setup plan/apply`, `audit archive`, plugin e2e in CI (`plugin-e2e` on Ubuntu/Windows) and live container isolation in CI (`container-e2e`), approval UI in OpenCode/BB (the BB panel discovers every project/workspace/worktree with `.agent/modes` and groups pending requests by project and path).
