import {
  buildSafeEnvAssignments,
  escapePosixShellArg,
  escapePosixShellArgv,
  tokenizeCommandArgv,
  validateBridgeCursor,
  validateCustomAcpArgv,
  validatePosixWorkingDirectory,
  validateSafeBinaryPath,
  validateSafeExternalSessionId,
  validateSafeSessionId,
} from '../shellEscape';

describe('shellEscape', () => {
  describe('escapePosixShellArg and escapePosixShellArgv', () => {
    it('wraps arguments in POSIX single quotes and escapes internal single quotes', () => {
      expect(escapePosixShellArg('hello world')).toBe("'hello world'");
      expect(escapePosixShellArg("it's safe")).toBe("'it'\\''s safe'");
      expect(escapePosixShellArg('')).toBe("''");
    });

    it('neutralizes shell metacharacters, command substitution, and newlines', () => {
      const payload = '$(rm -rf /); `id` && echo $HOME | cat > /tmp/pwn\n__CHERRY_RUNNER_EOF__';
      const escaped = escapePosixShellArg(payload);
      expect(escaped.startsWith("'")).toBe(true);
      expect(escaped.endsWith("'")).toBe(true);
      expect(escaped).toBe(`'${payload}'`);
    });

    it('rejects NUL bytes and empty argv vectors', () => {
      expect(() => escapePosixShellArg('abc\0def')).toThrow(/NUL/);
      expect(() => escapePosixShellArgv([])).toThrow(/empty/);
      expect(escapePosixShellArgv(['claude', '-p', "don't run $(id)"])).toBe(
        "'claude' '-p' 'don'\\''t run $(id)'",
      );
    });
  });

  describe('validateSafeSessionId', () => {
    it('accepts alphanumeric session identifiers with hyphens and underscores', () => {
      expect(validateSafeSessionId('ca_0123456789abcdef')).toBe('ca_0123456789abcdef');
      expect(validateSafeSessionId('turn-42')).toBe('turn-42');
    });

    it('rejects path traversal, whitespace, shell metacharacters, and overlong IDs', () => {
      expect(() => validateSafeSessionId('../etc/passwd')).toThrow();
      expect(() => validateSafeSessionId('ca/nested')).toThrow();
      expect(() => validateSafeSessionId('ca;rm -rf /')).toThrow();
      expect(() => validateSafeSessionId('-leading-dash')).toThrow();
      expect(() => validateSafeSessionId('')).toThrow();
      expect(() => validateSafeSessionId('a'.repeat(65))).toThrow();
    });
  });

  describe('validateSafeExternalSessionId and validateSafeBinaryPath', () => {
    it('accepts valid remote session IDs and binary paths', () => {
      expect(validateSafeExternalSessionId('thread_abc-123:45')).toBe('thread_abc-123:45');
      expect(validateSafeBinaryPath('/usr/local/bin/claude')).toBe('/usr/local/bin/claude');
      expect(validateSafeBinaryPath('codex')).toBe('codex');
    });

    it('rejects flag injection, control characters, and whitespace', () => {
      expect(() => validateSafeExternalSessionId('--disallowedTools')).toThrow();
      expect(() => validateSafeExternalSessionId('abc\nrm -rf /')).toThrow();
      expect(() => validateSafeExternalSessionId('abc def')).toThrow();
      expect(() => validateSafeBinaryPath('-p')).toThrow();
      expect(() => validateSafeBinaryPath('/bin/sh; id')).toThrow();
      expect(() => validateSafeBinaryPath('claude\0')).toThrow();
    });
  });

  describe('validatePosixWorkingDirectory', () => {
    it('accepts "." and absolute POSIX directories', () => {
      expect(validatePosixWorkingDirectory('.')).toBe('.');
      expect(validatePosixWorkingDirectory('/home/dev/my project')).toBe('/home/dev/my project');
    });

    it('rejects relative directories, empty strings, NUL bytes, and newlines', () => {
      expect(() => validatePosixWorkingDirectory('')).toThrow();
      expect(() => validatePosixWorkingDirectory('relative/dir')).toThrow();
      expect(() => validatePosixWorkingDirectory('/tmp/foo\nbar')).toThrow();
      expect(() => validatePosixWorkingDirectory('/tmp/foo\0bar')).toThrow();
    });
  });

  describe('tokenizeCommandArgv and validateCustomAcpArgv', () => {
    it('splits quoted arguments without shell evaluation', () => {
      expect(tokenizeCommandArgv(`my-acp --config "a b" --tag 'x\\y' --flag=1`)).toEqual([
        'my-acp',
        '--config',
        'a b',
        '--tag',
        'x\\y',
        '--flag=1',
      ]);
      expect(tokenizeCommandArgv('   ')).toEqual([]);
    });

    it('rejects unterminated quotes, newlines, and invalid argv counts', () => {
      expect(() => tokenizeCommandArgv('my-acp "unterminated')).toThrow(/Unterminated/);
      expect(() => tokenizeCommandArgv('my-acp\nid')).toThrow(/newline/);
      expect(() => validateCustomAcpArgv([])).toThrow();
      expect(() => validateCustomAcpArgv(Array.from({ length: 33 }, () => 'a'))).toThrow();
      expect(() => validateCustomAcpArgv(['   '])).toThrow();
      expect(validateCustomAcpArgv(['npx', '-y', '@acme/acp-agent'])).toEqual([
        'npx',
        '-y',
        '@acme/acp-agent',
      ]);
    });
  });

  describe('validateBridgeCursor and buildSafeEnvAssignments', () => {
    it('validates non-negative safe integer cursors', () => {
      expect(validateBridgeCursor(0)).toBe(0);
      expect(validateBridgeCursor(42)).toBe(42);
      expect(() => validateBridgeCursor(-1)).toThrow();
      expect(() => validateBridgeCursor(1.5)).toThrow();
      expect(() => validateBridgeCursor(Number.NaN)).toThrow();
    });

    it('allowlists uppercase environment variable names and escapes values', () => {
      expect(buildSafeEnvAssignments({ TERM: 'xterm-256color', LANG: "en_US.UTF-8'" })).toEqual([
        "TERM='xterm-256color'",
        "LANG='en_US.UTF-8'\\'''",
      ]);
      expect(() => buildSafeEnvAssignments({ 'BAD;NAME': '1' })).toThrow();
      expect(() => buildSafeEnvAssignments({ lowercase: '1' })).toThrow();
    });
  });
});
