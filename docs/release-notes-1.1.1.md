# ModeSmith 1.1.1

ModeSmith 1.1.1 is a patch release. It publishes a new release tag whose tree contains the corrected BB plugin overview for getbb.app, ships the proof-of-work README first screen with the real demo GIF and `eval:value` lab-proxy checks, and adds Claude Code integration clarity: **57 modes**, **19 quality packs**, **21 guarded flows**, **114 built-in skills**, and **310 eval scenarios** (314 checks).

## Highlights

- **getbb.app listing source fix in the release tag:** `integrations/bb-plugin/PLUGIN_OVERVIEW.md` now describes **Update runtime** as pulling the pinned commit (`RUNTIME_UPDATE_COMMIT`; the release tag is a label), not `origin/main`. The wording was already fixed on `main` in the 1.1.0 cycle, but getbb.app reads a release tag and the `bb-plugin/v1.1.0` tag tree still carried the old wording. `bb-plugin/v1.1.1` is tagged on the 1.1.1 release merge commit and includes the fix.
- **README first screen:** all four READMEs lead with the defensible proof-of-work value - deterministic routing plus enforced evidence, approvals, and hash-chain audit for coding agents. The placeholder was replaced with `docs/assets/demo.gif` (synthetic walkthrough, 8 frames, 1000x560). The before/after table shows lab-proxy checks from `npm run eval:value`: unsafe auto-proceed 1 -> 0, evidence 0/4 -> 4/4, audit 4/4; the context figure is shown only with its baseline and a clear "not a real-world token saving" caveat. The first screen links to `docs/value-report.md` §5-6 for real-session limits.
- **Claude Code integration:** `docs/support-matrix.md` notes that the native Claude Code plugin needs a build with plugin marketplace and `${CLAUDE_PROJECT_DIR}` substitution (the 2.1.x line after anthropics/claude-code#42687); older builds can use `connect claude` with a project `.mcp.json`. `integrations/modesmith-router/SKILL.md` states the Claude Code tool namespace `mcp__plugin_modesmith_modesmith__<tool>` explicitly so the skill calls tools correctly.
- **Packaging docs:** `docs/packaging/phase-4/report.md` records the demo GIF, `eval:value` numbers, the getbb source fix, the Claude Code minimum-version note, and the GitHub UI blocker evidence for social preview and profile pin.

## Upgrade guide (1.1.0 -> 1.1.1)

- **Versions:** root `1.1.1`, BB plugin `1.1.1`, OpenCode plugin `1.1.1`, Claude Code plugin manifest `1.1.1`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.1.1`. `RUNTIME_COMMIT = d8c5be9c04a13eccba389eb3a94240c17296eb6b`; the annotated release tag is placed on merge commit `923d3b6d590fdbf2893a464819cb7ac8a72bd851`, which includes the pin commit `01dd49f` and docs commit `ec0976e`, and `integrations/opencode-plugin/checksums.json` is updated for the pin.
- **BB plugin:** reinstall or update from git/path to pick up `1.1.1`; the **Update runtime** action continues to fetch the pinned commit and verify `HEAD == expected commit`.
- **OpenCode plugin:** update with **"Update plugin from GitHub"** or rerun `integrations/opencode-plugin/install.mjs`. Files changed for 1.1.1 and `integrations/opencode-plugin/checksums.json` was recalculated; Desktop may ask **Enable plugin "ModeSmith"?** again after the SHA changes.
- **Claude Code:** add the marketplace and install the plugin, or continue using `node src/cli.mjs connect claude` / `integrations/universal-plugin/install.mjs --client claude`. Verify the Claude Code version supports `${CLAUDE_PROJECT_DIR}`.
- No runtime/contract changes: 1.0 contracts and fixtures are untouched; this patch carries documentation, manifests, version labels, and release pins.

## Verification

- `node src/cli.mjs validate` - registry and schemas valid.
- `npm test` - full test suite, including Claude Code plugin manifest/MCP handshake and documentation link checks.
- `npm run eval` - 310/310 scenarios, 314/314 checks.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run check:cjs`, `npm run release:check` - green before the release PR.
- CI matrix: Ubuntu and Windows x Node 22/24/26, plus the `plugin` job (typecheck, OpenCode smoke, `release:check`).

Security and threat details: `docs/security-audit.md` and `THREAT-MODEL.md`.
