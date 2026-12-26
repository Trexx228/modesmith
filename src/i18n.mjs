import { UserError } from './util.mjs';

export const UI_LANGUAGES = ['ru', 'en'];
export const CATALOG_LANGUAGE = 'ru';

const CYRILLIC_RE = /[\u0400-\u04FF]/;

export function hasCyrillic(value) {
  return CYRILLIC_RE.test(String(value ?? ''));
}

export function normalizeLanguage(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().toLowerCase();
  if (!tag) return null;
  if (tag === 'auto') return 'auto';
  const base = tag.split(/[-_]/)[0];
  if (UI_LANGUAGES.includes(base)) return base;
  return null;
}

/**
 * Язык интерфейса (сообщения, справка, ошибки). Каталог остаётся на русском
 * и помечается в ответах при английском UI.
 * Приоритет: --lang > MODESMITH_LANG/AGENT_MODES_LANG > preference.language > LANG/LC_ALL > ru.
 */
export function resolveLanguage({ explicit = null, env = process.env, preference = null } = {}) {
  if (explicit !== null && explicit !== undefined && String(explicit).trim() !== '') {
    const normalized = normalizeLanguage(String(explicit));
    if (normalized === 'auto') return detectSystemLanguage(env);
    if (!normalized) {
      throw new UserError(
        `Неподдерживаемый язык "${String(explicit)}". Доступно: ${UI_LANGUAGES.join(', ')}.`,
        'UNSUPPORTED_LANGUAGE',
        `Unsupported language "${String(explicit)}". Available: ${UI_LANGUAGES.join(', ')}.`,
      );
    }
    return normalized;
  }
  for (const key of ['MODESMITH_LANG', 'AGENT_MODES_LANG']) {
    const value = env?.[key];
    if (typeof value === 'string' && value.trim()) {
      const normalized = normalizeLanguage(value);
      if (normalized === 'auto') return detectSystemLanguage(env);
      if (normalized) return normalized;
    }
  }
  if (typeof preference === 'string' && preference.trim() && preference.trim().toLowerCase() !== 'auto') {
    const normalized = normalizeLanguage(preference);
    if (normalized && normalized !== 'auto') return normalized;
  }
  return 'ru';
}

function detectSystemLanguage(env = process.env) {
  const raw = ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE']
    .map((key) => (typeof env?.[key] === 'string' ? env[key].trim().toLowerCase() : ''))
    .find(Boolean) ?? '';
  if (!raw) return 'ru';
  const base = raw.split(/[._:@-]/)[0];
  if (base === 'en') return 'en';
  if (base === 'ru') return 'ru';
  return 'ru';
}

export function langFromArgv(argv = []) {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--lang' && index + 1 < argv.length) {
      return normalizeLanguage(argv[index + 1]) ?? null;
    }
    if (typeof token === 'string' && token.startsWith('--lang=')) {
      return normalizeLanguage(token.slice('--lang='.length)) ?? null;
    }
  }
  return null;
}

export function ui(lang, ru, en) {
  return lang === 'en' ? en : ru;
}

export function languageMeta(lang = 'ru') {
  if (lang === CATALOG_LANGUAGE) {
    return { ui: 'ru', catalog: CATALOG_LANGUAGE, mixed: false };
  }
  return {
    ui: lang,
    catalog: CATALOG_LANGUAGE,
    mixed: lang !== CATALOG_LANGUAGE,
    note: `UI messages are in ${lang === 'en' ? 'English' : lang}; catalog metadata (mode/method/skill titles, descriptions and templates) remains in Russian. Identifiers and error codes are language-neutral.`,
  };
}

/**
 * Добавляет маркер языка к ответам с английским UI, чтобы русский каталог
 * не смешивался с английским интерфейсом без пометки. Для ru ответ не меняется.
 */
export function withLanguageMeta(payload, lang = 'ru') {
  if (lang === CATALOG_LANGUAGE) return payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  if (payload.language && typeof payload.language === 'object') return payload;
  return { ...payload, language: languageMeta(lang) };
}

