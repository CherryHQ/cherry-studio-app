import {
  buildHostProbeCommand,
  HOST_PROBE_BEGIN_MARKER,
  HOST_PROBE_END_MARKER,
  parseHostProbeOutput,
} from '../hostProbe';

describe('hostProbe', () => {
  describe('buildHostProbeCommand', () => {
    it('wraps output in sentinel markers and escapes working directories safely', () => {
      const cmd = buildHostProbeCommand({
        workingDirectory: "/srv/dev's repo; $(id)",
        customAcpBinary: '/usr/local/bin/my-acp',
      });

      expect(cmd).toContain(`printf '%s\\n' '${HOST_PROBE_BEGIN_MARKER}'`);
      expect(cmd).toContain(`printf '%s\\n' '${HOST_PROBE_END_MARKER}'`);
      expect(cmd).toContain(`cd -- '/srv/dev'\\''s repo; $(id)'`);
      expect(cmd).toContain("command -v -- '/usr/local/bin/my-acp'");
    });

    it('checks auth readiness strictly via boolean existence without printing secret values', () => {
      const cmd = buildHostProbeCommand({ workingDirectory: '/workspace' });

      expect(cmd).toContain('[ -n "${ANTHROPIC_API_KEY:-}" ]');
      expect(cmd).toContain('[ -n "${OPENAI_API_KEY:-}" ]');
      expect(cmd).toContain('[ -s "$HOME"/\'.claude.json\' ]');
      expect(cmd).toContain(
        `elif [ -s "$HOME"/'.codex/auth.json' ] || [ -s "$HOME"/'.codex/config.toml' ]; then printf "ENGINE|codex|auth|unknown`,
      );
      expect(cmd).not.toMatch(/\bcat\b/);
      expect(cmd).not.toMatch(/\bprintenv\b/);
      expect(cmd).not.toContain('echo "$ANTHROPIC_API_KEY"');
      expect(cmd).not.toContain('echo "$OPENAI_API_KEY"');
    });

    it('ignores unsafe custom ACP binary names with traversal or shell metacharacters', () => {
      const cmd = buildHostProbeCommand({
        workingDirectory: '.',
        customAcpBinary: '../evil;rm -rf /',
      });

      expect(cmd).toContain('printf "ENGINE|acp|installed|0\\n"');
      expect(cmd).not.toContain('rm -rf');
    });
  });

  describe('parseHostProbeOutput', () => {
    it('strips login banners and parses host metadata, Git status, and all six engines', () => {
      const rawStdout = [
        'Welcome to Ubuntu 24.04 LTS',
        'Last login: Thu Dec 17 10:00:00 2026 from 10.0.0.5',
        HOST_PROBE_BEGIN_MARKER,
        'META|os|Linux',
        'META|hostname|buildbox-01',
        'META|shell|/bin/zsh',
        'META|tmux|1',
        'META|nohup|1',
        'META|cwd|/srv/projects/cherry-mobile',
        'GIT|repo|1',
        'GIT|root|/srv/projects/cherry-mobile',
        'GIT|branch|feat/m6-ssh-coding-agents',
        'GIT|dirty|1',
        'ENGINE|claude-code|installed|1',
        'ENGINE|claude-code|path|/usr/local/bin/claude',
        'ENGINE|claude-code|version|\x1b[32m2.1.4 (Claude Code)\x1b[0m',
        'ENGINE|claude-code|auth|authenticated',
        'ENGINE|codex|installed|1',
        'ENGINE|codex|path|/opt/homebrew/bin/codex',
        'ENGINE|codex|version|codex-cli 0.42.0',
        'ENGINE|codex|auth|needs-login',
        'ENGINE|gemini-cli|installed|0',
        'ENGINE|gemini-cli|auth|unknown',
        'ENGINE|opencode|installed|1',
        'ENGINE|opencode|path|/home/dev/.opencode/bin/opencode',
        'ENGINE|opencode|version|opencode 0.9.3',
        'ENGINE|opencode|auth|authenticated',
        'ENGINE|qwen-code|installed|0',
        'ENGINE|qwen-code|auth|unknown',
        'ENGINE|acp|installed|1',
        'ENGINE|acp|path|/usr/local/bin/my-acp',
        'ENGINE|acp|version|my-acp 1.0.0',
        'ENGINE|acp|auth|unknown',
        HOST_PROBE_END_MARKER,
        'Trailing shell hook output to ignore',
      ].join('\r\n');

      const report = parseHostProbeOutput(rawStdout, {
        fallbackWorkingDirectory: '.',
        probedAt: '2026-12-17T10:00:00.000Z',
      });

      expect(report.probedAt).toBe('2026-12-17T10:00:00.000Z');
      expect(report.os).toBe('Linux');
      expect(report.hostname).toBe('buildbox-01');
      expect(report.shell).toBe('/bin/zsh');
      expect(report.tmuxAvailable).toBe(true);
      expect(report.nohupAvailable).toBe(true);
      expect(report.workingDirectory).toBe('/srv/projects/cherry-mobile');
      expect(report.git).toEqual({
        isGitRepo: true,
        rootPath: '/srv/projects/cherry-mobile',
        branch: 'feat/m6-ssh-coding-agents',
        dirty: true,
      });

      expect(report.engines).toHaveLength(6);
      const claude = report.engines.find((entry) => entry.engineId === 'claude-code');
      expect(claude).toEqual({
        engineId: 'claude-code',
        installed: true,
        binaryPath: '/usr/local/bin/claude',
        version: '2.1.4 (Claude Code)',
        authStatus: 'authenticated',
        authDetail: null,
      });

      const codex = report.engines.find((entry) => entry.engineId === 'codex');
      expect(codex?.installed).toBe(true);
      expect(codex?.authStatus).toBe('needs-login');

      const gemini = report.engines.find((entry) => entry.engineId === 'gemini-cli');
      expect(gemini?.installed).toBe(false);
      expect(gemini?.binaryPath).toBeNull();
    });

    it('clears git metadata when directory is not inside a Git repository', () => {
      const stdout = [
        HOST_PROBE_BEGIN_MARKER,
        'META|cwd|/tmp/plain',
        'GIT|repo|0',
        'GIT|branch|stale-value',
        HOST_PROBE_END_MARKER,
      ].join('\n');

      const report = parseHostProbeOutput(stdout, { probedAt: '2026-12-17T10:00:00.000Z' });
      expect(report.workingDirectory).toBe('/tmp/plain');
      expect(report.git).toEqual({
        isGitRepo: false,
        rootPath: null,
        branch: null,
        dirty: null,
      });
    });
  });
});
