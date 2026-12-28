# ModeSmith 1.4.4

ModeSmith 1.4.4 is a cross-platform patch release for every supported
MCP-capable ADE: BB, OpenCode, Claude Code, Cursor, Codex, and generic/universal
clients. The core remains an ADE-agnostic stdio MCP server with zero runtime
dependencies; the BB, OpenCode, Claude Code and universal connectors are equal
adapters over the same routing, policy, gateway, evidence and skill engine. The
23 original MCP tool schemas and `plugin.toml` contract `1.22` are unchanged;
the additive snapshot remains 34 tools.

## Fixes

- **Development commands are no longer blocked by the approval gate:**
  `exec_command` runs named `project.commands[commandId]` entries explicitly
  allowed by `policy.exec.allow` without a separate `approve`, even when the
  project enables `ownerGate` or still lists legacy `test`/`build` entries in
  `approvalPolicy.requiresApprovalFor`. Projects that want per-command
  approvals opt in explicitly with
  `requiresApprovalFor: ["local-exec"]`; `deploy_command` and
  `publish_command` still always require their own one-time approvals.
  `policy.exec.allow` remains fail-closed (empty by default), and Build,
  `routeId`, mode permission, policy, skill, secret-redaction and isolation
  gates are unchanged. Auto-profiles created by `init-profile` no longer add
  `test`/`build`; demo owner-gate profiles explicitly include `local-exec`.
  Router instructions, mode boundaries, docs and tests were updated, including
  a negative guard that a command absent from `exec.allow` still fails with
  `POLICY_DENIED` and an explicit `local-exec` opt-in still returns
  `APPROVAL_REQUIRED`.

## Upgrade guide (1.4.3 -> 1.4.4)

- **Versions:** root `1.4.4`, BB plugin `1.4.4`, OpenCode plugin `1.4.4`,
  Claude Code plugin manifest `1.4.4`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.4.4`.
  `RUNTIME_COMMIT = 1f96efa0af55e1e988e8947b5446cf2795e6b186` (prepare-release code commit, pinned in the
  follow-up pin commit); the annotated release tag is placed on the release merge
  commit. `integrations/opencode-plugin/checksums.json` is recalculated for the
  release.
- **Existing project profiles:** no change is required for routine development
  commands already listed in `policy.exec.allow`. If a project wants
  `exec_command` to require a user approval, add `"local-exec"` to
  `approvalPolicy.requiresApprovalFor` in `.agent/modes/profile.json`.
- **Any client:** no MCP tool schema changes and no client is mandatory for
  another. Update the adapter(s) you use: BB plugin runtime update/update from the
  release, OpenCode installer or startup auto-update, Claude Code
  marketplace/plugin, Cursor/Codex/generic `connect`, or
  `integrations/universal-plugin/install.mjs`.

## Verification

- `node src/cli.mjs validate` — registry and schemas valid.
- `npm run check` — 337 tests (323 pass, 14 live-container tests gated by env;
  eval 500/500 scenarios, 504 checks; `check:cjs`).
- `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run release:check` — green before release PR.
- `node scripts/e2e-plugins.mjs` and OpenCode smoke — clean adapter checks.

Security and threat details: `docs/security-audit.md`, `SECURITY.md`,
`THREAT-MODEL.md`, `docs/adr/0003-1.0-contracts-and-scope.md`.