export const ERROR_MESSAGES_EN = {
  APPROVAL_CONFIG_CORRUPT: 'Approval config is corrupted or has an invalid format. Re-run "approval init".',
  APPROVAL_GRANT_NOT_FOUND: 'Approval grant was not found in the task journal.',
  APPROVAL_GRANT_REQUIRED: 'This transition requires an approval grant: run "approve" as the user and pass --grant.',
  APPROVAL_GRANT_SCOPE_MISMATCH: 'Approval grant scope does not cover the requested action.',
  APPROVAL_GRANT_USED: 'Approval grant has already been used.',
  APPROVAL_NOT_CONFIGURED: 'Approval secret is not configured. The user must run "approval init" with MODESMITH_APPROVAL_SECRET.',
  APPROVAL_REQUIRED: 'This action requires approval. Create a pending request with request_approval and have the user approve it via CLI/UI: run "approve" (or "approve --task <id> --request <req-id> --action ... --scope ...").',
  APPROVAL_REQUEST_CANCELLED: 'Approval request was cancelled (task cancelled or request rejected).',
  APPROVAL_REQUEST_LIMIT: 'Too many pending approval requests for this task.',
  APPROVAL_REQUEST_MISMATCH: 'Approval request does not match the task/action/scope.',
  APPROVAL_REQUEST_NOT_FOUND: 'Approval request was not found.',
  APPROVAL_REQUEST_USED: 'Approval request has already been processed.',
  APPROVAL_SECRET_INVALID: 'Invalid user approval secret.',
  APPROVAL_SECRET_MISMATCH: 'Approval secret is already configured; the current MODESMITH_APPROVAL_SECRET is required to change it.',
  APPROVAL_SECRET_REQUIRED: 'approve/reject requires the user approval secret in MODESMITH_APPROVAL_SECRET (do not store it in project files).',
  APPROVAL_SECRET_TOO_SHORT: 'MODESMITH_APPROVAL_SECRET must be at least 8 characters long.',
  AREA_REQUIRED: 'The target mode requires an area; pass --area.',
  AUDIT_LOCK_TIMEOUT: 'Could not acquire the route-log audit lock in time.',
  BACKUP_CORRUPT: 'Backup integrity check failed.',
  BACKUP_NOT_FOUND: 'Backup file was not found.',
  BAD_ARGS: 'Invalid arguments.',
  BAD_PHASE: 'Phase must be "plan" or "build".',
  BAD_PROJECT_MARKER: 'Invalid .agent/modes/project.json marker.',
  BAD_PROPOSAL_FILE: 'Could not read the proposal file.',
  BAD_PROPOSAL_JSON: 'Proposal is not valid JSON.',
  BAD_ROOT: 'Invalid project root.',
  BAD_SECRET_NAME: 'Invalid secret name.',
  BAD_SECRET_VALUE: 'Invalid secret value.',
  BUILD_PHASE_REQUIRED: 'Action requires Build phase.',
  CLIENT_CONFIG_CONFLICT: 'Client config already contains an unmanaged [mcp_servers.modesmith] section. Remove it and re-run connect.',
  CORRUPT_CONFIG: 'Config is corrupted.',
  CORRUPT_JSON: 'JSON is corrupted.',
  CORRUPT_PHASE: 'Phase file is corrupted.',
  CORRUPT_ROUTE_LOG: 'route-log.jsonl is corrupted.',
  CORRUPT_TASK: 'Task state file is corrupted.',
  EVIDENCE_COMMAND_FAILED: 'Command evidence must have exitCode 0.',
  EVIDENCE_FILE_NOT_FOUND: 'Evidence file was not found.',
  EVIDENCE_NOT_A_FILE: 'Evidence path is not a regular file.',
  EVIDENCE_OUTSIDE_ROOT: 'Evidence path is outside the project root.',
  EVIDENCE_TOO_GENERIC: 'Evidence value is too generic.',
  EVIDENCE_TOO_SHORT: 'Evidence value is too short.',
  EXEC_SPAWN_FAILED: 'Failed to start the command process.',
  FILE_MISSING: 'File is missing.',
  FILE_MODIFIED: 'File has changed since the expected state.',
  FLOW_NOT_FOUND: 'Flow was not found.',
  GATEWAY_EVIDENCE_REQUIRED: 'This evidence key only accepts machine evidence from a successful gateway command on the current routeId.',
  INVALID_APPROVAL_DETAILS: 'Invalid approval details.',
  INVALID_APPROVAL_REQUEST: 'Invalid approval request.',
  INVALID_CONFIG: 'Invalid config file.',
  INVALID_EVIDENCE: 'Invalid evidence.',
  INVALID_INPUTS: 'Invalid mode inputs.',
  INVALID_LIBRARY: 'ModeSmith registry is invalid.',
  INVALID_NOTE: 'Invalid note.',
  INVALID_POLICY: 'Invalid policy.',
  INVALID_PREFERENCES: 'Invalid preferences.',
  INVALID_PROJECT_PROFILE: 'Invalid local project profile.',
  INVALID_PROPOSAL: 'Invalid proposal.',
  INVALID_SKILL_BUNDLE: 'Invalid skill bundle.',
  INVALID_TASK_ID: 'Invalid task id. Use letters, digits, dot, dash and underscore (up to 81 chars).',
  INVALID_TRANSITION: 'Transition between modes is not allowed.',
  KEYCHAIN_UNAVAILABLE: 'OS keychain is unavailable while MODESMITH_SECRETS_BACKEND=keychain.',
  KEYCHAIN_READ_FAILED: 'Could not read secrets from the OS keychain.',
  KEYCHAIN_WRITE_FAILED: 'Could not store secrets in the OS keychain.',
  LIBRARY_NOT_FOUND: 'ModeSmith library cli.mjs was not found.',
  MANIFEST_MISMATCH: 'Skill manifest mismatch.',
  METHODS_READ_ERROR: 'Could not read the method library.',
  METHOD_NOT_FOUND: 'Method was not found.',
  MISSING_EVIDENCE: 'Required evidence is missing.',
  MISSING_MANIFEST: 'Skill manifest is missing.',
  MISSING_REQUIRED_INPUT: 'Required mode input is missing.',
  MODE_NOT_FOUND: 'Mode was not found.',
  NOT_FOUND: 'Not found.',
  NOT_VERIFIED: 'Skill is not verified.',
  NETWORK_REQUEST_FAILED: 'Network request failed.',
  NETWORK_REQUEST_TOO_LARGE: 'Network request body is larger than the configured limit.',
  NETWORK_TIMEOUT: 'Network request timed out.',
  NETWORK_UNAVAILABLE: 'Network request is unavailable in this environment.',
  NO_PROJECT: 'Project root was not found or is not a directory.',
  NO_TASKS_DIR: 'Tasks directory was not found.',
  NO_WRITE_TO_ROLLBACK: 'There are no write_file writes available to roll back.',
  PATH_OUTSIDE_ROOT: 'Path is outside the project root or blocked by the gateway.',
  PERMISSION_DENIED: 'Permission denied.',
  PHASE_MANAGED_EXTERNALLY: 'Phase is managed by an external environment (BB/OpenCode); local phase set does not apply.',
  POLICY_DENIED: 'Denied by project policy.',
  PROJECT_MARKER_CONFLICT: 'Project marker already exists for another project.',
  PROJECT_MISMATCH: 'Project mismatch: project substitution is not allowed.',
  PROJECT_NOT_FOUND: 'Project was not found.',
  PROJECT_REQUIRED: 'MCP server is not bound to a project. Start it with --project <id>, AGENT_MODES_PROJECT, or a .agent/modes/project.json marker in the root.',
  PROJECT_SCOPE_MISMATCH: 'AGENT_MODES_PROFILE does not belong to this root (directoryNames/gitRemoteNames/package.json mismatch).',
  REASON_REQUIRED: 'A reason is required.',
  ROUTE_INACTIVE: 'Task is not active; actions by routeId are blocked.',
  ROUTE_INVALID: 'routeId is invalid or stale. Get a new route with route_task.',
  ROUTE_LOG_NOT_FOUND: 'route-log.jsonl was not found.',
  ROUTE_REQUIRED: 'Action blocked: routeId is missing. Call route_task first to get a route for the task.',
  ROUTE_TASK_MISMATCH: 'routeId belongs to a different task.',
  SCOPE_REQUIRED: 'A scope is required.',
  SECRET_IN_APPROVAL_NOTE: 'Secret value is not allowed in the approval note.',
  SECRET_IN_CANCEL_REASON: 'Secret value is not allowed in the task cancellation reason.',
  SECRET_IN_TRANSITION: 'Secret value is not allowed in the transition reason or inputs.',
  SECRET_IN_CONTENT: 'Secret value is not allowed in file content.',
  SECRET_IN_EVIDENCE: 'Secret value is not allowed in evidence.',
  SECRET_NOT_FOUND: 'Secret was not found.',
  SKILL_FILE_NOT_FOUND: 'Skill file was not found.',
  SKILL_INTEGRITY_ERROR: 'Skill integrity check failed.',
  SKILL_NOT_FOUND: 'Skill was not found.',
  SKILL_NOT_LOADED: 'Required skills are not loaded. Call get_skill({ id, routeId }) or get_stage_briefing({ routeId }) first.',
  SKILL_NOT_VERIFIED: 'Skill is not verified.',
  SKILL_SOURCE_INVALID: 'modesmith-router skill template is invalid.',
  SKILL_SOURCE_MISSING: 'modesmith-router skill template was not found.',
  SKILL_TOO_LARGE: 'Skill is too large.',
  SKILL_UNSAFE: 'Skill contains unsafe content.',
  SYMLINK_NOT_ALLOWED: 'Symbolic links are not allowed.',
  TASK_CANCELLED: 'Task is cancelled. Create a new task for new work.',
  TASK_COMPLETED: 'Task is already completed. Create a new task for new work.',
  TASK_LOCKED: 'Task is locked by another operation; retry later.',
  TASK_NOT_ACTIVE: 'Task is not active.',
  TASK_NOT_FOUND: 'Task was not found.',
  TASK_REQUIRED: 'taskId is required.',
  TASK_VERSION_UNSUPPORTED: 'Task state version is newer than supported. Update ModeSmith.',
  UNKNOWN_AREA: 'Unknown area.',
  UNKNOWN_COMMAND: 'Unknown command. Use --help.',
  UNREADABLE_PATH: 'Path is not readable.',
  UNSUPPORTED_LANGUAGE: 'Unsupported language. Available: ru, en.',
  VAULT_CORRUPT: 'Vault is corrupted.',
  VAULT_DECLINED: 'Experimental vault use declined. Use OS keychain or ADE/environment secrets, or set MODESMITH_VAULT_ACCEPT=1.',
  VAULT_DECRYPT_FAILED: 'Vault decryption failed (wrong passphrase or corrupted file).',
  VAULT_EXISTS: 'Vault already exists.',
  VAULT_NOT_INITIALIZED: 'Vault is not initialized.',
  VAULT_PASSPHRASE_REQUIRED: 'MODESMITH_VAULT_PASSPHRASE is required (minimum 8 characters).',
  WRITE_ALREADY_ROLLED_BACK: 'Write has already been rolled back.',
  WRITE_FAILED: 'Failed to write file.',
  WRITE_NOT_FOUND: 'Write entry was not found in the task.',
};

