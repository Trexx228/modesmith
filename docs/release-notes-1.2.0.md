# ModeSmith 1.2.0

ModeSmith 1.2.0 is a minor release that extends the policy gateway to network,
deploy and publish operations, hardens execution isolation defaults, and adds
monitoring, eval-consent and audit-preparation tooling. The 23 original MCP
tools and their JSON schemas remain frozen; three additive tools bring the
contract snapshot to 26.

## Highlights

- **Gateway coverage:**
  - `network_request` (additive MCP tool): HTTP `GET|POST|PUT|DELETE` through
    the gateway with Build/route/permission checks, `network.allow/deny`
    domains/URLs, one-time `network-request` approval, size/time limits, no
    redirect following, redacted `gateway_network` history.
  - SSRF guard resolves all DNS addresses before the request, pins the checked
    IP on the connection (DNS-rebinding protection), blocks private/loopback/
    link-local/multicast IPv4/IPv6, IPv4-mapped IPv6, 6to4, NAT64
    (`64:ff9b::/96`), Teredo and local-use NAT64 `64:ff9b:1::/48` (RFC 8215).
  - `deploy_command` and `publish_command` (additive MCP tools): named profile
    commands with `deploy`/`publish` permissions, mandatory one-time approvals,
    policy allow/deny evaluated on the full command line with shell-quoted
    `args`, vault secret redaction, `gateway_deploy`/`gateway_publish` history
    and single-use grants.
- **Execution isolation:**
  - `exec.isolation` defaults to `auto`: Docker/Podman is used when CLI and
    daemon are usable (`--version` + `info` probe), otherwise the host with a
    warning.
  - Explicit `exec.isolation: "docker"` is fail-closed (`CONTAINER_REQUIRED`
    when Docker or its daemon is unavailable; Podman does not substitute); an
    invalid mode fails with `BAD_POLICY`.
  - Container commands run with `--cap-drop ALL`, `no-new-privileges`,
    `--network none|bridge`, resource limits, project-root-only mount, host
    `--user uid:gid` on POSIX, POSIX-quoted args even from a Windows host, and
    timeout cleanup with `rm -f` fallback + warning when cleanup fails.
  - `migrate-isolation` (dry-run by default) adds the policy setting to existing
    projects; `init-project`/`setup apply` offer the choice interactively.
- **Secrets and vault:**
  - First-use warning for the experimental fallback vault (interactive
    confirmation, `VAULT_DECLINED` on refusal, one-time non-interactive marker,
    `MODESMITH_VAULT_ACCEPT=1`, `capabilities.secrets.warning`).
  - `MODESMITH_SECRETS_BACKEND=none` disables vault/keychain completely
    (`SECRETS_BACKEND_DISABLED`).
  - Audit preparation: `docs/security/vault-audit.md` (parameters, limitations,
    test vectors, audit firms) and `npm run vault:benchmark`.
- **Eval and consent:** local eval consent pipeline
  (`scripts/extract-consent-phrases.mjs`, `eval/anonymize.mjs`,
  `eval/privacy-policy.md`) with fail-closed consent, <=90-day retention and
  anonymized `*.local.json` output; committed eval remains 500 synthetic/matrix
  scenarios (504 checks).
- **CI and plugins:** `plugin-e2e` covers OpenCode, universal, native Claude
  Code plugin placeholders + MCP handshake, and BB runtime pin/selftest;
  `container-e2e` runs 14 live Docker isolation scenarios on Ubuntu;
  `selftest` checks `deploy_command`/`publish_command`/`network_request`.
- **Operations:** dependency-free Prometheus text exporter
  (`node src/cli.mjs metrics [--format prometheus|json]`), `docs/metrics.md`,
  optional `deploy/monitoring/` compose + alert rules; lock retries use
  exponential backoff 5->200 ms with metrics in `get_audit_status().locks` and
  `audit report.locks`; `methods review` supports multiple ids and
  `--due`/`--dry-run`; task prune archives old tasks by default.

## Upgrade guide (1.1.1 -> 1.2.0)

- **Versions:** root `1.2.0`, BB plugin `1.2.0`, OpenCode plugin `1.2.0`,
  Claude Code plugin manifest `1.2.0`, `plugin.toml` contract `1.22`.
- **Release pin:** `RUNTIME_TAG = bb-plugin/v1.2.0`.
  `RUNTIME_COMMIT = 8c9e14213cec98240481e361e7e550f1d551ebb0` (prepare-release
  code commit, pinned in the follow-up pin commit); the annotated release tag
  is placed on the release merge commit. `integrations/opencode-plugin/checksums.json`
  is recalculated for the release.
- **Upgrade existing projects:** default `exec.isolation` is `auto`; existing
  `.agent/modes/policy.json` keeps its explicit `isolation` if already set.
  Run `node src/cli.mjs migrate-isolation [--mode auto|docker|none] --apply` if
  you want to write the setting explicitly.
- **Existing policies:** explicit `exec.isolation: "docker"` now fails closed
  when Docker is unavailable; use `auto` for host fallback or install Docker.
- **BB plugin:** reinstall/update to `1.2.0`; **Update runtime** fetches the
  pinned commit and verifies `HEAD == expected commit`.
- **OpenCode plugin:** update with **"Update plugin from GitHub"** or rerun
  `integrations/opencode-plugin/install.mjs`; Desktop may ask to **Enable
  plugin "ModeSmith"?** again after the SHA changes.
- **Claude Code:** update the marketplace/plugin or `connect claude`; the MCP
  server exposes the additive `network_request`, `deploy_command`,
  `publish_command` tools.
- **Monitoring:** schedule `node src/cli.mjs metrics` into a node_exporter
  textfile collector; see `docs/metrics.md`.

## Verification

- `node src/cli.mjs validate` - registry and schemas valid.
- `npm run check` - full test suite (280 tests: 266 pass, 14 live-container
  gated; eval 500/500 scenarios, 504 checks; `check:cjs`).
- `MODESMITH_CONTAINER_LIVE=1 npm run test:container-live` - 14/14 live Docker
  scenarios.
- `node scripts/e2e-plugins.mjs` - 89/89 checks.
- `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run release:check` - green before the release PR.
- CI matrix: Ubuntu and Windows x Node 22/24/26, plus `plugin`, `plugin-e2e`
  and `container-e2e` (Ubuntu).

Security and threat details: `docs/security-audit.md`, `SECURITY.md`,
`THREAT-MODEL.md`, `docs/adr/0003-1.0-contracts-and-scope.md`.
