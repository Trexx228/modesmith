import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { UserError, hasValue } from './util.mjs';
import { evaluatePath } from './policy.mjs';

const MAX_FILE_EVIDENCE_BYTES = 1024 * 1024;

function evidenceError(message, code = 'INVALID_EVIDENCE') {
  return new UserError(message, code);
}

function validateText(key, raw, evidencePolicy) {
  if (typeof raw !== 'string') throw evidenceError(`evidence "${key}" должен быть строкой или структурированным объектом`);
  const text = raw.trim();
  const minLength = evidencePolicy?.minTextLength ?? 8;
  if (text.length < minLength) {
    throw evidenceError(
      `evidence "${key}" слишком короткое: нужно не менее ${minLength} символов, чтобы подтвердить результат.`,
      'EVIDENCE_TOO_SHORT',
    );
  }
  const rejected = new Set((evidencePolicy?.rejectValues ?? []).map((item) => item.toLowerCase()));
  if (rejected.has(text.toLowerCase())) {
    throw evidenceError(
      `evidence "${key}" = "${text}" не подтверждает результат: укажите команду и вывод, путь к артефакту или конкретный факт.`,
      'EVIDENCE_TOO_GENERIC',
    );
  }
  return text;
}

function validateFile(key, relativeOrAbsolute, rootDir, policy = null) {
  if (typeof relativeOrAbsolute !== 'string' || !relativeOrAbsolute.trim()) {
    throw evidenceError(`evidence "${key}" типа file должен содержать непустой path`);
  }
  const root = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.resolve(root, relativeOrAbsolute);
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    throw evidenceError(`evidence "${key}": путь "${relativeOrAbsolute}" выходит за пределы корня проекта`, 'EVIDENCE_OUTSIDE_ROOT');
  }
  if (policy) {
    const relCandidate = path.relative(root, candidate).split(path.sep).join('/');
    const access = evaluatePath(policy, 'read', relCandidate);
    if (!access.allowed) {
      throw evidenceError(`evidence "${key}": чтение "${relCandidate}" запрещено политикой (${access.reason})`, 'POLICY_DENIED');
    }
  }
  if (!fs.existsSync(candidate)) {
    throw evidenceError(`evidence "${key}": файл не найден: ${relativeOrAbsolute}`, 'EVIDENCE_FILE_NOT_FOUND');
  }
  const realPath = fs.realpathSync(candidate);
  if (realPath !== root && !realPath.startsWith(`${root}${path.sep}`)) {
    throw evidenceError(`evidence "${key}": реальный путь "${relativeOrAbsolute}" выходит за пределы корня проекта`, 'EVIDENCE_OUTSIDE_ROOT');
  }
  if (policy) {
    const relReal = path.relative(root, realPath).split(path.sep).join('/');
    const access = evaluatePath(policy, 'read', relReal);
    if (!access.allowed) {
      throw evidenceError(`evidence "${key}": чтение "${relReal}" запрещено политикой (${access.reason})`, 'POLICY_DENIED');
    }
  }
  const openFlag = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd = null;
  try {
    fd = fs.openSync(realPath, openFlag);
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) {
      throw evidenceError(`evidence "${key}": путь "${relativeOrAbsolute}" не является файлом`, 'EVIDENCE_NOT_A_FILE');
    }
    if (fstat.size > MAX_FILE_EVIDENCE_BYTES) {
      throw evidenceError(
        `evidence "${key}": файл "${relativeOrAbsolute}" больше ${MAX_FILE_EVIDENCE_BYTES} байт и не может быть захеширован как evidence`,
        'EVIDENCE_TOO_LARGE',
      );
    }
    const realOpened = fs.realpathSync(realPath);
    if (realOpened !== realPath) {
      throw evidenceError(`evidence "${key}": файл был подменён во время открытия`, 'EVIDENCE_OUTSIDE_ROOT');
    }
    const diskStat = fs.statSync(realOpened);
    if (`${diskStat.dev}:${diskStat.ino}` !== `${fstat.dev}:${fstat.ino}`) {
      throw evidenceError(`evidence "${key}": файл был подменён во время открытия`, 'EVIDENCE_OUTSIDE_ROOT');
    }
    const hash = createHash('sha256').update(fs.readFileSync(fd)).digest('hex');
    return {
      type: 'file',
      path: realOpened.slice(root.length).replace(/^[\\/]/, '').split(path.sep).join('/'),
      size: fstat.size,
      sha256: hash,
    };
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (error?.code === 'ELOOP') {
      throw evidenceError(`evidence "${key}": чтение через символическую ссылку запрещено`, 'EVIDENCE_OUTSIDE_ROOT');
    }
    throw error;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Нормализует и проверяет одно значение evidence.
 * Поддерживаются:
 * - строка (осмысленный текст);
 * - { type: "text", text };
 * - { type: "command", command, exitCode: 0, output | result };
 * - { type: "file", path } — файл внутри корня проекта, с SHA-256;
 * - { type: "url", url } — http(s)-ссылка.
 */
