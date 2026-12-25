# Security policy

## Reporting a vulnerability

Do not open a public issue for an unpatched vulnerability. Report it privately
to the repository owner (Trexx228) with a minimal reproduction, affected
version/commit and impact. Do not include real secrets or personal data.

## Security model

- Gateway writes enforce canonical paths, symlink refusal, `O_NOFOLLOW`, inode
  checks and policy deny rules.
- Commands run on the host only for named `project.commands[commandId]` entries
  under Build phase, active `routeId`, `local-exec` permission, policy allow and
  approval; **default `exec.allow` is empty**, so host execution requires an
  explicit project/layer allow list. Sandboxing/isolation is the ADE's
  responsibility.
- `approve`/`reject` CLI commands require a user-held secret
  (`MODESMITH_APPROVAL_SECRET`) verified against a scrypt hash in
  `~/.modesmith/approval.json` (configured with `node src/cli.mjs approval init`).
  The MCP agent has no approval tool and cannot create a grant by calling
  `request_approval`; CLI calls without/with a wrong secret fail with
  `APPROVAL_SECRET_REQUIRED`/`APPROVAL_SECRET_INVALID`. The secret must not be
  stored in project files or policy.
- **Experimental local vault:** AES-256-GCM + scrypt (`~/.modesmith/vault.json`,
  `secrets` CLI) is an unaudited fallback, not part of the security guarantees.
  The passphrase is read from `MODESMITH_VAULT_PASSPHRASE`/file and there is no
  OS keychain; it does not protect against a same-user shell/process. Prefer
  ADE/environment secrets. `capabilities`/`vaultStatus` mark it
  `experimental: true`. Remaining risk is accepted only as fallback; see
  `docs/adr/0001-secrets-and-http-transport.md`.
- **Threat-model limit:** if an agent has unrestricted code execution/shell as the
  same OS user, approvals are a procedural barrier, not an OS sandbox boundary;
  enforce strict mode/sandbox isolation in the ADE for hard separation. Requests
  may include human-readable `details` (summary/targets/diff) so the user sees
  the scope before approving.
- Secrets are stored in an AES-256-GCM + scrypt vault and redacted from command
  output; on Windows file permissions are not ACL protection.
- Built-in skills are bundled in `catalog/skills/` with pinned manifests
  (SHA-256) and integrity verification; imported bundles are always rescanned as
  untrusted. There is no on-demand GitHub download.
- Project-local `.agent/modes/profile.json` and `.agent/modes/policy.json` are
  trusted configuration: review them before running ModeSmith in an untrusted
  repository.
- **Updates and bootstrap:** OpenCode plugin self-update/installer and the BB
  runtime updater fetch code only from the pinned release tag/commit
  (`PLUGIN_UPDATE_REF` = `RUNTIME_TAG`, `RUNTIME_UPDATE_COMMIT` = pinned
  commit) and verify `integrations/opencode-plugin/checksums.json` (SHA-256 for
  every plugin file). Downloaded files are never evaluated in the installer or
  helper process: structure and syntax are checked by `node --check` in a child
  with a minimal environment. `MODESMITH_RAW_BASE`/`MODESMITH_UPDATE_REF` are
  rejected unless `MODESMITH_TRUST_UPDATE_OVERRIDE=1` is set explicitly, and
  then only https or loopback http is accepted. The runtime updater verifies
  `HEAD` equals the pinned commit before running `selftest`.
- **Minimal child environment:** `selftest` and runtime-update selftest spawn
  with an allowlist environment; `MODESMITH_APPROVAL_SECRET`,
  `MODESMITH_VAULT_PASSPHRASE` and provider tokens are not inherited.
- **Trusted approvals store (1.0.0):** approval grants and pending requests are
  written to `~/.modesmith/grants/<hash tasksDir>/<taskId>.json`
  (`MODESMITH_GRANTS_DIR` override) and enforced from there; forged
  `approvals`/`approvalRequests` in repository task files are ignored. Grants
  for write, exec and transition are consumed once. The project fallback
  `phase.json` is ignored when tracked by git; the local phase is stored in
  `phase.local.json`. Client/task/route-log paths reject symlinks and use
  exclusive temp files with restrictive permissions; approval commands are
  shell-quoted (`shellQuote`/`approveArgs`); the BB capability probe resolves
  `bb` as an absolute PATH executable and passes a minimal environment.

See `THREAT-MODEL.md` for actors, trust boundaries and residual risks, and
`docs/security-audit.md` for audit findings.
