# Vault cryptographic audit preparation

Status: **experimental fallback** for hosts without an OS keychain
(`secret-tool` on Linux/libsecret, `security` on macOS). The AES-256-GCM vault
has **not** undergone an independent external cryptographic audit. This
document records the exact construction, known limitations, test vectors and
benchmark procedure so an external audit can start from verified facts.

## Algorithm selection

| Component | Choice | Notes |
|---|---|---|
| Authenticated encryption | AES-256-GCM (Node.js `node:crypto`) | 256-bit key, 96-bit IV, 128-bit authentication tag |
| Key derivation | scrypt (Node.js `crypto.scryptSync`) | N = 2^14 (16384), r = 8, p = 1 (Node.js defaults), dkLen = 32 bytes |
| Salt | 16 random bytes per envelope (`crypto.randomBytes`) | Stored as base64 in the envelope |
| IV / nonce | 12 random bytes per encryption (`crypto.randomBytes`) | Fresh for every write; GCM nonce reuse is avoided by re-encrypting the whole vault on every change |
| Envelope | JSON, `version: 1`, `kdf: "scrypt"`, base64 `salt`, `iv`, `tag`, `ciphertext` | Plaintext is UTF-8 JSON of the secret map |
| File permissions | `0o600` where supported (POSIX) | Windows ACLs follow the user profile defaults |
| Atomic write | write temp file (`O_CREAT`/`O_EXCL`-style unique name) then `renameSync` | Mode set to `0o600` after rename |
| Additional data (AAD) | none | Envelope metadata (`version`, `kdf`, `salt`, `iv`) is not authenticated directly; `version`/`kdf` are validated before decryption |

Inspection of the implementation: `src/secrets.mjs` (`encryptData`,
`decryptData`, `writeVaultEnvelope`, `readEnvelope`, `readSecrets`,
`writeSecrets`).

## Key derivation and passphrase handling

- Passphrase sources: `MODESMITH_VAULT_PASSPHRASE` (environment) or
  `MODESMITH_VAULT_PASSPHRASE_FILE` (first line, trailing newline stripped);
  minimum length 8 characters. Interactive passphrase prompt is not implemented.
- The passphrase is passed to Node.js `scryptSync` and is not written to disk by
  ModeSmith. On Windows the fallback vault is the default backend.
- Keys are not cached between commands: each read/write derives the key from
  scrypt.

## Known limitations

- No independent cryptographic audit (this document is preparation, not a
  certification).
- Master passphrase lives in the process environment (visible to same-user
  processes and some OS diagnostics); no HSM, OS keychain wrapping, or hardware
  token/FIDO2 integration.
- No key rotation or re-encryption workflow (changing the passphrase requires
  reading and rewriting the vault manually).
- No memory zeroization guarantees in JavaScript; secret plaintext exists in
  garbage-collected strings/buffers during a command.
- No AAD binding of envelope metadata; tampering with `version`/`kdf` fails
  closed (`VAULT_CORRUPT`), tampering with `salt`/`iv`/`tag`/`ciphertext` fails
  authentication (`VAULT_DECRYPT_FAILED`).
- Same-user shell/process isolation is out of scope: approvals and OS sandboxing
  remain the hard boundary (`SECURITY.md`, `THREAT-MODEL.md`).

## Strict mode (fully disable the vault)

Set `MODESMITH_SECRETS_BACKEND=none` (also accepts `disabled`/`off`) to reject
the fallback vault and OS keychain entirely. Vault operations fail with
`SECRETS_BACKEND_DISABLED`, `vaultStatus` reports `mode: "disabled"`,
`capabilities.secrets` is unavailable with a warning, and secrets must be
supplied by the ADE/environment outside ModeSmith. `MODESMITH_SECRETS_BACKEND=keychain`
remains fail-closed when no OS keychain is available (`KEYCHAIN_UNAVAILABLE`).

## Test vectors and negative checks

`tests/vault-audit.test.mjs` verifies:

- envelope shape: `version: 1`, `kdf: "scrypt"`, 16-byte salt, 12-byte IV,
  16-byte GCM tag, base64 ciphertext, `0o600` file mode where enforced;
- round-trip of known secret values (including empty/short/long values) and
  `getSecrets` equality;
- wrong passphrase → `VAULT_DECRYPT_FAILED`;
- tampered `ciphertext`, `tag`, `iv` and `salt` → `VAULT_DECRYPT_FAILED`;
- tampered `version`/`kdf` → `VAULT_CORRUPT`;
- `MODESMITH_SECRETS_BACKEND=none` → `SECRETS_BACKEND_DISABLED` and
  `vaultStatus().mode === 'disabled'`.

Deterministic known-answer vectors (fixed salt/IV) require injecting randomness
into `encryptData`; that seam is intentionally not exposed in the public API.
If an audit requires KAT fixtures, add an internal test-only injection point and
publish the resulting vectors with the audit package.

## Benchmark procedure

`npm run vault:benchmark` (`scripts/vault-benchmark.mjs`) runs scrypt + AES-GCM
writes and reads in an isolated temporary directory using the real vault code,
prints JSON with `writeMs`/`readMs` summaries (`meanMs`, `minMs`, `p50Ms`,
`p95Ms`, `p99Ms`, `maxMs`), envelope sizes, and never prints secret values.
Use `--iterations` and `--secret-bytes` for larger runs; archive the JSON next
to the audit request. Results are machine-local measurements, not a security
claim.

## External audit firms (to contact by the owner)

Candidate firms (not contacted by this repository; contacting vendors and
contracting/payment are owner decisions):

- Trail of Bits
- NCC Group
- Cure53
- Include Security

Audit request should include: this document, `src/secrets.mjs`, the envelope
JSON schema, `SECURITY.md`/`THREAT-MODEL.md`, benchmark output, and the test
vector/negative-check list above.
