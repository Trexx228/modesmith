# ModeSmith 1.4.3

ModeSmith 1.4.3 is a cross-platform patch release for every supported
MCP-capable ADE: BB, OpenCode, Claude Code, Cursor, Codex, and generic/universal
clients. The core remains an ADE-agnostic stdio MCP server with zero runtime
dependencies; the BB, OpenCode, Claude Code and universal connectors are equal
adapters over the same routing, policy, gateway, evidence and skill engine. The
23 original MCP tool schemas and `plugin.toml` contract `1.22` are unchanged;
the additive snapshot remains 34 tools.

## Fixes

- **Windows lock contention retry:** `withFileLock` now treats `EPERM`,
  `EACCES` and `EBUSY` from `open(lockFile, "wx")` on Windows as normal
  contention (a lock file can be pending-delete between processes) and retries
  with backoff until `MODESMITH_LOCK_TIMEOUT_MS` instead of failing with
  `INTERNAL_ERROR` (exit 3). This fixes the intermittent Windows Node 22
  parallel `route --save` failure. Added `isLockContentionError`, an
  injected-`EPERM` retry test, child output in the parallel route assertion,
  and a 50-pair stress run (0 failures).
- **F1 fail-closed isolation integration test:** full MCP gateway
  `exec_command` with `exec.isolation: "docker"` and an unreachable Docker
  daemon (`DOCKER_HOST=tcp://127.0.0.1:1`) returns `CONTAINER_REQUIRED`,
  never runs the command on the host, does not consume the approval grant, keeps
  the task active and writes no `gateway_exec` history.
- **Localized READMEs and banners:** `README.zh.md` and `README.hi.md` now
  match the concise English/Russian first-screen structure, include the missing
  secrets/gateway bullet, and use accurate neutral translation banners (full
  reference currently in English `docs/reference.md`, full localized reference
  translation not yet complete; no link to a closed tracker).

## Upgrade guide (1.4.2 -> 1.4.3)

- **Versions:** root `1.4.3`, BB plugin `1.4.3`, OpenCode plugin `1.4.3`,
  Claude Code plugin manifest `1.4.3`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.4.3`.
  `RUNTIME_COMMIT = 624c195828e02ef3d33e9b32be66d09cbb9694eb` (prepare-release code commit, pinned in the
  follow-up pin commit); the annotated release tag is placed on the release merge
  commit. `integrations/opencode-plugin/checksums.json` is recalculated for the
  release.
- **Any client:** no MCP tool schema changes and no client is mandatory for
  another. Update the adapter(s) you use: BB plugin runtime update/update from the
  release, OpenCode installer or startup auto-update, Claude Code
  marketplace/plugin, Cursor/Codex/generic `connect`, or
  `integrations/universal-plugin/install.mjs`.

## Verification

- `node src/cli.mjs validate` — registry and schemas valid.
- `npm run check` — 336 tests (322 pass, 14 live-container tests gated by env;
  eval 500/500 scenarios, 504 checks; `check:cjs`).
- `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run release:check` — green before release PR.
- `node scripts/e2e-plugins.mjs` — plugin e2e checks green.
- `npm run smoke:opencode -- --require-opencode` — static checks and live
  OpenCode 2.6.7 plugin/server API smoke green.

Security and threat details: `docs/security-audit.md`, `SECURITY.md`,
`THREAT-MODEL.md`, `docs/adr/0003-1.0-contracts-and-scope.md`.
