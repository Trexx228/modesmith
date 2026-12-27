# ModeSmith 1.4.2

ModeSmith 1.4.2 is a cross-platform patch release for every supported
MCP-capable ADE: BB, OpenCode, Claude Code, Cursor, Codex, and generic/universal
clients. The core remains an ADE-agnostic stdio MCP server with zero runtime
dependencies; the BB, OpenCode, Claude Code and universal connectors are equal
adapters over the same routing, policy, gateway, evidence and skill engine. The
23 original MCP tool schemas and `plugin.toml` contract `1.22` are unchanged;
the additive snapshot remains 34 tools.

## Fixes

- **Client-neutral BB plugin UI:** replaced the remaining OpenCode-centric labels
  in the BB ModeSmith page with neutral ModeSmith MCP labels — «ModeSmith MCP»
  (health row and diagnostics), «Не удалось подключить ModeSmith MCP», «ModeSmith
  MCP подключён. Новые треды подхватят настройки.» and «Изменения применяются к
  новым тредам.». The UI no longer names OpenCode as the only client; the core and
  the BB, OpenCode, Claude Code, Cursor, Codex and universal/generic adapters
  remain equal.
- **Client-neutral BB CLI and metadata:** `bb modesmith connect|disconnect`
  summaries/messages, dispose logs and the BB plugin package description no
  longer say MCP configuration is OpenCode-only. Documentation clarifies that
  OpenCode is one supported adapter alongside the others.
- **Regression guard:** `tests/ops.test.mjs` now asserts that the BB page source
  contains no `OpenCode` labels and keeps the neutral ModeSmith MCP strings, so
  OpenCode-centric UI text cannot return unnoticed.
- **Carried forward from 1.4.1:** self-healing runtime updates for leftover
  `runtime.previous` backups, non-degrading stale heartbeat warnings, clearer BB
  status badges, repaired `CHANGELOG.md` and changelog structure guard in
  `release:check`.

## Upgrade guide (1.4.1 -> 1.4.2)

- **Versions:** root `1.4.2`, BB plugin `1.4.2`, OpenCode plugin `1.4.2`,
  Claude Code plugin manifest `1.4.2`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.4.2`.
  `RUNTIME_COMMIT = cd8d47e88dc102e7fd11e231e23ae91318236a00` (prepare-release code commit, pinned in the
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
- `npm run check` — 334 tests (320 pass, 14 live-container tests gated by env;
  eval 500/500 scenarios, 504 checks; `check:cjs`).
- `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run release:check` — green before release PR.
- `node scripts/e2e-plugins.mjs` — plugin e2e checks green.
- `npm run smoke:opencode -- --require-opencode` — static checks and live
  OpenCode 2.6.7 plugin/server API smoke green.

Security and threat details: `docs/security-audit.md`, `SECURITY.md`,
`THREAT-MODEL.md`, `docs/adr/0003-1.0-contracts-and-scope.md`.