export function normalizeEvidenceValue(key, value, { root = process.cwd(), evidencePolicy = {}, policy = null } = {}) {
  if (value === undefined || value === null) throw evidenceError(`evidence "${key}" пуст`);
  if (typeof value === 'string') return validateText(key, value, evidencePolicy);
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw evidenceError(`evidence "${key}" должен быть строкой или объектом`);
  }

  switch (value.type) {
    case 'text':
      return { type: 'text', text: validateText(key, value.text, evidencePolicy) };
    case 'command': {
      if (typeof value.command !== 'string' || !value.command.trim()) {
        throw evidenceError(`evidence "${key}" типа command должно содержать command`);
      }
      if (value.exitCode !== 0) {
        throw evidenceError(
          `evidence "${key}": команда должна иметь exitCode 0, получено ${JSON.stringify(value.exitCode)}`,
          'EVIDENCE_COMMAND_FAILED',
        );
      }
      const output = value.output ?? value.result;
      if (typeof output !== 'string' || !output.trim()) {
        throw evidenceError(`evidence "${key}" типа command должно содержать непустой output (или result)`);
      }
      return {
        type: 'command',
        command: value.command.trim(),
        exitCode: 0,
        output: output.trim(),
      };
    }
    case 'file':
      return validateFile(key, value.path, root, policy);
    case 'url': {
      let parsed;
      try {
        parsed = new URL(value.url);
      } catch {
        throw evidenceError(`evidence "${key}": некорректный URL`);
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw evidenceError(`evidence "${key}": URL должен использовать http или https`);
      }
      return { type: 'url', url: parsed.toString() };
    }
    default:
      throw evidenceError(
        `evidence "${key}": неизвестный тип "${String(value.type)}". Допустимо: text, command, file, url.`,
      );
  }
}

/**
 * Проверяет обязательные ключи и нормализует все переданные значения evidence.
 */
const RESERVED_EVIDENCE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export function validateEvidence(evidence, requiredKeys, { root = process.cwd(), evidencePolicy = {}, policy = null } = {}) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    throw evidenceError('evidence должно быть объектом вида {"ключ": "значение"}');
  }
  const missing = requiredKeys.filter((key) => !hasValue(evidence[key]));
  if (missing.length > 0) {
    throw new UserError(
      `Нельзя сдать этап: не хватает evidence: ${missing.join(', ')}.`,
      'MISSING_EVIDENCE',
    );
  }
  const normalized = {};
  for (const [key, value] of Object.entries(evidence)) {
    if (typeof key !== 'string' || !key.trim()) throw evidenceError('Ключ evidence не может быть пустым');
    if (RESERVED_EVIDENCE_KEYS.has(key)) throw evidenceError(`Недопустимый ключ evidence "${key}"`);
    normalized[key] = normalizeEvidenceValue(key, value, { root, evidencePolicy, policy });
  }
  return normalized;
}
