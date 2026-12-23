# Security policy

## Reporting a vulnerability

Do not open a public issue for an unpatched vulnerability. Report it privately
to the repository owner (Trexx228) with a minimal reproduction, affected
version/commit and impact. Do not include real secrets or personal data.

## Security model

- Gateway writes enforce canonical paths, symlink refusal, `O_NOFOLLOW`, inode
  checks and policy deny rules.
- Commands run in Docker/Podman by default; host fallback requires explicit
  `exec.allowUnsandboxed: true` and is marked `isolation: "none"`.
- Secrets are stored in an AES-256-GCM + scrypt vault and redacted from command
  output; on Windows file permissions are not ACL protection.
- Skill Hub pins GitHub commit SHAs, rejects high-risk findings, archives and
  executable binaries by extension; trusted repositories accept inert assets
  and medium findings with warnings. Imported bundles are always rescanned as
  untrusted.
- Project-local `.agent/modes/profile.json` and `.agent/modes/policy.json` are
  trusted configuration: review them before running ModeSmith in an untrusted
  repository.

See `docs/security-audit.md` for the latest audit findings and residual risks.
