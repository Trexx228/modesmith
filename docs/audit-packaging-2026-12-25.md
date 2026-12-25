# ModeSmith packaging and distribution audit (Phase 0)

- Date: 2026-12-25
- Repository: `Trexx228/modesmith` (`main`)
- Audited HEAD: `0397439df1d98ff9e37e7b238b50551b57c7ac0f`
- Scope: read-only inventory and gap analysis; no application code, registry data, contracts, or workflows changed.

## Inventory

| Check | Status | Facts / evidence | Gap or action |
|---|---|---|---|
| Repository description (About) | ✅ | GitHub API: `ModeSmith: portable agent modes, policy gateway and skill hub for any ADE` | Keep; align homepage/copy in Phase 2 |
| Homepage | ❌ | GitHub API: `homepage: null` | Set the chosen product/docs URL in Phase 1 or later |
| Topics | ❌ | GitHub API: topics = `["bb-plugin"]` | Add the agreed discovery topics in Phase 1 (up to 20) |
| LICENSE | ✅ | `LICENSE` present, 1065 bytes; GitHub license `MIT` | No license decision required for the existing repository |
| CHANGELOG.md | ✅ | `CHANGELOG.md` present, 103314 bytes, with `[Unreleased]` and `[1.0.0]` sections | Keep release notes synchronized with releases |
| `.claude-plugin/` | ❌ | GitHub contents API returns 404; no `.claude-plugin` directory locally | Create marketplace/plugin manifests in Phase 3 after design approval |
| `marketplace.json` | ❌ | Not present at repository root or `.claude-plugin/` | Create in Phase 3 |
| `plugin.json` | ❌ | Not present at repository root or `.claude-plugin/`; `integrations/universal-plugin/plugin.json` is a different, universal-plugin manifest | Create Claude Code plugin manifest in Phase 3 |
| GitHub Release | ✅ | One release: `ModeSmith 1.0.0` on tag `bb-plugin/v1.0.0`, published 2026-12-25T02:35:50Z, URL `https://github.com/Trexx228/modesmith/releases/tag/bb-plugin/v1.0.0` | Release body still cites 107 skills; refresh on the next owner-approved release |
| Tags | ✅ / ⚠️ | Local tags include `bb-plugin/v0.1.0` … `bb-plugin/v1.0.0`; `bb-plugin/v1.0.0` points to `be2349d1bf48b6ba4caf56ff022bb45845082e77`, not to current HEAD; no standalone non-`bb-plugin` semver tag | Preserve `bb-plugin/*`; owner decides the next release tag/version in Phase 3 |
| Discussions | ❌ | GitHub API: `has_discussions: false` | Enable Discussions and configure categories in Phase 1 |
| Issues / Wiki | ✅ | GitHub API: `has_issues: true`, `has_wiki: true` | Keep; no change requested |
| Social preview | Manual ❌ | GitHub API: `open_graph_image_url: null`; no custom image detected through API | Produce 1280×640 asset and upload manually in Phase 1 (owner action; API cannot upload) |
| CI workflow | ✅ | `.github/workflows/ci.yml` is active; latest pushed run for this lineage was green (see release checks) | Keep green on Ubuntu/Windows × Node 22/24/26 |
| Branch protection (`main`) | ❌ | GitHub API returns `Branch not protected` | Owner decision; not required by Phase 0 |
| Profile pin / profile README | Manual | Not verifiable from repository contents | Draft profile README and pin `modesmith` first in Phase 1 (owner action) |
| README translations | ✅ / ⚠️ | `README.md` 547 lines / 37 headings; `README.ru.md` 547 / 37; `README.zh.md` 549 / 38; `README.hi.md` 547 / 37. All four mention 114 built-in skills, 57 modes, 21 flows, `academic-research`, and `demo-university`; no counter drift detected. `README.zh.md` has a duplicate `### 密钥` heading at lines 359 and 361. | Structural parity spot-check only, not a full semantic translation QA; fix zh duplicate and synchronize after the Phase 2 README restructure |
| getbb.app listing | ❌ / Manual | `https://getbb.app/marketplace/modesmith` currently renders an older BB-adapter description (BB/OpenCode toggle, runtime update from `origin/main`) and does not show the current 57 modes / 114 skills / 21 flows or a current version; page marks the listing as not reviewed by BB | Listing freshness is stale relative to the repository; owner or crawler refresh needed; do not claim current product scope from that page |

## Summary of gaps

1. Discovery metadata is mostly missing: only `bb-plugin` topic, no homepage, Discussions disabled, no social preview.
2. Distribution manifests for Claude Code are absent: `.claude-plugin/marketplace.json` and `.claude-plugin/plugin.json` must be designed and validated in Phase 3.
3. The only published release is `ModeSmith 1.0.0` on `bb-plugin/v1.0.0`; its tag points to an older commit and its body has stale 107-skill wording. A new owner-approved semver release with changelog/checksums is still needed.
4. README translations are structurally aligned at this point, but the zh file has a duplicate heading; the full translation sync belongs to the Phase 2 README restructure (ru full sync; zh/hi first screen + translation banner + issue).
5. The getbb.app directory listing appears stale and needs a refresh/recheck after packaging changes.
6. `main` has no branch protection; this is an owner/GitHub setting, not a repository-code gap.

## Owner actions before/around subsequent phases

- Upload the social preview PNG (1280×640) manually via GitHub UI.
- Pin `modesmith` first on the GitHub profile and publish the drafted profile README.
- Decide the next release version/tag (keeping `bb-plugin/*` scheme intact) and push the tag/publish the GitHub Release.
- Enable/configure Discussions categories and review the welcome post draft.
- Submit to Anthropic's plugin directory and external catalogs; publish launch posts.
- Approve external skill imports and any catalog-budget ADR in Phase 5 after the report and quarantine review.
- Decide whether branch protection is desired for `main`.

## Phase 0 acceptance

- Facts were collected from `gh repo view`, `gh api`, `gh release`, git tags/HEAD, repository files, and `https://getbb.app/marketplace/modesmith` on 2026-12-25.
- No application code, contracts, tests, or workflows were changed.
