# ModeSmith packaging and distribution report (Phase 1)

- Date: 2026-12-25
- Repository: `Trexx228/modesmith`
- Branch: `packaging/phase-1`
- Base: `main` at `b37d1bc` (PR #8 audit and PR #9 two-step-pin hotfix merged)
- Scope: discovery metadata, Discussions, branch protection, social preview asset, profile README draft.
- No application code, registry data, contracts, tests, or workflows changed in this phase. Homepage was not modified (`homepage: null`).

## Applied repository settings

| Item | Status | Evidence / result |
|---|---|---|
| Topics | Done | `gh repo edit --add-topic` added 16 discovery topics; existing `bb-plugin` kept for the getbb.app crawler: `agent-skills`, `ai-agents`, `ai-tools`, `ai-workflow`, `bb-plugin`, `claude-code`, `cli`, `codex`, `coding-agent`, `cursor`, `developer-tools`, `mcp`, `model-context-protocol`, `nodejs`, `opencode`, `policy-gateway`. |
| Discussions | Done | `gh repo edit Trexx228/modesmith --enable-discussions`; GitHub API now reports `has_discussions: true`. Default categories active: Announcements, General, Ideas, Polls, Q&A, Show and tell. |
| Discussion categories | Defaults / manual UI | GraphQL introspection lists discussion mutations (`createDiscussion`, `addDiscussionComment`, `updateDiscussion`, and comment/answer mutations), but no mutation for creating, renaming, or deleting discussion categories. The default categories cover the project; if custom categories are wanted, see the owner instructions below. |
| Branch protection (`main`) | Enabled | `PUT /repos/Trexx228/modesmith/branches/main/protection` succeeded. Required CI contexts: `plugin`, `check (ubuntu-latest, 22)`, `check (ubuntu-latest, 24)`, `check (ubuntu-latest, 26)`, `check (windows-latest, 22)`, `check (windows-latest, 24)`, `check (windows-latest, 26)`. PR required with 0 approving reviews (so a solo maintainer is not blocked by self-approval), `enforce_admins: true`, `allow_force_pushes: false`, `allow_deletions: false`, `strict: false`. |
| Social preview | Asset ready / manual upload | `docs/packaging/phase-1/social-preview-1280x640.png` — PNG 1280×640, 124435 bytes. GitHub API `open_graph_image_url` is still null because GitHub has no public API to upload the social preview; see upload instructions below. |
| Profile README | Draft ready / manual publish | Draft: `docs/packaging/phase-1/profile-README.md`; see publishing instructions below. |
| Homepage | Not changed | Deferred until the getbb.app listing is refreshed; `homepage` remains null. |

## Owner manual actions

### 1. Upload the social preview

1. Open repository Settings → General → Social preview.
2. Click **Edit** → **Upload an image**.
3. Choose `docs/packaging/phase-1/social-preview-1280x640.png` (1280×640 PNG) and save.
4. Optional check after GitHub processes it:

   ```powershell
   gh api repos/Trexx228/modesmith --jq .open_graph_image_url
   ```

   The GitHub API does not provide an upload endpoint; this step must be done in the web UI. The image may be cached by social networks after upload.

### 2. Publish the profile README and pin ModeSmith

1. Create a public repository named `Trexx228/Trexx228` (same name as the GitHub username) if it does not exist.
2. Add a `README.md` at its root with the contents of `docs/packaging/phase-1/profile-README.md`.
3. On the GitHub profile, open **Customize your pins** and pin `Trexx228/modesmith` first.

The draft uses only verified project facts: 57 modes, 19 quality packs, 21 flows, 114 skills, MIT license, Node.js 22+, and links to existing repository paths.

### 3. Discussions categories and welcome post

- The default categories are active: **Announcements** (maintainer updates), **General**, **Ideas**, **Polls**, **Q&A** (answerable), **Show and tell**.
- GitHub does not expose a GraphQL/REST mutation to add or rename discussion categories. If custom categories are needed (for example, renaming **General** to **Troubleshooting** or adding a **Plugin help** category), use the web UI:
  1. Repository → Discussions → category settings (pencil/gear next to categories).
  2. Create or rename a category, choose its format (Announcement, Discussion, or Question), and save.
- To publish the welcome post:
  1. Open `docs/packaging/phase-1/discussions-welcome.md`.
  2. Create a new discussion in **Announcements** (or **General**) with the title `Welcome to ModeSmith Discussions` and paste the body.

No discussion, post, or external submission was published automatically.

## Verification performed

- `gh api repos/Trexx228/modesmith` confirmed: `has_discussions: true`, the 16 topics above, `homepage: null`, and `open_graph_image_url: null`.
- GraphQL `repository.discussionCategories` returned the six default categories; GraphQL mutation introspection confirmed no discussion-category management mutation.
- Branch protection GET/PUT response confirmed the required checks list, PR requirement, `enforce_admins.enabled: true`, `allow_force_pushes.enabled: false`, and `allow_deletions.enabled: false`.
- `social-preview-1280x640.png` verified as 1280×640 PNG; visually checked for legibility and alignment.
- `npm run lint` — passed; `npm run format:check` — passed; `git diff -- tests/fixtures/contracts/` — empty.
- No files under `src/`, `catalog/`, `eval/`, `tests/`, `integrations/`, `.github/workflows/`, or `integrations/opencode-plugin/checksums.json` were changed in this phase.

## Notes for later phases

- **Phase 2:** fix the duplicate `### 密钥` heading in `README.zh.md` (lines 359/361) as part of the README rewrite; synchronize translations after the rewrite (Russian full sync; Chinese/Hindi first screen plus translation banner and issue link).
- **Phase 3 release checklist (1.1.0):**
  - create a new tag `bb-plugin/v1.1.0` on `HEAD` after green CI and `npm run release:guard`; never move existing tags;
  - rename `[Unreleased]` → `[1.1.0]` in `CHANGELOG.md`;
  - write release notes in English with verified counters 114 skills / 57 modes / 310 eval scenarios and no local paths outside the repository (reference `docs/security-audit.md` and `THREAT-MODEL.md` where relevant);
  - update runtime/plugin pins and `integrations/opencode-plugin/checksums.json` consistently;
  - `release:guard` now verifies tag/pin consistency as well as `tag == HEAD`: `RUNTIME_COMMIT` is an ancestor of the tag and pin constants inside the tag tree equal `RUNTIME_COMMIT` (added in PR #9);
  - after publication, recheck the getbb.app listing (crawler refresh takes about 30 minutes) and record the result;
  - the 1.0.0 BB runtime update known issue is fixed in the merged PR #9 and ships in 1.1.0; no separate 1.0.1 is planned.
- **Phase 7 / promotion:** do not run promotion or external catalog submissions before 1.1.0 with the fix.
- **Homepage:** leave `null` until the getbb.app listing is refreshed and the owner decides the final URL.