function translateBadArgs(message) {
  let text = String(message ?? '');
  text = text.replace(/^Используйте:\s*/u, 'Use: ');
  text = text.replace(/требует\s+/g, 'requires ');
  text = text.replace(/\s+должен быть\s+/g, ' must be ');
  text = text.replace(/\s+должна быть\s+/g, ' must be ');
  text = text.replace(/\s+должен\s+/g, ' must ');
  text = text.replace(/\s+не найден[а-я]*/g, ' not found');
  if (!text || hasCyrillic(text)) {
    return 'Invalid arguments. See --help for usage.';
  }
  return text;
}

/**
 * Возвращает английское сообщение ошибки для английского UI. Для ru
 * сообщение не меняется. Коды ошибок языка не зависят.
 */
export function localizeError(error, lang = 'ru', isKnown = true) {
  const code = isKnown ? (error?.code ?? 'ERROR') : 'INTERNAL_ERROR';
  const original = error?.message ?? String(error);
  if (lang !== 'en') return { code, message: original };
  if (typeof error?.messageEn === 'string' && error.messageEn) {
    return { code, message: error.messageEn };
  }
  if (!isKnown) return { code, message: hasCyrillic(original) ? 'Internal error.' : original };
  if (code === 'BAD_ARGS') return { code, message: translateBadArgs(original) };
  const mapped = ERROR_MESSAGES_EN[code];
  if (mapped) return { code, message: mapped };
  if (!hasCyrillic(original)) return { code, message: original };
  return { code, message: `Operation failed (${code}). Run with --lang ru for the detailed message.` };
}

