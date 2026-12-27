# ModeSmith 1.4.1

ModeSmith 1.4.1 is a cross-platform patch release for every supported
MCP-capable ADE: BB, OpenCode, Claude Code, Cursor, Codex, and generic/universal
clients. The core remains an ADE-agnostic stdio MCP server with zero runtime
dependencies; the BB, OpenCode, Claude Code and universal connectors are adapters
over the same routing, policy, gateway, evidence and skill engine. No contract
changes: the 23 original MCP tool schemas and `plugin.toml` contract `1.22` are
unchanged, and the additive tool snapshot remains 34 tools.

## Fixes

- **Self-healing runtime updates (BB adapter and shared runtime updater):** a
  leftover `runtime.previous` backup from an interrupted update no longer stops
  updates with a manual-recovery error. When the current runtime passes selftest,
  the stale backup is discarded automatically. When the current runtime is
  broken, it is restored automatically from `runtime.previous` and the update
  continues. If restoration itself fails, the backup is preserved and clicking
  **Update runtime** again retries the automatic restore — no manual file moves
  are required. The updater still verifies the pinned commit, refuses local
  tracked changes, and runs selftest with a minimal environment.
- **Clearer BB status badges:** the English `Degraded` badge is replaced with the
  Russian «Требует внимания», and the misleading «Строгий режим ожидает
  подключения» badge is removed. The «Строгий режим» badge appears only when
  strict rules are actually connected.
- **Stale heartbeats no longer mark MCP as degraded:** heartbeat processes from
  an older build remain visible as diagnostic warnings, but they no longer turn
  `mcp-status` into `ok: false` and no longer trigger a false degraded state in
  BB or OpenCode adapters. Hard failures remain failures: a missing `cli.mjs` in
  the configured command or an unconfigured MCP still fail closed.
- **CHANGELOG integrity:** repaired the duplicated heading/section in the 1.4.0
  history that came from commit `60fc91c`, and added a changelog structure guard
  to `release:check` (one top heading, no embedded fragments, unique version
  headings in descending semver order, heading present for the current version)
  so the regression cannot ship again.

## Upgrade guide (1.4.0 -> 1.4.1)

- **Versions:** root `1.4.1`, BB plugin `1.4.1`, OpenCode plugin `1.4.1`,
  Claude Code plugin manifest `1.4.1`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.4.1`.
  `RUNTIME_COMMIT = 9c9b3abb9b35a505776de879d5744a8a4dd6829e` (prepare-release code commit, pinned in the
  follow-up pin commit); the annotated release tag is placed on the release merge
  commit. `integrations/opencode-plugin/checksums.json` is recalculated for the
  release.
- **Any client:** no MCP tool schema changes and no client is mandatory for
  another. Update the adapter(s) you use: BB plugin runtime update (heals leftover
  backups automatically), OpenCode installer or startup auto-update, Claude Code
  marketplace/plugin, Cursor/Codex/generic `connect`, or
  `integrations/universal-plugin/install.mjs`.
- **Stale MCP processes:** existing threads still need a client/thread restart
  to pick up a newer build; this is diagnostic guidance and no longer marks the
  MCP status as degraded.

## Verification

- `node src/cli.mjs validate` — registry and schemas valid.
- `npm run check` — 334 tests (320 pass, 14 live-container tests gated by env;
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
