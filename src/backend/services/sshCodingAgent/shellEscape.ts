const SAFE_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SAFE_EXTERNAL_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/;
const SAFE_BINARY_PATH_PATTERN = /^[A-Za-z0-9._/@+~-][A-Za-z0-9._/@+~:-]{0,511}$/;
const SAFE_ENV_NAME_PATTERN = /^[A-Z_][A-Z0-9_]{0,63}$/;
const MAX_WORKING_DIRECTORY_LENGTH = 4096;
const MAX_CUSTOM_ACP_ARGS = 32;
const MAX_CUSTOM_ACP_ARG_LENGTH = 1024;
const MAX_CUSTOM_ACP_TOTAL_LENGTH = 4096;

/**
 * Wraps a string in POSIX single quotes so the remote shell performs zero variable,
 * command, glob, or backslash expansion. Rejects NUL bytes.
 */
export function escapePosixShellArg(value: string): string {
  if (value.includes('\0')) {
    throw new Error('Shell argument must not contain NUL bytes');
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Joins an argument vector into a safely escaped POSIX shell invocation. */
export function escapePosixShellArgv(argv: readonly string[]): string {
  if (argv.length === 0) {
    throw new Error('Command argv must not be empty');
  }
  return argv.map(escapePosixShellArg).join(' ');
}

/** Enforces strict session ID characters to prevent path traversal and tmux target injection. */
export function validateSafeSessionId(sessionId: string): string {
  if (!SAFE_SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error('Invalid session ID: must match /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/');
  }
  return sessionId;
}

/** Validates an untrusted remote engine session/thread ID so it cannot inject CLI flags or control chars. */
export function validateSafeExternalSessionId(externalSessionId: string): string {
  if (!SAFE_EXTERNAL_SESSION_ID_PATTERN.test(externalSessionId)) {
    throw new Error('Invalid external session ID');
  }
  return externalSessionId;
}

/** Validates a probed or user-configured CLI binary path without whitespace, control chars, or leading dash. */
export function validateSafeBinaryPath(binaryPath: string): string {
  const trimmed = binaryPath.trim();
  if (!trimmed || trimmed.startsWith('-') || !SAFE_BINARY_PATH_PATTERN.test(trimmed)) {
    throw new Error('Invalid binary path');
  }
  return trimmed;
}

/** Validates a POSIX working directory: either `.` or an absolute path without NUL/CR/LF. */
export function validatePosixWorkingDirectory(path: string): string {
  const trimmed = path.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_WORKING_DIRECTORY_LENGTH ||
    trimmed.includes('\0') ||
    trimmed.includes('\r') ||
    trimmed.includes('\n')
  ) {
    throw new Error('Invalid POSIX working directory');
  }
  if (trimmed !== '.' && !trimmed.startsWith('/')) {
    throw new Error('Working directory must be "." or an absolute POSIX path');
  }
  return trimmed;
}

/**
 * Splits a user-entered custom ACP command line into an argv array without shell evaluation.
 * Supports single and double quotes and backslash escapes outside single quotes.
 */
export function tokenizeCommandArgv(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];
  if (trimmed.includes('\0') || trimmed.includes('\r') || trimmed.includes('\n')) {
    throw new Error('Command line must not contain NUL or newline characters');
  }
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let escaping = false;
  let hasToken = false;

  for (let index = 0; index < trimmed.length; index++) {
    const ch = trimmed[index];
    if (escaping) {
      current += ch;
      escaping = false;
      hasToken = true;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\') {
        escaping = true;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (ch === '\\') {
      escaping = true;
      hasToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (escaping || quote !== null) {
    throw new Error('Unterminated quote or escape in command line');
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

/** Validates a custom ACP agent argv vector so every token is safe to single-quote escape. */
export function validateCustomAcpArgv(argv: readonly string[]): readonly string[] {
  if (argv.length === 0 || argv.length > MAX_CUSTOM_ACP_ARGS) {
    throw new Error('Custom ACP command must have between 1 and 32 arguments');
  }
  let totalLength = 0;
  const normalized: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > MAX_CUSTOM_ACP_ARG_LENGTH ||
      token.includes('\0') ||
      token.includes('\r') ||
      token.includes('\n')
    ) {
      throw new Error('Custom ACP command contains an invalid argument');
    }
    if (index === 0 && !token.trim()) {
      throw new Error('Custom ACP executable must not be blank');
    }
    totalLength += token.length;
    if (totalLength > MAX_CUSTOM_ACP_TOTAL_LENGTH) {
      throw new Error('Custom ACP command exceeds maximum length');
    }
    normalized.push(token);
  }
  return normalized;
}

/** Validates a non-negative integer cursor offset for bridge event replay. */
export function validateBridgeCursor(cursor: number): number {
  if (!Number.isSafeInteger(cursor) || cursor < 0) {
    throw new Error('Bridge cursor must be a non-negative safe integer');
  }
  return cursor;
}

/** Extracts sentinel-framed stdout, normalizing line endings and ignoring surrounding shell noise. */
export function extractSentinelSection(
  stdout: string,
  beginMarker: string,
  endMarker: string,
): string {
  const normalized = stdout.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const beginIndex = normalized.indexOf(beginMarker);
  if (beginIndex < 0) return normalized;
  const contentStart = beginIndex + beginMarker.length;
  const endIndex = normalized.indexOf(endMarker, contentStart);
  return normalized.slice(contentStart, endIndex >= 0 ? endIndex : undefined);
}

/** Produces POSIX-safe `NAME='value'` assignments with strict env-name allowlisting. */
export function buildSafeEnvAssignments(env: Readonly<Record<string, string>>): string[] {
  const assignments: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (!SAFE_ENV_NAME_PATTERN.test(key)) {
      throw new Error(`Invalid environment variable name: ${key}`);
    }
    assignments.push(`${key}=${escapePosixShellArg(value)}`);
  }
  return assignments;
}