export const HELP_EN = `ModeSmith (modesmith) — agent mode router and library

Commands:
  validate [--library <dir>]
      Validate the registry of modes, projects, packs and rules.

  catalog audit [--library <dir>] [--now YYYY-MM-DD] [--overlap-threshold 0.5]
      Catalog audit: similar/duplicate modes, transitions, optional-only and duplicate
      skills, unused/high-risk methods and overdue revisions.

  projects [--library <dir>]
      Show project profiles and their areas.

  modes [list] [--library <dir>]
  modes show <id> [--library <dir>]
      Show ModeSmith modes: description, permissions, stages, skills and methods.

  flows [list] [--library <dir>]
  flows show <id> [--library <dir>]
      Show curated multi-step flows: stages, modes, platform rulesets and templates.

  policy show [--root <dir>]
      Show the effective policy: read/write/exec/secrets/phase rules and layer sources.

  doctor [--root <dir>] [--project <id>] [--client <id>] [--library <dir>] [--selftest]
      Check the environment: OS/Node, library, project, phase, ADE capabilities and
      MCP clients (opencode|claude|cursor|codex|generic). Warnings explain what is not
      configured and include the repair command. --config <file> is required for generic.
      --selftest runs a real MCP stdio handshake (initialize/tools/list/get_capabilities).

  selftest [--root <dir>] [--project <id>] [--library <dir>] [--timeout-ms <ms>]
      Run a real child MCP stdio server and verify the handshake: initialize,
      library version/build, required tools and get_capabilities. Returns
      { ok, checks, tools, missingTools, error }.

  init-project --project <id> --root <dir> [--dry-run] [--library <dir>]
      Write a .agent/modes/project.json marker to the project root so the project is
      detected from worktrees and subdirectories. Does not overwrite a foreign marker.

  init-profile [--root <dir>] [--project <id>] [--dry-run]
      Create a local .agent/modes/profile.json from project facts (package.json
      scripts, git remote, directory name). Does not overwrite an existing profile.

  plan --proposal <file|-> [--project <id>] [--explain] [--library <dir>]
      Read-only planning (Plan mode): returns mode, stage, documents, questions and
      requirements without writing anything or issuing a routeId.
      --explain adds decision.explanation with routing trace.

  route --proposal <file|-> [--project <id>] [--task <id>] [--save] [--explain] [--tasks-dir <dir>]
      Validate a route card (action/object/scope/confidence) and get a decision:
      ready | ready_with_assumption | needs_clarification | blocked.
      With --save it issues a routeId for the action gateway (Build mode).
      --explain adds decision.explanation with routing trace.

  advance --task <id> --evidence key=value [--evidence key=value ...] [--note <text>]
          [--evidence-file <json>] [--root <dir>]
      Submit stage evidence and move to the next stage (or complete the task).
      String evidence must be meaningful; structured types:
      {type:"command",command,exitCode:0,output}, {type:"file",path},
      {type:"url",url}, {type:"text",text}. Files are checked inside --root
      (default current directory); SHA-256 is stored for files.

  approve --task <id> --action <action> --scope <scope> [--request <req-id>] [--note <text>]
      Record a user permission in the task journal and return its id.
      This is a user command (CLI/UI), not an MCP tool. Requires the user secret
      MODESMITH_APPROVAL_SECRET matching the approval config (see "approval init").
      If the agent created a pending request via request_approval, pass --request <id>.
      For a transition requiring approval: --action transition --scope <mode>.

  reject --task <id> --request <req-id> [--note <text>]
      Reject a pending approval request as the user: no grant is created and the
      request is marked rejected (cancelledAt). Requires the same secret.

  approval init|status [--file <path>]
      Configure/check the user approval secret. init reads MODESMITH_APPROVAL_SECRET
      (minimum 8 characters) and stores only an scrypt hash in ~/.modesmith/approval.json
      (or MODESMITH_APPROVAL_FILE/--file).

  transition --task <id> --to <mode> --reason <text> [--approved] [--area <id>]
             [--grant <approval-id>] [--input key=value ...]
      Transition to another mode following the transitions table (with approval check).
      If the target mode requires an area and it is not defined, pass --area.
      Required target-mode inputs are validated; pass missing ones via --input
      (value may be JSON, e.g. --input "sources=[\\"docs/reference\\"]").
      For a transition requiring approval, pass --approved and --grant from "approve".

  capabilities [--root <dir>]
      Detect environment capabilities (BB, OpenCode, vault) and show the matrix:
      native / adapter / fallback / unavailable. Read-only.

  preferences show [--root <dir>]
      Show effective user preferences (language, skillsDir, autoProfile,
      statusVerbosity) and the source of each layer:
      default -> server -> user -> project -> environment -> session.

  setup plan [--root <dir>] [--library <dir>] [--config <file>]
  setup apply [--root <dir>] [--apply] [--connect] [--client <id>] [--project <id>]
      Project setup plan (local profile, policy, MCP) and idempotent apply:
      dry-run by default; --apply creates the profile, --connect configures MCP for
      opencode (default) or for --client claude|cursor|codex|generic.

  mcp-config [--client claude|cursor|codex|generic] [--root <dir>] [--library <dir>]
             [--project <id>] [--profile <file>]
      Generate MCP config without writing files: .mcp.json for Claude Code,
      .cursor/mcp.json for Cursor, a managed TOML block for Codex or generic JSON.

  mcp-status [--client opencode|claude|cursor|codex|generic] [--root <dir>] [--library <dir>]
             [--config <file>] [--format json|toml] [--top-key <key>] [--type <stdio>] [--skill <file>]
      Check the client MCP config, the modesmith-router skill and (for OpenCode)
      live heartbeat processes: current build, stale processes, warnings.

  opencode-state [--root <dir>] [--config <file>]
      Return stable OpenCode GUI-plugin state (schemaVersion 1): configured,
      strict, preferStrict, configValid, health and warnings; only the core
      reads the config, and opencode.json is never written.

  connect opencode [--root <dir>] [--project <id>] [--profile <file>]
                   [--config <file>] [--dry-run] [--no-strict]
      Write mcp.modesmith to opencode.json (with backup, preserving other keys),
      set AGENT_MODES_PHASE=build, OPENCODE=1 and strict deny rules by default for native
      OpenCode actions shell/edit/webfetch/websearch/browser/subagent/read/glob/grep/external_directory.
      --no-strict disables deny rules (not recommended: native tools bypass the gateway).
  connect claude|cursor|codex|generic [--root <dir>] [--library <dir>] [--project <id>]
                              [--profile <file>] [--config <file>] [--format json|toml]
                              [--top-key <key>] [--type <stdio>] [--skill <file>] [--dry-run]
      Write the client MCP config into the project (.mcp.json, .cursor/mcp.json or a
      managed .codex/config.toml block) and the modesmith-router skill; with backup
      and without losing other keys. generic --config <file> connects any MCP-capable
      ADE (JSON mcpServers/servers or managed TOML). --dry-run only shows the result.

  disconnect opencode [--config <file>] [--dry-run]
  disconnect claude|cursor|codex|generic [--root <dir>] [--config <file>] [--format json|toml]
                                         [--top-key <key>] [--type <stdio>] [--skill <file>] [--dry-run]
      Remove the modesmith entry and the installed modesmith-router skill (other keys
      and project config are preserved).

  phase show [--root <dir>]
  phase set <plan|build> [--root <dir>]
      Show or switch the local project phase. If an external environment (BB/OpenCode)
      owns the phase, its owner is shown and set is rejected. Local phase.json is a
      fallback; default phase is plan.

  status [--root <dir>] [--skills-dir <dir>] [--project <id>]
      Show project, phase, effective policy, vault and state/skills directories.

  secrets init|set <name>|list|remove <name> [--vault <file>]   (EXPERIMENTAL)
      Experimental local encrypted secrets vault (AES-256-GCM, passphrase from
      MODESMITH_VAULT_PASSPHRASE). Fallback only: own crypto without an OS keychain,
      unaudited; prefer ADE/environment secrets. set reads the value from stdin and
      never prints it.

  methods domains
  methods list [--domain <id>]
  methods search --query <text> [--domain <id>]
  methods show <method-id>
  methods due [--now YYYY-MM-DD] [--fail-on-due]
  methods review <method-id>... --note "<what was checked>" [--interval-days 180] [--status active|stale|deprecated] [--now YYYY-MM-DD] [--dry-run]
  methods review --due --note "<what was checked>" [--dry-run] [--interval-days 180] [--status active|stale|deprecated] [--now YYYY-MM-DD]
      Review one/many methods or all overdue ones (--due); --dry-run only shows the selection.
      Curated method library: domains, search, cards and revision.
      review updates the review date and next review date in the domain pack.

  audit verify [--tasks-dir <dir>]
      Verify the route-log.jsonl hash chain for tampering/breaks.
  audit report [--tasks-dir <dir>]
      Summary of tasks (statuses/modes/projects) and audit integrity.
  audit insights [--tasks-dir <dir>]
      Offline summary from the verified route-log: statuses, reasons, modes,
      projects, confidence and clarification/block ratios (no phrase text).
  audit archive [--tasks-dir <dir>] [--apply]
      Move the verified log to tasks/archive/route-log-*.jsonl and start a new one
      (dry-run by default; --apply performs the move; audit is kept).
  metrics [--tasks-dir <dir>] [--format prometheus|json]
      Monitoring snapshot: tasks, gateway_* events, audit health and lock metrics
      in Prometheus text exposition format (or JSON).

  task list
  task show --task <id>
  task pending
      List pending approval requests (request_approval) with a ready approve command.
  task cancel --task <id> [--reason "<reason>"]
      Cancel an active task: close it, clear routeId and pending approvals.
  task prune [--older-than-days 90] [--status completed,blocked,cancelled] [--apply]
      Move old completed/blocked/cancelled tasks to archive/tasks/ (dry-run by default).

  rollback --task <id> [--write-id <id>] [--root <dir>] [--tasks-dir <dir>]
      Roll back the latest (or specified) write_file write: restore the previous
      content from backup or delete the created file (policy is checked).

  skills list [--skills-dir <dir>]
  skills sync opencode [--root <dir>] [--skills-dir <dir>] [--opencode-skills-dir <dir>] [--dry-run] [--all]
      Sync verified ModeSmith skills (bundled + store) into
      <opencodeSkillsDir>/modesmith/<id>/SKILL.md so OpenCode sees them natively.
  skills search --query <text> [--skills-dir <dir>]
  skills verify [--skills-dir <dir>]
      Verify installed skills against the record.files manifest (SHA-256/size).
  skills export --file <bundle.json> [--skills-dir <dir>]
  skills import --file <bundle.json> [--skills-dir <dir>]
      Offline transfer of verified skills between stores/archives with manifest checks.

  mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
      Start the stdio MCP server with planning, routing, write gateway, tasks and
      bundled skill catalog tools.

Common options:
  --lang <ru|en>      UI language for help, errors and messages (catalog stays Russian)
  --tasks-dir <dir>   state directory (default .agent/modes/tasks in cwd
                      or AGENT_MODES_TASKS_DIR)
  --skills-dir <dir>  local skills store (default AGENT_MODES_SKILLS_DIR
                      or ~/.modesmith/skills)
  --library <dir>     library root (default AGENT_MODES_HOME or project directory)
  --help, -h          show this help
  --version, -v       show ModeSmith version
`;

