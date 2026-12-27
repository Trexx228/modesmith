# ModeSmith 1.4.0

ModeSmith 1.4.0 is a cross-platform minor release for every supported MCP-capable
ADE: BB, OpenCode, Claude Code, Cursor, Codex, and generic/universal clients. The
core is an ADE-agnostic stdio MCP server with zero runtime dependencies; the BB,
OpenCode, Claude Code and universal connectors are adapters over the same
routing, policy, gateway, evidence and skill engine. No OpenCode-only component
is required by the core. The 23 original MCP tool schemas and `plugin.toml`
contract `1.22` remain unchanged; additive tools extend the contract snapshot
from 26 to 34.

## Highlights

- **Cross-platform adapters:** the same router, policy, gateway, evidence and
  catalog work across BB, OpenCode, Claude Code, Cursor, Codex, and generic
  JSON/TOML clients. Updated `modesmith-router` guidance in the repository,
  OpenCode and BB plugin copies; added publish/deployment guidance for secrets
  through environment/vault without reading `.env`. The universal plugin
  remains the single cross-platform installer and adapter.
- **Context economy and navigation:** additive read-only `read_range`,
  `search_regex`, `project_map` and `search_snippets`; streaming range reads,
  dynamic hints from `read_file`/`search_files`, compact stage briefings, and
  `edit_file` with conflict checks, backups and rollback. `search_regex` runs
  in a worker with a timeout and `SEARCH_TIMEOUT` instead of blocking the MCP
  event loop; line splitting has no phantom trailing line after the final newline.
- **Safe changes and evidence:** `preview_changes` dry-run and atomic
  `apply_changes` change sets with one list-scoped write approval,
  `changeSetId`, backups and `rollback --change-set`; `gateway_changes` audit
  events; write/edit failures restore the original file from backup, new files
  use `O_EXCL`, and restore failures return `RESTORE_FAILED` with backup
  retention. `rollbackLastWrite` uses symlink-safe `O_NOFOLLOW` writes.
  Machine evidence is reused only after the last write/rollback in the same
  stage; `verify_evidence` reflects `advance_task` checks and requires Build
  phase and project binding. Project profiles can opt in to
  `evidencePolicy.requireFreshAfterWrite` and `scanSecretPatterns`;
  `MODESMITH_POLICY_*` layers from the MCP runtime environment are honored by
  evidence verification and core `advanceTask`.
- **Local learning and evaluation:** local-only `~/.modesmith/learning` store,
  OpenCode history importer (metadata-only by default; optional
  `--with-text` with credential/path/JWT/cloud-token anonymization), MCP
  telemetry opt-in, `learn evaluate` / `learn suggest`, and
  `scripts/ab-benchmark.mjs`; nothing is sent to GitHub and no policy,
  approvals, strict mode or permissions are changed automatically.
- **Catalog and skills:** 117 skills (56 own, including `course-engagement`,
  `course-quality-rubric` and `lesson-design`), 57 modes, 114 methods;
  `course-production` has a quality stage/evidence; marketing mode methods are
  distributed by stage and standardised; method triggers, anti-patterns,
  evidence keys and catalog quality metrics were upgraded.
- **Security and reliability:** frozen 23 schemas, policy/containment and
  symlink protections, approval scope lists and reusable test/lint grants,
  structured `BUILD_PHASE_REQUIRED`, hash-chain audit coverage, secret
  redaction, timeout-bounded regex worker, input validation for read limits,
  and expanded regression tests including live Docker isolation scenarios.

## Upgrade guide (1.3.0 -> 1.4.0)

- **Versions:** root `1.4.0`, BB plugin `1.4.0`, OpenCode plugin `1.4.0`,
  Claude Code plugin manifest `1.4.0`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.4.0`.
  `RUNTIME_COMMIT = a2f61c1a6668e2c927dbc148eda0cf0bd89a580f` (prepare-release
  code commit, pinned in the follow-up pin commit); the annotated release tag
  is placed on the release merge commit. `integrations/opencode-plugin/checksums.json`
  is recalculated for the release.
- **Any client:** the 23 original MCP tools remain compatible. Update the
  adapter(s) you use: BB plugin runtime update, OpenCode installer or
  `connect opencode`, Claude Code marketplace/plugin, Cursor/Codex/generic
  `connect`, or `integrations/universal-plugin/install.mjs`. No adapter is
  mandatory for another.
- **Approvals/evidence:** existing tasks remain readable; new
  `evidencePolicy` checks are opt-in per project. `verify_evidence` no longer
  reports a `SKILL_NOT_LOADED` blocker that `advance_task` would not report;
  skills remain mandatory for gateway write/exec/deploy/publish/network actions.
- **Learning:** telemetry is disabled unless `MODESMITH_LEARNING=1`; imports
  and reports stay local. Remove the store with
  `node scripts/learn.mjs reset --yes`.

## Verification

- `node src/cli.mjs validate` — registry and schemas valid.
- `npm run check` — 332 tests (318 pass, 14 live-container tests gated by env;
  eval 500/500 scenarios, 504 checks; `check:cjs`).
- `node scripts/e2e-plugins.mjs` — plugin e2e checks green.
- `npm run smoke:opencode -- --require-opencode` — static checks and live
  OpenCode 2.6.7 plugin/server API smoke green.
- `MODESMITH_CONTAINER_LIVE=1 npm run test:container-live` — 14/14 live Docker
  isolation tests green.
- `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run release:check` — green before release PR.

Security and threat details: `docs/security-audit.md`, `SECURITY.md`,
`THREAT-MODEL.md`, `docs/adr/0003-1.0-contracts-and-scope.md`.
