# ModeSmith packaging and distribution report (Phase 2)

- Date: 2026-12-25
- Repository: `Trexx228/modesmith`
- Branch: `packaging/phase-2`
- Base: `main` at `dbf74b9` (PR #10 merged)
- Scope: README first-screen rewrite, reference extraction, translation sync, duplicate heading fix, and GitHub manual actions.
- No application code, runtime code, contracts, fixtures, checksums, versions, or workflows changed in this phase.

## README and docs changes

| Item | Status | Details |
|---|---|---|
| First screen rewrite | Done | `README.md` and `README.ru.md` now lead with the value proposition, core capabilities, a demo GIF placeholder, one-command install commands (BB, OpenCode, any MCP-capable ADE), a short "How it works" flow, documentation links, and status. |
| Demo GIF placeholder | Done | Added `docs/assets/demo-placeholder.svg` and linked it from all READMEs; the real GIF and final showcase numbers are deferred to Phase 4. |
| Reference extraction | Done | Moved the long-form reference content from `README.md` to `docs/reference.md` (541 lines, English). Relative links were adjusted for the `docs/` location: installation guide, CLI, MCP tools, modes table, quality packs, project profiles table, state/evidence, standalone runtime, skills, methods, eval, environment variables, repository layout, checks, roadmap, and current limitations. |
| English README sync | Done | `README.md` fully rewritten to the new first-screen structure and links to `docs/reference.md`. |
| Russian README sync | Done | `README.ru.md` fully synchronized with the English structure; the OpenCode 2.6.5 GUI contract and server/web GUI-plugin limitation statements remain present for the 1.0 contract checks. |
| Chinese README | Done | `README.zh.md` has the translated new first screen (value, install, workflow, safety boundaries, core capabilities, design principles, ADE support, community links, docs, status), a translation-status banner, and a link to issue #12. |
| Hindi README | Done | `README.hi.md` has the translated new first screen (value, install, workflow, capabilities, docs, status), a translation-status banner, and a link to issue #12. |
| Duplicate heading fix | Done | The duplicate `### 密钥` from the old `README.zh.md` is gone: the file now has no `### 密钥` heading (the old body was replaced by the new first screen). |
| Translation issue | Created | https://github.com/Trexx228/modesmith/issues/12 tracks full Chinese/Hindi translation sync. |
| Documentation links | Updated | `integrations/bb-plugin/README.md` now links to `docs/reference.md#installing-plugins-user-guide` instead of the removed README heading; `docs/architecture.md` references the new reference section. |

## GitHub settings and manual actions after PR #10

- **Profile README repository:** created public `Trexx228/Trexx228` and published `README.md` from the Phase 1 draft (commit `c58b2bc`).
- **Discussions welcome post:** published `Welcome to ModeSmith Discussions` in the **Announcements** category: https://github.com/Trexx228/modesmith/discussions/11
- **Translation issue:** created issue #12 (`documentation`, `help wanted`), linked from the Chinese and Hindi README banners.
- **Profile README link follow-up:** after the README rewrite, updated `docs/packaging/phase-1/profile-README.md` and the published `Trexx228/Trexx228` README (commit `20f0307`), plus the Discussion #11 body, to current anchors (`#install-in-one-command`, `#how-it-works`) and `docs/reference.md` instead of removed `#quick-start`/`#how-to-use-it-now`.
- **Profile pin:** GitHub GraphQL exposes issue/environment pin mutations but no mutation for profile pinned repositories; pin `Trexx228/modesmith` first manually in the profile UI.
- **Social preview:** still manual. GitHub API has no upload endpoint and `open_graph_image_url` remains `null`; upload `docs/packaging/phase-1/social-preview-1280x640.png` via Settings → General → Social preview → Edit → Upload, then verify with `gh api repos/Trexx228/modesmith --jq .open_graph_image_url`.
- **Discussion categories:** default categories are active; custom categories are UI-only (no GraphQL mutation for category management).
- **Homepage:** unchanged (`null`) until the getbb.app listing is refreshed and the owner decides the final URL.

## Verification

- `npm run lint` — passed.
- `npm run format:check` — passed.
- `npm run release:check` — `ok: true` (includes runtime tag/pin consistency).
- Targeted tests: `tests/onboarding.test.mjs` language switcher/README presence, `tests/contracts.test.mjs` OpenCode contract statements, and `tests/catalog.test.mjs` mode/demo-profile sync — passed after the test now validates `docs/reference.md` and README links to it.
- `tests/docs-links.test.mjs` — scans Markdown under the repository (including `docs/packaging/**/*.md`) for missing local targets, missing local anchors, and missing/incorrect absolute `github.com/Trexx228/modesmith` blob/tree/README anchor links; absolute GitHub links are checked against `origin/main` when available; negative check with the old `#quick-start` anchor fails as expected.
- Process rule recorded in [docs/packaging/checklist.md](../checklist.md): external materials linking repository anchors/files are published only after the target PR is merged into `main` and the anchors/files exist on `origin/main`.
- `git diff -- tests/fixtures/contracts/` — empty; no changes under `src/`, `catalog/`, `eval/`, `integrations/` runtime code, checksums, versions, tags, or `.github/workflows/`.

## Notes for later phases

- **Phase 3 (1.1.0 release):** create `bb-plugin/v1.1.0` on `HEAD` after green CI and `npm run release:guard`; never move existing tags; rename `[Unreleased]` → `[1.1.0]` in `CHANGELOG.md`; write English release notes with verified counters 114 skills / 57 modes / 310 eval scenarios and no local paths outside the repository (use `docs/security-audit.md`, `THREAT-MODEL.md`); update runtime/plugin pins and `integrations/opencode-plugin/checksums.json` consistently; `release:guard` now also verifies that the runtime pin is an ancestor of the tag and tag-tree pin constants equal the pin; recheck the getbb.app listing (~30 min crawler) after publication and record the result. Marketplace work belongs here.
- **Phase 4:** replace the placeholder SVG with the real demo GIF and finalize showcase numbers/metrics.
- **Phase 7 / promotion:** do not run promotion or external catalog submissions before 1.1.0 with the BB runtime update fix.
