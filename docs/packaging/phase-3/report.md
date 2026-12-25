# ModeSmith packaging and distribution report (Phase 3)

- Date: 2026-12-25
- Repository: `Trexx228/modesmith`
- Branch: `packaging/phase-3`
- Base: `main` at `3b383a1` (PR #14 merged)
- Scope: Claude Code marketplace/plugin manifests, 1.1.0 version/pin/changelog/release notes preparation, and release guard pre-release handling.
- No application runtime behavior was changed beyond the already merged BB runtime update fix (PR #9) and the 1.1.0 version/pin updates.

## Claude Code plugin marketplace

- Added `.claude-plugin/marketplace.json` (marketplace `modesmith`, owner `Trexx228`, plugin entry `modesmith` with `source: "./"`).
- Added `.claude-plugin/plugin.json` (plugin `modesmith`, display name `ModeSmith`, version `1.1.0`, MIT, keywords, `skills: ["./integrations/modesmith-router"]`, inline stdio MCP server `modesmith`):
  - command: `node`
  - args: `${CLAUDE_PLUGIN_ROOT}/src/cli.mjs mcp --root ${CLAUDE_PROJECT_DIR}`
  - env: `AGENT_MODES_HOME=${CLAUDE_PLUGIN_ROOT}`
- Install commands documented in all four READMEs, `docs/reference.md`, `docs/integration.md`, and `docs/support-matrix.md`:
  - `claude plugin marketplace add Trexx228/modesmith`
  - `claude plugin install modesmith@modesmith`
- `ci/release-check.mjs` now validates the manifests (`validateClaudePlugin`): names, owner, description, plugin entry/source, version match with root `package.json`, skills path containment/existence, and MCP command/args/env entrypoint.
- `tests/claude-plugin.test.mjs` validates the manifests and runs a real stdio MCP handshake using the declared MCP server configuration (`initialize`, `tools/list`, `get_capabilities`).

## 1.1.0 release preparation

- Versions bumped to `1.1.0`: root `package.json`, `integrations/bb-plugin/package.json` + `package-lock.json`, `integrations/opencode-plugin/package.json`, `integrations/opencode-plugin/plugin.toml`, `.claude-plugin/plugin.json`.
- Release tag label updated to `bb-plugin/v1.1.0` in `ci/release-check.mjs`, all adapters/installers, `helper.js`, docs, and README status lines.
- Two-step runtime pin for 1.1.0:
  - code/preparation commit (`pin` target): `c5533fb05d5275c0226e571592513870f05fd7bb`
  - pin commit on top updates `RUNTIME_COMMIT`/`RUNTIME_UPDATE_COMMIT`/adapter commit constants to `c5533fb...`, updates `helper.js` checksum in `integrations/opencode-plugin/checksums.json`, and records the pin in `docs/release-notes-1.1.0.md`.
  - `c5533fb...` is an ancestor of the branch tip; the release tag `bb-plugin/v1.1.0` must be placed on the final `main` release commit (`HEAD` after merge) which contains the pin constants pointing to `c5533fb...`.
- `CHANGELOG.md`: `[Unreleased]` renamed to `[1.1.0] - 2026-12-25`; added Claude Code plugin marketplace entry.
- `docs/release-notes-1.1.0.md`: English release notes with verified counters 114 skills / 57 modes / 310 eval scenarios (314 checks), no local paths outside the repository; references `docs/security-audit.md` and `THREAT-MODEL.md`.
- `docs/reference.md`, `README*.md`, `docs/support-matrix.md`, `docs/integration.md`, `docs/architecture.md`, plugin READMEs updated for 1.1.0 and Claude Code install.

## Release guard pre-release handling

`release:check` runs in CI on the release PR before the new tag exists. `validateTagPinConsistency` now has `requireTag` (default `true`): when `requireTag` is `false` and the tag is absent, the tag/pin check is deferred; when the tag exists (or when called from `release:guard` with `requireTag: true`), ancestry and tag-tree constants are validated fail-closed.

- `validateRepository(root, { requireTag })` defaults to `requireTag: false` for CI/static checks.
- `scripts/release-guard.mjs` calls `validateRepository(cwd, { requireTag: true })` and separately requires the published tag to point at `HEAD`.
- `tests/release-check.test.mjs` covers strict missing-tag failure, pre-release allowance, tag-tree desync, non-ancestor pin, and valid two-step pin.

## Verification (pre-merge branch)

- `npm run check` — `validate`, 204 tests (204 pass, 0 fail), eval 310/310 scenarios (314/314 checks), `check:cjs` ok.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run release:check` — ok (`release:check` checks root package, workflow, runtime pin, tag/pin pre-release state, BB manifest, Claude plugin manifest).
- `node scripts/plugin-checksums.mjs` — `ok: true`, 7 files.
- `tests/fixtures/contracts/` unchanged.

## Release checklist remaining (after owner merges PR)

1. Verify green CI push run on `main` for the merge commit `HEAD`.
2. Create annotated/lightweight tag `bb-plugin/v1.1.0` on `HEAD` (never move existing tags) and push it to `origin`.
3. Run `npm run release:guard` — must return `ok: true` (tag on `HEAD`, pin `c5533fb...` is an ancestor of the tag, tag-tree pin constants equal the pin, CI green).
4. Publish GitHub Release for tag `bb-plugin/v1.1.0` with body from `docs/release-notes-1.1.0.md` (English; 114/57/310; no local paths).
5. Recheck `https://getbb.app/marketplace/modesmith` after publication (crawler ~30 minutes) and record the result.
6. Update external profile README release link only after the release exists (publication-order rule in `docs/packaging/checklist.md`).

## Release results (after PR #15 merge)

- PR #15 merged into `main`: merge commit `11727cbb8302492b3f473052177b3338742c8123`; push CI run `51753392995` — **success** (plugin + Ubuntu/Windows × Node 22/24/26).
- Tag `bb-plugin/v1.1.0` created on `11727cbb...` and pushed; existing tag `bb-plugin/v1.0.0` remains on `be2349d1...`.
- `npm run release:guard` on `main` — `ok: true` (branch `main`, clean tree, pushed main, tag on HEAD `11727cbb...`, repository pin/tag ancestry and tag-tree pin checks ok, GitHub Actions green).
- GitHub Release published: https://github.com/Trexx228/modesmith/releases/tag/bb-plugin/v1.1.0 (`ModeSmith 1.1.0`, published 2026-12-25T08:16:02Z, notes from `docs/release-notes-1.1.0.md`).
- getbb.app recheck immediately after publication (2026-12-25T08:18Z): listing still shows the older BB-adapter description (`Update runtime ... origin/main`) and no 1.1.0 version; crawler refresh takes about 30 minutes, so a later recheck (after ~08:46Z) is still needed to confirm the listing refresh.
- This report update is a post-release documentation change; the release tag remains on `11727cbb...` and is not moved.

## Still manual owner actions

- Upload social preview PNG `docs/packaging/phase-1/social-preview-1280x640.png` via Settings → General → Social preview; `open_graph_image_url` remains `null` (no API upload endpoint).
- Pin `Trexx228/modesmith` first in the profile UI (no profile-pin GraphQL mutation).
- Homepage remains `null`; promotion only after 1.1.0.
