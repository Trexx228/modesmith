# ModeSmith packaging and distribution report (Phase 5: 1.1.1 release and Claude Code smoke)

- Date: 2026-12-25
- Repository: `Trexx228/modesmith`
- Branch: `packaging/release-1.1.1`
- Base: `main` at `c406c95` (PR #18 merged)
- Scope: `1.1.1` patch release with the corrected BB plugin overview in the release tag tree, the proof-of-work README first screen, and the Claude Code plugin/skill smoke evidence.

## Release 1.1.1

- Commit A (code commit): `d8c5be9c04a13eccba389eb3a94240c17296eb6b` (`chore: prepare 1.1.1 release`).
- Commit B (pin commit): `01dd49f` (`chore: pin 1.1.1 runtime to code commit`); `RUNTIME_COMMIT`/`RUNTIME_UPDATE_COMMIT`/bootstrap pins point to commit A and `integrations/opencode-plugin/checksums.json` was recalculated.
- Version labels: root `1.1.1`, BB plugin `1.1.1`, OpenCode plugin `1.1.1`, `.claude-plugin/plugin.json` `1.1.1`, `plugin.toml` `1.1.1`; release tag label `bb-plugin/v1.1.1`.
- `integrations/bb-plugin/PLUGIN_OVERVIEW.md` in the tag tree now says **Update runtime** pulls the pinned commit (`RUNTIME_UPDATE_COMMIT`; release tag is a label), fixing the getbb.app crawler source that was stale in the `bb-plugin/v1.1.0` tag tree.
- READMEs (English/Russian/Hindi/Chinese) carry the proof-of-work first screen, `docs/assets/demo.gif`, `eval:value` lab-proxy checks, baseline-scoped context note and `value-report.md` §5–6 limits link; `CHANGELOG.md` has `[1.1.1]`; `docs/release-notes-1.1.1.md` is the English release note (57 modes, 19 packs, 21 flows, 114 skills, 310 scenarios / 314 checks).

### Verification before release

- `npm run check` — 204/204 tests, eval 310/310 scenarios (314/314 checks), `check:cjs` ok.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run release:check` — ok.
- `tests/onboarding.test.mjs`, `tests/docs-links.test.mjs`, `tests/claude-plugin.test.mjs`, `tests/release-check.test.mjs` — pass.
- No runtime/contract changes relative to 1.1.0; `tests/fixtures/contracts/` unchanged.

### Published release results

- PR #19 merged as `923d3b6d590fdbf2893a464819cb7ac8a72bd851`; push CI on `main` green for that commit.
- Annotated tag `bb-plugin/v1.1.1` (tag object `69045c393d7898e3693704f5207c7e8566ce6621`) peels to merge commit `923d3b6d590fdbf2893a464819cb7ac8a72bd851`; verified with `git rev-parse bb-plugin/v1.1.1^{commit}` and `git show bb-plugin/v1.1.1:integrations/bb-plugin/PLUGIN_OVERVIEW.md` (pinned-commit wording, no `origin/main`).
- `npm run release:guard` — ok (repository, branch, clean tree, pushed main, published tag, green GitHub Actions).
- GitHub Release published 2026-12-25T09:41:02Z: https://github.com/Trexx228/modesmith/releases/tag/bb-plugin/v1.1.1 (title `ModeSmith 1.1.1`, notes from `docs/release-notes-1.1.1.md`).

## Claude Code CLI and smoke

### CLI installation

- Claude Code CLI `2.1.358` installed in the local lab (`claude --version` → `2.1.358 (Claude Code)`). The native Windows binary package download/install was completed from the registry tarball after an interrupted npm extraction; `claude` is available on `PATH`.
- `claude plugin validate .` — validation passed; the only advisory is the missing plugin icon (`ICON_MISSING`).

### Plugin load and namespace evidence

`claude -p ... --plugin-dir <modesmith-repo>` started the plugin MCP server `plugin:modesmith:modesmith` (stdio) and connected successfully; debug log confirmed `${CLAUDE_PROJECT_DIR}` and `${CLAUDE_PLUGIN_ROOT}` substituted (server root was the temporary smoke project, not the repository).

The smoke used Claude Code CLI 2.1.358 with a local Anthropic Messages API mock (no real Anthropic credentials are present in this environment: `claude auth status` reports `loggedIn: false`, `authMethod: "none"`; no `ANTHROPIC_*`/`CLAUDE_*` environment variables or auth file exist). The mock drove the real Claude Code tool loop and the real ModeSmith plugin/MCP process; it is **not** a live-model smoke.

20/20 checks passed:

- plugin skill `modesmith:modesmith-router` listed and loaded via the `Skill` tool; the injected skill body includes the explicit Claude Code namespace `mcp__plugin_modesmith_modesmith__<tool>`;
- namespaced MCP tools exposed: `get_capabilities`, `get_phase`, `route_task`, `get_stage_briefing`, `write_file`, `advance_task` via `mcp__plugin_modesmith_modesmith__*`;
- `ToolSearch` loaded the namespaced schemas;
- `mcp__plugin_modesmith_modesmith__route_task` returned a routeId/taskId for a `feature-delivery` task in a synthetic Build-phase project (`claude-smoke`);
- `mcp__plugin_modesmith_modesmith__get_stage_briefing` returned skill/method briefing with `checklist.canWrite`;
- `mcp__plugin_modesmith_modesmith__write_file` wrote `src/smoke-fix.txt` inside the temporary `CLAUDE_PROJECT_DIR` through the gateway;
- `mcp__plugin_modesmith_modesmith__advance_task` accepted `plan` + `acceptance_criteria` evidence and moved the task from `plan` to `implement`;
- task artifacts (`task-*.json`, `route-log.jsonl`, `route-log.head`) were created under the temporary project, not in the repository.

### Real-model smoke gate status

**Blocked on external auth:** no Anthropic/Claude credentials are available locally, so a live-model Claude Code task could not be executed. Exact next step: authenticate the local Claude Code CLI (owner login / `ANTHROPIC_API_KEY` in the local environment, never committed), then rerun the same Build-phase task in a temporary project and record the real-model transcript. The protocol/namespace evidence above covers plugin loading, skill-to-namespace mapping and the full `route_task -> gateway -> evidence -> advance` path, but does not replace the real-model gate.

## getbb.app

- Rechecks at 2026-12-25T08:39Z, 08:47Z and 09:16Z still showed the old "Update runtime ... origin/main" description.
- Root cause: the `bb-plugin/v1.1.0` tag tree predates the `PLUGIN_OVERVIEW.md` fix merged to `main` in PR #17 (`c17156d`), and the getbb crawler reads the release tag. The fix is carried by the new `bb-plugin/v1.1.1` tag, pushed at ~09:40Z.
- Recheck immediately after publication (2026-12-25T09:41Z) still showed the old description (crawler window has not elapsed). Next recheck is due after ~10:11Z; do not treat the `main`-only fix as a listing update, and verify the tag-tree source rather than waiting on `main`.

## Social preview and profile pin

- Unchanged blocker from Phase 4: the BB browser has a logged-out GitHub web session (settings returned a logged-out 404; profile showed Sign in / Sign up and Follow, no pin controls), browser cookie import is unsupported on Windows, and the `gh` OAuth token is API-only (no social-preview upload API, no profile-pin GraphQL mutation). `open_graph_image_url` remains `null`; pinned items remain empty.
- Exact next step: sign in to GitHub in the BB browser window for this thread, then upload `docs/packaging/phase-1/social-preview-1280x640.png` via Settings → General → Social preview and pin `Trexx228/modesmith` first in the profile UI; verify with `gh api repos/Trexx228/modesmith --jq .open_graph_image_url` and the profile pinned-items GraphQL query.

## Promotion gate

| Gate | Status |
|---|---|
| Honest README first screen | Done (PR #18, `c406c95`) |
| Live Claude Code smoke | Protocol/skill/namespace smoke: 20/20 checks passed with CLI 2.1.358 + local API mock; real-model run blocked on missing Anthropic auth |
| Fresh getbb listing | Tag `bb-plugin/v1.1.1` published with fixed tag tree; crawler recheck pending after ~10:11Z (09:41Z check still stale) |
| Social preview + profile pin | Blocked on authenticated GitHub web session |

Promotion has not started and requires a separate owner decision after all four gates pass.
