# Packaging publication checklist

## External publication order

External materials that link to repository anchors or files — profile README, GitHub Discussions posts, release notes, social posts, and directory submissions — must be published or updated only **after** the target PR is merged into `main` and the referenced files and anchors exist on `origin/main`.

1. Prepare draft links in the PR using the anchors/files the PR will add.
2. Merge the target PR into `main`; wait for green CI.
3. Verify the referenced anchors/files exist on `origin/main` and live URLs resolve.
4. Only then publish or update external copies (profile repository, Discussions, release descriptions, social preview, directory listings).
5. If README/reference anchors change later, update external copies in a follow-up cycle; never leave external links pointing to removed anchors.

`tests/docs-links.test.mjs` enforces this order for absolute `github.com/Trexx228/modesmith` README/blob/tree links: when `origin/main` is available, those links and anchors are checked against `origin/main`, not only against the current branch. Relative links and local anchors are checked against the working tree.

This rule prevents the temporal class of failures where an external page is published from a feature branch while the target anchor or file exists only on that branch, and the link breaks (or 404s) until the PR is merged.

## Release tag lifecycle

A new release tag does not exist yet while the release PR is running CI. `release:check` therefore defers tag/pin validation only when `requireTag` is false and the tag is absent; mismatch fixtures with an existing tag always fail. `release:guard` always runs with `requireTag: true` and separately requires the local and remote tag, `tag == HEAD`, and green CI on `main`, so the actual release gate remains fail-closed.

1. Merge the release PR; wait for the push CI run on `main` to finish green.
2. Create the new tag on `HEAD` (never move existing tags) and push it.
3. Run `npm run release:guard`; only then publish the GitHub Release.
4. Recheck external directory listings after the crawler window (~30 minutes for getbb.app) and record the observed result.

## Manual owner actions

- Upload the social preview via GitHub Settings → General → Social preview (no public upload API); verify with `gh api repos/Trexx228/modesmith --jq .open_graph_image_url`.
- Pin `Trexx228/modesmith` first in the GitHub profile UI (no profile-pin GraphQL mutation).
- Customize Discussions categories in the web UI if needed (no category-management GraphQL mutation); publish announcements only after the target changes are on `main`.
