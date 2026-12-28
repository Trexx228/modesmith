# Security policy

## Reporting a vulnerability

Do not open a public issue for an unpatched vulnerability. Report it privately
to the repository owner (Trexx228) with a minimal reproduction, affected
version/commit and impact. Do not include real secrets or personal data.

## Security model

- Gateway writes enforce canonical paths, symlink refusal, `O_NOFOLLOW`, inode
  checks and policy deny rules.
- Commands run on the host only for named `project.commands[commandId]` entries
  under Build phase, active `routeId`, `local-exec` permission and policy allow;
  a `local-exec` approval is required only when
  `approvalPolicy.requiresApprovalFor` explicitly includes `local-exec`
  (`ownerGate` and legacy `test`/`build` entries do not gate allowed local
  commands); `deploy`/`publish` always require their own one-time approval.
  **Default `exec.allow` is empty**, so host execution requires an explicit
  project/layer allow list. `exec.isolation: auto` (default) uses a
  restricted Docker/Podman container when a usable runtime is available and
  otherwise falls back to the host with a warning. Explicit
  `exec.isolation: docker` is fail-closed: if Docker is unavailable (or only
  another runtime such as Podman is present) the command is not executed and
  fails with `CONTAINER_REQUIRED`; an invalid mode fails with `BAD_POLICY`.
  Sandboxing/isolation beyond this remains the ADE's responsibility.
- `approve`/`reject` CLI commands require a user-held secret
  (`MODESMITH_APPROVAL_SECRET`) verified against a scrypt hash in
  `~/.modesmith/approval.json` (configured with `node src/cli.mjs approval init`;
  `connect opencode --strict` auto-initializes using the env secret or a
  generated `approval.secret` beside `approval.json`, mode 0600 outside the
  project, which CLI/UI approve read when the env var is absent).
  The MCP agent has no approval tool and cannot create a grant by calling
  `request_approval`; CLI calls without/with a wrong secret fail with
  `APPROVAL_SECRET_REQUIRED`/`APPROVAL_SECRET_INVALID`. The secret must not be
  stored in project files or policy.
- **OS keychain and experimental vault:** when `secret-tool` (Linux/libsecret)
  or `security` (macOS) is available, secrets are stored in the OS keychain
  (`MODESMITH_SECRETS_BACKEND=auto|keychain|vault`,
  `MODESMITH_KEYCHAIN_BACKEND=none` disables the keychain). Without a keychain
  (including Windows) the built-in AES-256-GCM + scrypt vault
  (`~/.modesmith/vault.json`, `secrets` CLI) is an unaudited fallback, not
  part of the security guarantees; the passphrase is read from
  `MODESMITH_VAULT_PASSPHRASE`/file and does not protect against a same-user
  shell/process. Prefer ADE/environment secrets. `capabilities`/`vaultStatus`
  report `experimental: false` with `backend: secret-tool|macos-keychain` for
  the OS keychain and `experimental: true` for the fallback; see
  `docs/adr/0001-secrets-and-http-transport.md`.
- **Threat-model limit:** if an agent has unrestricted code execution/shell as the
  same OS user, approvals are a procedural barrier, not an OS sandbox boundary;
  enforce strict mode/sandbox isolation in the ADE for hard separation. OpenCode
  `connect opencode` and the plugin installer default to strict deny rules for
  native `shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory`
  and set `AGENT_MODES_PHASE=build` plus `OPENCODE=1` in the MCP environment
  (`--no-strict`/`--no-connect` opt out); `execute` (Code Mode) is the MCP
  transport and nested tools still obey the deny rules. The deny-rule schema was
  verified on OpenCode 2.6.7 and should be re-checked on other versions/threads. Requests may include human-readable
  `details` (summary/targets/diff) so the user sees the scope before approving.
- Secrets are stored in an AES-256-GCM + scrypt vault and redacted from command
  output; on Windows file permissions are not ACL protection.
- Built-in skills are bundled in `catalog/skills/` with pinned manifests
  (SHA-256) and integrity verification; imported bundles are always rescanned as
  untrusted. There is no on-demand GitHub download.
- Project-local `.agent/modes/profile.json` and `.agent/modes/policy.json` are
  trusted configuration: review them before running ModeSmith in an untrusted
  repository.
- **Updates and bootstrap:** OpenCode plugin self-update (including the
  background check on Desktop startup) and installer, plus the BB runtime
  updater, fetch code only from the pinned release tag/commit
  (`PLUGIN_UPDATE_REF` = `RUNTIME_TAG`, `RUNTIME_UPDATE_COMMIT` = pinned
  commit) and verify `integrations/opencode-plugin/checksums.json` (SHA-256 for
  every plugin file). Startup auto-update can be disabled with
  `MODESMITH_PLUGIN_AUTO_UPDATE=0`. Downloaded files are never evaluated in the installer or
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
  for write, exec and transition are consumed once per scope element: a
  single-element scope is one-time, while a multi-item scope list (exact paths
  or commandIds) is consumed item-by-item until all are used. Native OpenCode
  strict rules also deny `glob`/`grep`/`external_directory`, so file search and
  `.env` reads cannot bypass the gateway. The project fallback
  `phase.json` is ignored when tracked by git; the local phase is stored in
  `phase.local.json`. Client/task/route-log paths reject symlinks and use
  exclusive temp files with restrictive permissions; approval commands are
  shell-quoted (`shellQuote`/`approveArgs`); the BB capability probe resolves
  `bb` as an absolute PATH executable and passes a minimal environment.

See `THREAT-MODEL.md` for actors, trust boundaries and residual risks, and
`docs/security-audit.md` for audit findings.
