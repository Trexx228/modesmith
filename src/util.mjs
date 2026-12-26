export class UserError extends Error {
  constructor(message, code = 'USER_ERROR', messageEn = null, details = null) {
    super(message);
    this.name = 'UserError';
    this.code = code;
    if (typeof messageEn === 'string' && messageEn) this.messageEn = messageEn;
    if (details !== null && details !== undefined) this.details = details;
  }
}

export class RouteInputError extends UserError {
  constructor(message, messageEn = null, details = null) {
    super(message, 'INVALID_PROPOSAL', messageEn, details);
    this.name = 'RouteInputError';
  }
}

export function toPosix(value) {
  return String(value).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

export function hasValue(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  return value !== undefined && value !== null;
}

export function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()))];
}

/**
 * Quotes one argv element for display in a shell command. Never interpolate a
 * value into a shell line without this helper: approval scope/action come from
 * the agent. POSIX uses single quotes; Windows PowerShell doubles apostrophes.
 */
export function shellQuote(value, platform = process.platform) {
  const text = String(value);
  if (platform === 'win32') return `'${text.replace(/'/g, "''")}'`;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

export function formatShellCommand(argv, platform = process.platform) {
  return argv.map((part) => shellQuote(part, platform)).join(' ');
}

export function approvalArgs({ taskId, requestId, action, scope }) {
  return ['approve', '--task', String(taskId), '--request', String(requestId), '--action', String(action), '--scope', String(scope)];
}
