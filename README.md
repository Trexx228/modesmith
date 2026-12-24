[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

**ModeSmith** (`modesmith`) is a portable layer of agent modes over any ADE: the user states a task in a plain phrase, the agent extracts intent slots, and the script deterministically selects the mode, stage, project area, quality packs and required documents, checks constraints, maintains state and does not let evidence be skipped.

The system does not replace the language model and does not guess meaning with regexes. The responsibility boundary is as follows:

- **Agent (model)** understands the phrase, fills a strict route card, asks one precise question when necessary, and performs the stages.
- **Script** validates the card against the registry, applies the `action + object` matrix, takes confidence and risk into account, checks project guards, issues clarification or a block, and stores state, evidence and approvals.
- **ADE** remains the owner of execution: model, native tools, sandbox, Plan/Build, secrets and global policies. ModeSmith does not override them.
- **Project** brings its own profile: areas, commands, constraints, guards and approval policy. The same mode works in an Android app, a web portal, desktop, and a data pipeline.

## What already works in 0.16.1

| Capability | State |
|---|---|
| Routing `action + object → mode` | Implemented: 52 modes, 18 quality packs, 11 project profiles; vocabulary 15 actions × 56 objects |
| Clarifications | One question with options, limit of one round per attempt |
| Project guards | Implemented: `DEMO-N`, `content_validation`, `scope_check`, `release_gate_checks` |
| Evidence | Implemented: strings and structured types `command`, `file`, `url`, `text` |
| Approvals | Implemented: `approve` journal, one-time `grant` for transitions |
| Plan / Build and environment | Implemented: capability detection — checking BB/OpenCode features (Plan/Build, approvals, permissions, sandbox), matrix `native`/`adapter`/`fallback`/`unavailable`; own `phase.json` only as fallback |
| Policy engine | Implemented: built-in policy + `.agent/modes/policy.json` (paths, commands, secrets, sandbox, exec) |
| Read tools | Implemented: `list_dir`, `read_file`, `search_files` with policy and containment awareness |
| Action gateway | Implemented: `write_file` and `exec_command` for named profile commands with `routeId`, permissions, policy, approvals and audit |
| Sandbox | Partially implemented: docker/podman detection, safe container arguments, host-fallback only with explicit `allowUnsandboxed`; an actual container launch has not been tested in this environment |
| Secrets | Implemented: local AES-256-GCM vault, `secrets` CLI, injection into a process by name, output redaction |
| MCP | Implemented: stdio and minimal HTTP JSON-RPC (`POST /mcp`, `GET /health`) |
| Skill Hub | Implemented: local search, GitHub download, quarantine, scanner, license, target-fit; 107 bundled skills (including 61 external from GitHub), the route issues `skillGap` and the candidate search protocol |
| Methods library | Implemented: 18 domains, 114 methods, 110 authoritative sources, revision tracking; the route returns the stage's `methods` |
| Eval | Implemented: 291 router scenarios and classifier eval based on predictions |
| Plugins and updates | Implemented: BB adapter, OpenCode GUI plugin menu with ON/OFF, approvals and "Update plugin from GitHub"; installer, runtime bootstrap and runtime update |
| ADE integration, installer, layered config | Partially: BB and OpenCode plugins add MCP, the toggle and the skill, runtime bootstraps automatically; layered policy and local project profiles |

## Quick start

Node.js 22+ is required (tested on 26; CI: 22/24/26), there are no external dependencies.

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

Documentation:

- [ROUTER.md](ROUTER.md) — protocol for the agent;
- [catalog/routing/classifier-guide.md](catalog/routing/classifier-guide.md) — how to fill the slots;
- [docs/integration.md](docs/integration.md) — connecting to working projects;
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP, gateway and Skill Hub;
- [docs/architecture.md](docs/architecture.md) — architecture and decisions;
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — adding a mode.

## Installing plugins (user guide)

### OpenCode Desktop (ModeSmith GUI plugin)

Requirements: Node.js 22+, `git` in `PATH` and GitHub access on first install (or an existing runtime). Verified on OpenCode Desktop 2.3.x.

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

2. **What the installer does:** copies `gui-experimental.cjs` and `package.json` to `~/.config/opencode/plugins/modesmith`; writes `~/.modesmith/opencode-plugin.json` (`root`, `target`, `skillsDir`); installs `modesmith-router` to `~/.config/opencode/skills/modesmith-router/SKILL.md`; by default keeps the native `modesmith/` catalog minimal (route skills are loaded on demand via MCP `get_skill` to save tokens); `--all-skills` also copies verified ModeSmith skills to `~/.config/opencode/skills/modesmith/<id>/SKILL.md` for native auto-discovery; if no runtime exists, clones `~/.modesmith/runtime` from pinned tag `bb-plugin/v0.1.22` (needs `node` and `git`; optional env: `MODESMITH_NODE`, `MODESMITH_GIT`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`, `MODESMITH_REPO_REF`, `OPENCODE_CONFIG`, `OPENCODE_SKILLS_DIR`).

3. **First run:** fully close and reopen OpenCode Desktop (or click Reload for `modesmith` in Extensions → Plugins) and run `opencode reload`. A `ModeSmith ON`/`OFF` button appears above the composer. Click opens the menu: toggle the `modesmith` MCP server, approve pending requests and **“Update plugin from GitHub”**. Command palette entries «ModeSmith: toggle ON/OFF», «ModeSmith: check status», «ModeSmith: update plugin from GitHub» and the slash command `/modesmith on|off|update|status|pending` are also available. On `ModeSmith !`, hover the pill for the error text and check `~/.local/share/opencode/log/opencode.log` plus the OpenCode window log.

4. **Updating from GitHub:** choose **“Update plugin from GitHub”**. The plugin downloads `gui-experimental.cjs`, `package.json` and `SKILL.md` from `raw.githubusercontent.com/Trexx228/modesmith/main`, validates syntax and manifest, atomically replaces installed files (rolling back on failure) and syncs skills. Restart OpenCode or run Reload afterwards. Alternatively rerun `install.mjs` (idempotent). Installer flags: `--dry-run`, `--root <root>`, `--target <dir>`, `--skills-dir <dir>`, `--all-skills`, `--no-bootstrap`; uninstall by removing the plugin directory and `modesmith-router`, then `opencode reload` (and run `node src/cli.mjs disconnect opencode` if needed).

### BB (ModeSmith adapter)

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

Or from a local checkout: `bb plugin install path:<modesmith-root> --plugin modesmith`. Open the **ModeSmith** page in the BB sidebar: Project shows MCP/profile/skills readiness, Approvals lists pending requests, Diagnostics shows runtime version and the **Update runtime** button (updates `~/.modesmith/runtime` from `origin/main`). If runtime is missing, the BB plugin clones pinned tag `bb-plugin/v0.1.22`.

## How to use it now

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor --project <id> --root <path>
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs capabilities [--root <dir>]
node src/cli.mjs phase show [--root <dir>]
node src/cli.mjs phase set <plan|build> [--root <dir>]
node src/cli.mjs status [--root <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs transition --task <id> --to <mode> --reason "<reason>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs secrets init|set <name>|list|remove <name> [--vault <file>]
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs task pending
node src/cli.mjs task prune --older-than-days 30 [--apply]
node src/cli.mjs preferences show
node src/cli.mjs setup plan --root <path>
node src/cli.mjs setup apply --root <path> [--apply] [--connect]
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode [--root <dir>] [--dry-run] [--all]
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs skills ensure --query "<text>" [--target "<text>"] [--repo owner/repo --path <dir> --ref <sha>]
node src/cli.mjs skills acquire --repo owner/repo --path <dir> --ref <sha> --target "<text>"
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs serve [--host 127.0.0.1] [--port 3737] [--root <dir>]
```

`plan` is a read-only mode for Plan mode: it returns the route, documents and questions, but writes nothing and does not issue a `routeId`. `route --save`/`route_task` — Build: creates a task and issues a `routeId`, which is required by the action gateway.

All commands print JSON. Errors are also printed as JSON (`{ "ok": false, "error": { "code", "message" } }`).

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
- HTTP JSON-RPC: `node src/cli.mjs serve --host 127.0.0.1 --port 3737 --root <project> --project <id>`;
- `GET /health`, `POST /mcp`; a non-loopback bind requires `AGENT_MODES_MCP_TOKEN`;
- tools: `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`, `search_skills`, `ensure_skill`, `acquire_skill`.

Details are in [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md).

**BB and OpenCode plugins.** For BB: `bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith` (or `bb plugin install path:<repo> --plugin modesmith`) — configures MCP, adds the ModeSmith composer toggle and the `modesmith-router` skill; if there is no checkout, the runtime is cloned into `~/.modesmith/runtime`. For OpenCode Desktop: `node integrations/opencode-plugin/install.mjs` installs the GUI toggle and `modesmith-router` skill and bootstraps the runtime when needed; by default the native `modesmith` catalog stays minimal (skills are loaded by route via MCP `get_skill`), while `--all-skills` or `skills sync opencode --all` enables full native sync; `disconnect opencode` removes that managed directory. `plan_task`/`route_task` return `decision.skills`: bundled mode skills plus the user's local skills (`~/.modesmith/skills`) matched to the task context; the agent must load them via `get_skill({ id, routeId })` before edits: the `write_file`/`exec_command` gateway returns `SKILL_NOT_LOADED` until every route skill is loaded, and `skillGap` is returned when none match. Details: [integrations/bb-plugin/README.md](integrations/bb-plugin/README.md) and [integrations/opencode-plugin/README.md](integrations/opencode-plugin/README.md).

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
| `course-production` | From sources to learning material, rewrite and packaging | guarded | project | `content` |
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

`android`, `web`, `desktop`, `data`, `content`, `digital-marketing`, `ecommerce`, `editorial`, `node-cli`, `office`, `publishing`, `engineering`, `finance`, `legal`, `health`, `marketing`, `management`, `creative` — in `catalog/packs/<id>/PACK.md`. The pack is selected by the project area (`areas[].qualityPacks`); if the area is not defined — by the project's `qualityPacks`; for modes with `relevantPacks` (e.g. `course-production` → `content`) the selection is narrowed to the relevant packs.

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

Guards are defined in `project.guards` and checked by the script: input guards — during routing (otherwise `project_guard_input`), evidence guards — during `advance` (added to the stage's `requiredEvidence`). Connecting a real project is described in [docs/integration.md](docs/integration.md).

## State, evidence and approvals

The file `.agent/modes/tasks/<id>.json` stores status, mode, stage, area, packs, permissions, approvals, inputs, assumptions, decisions, evidence, history, `routeId` and the clarification counter.

**Evidence.** `advance` checks not only the presence of keys but also the content:

- a string — at least 8 characters and not "ok/done/finished";
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }`;
- `{ "type": "file", "path": "..." }` — a file inside `--root`, size and SHA-256 are stored;
- `{ "type": "url", "url": "https://..." }`, `{ "type": "text", "text": "..." }`.

**Approvals.** `approve` writes a permission to the task journal. A transition with `requiresApproval: true` requires `--approved` and a one-time `--grant <approval.id>`. For `write_file` in projects with an owner gate or write approval, an `approve` with `action: "write"` and a covering `scope` is required.

**Transitions.** Allowed only per `catalog/routing/transitions.json`; approval and grant, required inputs of the target mode (`MISSING_REQUIRED_INPUT`), area (`AREA_REQUIRED`) and project guards are checked. Missing inputs are passed via `--input key=value`.

**Decision log.** When tasks are saved, `route-log.jsonl` is written: time, taskId, project, status, mode, reason, clarification kind, confidence. The phrase text and secrets do not go there.

## Standalone runtime: phases, policy, sandbox, secrets

These capabilities allow using ModeSmith in an ADE without its own Plan/Build, sandbox, secrets and policies. The guarantees apply to actions passing through ModeSmith MCP tools.

### Plan / Build phases and environment check

- First run `node src/cli.mjs capabilities --root <project>`: BB (thread, permissionMode, interactions, provider capabilities), OpenCode, sandbox and vault are checked. The result is an `owner` + `mode` matrix (`native` / `adapter` / `fallback` / `unavailable`).
- If the phase is managed by BB/OpenCode, `phase show` returns `external: true` and the owner, and `phase set` is rejected with `PHASE_MANAGED_EXTERNALLY`; Plan/Build are switched by the environment's means. An external phase can be reported via `AGENT_MODES_PHASE=plan|build`; with an unknown phase ModeSmith works fail-closed by default. If the environment itself guarantees Plan/Build and delegation is needed, set `"phase": { "unknownExternal": "allow" }` in `.agent/modes/policy.json` (default `block`; an explicit external `plan` is always blocked).
- Built-in fallback: the phase is stored in `.agent/modes/phase.json`, default `plan`; the user switches it with `phase set build` / `phase set plan`. There is no MCP tool for changing the phase, and writing to `.agent/modes/**` is forbidden by policy.
- In **Plan** read-only tools are allowed: `plan_task`, `get_task`, `list_tasks`, `search_skills`, `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`.
- In **Build** additionally available: `route_task`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`, `acquire_skill`, `ensure_skill` with a source. Every mutating call still requires a valid `routeId` and the mode's permissions.
- Limitation: if the environment does not report the current phase (e.g. OpenCode without an observable signal), set `AGENT_MODES_PHASE=build` for a Build session; without an explicit build, mutating MCP tools are blocked, even if the environment has already allowed changes.

### Project policy

The built-in policy is extended by `.agent/modes/policy.json`:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "allowUnsandboxed": false,
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": []
  },
  "sandbox": { "backend": "auto", "image": "node:20-bookworm-slim", "network": "none", "workspaceWritable": false },
  "secrets": { "allow": ["*"] }
}
```

- The policy checks reads and writes by path, `exec` commands, secret names and sandbox parameters.
- `list_dir` and `search_files` do not show or index files whose reading is forbidden.
- By default reading `.env`, keys and `.ssh` is forbidden, writing to `.git/**` and `.agent/modes/**` is forbidden.

### Tool gateway and `exec_command`

- `write_file` requires Build, `routeId`, `write` permission, policy allow, a path inside the root and a write approval if the project requires it.
- `exec_command` runs **only a named command from `project.commands[commandId]`** — the agent cannot pass an arbitrary shell string.
- Requirements: Build, `routeId`, `local-exec` permission, policy allow. In projects with an owner gate or `local-exec`/`test`/`build` approval, an `approve` with `action: "local-exec"` and `scope: "<commandId>"` or `"*"` is required.
- Secrets are passed in `secrets: ["NAME"]`, taken from the vault and substituted into the process environment; in output and task history the values are replaced with `***`.
- Returns `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated`, `sandbox`, `isolation`; a `gateway_exec` event is written to the task history (secret names, not values).

### Sandbox

- `detectSandboxBackend` checks `docker`/`podman` (`info --format`).
- Container flags generated: `--rm`, `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, tmpfs `/tmp`, mounting only the project root at `/workspace` as `:ro` by default (`:rw` only when `sandbox.workspaceWritable: true`), `--network none` (or `bridge` if allowed by policy), secrets passed by name via `-e NAME`.
- If the container backend is unavailable, the run is rejected with `SANDBOX_UNAVAILABLE` unless `exec.allowUnsandboxed: true` is explicitly enabled in policy. Host mode is marked `isolation: "none"` and `sandbox: "host"`.
- A real container launch has not been tested in the current environment; tests cover detection, argument building, the host runner with secret redaction, and refusal without permission.

### Secrets

- Default vault: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), AES-256-GCM encryption, key via scrypt from `MODESMITH_VAULT_PASSPHRASE`.
- CLI: `node src/cli.mjs secrets init`, `secrets set NAME` (the value is read from stdin and not printed), `secrets list` (names only), `secrets remove NAME`.
- There is no MCP tool for reading a secret value: the agent handles only names, the value is injected into the child process.
- Limitation: without an OS keychain the master phrase is kept in the process environment; strict protection requires running MCP without a native shell for the agent and a separate keychain adapter in the future.

## MCP, Plan/Build and the action gateway

- **Phase and Build:** `plan_task` does not write to disk, does not create a task and does not issue a `routeId`; `route_task` and other mutating tools are available only in the `build` phase (otherwise `BUILD_PHASE_REQUIRED`). `routeId` changes when transitioning to another mode and is reset on clarification/blocking.
- **Write gateway:** `write_file` requires Build, an active `routeId`, the mode's `write` permission, policy allow, a path inside the project root (no `..` or symlinks) and a write approval if the project requires it. Errors: `BUILD_PHASE_REQUIRED`, `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `PATH_OUTSIDE_ROOT`.
- **Command gateway:** `exec_command` runs only `project.commands[commandId]` in a container (docker/podman) or in host mode with `isolation: "none"` under explicit `exec.allowUnsandboxed: true`; requires Build, `routeId`, `local-exec` permission, policy allow and a `local-exec` approval with an owner gate. Vault secrets are injected by name and redacted in the output.
- **Project binding:** the MCP context fixes the project at creation; a `project`/`proposal.project` with a different value is rejected with `PROJECT_MISMATCH`, without binding — `PROJECT_REQUIRED`. `write_file` additionally checks that the task belongs to the bound project.
- **Guarantee boundary:** "the agent cannot forget" works for actions passing through the gateway. ADE native write/shell tools must be disabled or also go through the gateway. Currently the gateway covers files, reading and named commands; network, deploy and arbitrary shell are on the roadmap.

## Skill Hub

`skills search/list` search the local store (`AGENT_MODES_SKILLS_DIR` or `~/.modesmith/skills`). `skills ensure/acquire` and the MCP tools `ensure_skill/acquire_skill` can download a skill from GitHub:

1. pin the commit SHA for `ref`;
2. take only blob files inside the specified path (limits: 40 files, 200 KB/file, 1.5 MB total);
3. write to quarantine and **do not execute** the content;
4. check safety with a static scanner (pipe-to-shell, credentials, destructive commands, prompt injection, binaries, package installation, dynamic execution);
5. determine the license (auto allowlist: MIT, Apache-2.0, BSD-2/3, ISC);
6. check target fit against `target` by `SKILL.md` (lexical baseline);
7. `verified` — install into the active store; `needs_approval` — leave in quarantine; `rejected` — do not activate.

Without network only already installed/cached skills work; a new skill cannot be downloaded from GitHub. In MCP, `acquire_skill` and `ensure_skill` with `source` require the Build phase and an active `routeId`.

`plan_task` and `route_task` return bundled mode skills and local user skills from the store (`skillsDir` / `~/.modesmith/skills`) that lexically match the task context (`contextMatch: true`) in `decision.skills`; when no local skill matches, `skillGap` provides the search protocol.

Verified skills are synced into OpenCode's native skills directory only with the opt-in flag `--all` (`skills sync opencode --all`, or `connect opencode` with `nativeSkills: "all"` / `MODESMITH_NATIVE_SKILLS=all`): `<opencodeSkillsDir>/modesmith/<id>/SKILL.md`. By default the native catalog stays minimal to save context; route skills are loaded on demand via MCP `get_skill`. `disconnect opencode` removes only the managed `modesmith/` directory. The `docs-update` mode now includes the bundled `technical-documentation` skill (README structure, translation sync, link and command checks). For creating custom skills by ModeSmith rules, the bundled `skill-authoring` skill is available (v2 standard, `record.json`, references, linter), optional in `docs-update` and `process-quality-review`. The gateway is fail-closed: `route_task` stores `requiredSkills`, and `write_file`/`exec_command` return `SKILL_NOT_LOADED` until all of them are loaded via `get_skill({ id, routeId })`; `transition_task` resets loaded skills. `catalog/skills/` also includes 61 verified external skills pulled from GitHub at pinned commit SHAs (Anthropic, obra/superpowers, Matt Pocock, github/awesome-copilot, wshobson/agents) and 46 ModeSmith original skills (27 internal and 19 MIT marketing skills); the article flow adds `article-craft`, `human-voice` and `editorial-critique` for angle, dossier, format, human-voice and rubric-based review; sources and licenses are listed in `catalog/skills/README.md`.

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

Each method contains: purpose, when to apply and when not to apply, steps, antipatterns, quality criteria, `authorityIds`, risk, status and revision dates (`addedAt`, `reviewedAt`, `reviewDueAt`, `reviewedBy`, `notes` history). `methods due` shows overdue revisions; `methods review` updates the review date, next date and status. MCP tools `list_methods`, `search_methods`, `get_method`, `methods_due` are available in Plan and Build as read-only.

Modes are linked to methods via `methodRefs`: `plan`, `route`, `task advance`, `transition` and task continuation return `decision.methods` / `methods` — a compact set of steps, antipatterns and quality criteria for the current stage. `validate` checks that all mode references point to existing methods. The full method card can be obtained via `get_method` or `methods show`.

Statuses: `active`, `stale`, `deprecated`, `draft`. Initial curation is marked `reviewedBy: "baseline-curation-v0.5"`; for high-risk domains (security, law, medicine, finance, engineering) additional expert review is required before using it as the sole basis for decisions.

## Classifier eval

- `eval/cases.json` - 291 labeled phrases (including multilingual en/hi/zh; partly generated from the matrix, needs expansion with live queries).
- `npm run eval` — checks router decisions against reference cards, including follow-up answers to clarifications.
- `npm run eval:classifier -- --predictions predictions.json` — evaluates cards the model built from phrases: accuracy of `action`/`object`/`area`, decisions, `unsafeAutoProceed`, `overClarification`, missed predictions.
- File format: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` or an array `[{ "id": "...", "proposal": {...} }]`.
- `catalog/routing/classifier-guide.md` — examples, counterexamples and confidence calibration.

## Environment variables

- `AGENT_MODES_HOME` — library root;
- `AGENT_MODES_PROJECT` — project id;
- `AGENT_MODES_TASKS_DIR` — state directory;
- `AGENT_MODES_SKILLS_DIR` — Skill Hub directory;
- `AGENT_MODES_MCP_TOKEN` — bearer token for HTTP MCP;
- `GITHUB_TOKEN` — optional GitHub API token;
- `MODESMITH_VAULT_FILE` — path to the encrypted vault (default `~/.modesmith/vault.json`);
- `MODESMITH_VAULT_PASSPHRASE` — vault master phrase (minimum 8 characters);
- `MODESMITH_SANDBOX_BACKEND` — `auto|docker|podman|none` to select/disable the sandbox backend.

## Repository structure

```text
ROUTER.md                     agent protocol
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
src/
  cli.mjs                     CLI
  registry.mjs                registry validation, detectProject, doctor, init-project
  router.mjs                  pure routing logic
  evidence.mjs                evidence validation and normalization
  gateway.mjs                 routeId, requireActiveRoute, write_file gateway + policy check
  capabilities.mjs            environment capability check (BB/OpenCode) and native/adapter/fallback matrix
  phase.mjs                   Plan/Build: external owner or fallback phase.json
  policy.mjs                  path, command, secret and sandbox policy
  sandbox.mjs                 docker/podman detection, container args, host runner, redaction
  secrets.mjs                 AES-256-GCM secrets vault
  skills.mjs                  Skill Hub: search, GitHub download, scanner, license, quarantine
  mcp.mjs                     MCP JSON-RPC (stdio/HTTP) and tools: plan/route/tools/exec/secrets
  tasks.mjs                   state, planTask, stages, transitions, approvals, route-log
  methods.mjs                 methods library, search, revision report, review
  util.mjs                    errors and utilities
catalog/
  methods/taxonomy.json       map of 18 domains
  methods/<domain>/pack.json  domain methods (114 in total)
  authorities/sources.json    registry of 110 authoritative sources and schools
  modes/<id>/                 mode.json + MODE.md (52 modes)
  packs/<id>/                 pack.json + PACK.md (18 packs)
  projects/demo-*.json        synthetic demo profiles for examples and tests
tests/router.test.mjs         unit and CLI tests
eval/cases.json               labeled phrases and reference decisions
eval/run.mjs                  router decision eval
eval/classifier.mjs           classifier eval based on predictions
docs/                         architecture, adding a mode, integration, MCP/gateway/Skill Hub
```

## Checks

- `npm test` — 112 tests: matrix, confidence and risk, clarifications and round limit, areas, required inputs, project guards, state, structured evidence, transitions and grant journal, detectProject/init-project, doctor, classifier eval, CLI, Plan/routeId, write gateway and policy, project binding and AGENT_MODES_PROFILE, MCP JSON-RPC/HTTP and stdio, Skill Hub (fake GitHub fetch), phases/policy and external phase, capability detection and BB adapter, route fuzz, secrets vault, sandbox arguments and host runner, MCP `exec_command`, methods library and revision.
- `npm run eval` - 291 scenarios (295 checks); `unsafeAutoProceed` and `overClarification` must be 0.
- `node src/cli.mjs validate` — registry integrity.
- `node src/cli.mjs doctor --project <id> --root <path>` — existence of area paths in the real repository.
- `npm run check` — validate + test + eval + `check:cjs`.
- `npm run typecheck` — TypeScript check for the BB plugin (after `npm --prefix integrations/bb-plugin ci --ignore-scripts`); `npm run release:check` — root zero-deps, workflow sync, runtime pin, BB plugin manifest and (when `bb` is installed) build/publish-check.

## Target architecture and roadmap

Status as of 2026-12-23 and the detailed gap analysis are in [docs/release-review.md](docs/release-review.md). Some directions below are already implemented (BB/OpenCode plugins, installer and runtime bootstrap, context skills), while some limitations are stale; the current P0/P1/P2 list is in the report. Everything else below is **discussed directions that are not yet implemented** and is not part of the current 0.16.1 behavior.

### 1. Portable software and auto-discovery

Goal: the software can live anywhere, and the agent finds it through one thin anchor.

- **Bootstrap installer/launcher**: a thin permanent `modesmith` command in PATH or an MCP connection; the library itself — in any directory.
- **Installation registry** (`~/.modesmith/...`): the launcher knows where the active version lives and can switch/pin a version.
- **Project lookup**: the `.agent/modes/project.json` marker stores an alias/version, not an absolute path; the project remains portable.
- **`locate`/`status` commands**: show which installation, library, project, profile and configuration are actually in use.
- **Trust check**: software found by path is verified against a manifest/version/source before launch.

### 2. Agent-driven initial setup and tuning

Goal: the user does not edit configs by hand; the agent guides setup through a dialogue, but a deterministic engine applies the changes.

- **Setup plan**: the agent collects intent, proposes a structured plan (library path, project profile, state directory, Skill Hub, MCP connection), shows it and applies it after confirmation.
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
| User | personal preferences | language, status verbosity, Skill Hub directory, auto-install |
| Server | shared policies and catalog | allowed skill sources, licenses, audit, retention |

Rule: **preferences** are overridden by a closer level, **policies and prohibitions** — by a stricter/higher one; the user and session cannot relax a server or project prohibition. `status` shows the effective value and source of each parameter.

### 4. User-friendly interface

- Chat instead of CLI: the agent calls tools itself, the user writes tasks in plain words.
- Short status line: project, mode, stage, checks.
- Clarifications — one question with 2–4 clear options without internal names.
- Approvals — cards with a clear description of consequences; the approvals journal is kept automatically.
- Clear errors with a next action instead of JSON codes for the user.

### 5. Server, offline and synchronization

- Local mode is the primary one: stdio MCP/CLI, files/SQLite, local Skill Hub.
- Server is optional: a shared catalog of verified skills, team policies, audit, approvals sync, centralized MCP.
- Offline: installed skills and the policy cache work; a new skill from GitHub is unavailable without network, the request is queued or rejected with a clear message.

### 6. Extending the gateway and compositions

- The gateway already covers `write_file` and `exec_command` for named profile commands; what remains is to extend the single principle `routeId + permission + approval` to network, deploy, publishing and production data.
- Strict mode in ADE: native mutating tools are disabled or proxied through the gateway.
- Full-cycle recipes: mode compositions (`webapp-fullcycle`: discovery → feature-delivery → security-review → release-gate; `content-from-books`; `security-audit-and-fix`).
- New atomic modes as requests repeat: e.g. `refactor`, `dependency-upgrade`.
- Eval expansion: 50–100+ real phrases from project history, shadow runs, metrics from `route-log`.

### 7. State and Skill Hub reliability

- Locking under concurrent calls, state version migrations, archiving and retention of completed tasks.
- Secrets are already redacted in `exec_command` output and do not get into history; what remains is to add an OS keychain adapter and secret scanning in evidence/tasks.
- Skill Hub: a manual smoke test on live GitHub, rate limit and token checks; extending the trust model (signatures, allowed publishers, local mirrors); semantic target-fit checking instead of the lexical baseline; an approval workflow for `needs_approval`.
- Sandbox: live check of docker/podman container launch, passing secrets without them appearing in argv, resource limits and proper killing of child processes on timeout.

## Current limitations

- **The methods library is initial curation**, not expert certification: 18 domains, 114 methods, 110 sources; high-risk domains need extra expert confirmation, revisions are manual (`methods review`/`due`).
- **Only demo profiles are public**: real projects keep profiles locally (`.agent/modes/profile.json`); writing to other repositories requires the owner's permission.
- **Approvals have no UI cards yet**: the MCP `approve_task` tool was removed; the agent creates a pending request with `request_approval` and the user confirms via `modesmith approve --task <id> --request <req-id> --action ... --scope ...` in the CLI. BB/OpenCode confirmation buttons are not implemented; if the agent has native shell access without strict mode, the approvals guarantee does not hold.
- **The gateway** covers `write_file`, read-only file tools and `exec_command` only for named profile commands; network, deploy, publishing, production data and ADE native tools bypassing the gateway are not controlled.
- **Sandbox**: docker/podman containers with timeout cleanup and process-tree kill; live Docker timeout is not in CI. Without a container, host mode requires explicit `exec.allowUnsandboxed: true`. Vault secrets ≥4 chars are checked in evidence, notes, approvals and `write_file`; there is no OS keychain adapter yet.
- **Skill Hub**: live GitHub import was checked manually (`npm run test:live`), CI uses fake fetch only; `targetFit` is a lexical baseline, not semantic proof; signatures/trusted publishers/mirrors and a `needs_approval` workflow are missing.
- **Eval**: 291 scenarios (295 checks), partly template-generated; it needs real user phrases, threshold calibration and guards for gaps like the missing `security-fix` case.
- **Plugins**: BB installs from git/path (`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`), OpenCode via `integrations/opencode-plugin/install.mjs`; runtime bootstrap is pinned to tag `bb-plugin/v0.1.22` and needs git/network on first run. OpenCode GUI API is experimental (verified on Desktop 2.3.0; when the API is missing the plugin loads as a no-op while CLI/settings keep working); BB marketplace: the `bb-plugin` topic and `bb-plugin/v0.1.22` tag are published (the `0.1.0` listing appeared in `report.json` at `2026-12-22T20:48:48Z`; `0.1.1`–`0.1.12` appear after marketplace indexing).
- **Still open**: automatic route-log retention policy (`audit archive` and `task prune` exist), plugin e2e in CI (live smoke is scheduled), `autoInstallSkills` is declarative. Implemented: auto-profile bootstrap (`AGENT_MODES_AUTO_PROFILE` / `autoProfile`), layered preferences (`preferences show`), `setup plan/apply`, `audit archive`, approval UI in OpenCode/BB (the BB panel discovers every project/workspace/worktree with `.agent/modes` and groups pending requests by project and path). Full report: [docs/release-review.md](docs/release-review.md).
