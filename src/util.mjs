export class UserError extends Error {
  constructor(message, code = 'USER_ERROR', messageEn = null) {
    super(message);
    this.name = 'UserError';
    this.code = code;
    if (typeof messageEn === 'string' && messageEn) this.messageEn = messageEn;
  }
}

export class RouteInputError extends UserError {
  constructor(message, messageEn = null) {
    super(message, 'INVALID_PROPOSAL', messageEn);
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
