# ModeSmith 1.1.0

ModeSmith 1.1.0 is the next stable release. It fixes the 1.0.0 BB runtime update rollback under the two-step release pin, adds native Claude Code plugin marketplace manifests, and ships the capabilities accumulated since 1.0.0: **57 modes**, **19 quality packs**, **21 guarded flows**, **114 built-in skills**, and **310 eval scenarios** (314 checks).

## Highlights

- **BB runtime update fix:** `updateRuntimeGit` now fetches the pinned commit (`expectedCommit`) instead of the release tag and keeps the tag only as a diagnostic label; `HEAD == expectedCommit` verification and rollback remain. This resolves the 1.0.0 known issue where `bb-plugin/v1.0.0` pointed to a docs commit while the runtime pin pointed to the code commit. `release:check` and `release:guard` now also verify that the runtime pin is an ancestor of the release tag and that pin constants inside the tag tree match the pin.
- **Claude Code plugin marketplace:** added `.claude-plugin/marketplace.json` and `.claude-plugin/plugin.json` for the `modesmith` plugin (stdio MCP server, bundled `modesmith-router` skill, Node.js 22+). Install with `claude plugin marketplace add Trexx228/modesmith` and `claude plugin install modesmith@modesmith`.
- **Flows, modes, and skills:** 21 guarded flows with 18 versioned rulesets; five academic modes and applied publishing, legal, finance, health, engineering, and marketing workflows; 114 built-in skills (53 own — 34 internal and 19 MIT-licensed — plus 61 external).
- **Security and reliability:** fail-closed secret-leak checks for CLI/MCP metadata, OS keychain support with an experimental vault fallback, route-log archive retention, symlink/TOCTOU containment, and the remaining audit fixes recorded in `docs/security-audit.md` and `THREAT-MODEL.md`.
- **Documentation:** README first-screen rewrite (English/Russian full; Chinese/Hindi first screen with translation banner and tracking issue #12), long-form reference moved to `docs/reference.md`, and a demo GIF placeholder; the final GIF and showcase numbers are planned for Phase 4.
- **Packaging guard:** `docs/packaging/checklist.md` records the rule that external materials linking repository anchors/files are published only after the target PR is merged into `main`.

## Upgrade guide (1.0.0 → 1.1.0)

- **BB plugin:** update the plugin from git/path as usual; the runtime update action now fetches the pinned commit instead of the release tag. The tag `bb-plugin/v1.1.0` remains the release label, while `RUNTIME_COMMIT` identifies the code commit.
- **OpenCode plugin:** update with **“Update plugin from GitHub”** or rerun `integrations/opencode-plugin/install.mjs`. Files changed for 1.1.0 and `integrations/opencode-plugin/checksums.json` was recalculated; Desktop may ask **Enable plugin "ModeSmith"?** again after the SHA changes. Supported line remains OpenCode 2.6.5 (Psychoscript GUI contract 1.22).
- **Claude Code:** add the marketplace and install the plugin, or continue using `node src/cli.mjs connect claude` / `integrations/universal-plugin/install.mjs --client claude`.
- **Versions:** root `1.1.0`, BB plugin `1.1.0`, OpenCode plugin `1.1.0`, `plugin.toml` contract `1.22`, `RUNTIME_TAG = bb-plugin/v1.1.0`, `RUNTIME_COMMIT = c5533fb05d5275c0226e571592513870f05fd7bb`.
- No separate 1.0.1 release is published; 1.1.0 includes the 1.0.0 BB runtime fix.

## Verification

- `node src/cli.mjs validate` — registry and schemas valid.
- `npm test` — full test suite, including the new Claude plugin manifest/MCP handshake test (`tests/claude-plugin.test.mjs`) and documentation link checks.
- `npm run eval` — 310/310 scenarios, 314/314 checks.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run check:cjs`, `npm run release:check` — expected green on the release commit.
- CI matrix: Ubuntu and Windows × Node 22/24/26, plus the `plugin` job (typecheck, OpenCode smoke, `release:check`).

Security and threat details: `docs/security-audit.md` and `THREAT-MODEL.md`.
