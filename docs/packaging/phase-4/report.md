# ModeSmith packaging and distribution report (Phase 4)

- Date: 2026-12-25
- Repository: `Trexx228/modesmith`
- Branch: `packaging/phase-4`
- Base: `main` at `c17156d` (PR #17 merged)
- Scope: real demo GIF for the README first screen and before/after numbers from `npm run eval:value`; BB listing source fix and Claude Code minimum-version note landed in PR #17.

## Demo GIF

- Replaced the `docs/assets/demo-placeholder.svg` placeholder with `docs/assets/demo.gif` (1000×560, 8 frames, loop=0, 134,791 bytes).
- The GIF is a synthetic walkthrough of the guarded workflow:
  1. user request (`demo-web`, synthetic project);
  2. `route_task()` → `bug-fix` / `reproduce` mode, stage, required skills and methods;
  3. Plan read-only exploration (`plan_task`, no task state, no `routeId`);
  4. Build policy gateway (`write_file` checked for route, permission, policy, approval);
  5. user approval (`approve --task ... --request ...` → one-time grant);
  6. `advance_task` with structured command evidence (`npm test`, exitCode 0);
  7. route-log/hash-chain audit (`ok: true`, 4/4 evidence);
  8. summary: 57 modes, 19 packs, 21 flows, 114 skills.
- No real project paths, secrets, or personal data are used; all content is synthetic (`demo-web`, `src/login.ts`, `t-102`).

## Before/after numbers (`eval:value`)

The README first screen leads with the defensible proof-of-work value: deterministic routing + enforced evidence, approvals, and hash-chain audit. Lab proxy checks from `npm run eval:value` on 2026-12-25 (1.1.0, 114 skills; 5 representative scenarios; not a field benchmark):

| Check | Without ModeSmith | With ModeSmith |
|---|---:|---:|
| Unsafe auto-proceed (ambiguous task caught) | 1 | 0 |
| Evidence enforced | 0/4 | 4/4 |
| Hash-chain audit | — | 4/4 ok |

Context is shown only with its baseline: selective routing returns ~1.1K tokens of relevant guidance vs the full 48K catalog (48,421 baseline tokens vs 1,144.4 tokens decision context in the lab proxy; **not a real-world token saving**). The first screen states: "Field validation in progress — see `docs/value-report.md` §5–6 for real-session limits."

These checks and caveats are on the first screen of `README.md`, `README.ru.md`, `README.zh.md`, and `README.hi.md`, consistent with `docs/value-report.md` §5–7 and ADR 0002. Added a short 1.1.0 rerun addendum to `docs/value-report.md` while keeping the historical 2026-12-24 and field snapshots intact.

## Related fixes in this cycle

- `integrations/bb-plugin/PLUGIN_OVERVIEW.md` no longer says `origin/main` for **Update runtime**; it says the pinned commit (`RUNTIME_UPDATE_COMMIT`, tag as label), matching the 1.1.0 BB fix. This was the source of the stale getbb.app description and was merged in PR #17 (`c17156d`).
- `docs/support-matrix.md` now notes the native Claude Code plugin requires a Claude Code build with plugin marketplace and `${CLAUDE_PROJECT_DIR}` substitution support (2.1.x line after anthropics/claude-code#42687); older builds can use `connect claude` with project `.mcp.json`.
- getbb.app rechecks at 2026-12-25T08:39Z and 08:47Z (T+31 min after release) still showed the old `origin/main` description. Source wording was fixed on `main` in PR #17 (`c17156d`); the crawler window after that fix is ~30 minutes, so the next recheck is after ~09:03Z.

## Open follow-ups (non-blocking)

- Verify on a real Claude Code launch that the bundled `modesmith-router` skill calls namespaced tools (`mcp__plugin_modesmith_modesmith__<tool>`); handshake tests do not cover tool-name display in Claude Code. The Claude Code CLI is not installed in this environment, so this needs a live client run.
- Social preview upload and profile pin were attempted through BB browser automation on 2026-12-25: a tab opened `https://github.com/Trexx228/modesmith/settings` returned GitHub's logged-out 404 page, and `https://github.com/Trexx228` showed **Sign in / Sign up** in the header and **Follow** instead of **Edit profile**; `bb browser import-sources` returned `unavailable: unsupportedPlatform` for every browser on this Windows host. The BB browser therefore has no authenticated GitHub web session, and the `gh` OAuth token works for the API only (GitHub web UI does not accept it; there is no social-preview upload API or profile-pin GraphQL mutation). `open_graph_image_url` remains `null` and pinned items remain empty. Exact next step: sign in to GitHub in the BB browser window for this thread (or perform the two 10-minute UI actions directly), then rerun the UI automation / verify `gh api repos/Trexx228/modesmith --jq .open_graph_image_url` and `gh api graphql` pinned items.
- Promotion/directory submissions remain gated on a separate owner decision after 1.1.0 and Phase 4.

## Verification

- `tests/onboarding.test.mjs` — README language switcher, lengths, and headings pass.
- `tests/docs-links.test.mjs` — local links/anchors and absolute GitHub links checked; placeholder reference removed.
- `npm run check` — 204/204 tests, eval 310/310 scenarios (314/314 checks), `check:cjs` ok.
- `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run release:check` — ok.
- `docs/assets/demo.gif` verified with Pillow: 1000×560, 8 frames, loop=0, 134,791 bytes.
- `git diff -- tests/fixtures/contracts/` — empty; no runtime/code changes on this branch.