// English descriptions for MCP tools (catalog text in results stays Russian and is marked).
export const TOOL_DESCRIPTIONS_EN = {
  get_phase: 'Read-only: current project phase and its owner (external BB/OpenCode environment or local fallback).',
  get_capabilities: 'Read-only: environment capability matrix (native / adapter / fallback / unavailable) without changing state.',
  get_audit_status: 'Read-only: task summary and route-log hash-chain integrity.',
  list_dir: 'Read-only: list files and directories inside the project root respecting read policy.',
  read_file: 'Read-only: read a text file inside the project root respecting read policy and byte limit. For large files and line ranges prefer read_range — it avoids pulling the whole file into context.',
  read_range: 'Read-only: read a line range of a project text file respecting read policy; streams to the requested lines even in large files and saves context versus full read_file. Returns content of selected lines, exact totalLines and bytesTruncated/truncated flags; maxBytes limits only the returned range.',
  search_files: 'Read-only: literal substring search in project text files respecting read policy. For regex, glob filtering and context use search_regex.',
  search_regex: 'Read-only: regex search in project text files respecting read policy; supports contextLines (0..5), caseSensitive and a glob path filter (*, ?).',
  project_map: 'Read-only: compact project map — files, sizes, headings and symbols; respects read policy and skips denied, secret and binary paths.',
  search_snippets: 'Read-only: targeted search over the local project index with line snippets, context, enclosing heading/symbol and line ranges for read_range.',
  list_methods: 'Read-only: list methods from the curated library (optionally filtered by domain).',
  search_methods: 'Read-only: find methods/checklists by query and/or domain.',
  get_method: 'Read-only: method card with steps, anti-patterns, quality criteria and authorities.',
  methods_due: 'Read-only: method revision report (overdue revisions and statuses).',
  plan_task: 'Read-only planning: selects mode, stage, area, quality packs, documents and questions. Writes nothing and issues no routeId. Call in Plan mode; proposal is a JSON object with action/object/confidence/scope/inputs/alternatives, e.g. {"action":"change","object":"config","confidence":0.9,"scope":{"area":"app"},"inputs":{"key":"value"},"alternatives":[{"action":"fix","object":"bug"}]}.',
  route_task: 'Build mode: validates the route card, saves the task and issues a routeId required by the action gateway. Call first in Build. Not available in Plan (including an external BB/OpenCode Plan phase) — use plan_task or switch the ADE to Build.',
  get_task: 'Show task state by taskId and the nextStep block (read-only).',
  list_tasks: 'List tasks in the state directory (read-only).',
  advance_task: 'Submit the current stage with evidence. Requires routeId and taskId. Optionally pass commandId: the command runs via the exec_command gateway on this routeId and machine evidence (test_result/check/verify_result/build_result) is recorded automatically, without manual JSON. Other evidence goes into evidence.',
  request_approval: 'Create a pending user approval request. Grants nothing by itself: a grant appears only after the user approves via CLI/UI.',
  transition_task: 'Transition to another mode following the transitions table. Requires routeId; when requiresApproval, also approved=true and a user-confirmed grant (CLI/UI approve after request_approval).',
  write_file: 'The only gateway write point. Requires Build phase, an active routeId, write permission of the mode and policy allow; the path must be relative inside the project root. For small edits of an existing file prefer edit_file over a full rewrite.',
  edit_file: 'Build mode: patch an existing file through the gateway. edits is an array of {oldText, newText, all?}; oldText must match once unless all:true. Same routeId, write permission, policy, approval and skills gates as write_file, with backup/rollback and gateway_edit audit.',
  preview_changes: 'Read-only dry-run for a batch of file changes: diff, policy, sizes and missing approvals/skills; writes nothing and consumes no grants.',
  verify_evidence: 'Read-only evidence verification before stage completion: required keys, gateway_exec machine evidence, secrets and freshness of file artifacts after the last write; returns verified, checks and blockers.',
  apply_changes: 'Build mode: atomically apply multiple file writes/edits through the gateway with one changeSetId, backups/rollback, a single list-scoped approval and gateway_changes audit.',
  exec_command: 'Experimental: run a named command from project.commands[key] (on the host or in a container per exec.isolation, default auto). Requires Build phase, routeId, local-exec permission, explicit policy allow and approval when required by the project. Experimental vault secrets are passed by name and redacted in output.',
  network_request: 'Build mode: HTTP request through the policy gateway. Requires routeId, network-request or network permission, network.allow/deny policy (URL/domain) and approval when required by the project; redirects are not followed and secrets are redacted in history.',
  deploy_command: 'Build mode: run a deploy command from project.commands[key] through the policy gateway. Requires routeId, deploy permission, explicit policy allow, a mandatory one-time approval with action="deploy" and required skills loaded. Arguments are shell-quoted, vault secrets are passed by name and redacted in output and history (gateway_deploy).',
  publish_command: 'Build mode: run a publish command from project.commands[key] through the policy gateway. Requires routeId, publish permission, explicit policy allow, a mandatory one-time approval with action="publish" and required skills loaded. Arguments are shell-quoted, vault secrets are passed by name and redacted in output and history (gateway_publish).',
  search_skills: 'Find bundled and local verified skills by query (offline).',
  list_skills: 'Read-only: list installed and bundled skills with the bundled flag.',
  get_skill: 'Read-only: read SKILL.md or a manifest file of a skill by id (optional file, e.g. references/rubric.md). With routeId, records skill loading in the task (required for write_file/exec_command).',
  get_stage_briefing: 'One call per stage on an active routeId: verifies integrity and records loading of required skills, returns SKILL.md core for newly loaded skills (already loaded ones are contentOmitted:true; use get_skill for full text), stage method cards, required evidence, next stage and write-readiness checklist.',
};

