# Eval data consent policy

ModeSmith's committed eval suite (`eval/cases.json`, 500 synthetic/matrix-derived
scenarios) contains no real user phrases. Real phrases from a local session
archive may be used for local threshold calibration only when the archive owner
has explicitly consented, and they must stay in gitignored `*.local.json` files.

## Opt-in and scope

- Consent is explicit, recorded in a local consent file (JSON, version 1) that
  names the scope `eval`, the grant date, expiry date, retention period and
  archive location. Without a valid consent file the extraction script refuses
  to run (`CONSENT_REQUIRED` / `CONSENT_INVALID` / `CONSENT_EXPIRED` /
  `CONSENT_SCOPE`).
- Consent can be withdrawn at any time by revoking/deleting the consent file;
  existing local outputs must then be deleted and are never committed.
- Consent files and extracted phrase files live outside the public repository
  (`*.local.json` is in `.gitignore`).

## Data retention

- Extracted local phrase files are retained for at most **90 days** (the script
  rejects `retentionDays > 90` and records `deleteAfter`).
- The owner can delete any local phrase file immediately; nothing is uploaded,
  synced or shared with third parties.
- Committed eval cases must remain synthetic/matrix-derived; real phrases are
  local-only and are not part of CI artifacts.

## Anonymization

Before writing local output the script:

1. strips system wrappers, service messages, commands and continuations;
2. removes emails, URLs, bearer/API tokens, long hex secrets, phone numbers,
   IP addresses, home/user paths (`eval/anonymize.mjs`, built on
   `eval/extract-phrases.mjs`);
3. removes private-key blocks, SSNs, credit-card-like numbers and
   `password=`/`api_key=`/`token=` assignments;
4. replaces explicitly listed project/user identifiers with salted SHA-256
   prefixes (`<id:...>`; optional local `MODESMITH_ANON_SALT`).

Residual risk: free-text context can still contain identifying details that
regexes do not catch. Review local outputs manually before using them for
calibration; never commit them.

## Usage

- Only for local routing threshold calibration (`eval/calibrate.mjs`,
  `eval/classifier.mjs`) and human review.
- Output files must end with `.local.json`; the script refuses any other target
  path.
- Aggregated statistics may be quoted in reports; raw phrases stay local.
