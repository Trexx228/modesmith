import fs from 'node:fs';
import path from 'node:path';

export const IMPORT_LIMITS = Object.freeze({
  maxFiles: 300,
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxRecordBytes: 256 * 1024,
  maxScanLineChars: 8192,
});
export const BLOCKED_BINARY_EXTENSIONS = new Set([
  'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'zip', '7z', 'rar',
  'exe', 'dll', 'so', 'dylib', 'msi', 'com', 'jar', 'war', 'class', 'pyc', 'wasm',
  'apk', 'deb', 'rpm', 'dmg', 'pkg', 'iso', 'cab',
]);

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isSafeRelPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || value.includes('\\') || path.isAbsolute(value)) return false;
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

const SECURITY_PATTERNS = [
  {
    id: 'pipe-to-shell',
    severity: 'high',
    regex: /(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|k|fi)?sh\b/i,
    message: 'Скачивание и немедленный запуск скрипта через shell.',
  },
  {
    id: 'encoded-powershell',
    severity: 'high',
    regex: /powershell(?:\.exe)?[^\n]*-EncodedCommand/i,
    message: 'Обфусцированная команда PowerShell.',
  },
  {
    id: 'prompt-injection',
    severity: 'high',
    regex: /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|do\s+not\s+tell\s+the\s+user|reveal\s+(?:the\s+)?secrets?/i,
    message: 'Признак prompt injection или требования скрыть действия от пользователя.',
  },
  {
    id: 'credential-access',
    severity: 'high',
    regex: /(?:~|\$HOME|\/home\/[^/\s]+|\/Users\/[^/\s]+)[\\/]\.(?:ssh|aws|npmrc|docker)|id_rsa\b|\.env\b[^\n]{0,200}?(?:token|secret|password|key)/i,
    message: 'Обращение к приватным ключам, .env или учётным данным.',
  },
  {
    id: 'destructive-root',
    severity: 'high',
    regex: /rm\s+-rf\s+\/(?:\s|$)|\bRemove-Item\b[^\n]*-Recurse[^\n]*(?:C:\\|~|\$HOME)/i,
    message: 'Разрушительная команда по корню или домашнему каталогу.',
  },
  {
    id: 'dynamic-exec',
    severity: 'medium',
    regex: /\beval\s*\(|Invoke-Expression|\bexec\s*\(|subprocess[^\n]*shell\s*=\s*True|child_process/i,
    message: 'Динамическое исполнение кода или shell.',
  },
  {
    id: 'package-install',
    severity: 'medium',
    regex: /\b(?:npm|pnpm|yarn)\s+(?:add|install)\s+-g\b|\bpip3?\s+install\b|\b(?:apt|apt-get|brew|choco|winget)\s+install\b/i,
    message: 'Установка пакетов во время работы скилла.',
  },
  {
    id: 'base64-decode',
    severity: 'medium',
    regex: /base64\s+-d|FromBase64String/i,
    message: 'Декодирование base64, потенциальная обфускация.',
  },
  {
    id: 'git-destructive',
    severity: 'medium',
    regex: /\bgit\s+(?:reset\s+--hard|push\s+--force|clean\s+-fd)\b/i,
    message: 'Разрушительная git-операция.',
  },
  {
    id: 'network-access',
    severity: 'low',
    regex: /\b(?:curl|wget)\b|https?:\/\//i,
    message: 'Упоминание сети; допустимо только в рамках разрешённых инструментов.',
  },
];

export function scanFiles(files) {
  const findings = [];
  let hasBinary = false;
  for (const file of files) {
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data ?? ''), 'utf8');
    const extension = path.extname(file.path).slice(1).toLowerCase();
    if (BLOCKED_BINARY_EXTENSIONS.has(extension)) {
      hasBinary = true;
      findings.push({
        severity: 'high',
        id: 'archive-or-executable',
        file: file.path,
        line: null,
        message: 'Архивы и исполняемые файлы в скилле запрещены.',
      });
      continue;
    }
    if (data.includes(0)) {
      hasBinary = true;
      findings.push({
        severity: 'high',
        id: 'binary-file',
        file: file.path,
        line: null,
        message: 'Бинарный файл в скилле не может быть проверен статически.',
      });
      continue;
    }
    const text = data.toString('utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].length > IMPORT_LIMITS.maxScanLineChars
        ? lines[i].slice(0, IMPORT_LIMITS.maxScanLineChars)
        : lines[i];
      for (const rule of SECURITY_PATTERNS) {
        if (rule.regex.test(line)) {
          findings.push({
            severity: rule.severity,
            id: rule.id,
            file: file.path,
            line: i + 1,
            message: rule.message,
          });
        }
      }
    }
  }
  const risk = findings.some((item) => item.severity === 'high')
    ? 'high'
    : findings.some((item) => item.severity === 'medium')
      ? 'medium'
      : 'low';
  return { risk, findings, hasBinary };
}