export const SCHEMA_DESCRIPTIONS_EN = {
  'Относительный путь; по умолчанию "."': 'Relative path; defaults to "."',
  'Лимит байт (по умолчанию 200000, максимум 1048576)': 'Byte limit (default 200000, maximum 1048576)',
  'Стартовый каталог, по умолчанию "."': 'Start directory, defaults to "."',
  'Максимум совпадений (по умолчанию 50, максимум 200)': 'Maximum matches (default 50, maximum 200)',
  'Первая строка (с 1, по умолчанию 1)': 'First line (1-based, default 1)',
  'Последняя строка включительно; по умолчанию startLine+maxLines-1': 'Last line inclusive; defaults to startLine+maxLines-1',
  'Лимит строк, если endLine не задан (по умолчанию 200, максимум 1000)': 'Line limit when endLine is omitted (default 200, maximum 1000)',
  'Нумеровать строки в content (по умолчанию false)': 'Prefix content lines with numbers (default false)',
  'Лимит байт (по умолчанию 100000, максимум 1048576)': 'Byte limit (default 100000, maximum 1048576)',
  'Регулярное выражение (до 300 символов)': 'Regular expression (up to 300 chars)',
  'Строк контекста до/после (0..5, по умолчанию 0)': 'Context lines before/after (0..5, default 0)',
  'Учитывать регистр (по умолчанию false)': 'Case-sensitive (default false)',
  'Фильтр путей, например "*.ts" или "src/**/*.mjs"': 'Path filter, e.g. "*.ts" or "src/**/*.mjs"',
  'Дата YYYY-MM-DD': 'Date YYYY-MM-DD',
  'Карточка слотов (JSON-объект): action, object, confidence, scope, inputs, alternatives. Пример: {"action":"change","object":"config","confidence":0.9,"scope":{"area":"app"},"inputs":{"key":"value"},"alternatives":[{"action":"fix","object":"bug"}]}. action/object — только id из словаря (например fix/bug, add/feature, review/code, change/docs, produce/text); confidence — число 0..1; scope — {"area":"id"} или {"targets":["путь"]}; inputs — объект {"ключ":"значение"}; alternatives — массив объектов {"action":"...","object":"..."}.': 'Slot card (JSON object): action, object, confidence, scope, inputs, alternatives. Example: {"action":"change","object":"config","confidence":0.9,"scope":{"area":"app"},"inputs":{"key":"value"},"alternatives":[{"action":"fix","object":"bug"}]}. action/object must be vocabulary ids (e.g. fix/bug, add/feature, review/code, change/docs, produce/text); confidence is 0..1; scope is {"area":"id"} or {"targets":["path"]}; inputs is an object {"key":"value"}; alternatives is an array of {"action":"...","object":"..."} objects.',
  'Та же карточка слотов, что и в plan_task (JSON-объект): action/object/confidence/scope/inputs/alternatives; пример: {"action":"fix","object":"bug","confidence":0.9,"scope":{"area":"app"},"inputs":{},"alternatives":[]}.': 'The same slot card as in plan_task (JSON object): action/object/confidence/scope/inputs/alternatives; example: {"action":"fix","object":"bug","confidence":0.9,"scope":{"area":"app"},"inputs":{},"alternatives":[]}.',
  'id проекта; обычно определяется из сессии/каталога': 'Project id; usually detected from session/directory',
  'Добавить decision.explanation с трассировкой решения': 'Add decision.explanation with the routing trace',
  'id существующей задачи при уточнении/продолжении': 'Existing task id for clarification/continuation',
  'Текстовое/структурированное evidence для не-машинных ключей; можно не передавать': 'Text/structured evidence for non-machine keys; optional',
  'Необязательно: именованная команда project.commands[commandId] через шлюз перед сдачей этапа': 'Optional: named project.commands[commandId] command via the gateway before submitting the stage',
  'Имена секретов vault для commandId': 'Vault secret names for commandId',
  'Экспериментально: имена секретов локального vault для инъекции в окружение процесса': 'Experimental: local vault secret names to inject into the process environment',
  'write, local-exec, transition, deploy...': 'write, local-exec, transition, deploy...',
  'Что именно разрешено, например src/ или *': 'What is allowed, e.g. src/ or *',
  'Карточка для человека: summary, targets (список файлов/путей), diff (фрагмент до 20000 символов)': 'Human-readable card: summary, targets (file/path list), diff (fragment up to 20000 chars)',
  'Относительный путь внутри корня проекта': 'Relative path inside the project root',
  'Ключ из commands профиля проекта': 'Key from the project profile commands',
  'Аргументы команды (экранируются при сборке командной строки)': 'Command arguments (shell-quoted when building the command line)',
  'Необязательный файл из манифеста скилла; по умолчанию SKILL.md.': 'Optional file from the skill manifest; defaults to SKILL.md.',
  'Активный routeId задачи': 'Active task routeId',
  'Абсолютный http(s) URL запроса': 'Absolute http(s) request URL',
  'HTTP-метод: GET, POST, PUT или DELETE': 'HTTP method: GET, POST, PUT or DELETE',
  'Заголовки запроса (имя: строка)': 'Request headers (name: string value)',
  'Тело запроса: строка, JSON-объект или массив': 'Request body: string, JSON object or array',
  'Точечные замены: [{oldText, newText, all?}]': 'Targeted replacements: [{oldText, newText, all?}]',
  'Заменить все вхождения oldText (по умолчанию требуется единственное)': 'Replace all oldText occurrences (unique match is required by default)',
  'Стартовый каталог для карты (по умолчанию ".")': 'Starting directory for the map (default ".")',
  'Максимум файлов в карте (по умолчанию 40, максимум 200)': 'Maximum files in the map (default 40, max 200)',
  'Включать заголовки и символы (по умолчанию true)': 'Include headings and symbols (default true)',
  'Строка поиска (1..200 символов)': 'Search string (1..200 chars)',
  'Стартовый каталог для поиска (по умолчанию ".")': 'Starting directory for search (default ".")',
  'Максимум совпадений (по умолчанию 20, максимум 100)': 'Maximum matches (default 20, max 100)',
  'Строк контекста до/после (0..3, по умолчанию 1)': 'Context lines before/after (0..3, default 1)',
  'Учитывать регистр при поиске (по умолчанию false)': 'Case-sensitive search (default false)',
  'Фильтр путей для сниппетов, например "*.md" или "src/**/*.js"': 'Path filter for snippets, e.g. "*.md" or "src/**/*.js"',
  'Необязательный routeId: включает проверку approvals и загрузки скиллов': 'Optional routeId: enables approval and loaded-skills checks',
  'Список изменений {path, content|edits}': 'List of changes {path, content|edits}',
  'Полное содержимое для записи': 'Full content to write',
};

function translateSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const out = { ...schema };
  if (typeof out.description === 'string' && SCHEMA_DESCRIPTIONS_EN[out.description]) {
    out.description = SCHEMA_DESCRIPTIONS_EN[out.description];
  }
  if (out.properties && typeof out.properties === 'object') {
    out.properties = Object.fromEntries(
      Object.entries(out.properties).map(([key, value]) => [key, translateSchema(value)]),
    );
  }
  if (out.items && typeof out.items === 'object') out.items = translateSchema(out.items);
  return out;
}

export function translateToolDefinitions(tools, lang = 'ru') {
  if (lang !== 'en' || !Array.isArray(tools)) return tools;
  return tools.map((tool) => ({
    ...tool,
    description: TOOL_DESCRIPTIONS_EN[tool.name] ?? tool.description,
    inputSchema: translateSchema(tool.inputSchema),
  }));
}
