# ModeSmith 1.3.0

ModeSmith 1.3.0 is a minor release focused on OpenCode 2.6.x integration:
strict tool enforcement, approval workflow ergonomics, safer OpenCode plugin
updates, compact MCP method output and lower context cost. The 23 original MCP
tool schemas remain frozen; the three additive tools from 1.2.0 keep the
contract snapshot at 26 tools. `plugin.toml` stays on contract `1.22`.

## Highlights

- **OpenCode plugin self-update:** the Desktop GUI plugin runs `autoUpdate` on
  startup in the background. It downloads only `checksums.json` when the
  installed files already match, updates files from the pinned release tag
  with SHA-256/structure/syntax checks and atomic rollback, and does not
  downgrade an equal-or-newer local install (for example from `main`).
  `MODESMITH_PLUGIN_AUTO_UPDATE=0` disables startup checks; manual **Update
  plugin from GitHub** remains available.
- **Strict gateway by default in OpenCode:** `connect opencode` and the
  installer enable strict deny rules for native
  `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`,
  write `AGENT_MODES_PHASE=build` and `OPENCODE=1` into the MCP environment,
  and auto-initialize the approval secret (from `MODESMITH_APPROVAL_SECRET` or
  a generated `approval.secret` beside `approval.json`, mode `0600`; `--dry-run`
  writes nothing). `--no-strict` and `install.mjs --no-connect` remain explicit
  opt-outs; BB `connect` keeps strict unless `--no-strict` is passed.
- **Runtime guards in the OpenCode server plugin:** `server.mjs` hides native
  tools whose effective agent permission is `deny` from the model request
  context (last-match-wins permission rules), and wraps the built-in `question`
  tool so headless/CI calls return an actionable text stub instead of failing
  the turn.
- **Approval ergonomics and safety:** approval scope accepts comma/space lists
  and consumes exact paths/commands one by one (single-element scopes remain
  one-shot). The `test` grant (`action: "test"` or `local-exec` with scope
  `test`) is reusable for `commandId="test"` within its routeId/stage and
  resets after the stage or route changes. `exec_command` accepts
  `local-exec`/`exec`/`command`/`commandId` aliases; `publish_command` /
  `deploy_command` and `exec_command` routing for `publish`/`deploy` are
  protected; `advance_task` reuses the last successful `gateway_exec` only
  since the last write/rollback; `BUILD_PHASE_REQUIRED` returns structured
  `error.details` with `retryable: false` and an operator action.
- **Feature delivery and auto-profile:** `feature-delivery` grants `deploy` and
  `publish` permissions and requires `publish` approval; auto-profile always
  adds named `publish`/`deploy` commands when `package.json` exists, and writes
  an initial `.agent/modes/policy.json` with `exec.allow` from profile commands.
- **Methods and MCP output cost:** `methods_due` reports one `HIGH_RISK_DRAFT`
  warning per method (no duplicate warning in `items[].policy`), and MCP
  `list_methods`/`search_methods`/`methods_due`/`get_stage_briefing` return
  compact cards/reports with `detail: "get_method"`; full method text is loaded
  via `get_method(id)`. `INVALID_PROPOSAL` lists allowed actions, objects and
  project areas in the message and in `error.details`.
- **Audit and BB plugin:** `route-log.jsonl` hash-chain events now cover
  approvals, gateway writes/rollbacks/exec/deploy/publish/network, stage
  advances, completions, transitions, cancellations and routing. The BB plugin
  header exposes the runtime version/commit and a single **Update runtime**
  button; misleading refresh buttons were removed.
- **CI and verification:** live container tests wait for Docker daemon
  readiness; docs include the live 1.2.0 validation report and updated
  security/threat models.

## Upgrade guide (1.2.0 -> 1.3.0)

- **Versions:** root `1.3.0`, BB plugin `1.3.0`, OpenCode plugin `1.3.0`,
  Claude Code plugin manifest `1.3.0`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.3.0`.
  `RUNTIME_COMMIT = 2cdc07433fb4941b0112f3772e6364f3ebd72c87` (prepare-release
  code commit, pinned in the follow-up pin commit); the annotated release tag
  is placed on the release merge commit. `integrations/opencode-plugin/checksums.json`
  is recalculated for the release.
- **OpenCode:** rerun `node integrations/opencode-plugin/install.mjs` or
  `node src/cli.mjs connect opencode --strict` to apply the expanded strict
  rules, phase env and approval auto-initialization. Update the plugin with
  **Update plugin from GitHub** or rerun the installer; Desktop may ask to
  **Enable plugin "ModeSmith"?** again after file hashes change. Existing
  `MODESMITH_APPROVAL_SECRET` continues to work; if it is absent, the CLI/UI
  approve reads the generated `approval.secret`.
- **Approvals:** existing approvals remain valid; `test` grants now stay
  reusable only inside their routeId/stage, so a new stage asks for a fresh
  confirmation. For multiple files/commands list exact scopes separated by
  commas instead of `"*"`.
- **MCP method consumers:** `list_methods`, `search_methods`, `methods_due` and
  `get_stage_briefing` now return compact method cards (`detail: "get_method"`);
  call `get_method(id)` when full steps, anti-patterns, criteria and
  authorities are needed.
- **BB plugin:** reinstall/update the plugin; **Update runtime** fetches the
  pinned commit and verifies `HEAD == expected commit`. Health/status remains in
  `~/.modesmith/bb-plugin-health.json`.
- **Claude Code / universal plugins:** update the marketplace/plugin or rerun
  the installer; the MCP server exposes the same 26 tools.

## Verification

- `node src/cli.mjs validate` - registry and schemas valid.
- `npm run check` - 296 tests (282 pass, 14 live-container gated skipped;
  eval 500/500 scenarios, 504 checks; `check:cjs`).
- `node scripts/e2e-plugins.mjs` - 102/102 checks.
- `npm run smoke:opencode -- --require-opencode` - static checks plus headless
  OpenCode 2.6.7 plugin/server API smoke.
- `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run release:check` - green before the release PR.
- CI matrix: Ubuntu and Windows x Node 22/24/26, plus `plugin`, `plugin-e2e`
  and `container-e2e` (Ubuntu).

Security and threat details: `docs/security-audit.md`, `SECURITY.md`,
`THREAT-MODEL.md`, `docs/adr/0003-1.0-contracts-and-scope.md`.
