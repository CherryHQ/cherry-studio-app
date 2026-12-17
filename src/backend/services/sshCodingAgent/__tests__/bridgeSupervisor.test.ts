import {
  BRIDGE_BEGIN_MARKER,
  BRIDGE_END_MARKER,
  buildBridgeDeleteSessionCommand,
  buildBridgeDispatchTurnCommand,
  buildBridgeInitSessionCommand,
  buildBridgeListSessionsCommand,
  buildBridgePollCommand,
  buildBridgeSendControlCommand,
  buildBridgeStopCommand,
  parseBridgeListSessionsOutput,
  parseBridgePollOutput,
} from '../bridgeSupervisor';

describe('bridgeSupervisor', () => {
  describe('buildBridgeInitSessionCommand', () => {
    it('initializes durable host session metadata and supervisor files safely', () => {
      const command = buildBridgeInitSessionCommand({
        sessionId: 'ca_session01',
        engineId: 'claude-code',
        workingDirectory: "/srv/dev's repo",
        permissionMode: 'auto-edit',
        reasoningEffort: 'high',
        title: "Fix 'quotes' $(id)",
        createdAt: '2026-12-17T10:00:00.000Z',
      });

      expect(command).toContain('mkdir -p "$DIR"');
      expect(command).toContain(
        'if command -v tmux >/dev/null 2>&1; then SUP=tmux; else SUP=nohup; fi',
      );
      expect(command).toContain(`printf '%s\\n' '${BRIDGE_BEGIN_MARKER}'`);
      expect(command).toContain(`printf '%s\\n' '${BRIDGE_END_MARKER}'`);
      expect(command).toContain('events.ndjson');
      expect(command).toContain('inbox.ndjson');
    });

    it('rejects path-traversal session IDs and invalid custom ACP argv', () => {
      expect(() =>
        buildBridgeInitSessionCommand({
          sessionId: '../escape',
          engineId: 'claude-code',
          workingDirectory: '.',
          permissionMode: 'ask',
        }),
      ).toThrow(/Invalid session ID/);

      expect(() =>
        buildBridgeInitSessionCommand({
          sessionId: 'ca_acp01',
          engineId: 'acp',
          workingDirectory: '.',
          permissionMode: 'ask',
          customAcpArgv: [],
        }),
      ).toThrow(/between 1 and 32/);
    });
  });

  describe('buildBridgeDispatchTurnCommand', () => {
    it('transfers prompt strictly via stdin without heredoc breakout or shell expansion', () => {
      const maliciousPrompt = [
        'Explain this $(rm -rf /) `id` $HOME',
        '__CHERRY_RUNNER_EOF__',
        "'; touch /tmp/pwned #",
      ].join('\n');

      const { command, stdin } = buildBridgeDispatchTurnCommand({
        sessionId: 'ca_turn01',
        turnId: 'turn_1',
        engineId: 'claude-code',
        workingDirectory: '/workspace',
        prompt: maliciousPrompt,
        permissionMode: 'ask',
        reasoningEffort: 'high',
      });

      expect(stdin).toBe(maliciousPrompt);
      expect(command).toContain('cat > "$DIR/prompt.txt"');
      expect(command).not.toContain('<<');
      expect(command).toContain('PROMPT=$(cat "$DIR/prompt.txt"; printf x)');
      expect(command).toContain('"$PROMPT"');
      expect(command).toContain("tmux new-session -d -s 'cherry_ca_ca_turn01'");
      expect(command).toContain('nohup sh "$DIR/run_turn.sh"');
      expect(command.length).toBeLessThan(32_768);
    });

    it('caps worst-case single-quote prompts cleanly beneath SshRuntime command limits', () => {
      const hugeQuotes = "'".repeat(20_000);
      const { command, stdin } = buildBridgeDispatchTurnCommand({
        sessionId: 'ca_quote01',
        turnId: 'turn_2',
        engineId: 'codex',
        workingDirectory: '/workspace',
        prompt: hugeQuotes,
        permissionMode: 'plan',
      });

      expect(stdin).toBe(hugeQuotes);
      expect(command.length).toBeLessThan(32_768);
      expect(command).toContain(`'\\''--'\\'' "$PROMPT"`);
    });

    it('guards leading-dash prompts on positional CLI engines with an explicit "--" terminator', () => {
      const { command, stdin } = buildBridgeDispatchTurnCommand({
        sessionId: 'ca_dash01',
        turnId: 'turn_dash',
        engineId: 'opencode',
        workingDirectory: '/workspace',
        prompt: '- list all failing tests\n--permission auto-edit',
        permissionMode: 'read-only',
      });

      expect(stdin).toBe('- list all failing tests\n--permission auto-edit');
      expect(command).toContain(`'\\''--'\\'' "$PROMPT"`);
    });

    it('dispatches custom ACP turns with JSON-RPC NDJSON on stdin and rejects NUL bytes', () => {
      const { command, stdin } = buildBridgeDispatchTurnCommand({
        sessionId: 'ca_acp02',
        turnId: 'turn_3',
        engineId: 'acp',
        workingDirectory: '/workspace',
        prompt: 'Inspect tests',
        permissionMode: 'read-only',
        customAcpArgv: ['/usr/local/bin/my-acp', '--stdio'],
      });

      expect(command).toContain('cat > "$DIR/acp_turn.ndjson"');
      expect(command).toContain("'/usr/local/bin/my-acp' '--stdio' < \"$DIR/acp_turn.ndjson\"");
      const lines = stdin
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { method: string });
      expect(lines.map((entry) => entry.method)).toEqual([
        'initialize',
        'session/new',
        'session/prompt',
      ]);

      expect(() =>
        buildBridgeDispatchTurnCommand({
          sessionId: 'ca_acp02',
          turnId: 'turn_4',
          engineId: 'claude-code',
          workingDirectory: '.',
          prompt: 'bad\0prompt',
          permissionMode: 'ask',
        }),
      ).toThrow(/NUL/);
    });
  });

  describe('buildBridgeSendControlCommand', () => {
    it('writes control payloads through stdin into inbox.ndjson', () => {
      const { command, stdin } = buildBridgeSendControlCommand({
        sessionId: 'ca_ctrl01',
        payload: {
          kind: 'interaction_response',
          requestId: 'req_1',
          interactionId: 'perm_1',
          response: { kind: 'approve' },
        },
      });

      expect(command).toContain('cat >> "$DIR/inbox.ndjson"');
      const parsed = JSON.parse(stdin.trim()) as Record<string, unknown>;
      expect(parsed.kind).toBe('interaction_response');
      expect(parsed.interactionId).toBe('perm_1');
    });
  });

  describe('buildBridgePollCommand and parseBridgePollOutput', () => {
    it('replays strictly after cursor, uses authoritative line numbers, and detects truncation', () => {
      const pollCmd = buildBridgePollCommand({
        sessionId: 'ca_poll01',
        afterSeq: 4,
        maxLines: 50,
      });
      expect(pollCmd).toContain('sed -n \'5,54p\' "$DIR/events.ndjson"');

      const stdout = [
        'MOTD noise before marker',
        BRIDGE_BEGIN_MARKER,
        'SESSION|ca_poll01',
        'SUPERVISOR|tmux',
        'STATUS|running',
        'PID|4321',
        'ALIVE|1',
        'TOTAL|10',
        `EVENT|5|${JSON.stringify({ seq: 9999, event: { type: 'text.delta', delta: 'Chunk A' } })}`,
        `EVENT|6|${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Chunk B' } })}`,
        BRIDGE_END_MARKER,
      ].join('\n');

      const parsed = parseBridgePollOutput(stdout, {
        sessionId: 'ca_poll01',
        engineId: 'claude-code',
        afterSeq: 4,
      });

      expect(parsed.alive).toBe(true);
      expect(parsed.supervisor).toBe('tmux');
      expect(parsed.pid).toBe(4321);
      expect(parsed.state).toBe('running');
      expect(parsed.lastSeq).toBe(6);
      expect(parsed.truncated).toBe(true);
      expect(parsed.envelopes.map((entry) => entry.seq)).toEqual([5, 6]);
    });

    it('transitions crashed sessions (status=running while alive=0) to failed', () => {
      const stdout = [
        BRIDGE_BEGIN_MARKER,
        'SESSION|ca_crash',
        'SUPERVISOR|nohup',
        'STATUS|running',
        'PID|9999',
        'ALIVE|0',
        'TOTAL|3',
        BRIDGE_END_MARKER,
      ].join('\n');

      const parsed = parseBridgePollOutput(stdout, {
        sessionId: 'ca_crash',
        engineId: 'codex',
        afterSeq: 3,
      });

      expect(parsed.alive).toBe(false);
      expect(parsed.state).toBe('failed');
      expect(parsed.truncated).toBe(false);
    });
  });

  describe('buildBridgeListSessionsCommand and parseBridgeListSessionsOutput', () => {
    it('parses valid sessions, ignores corrupted rows, and sorts newest first', () => {
      expect(buildBridgeListSessionsCommand()).toContain(BRIDGE_BEGIN_MARKER);

      const older = JSON.stringify({
        sessionId: 'ca_older',
        engineId: 'codex',
        workingDirectory: '/srv/a',
        permissionMode: 'plan',
        createdAt: '2026-12-16T08:00:00.000Z',
        updatedAt: '2026-12-16T08:30:00.000Z',
        title: 'Older session',
      });
      const newer = JSON.stringify({
        sessionId: 'ca_newer',
        engineId: 'acp',
        workingDirectory: '/srv/b',
        permissionMode: 'auto-edit',
        customAcpArgv: ['my-acp', '--stdio'],
        createdAt: '2026-12-17T09:00:00.000Z',
        updatedAt: '2026-12-17T09:45:00.000Z',
        title: 'Newer ACP session',
      });

      const stdout = [
        BRIDGE_BEGIN_MARKER,
        `ROW|idle|nohup|12|${older}`,
        'ROW|idle|tmux|1|{broken json',
        `ROW|running|tmux|33|${newer}`,
        BRIDGE_END_MARKER,
      ].join('\n');

      const parsed = parseBridgeListSessionsOutput(stdout);
      expect(parsed).toHaveLength(2);
      expect(parsed[0].sessionId).toBe('ca_newer');
      expect(parsed[0].customAcpArgv).toEqual(['my-acp', '--stdio']);
      expect(parsed[0].lastSeq).toBe(33);
      expect(parsed[1].sessionId).toBe('ca_older');
    });
  });

  describe('buildBridgeStopCommand and buildBridgeDeleteSessionCommand', () => {
    it('supports graceful interrupt and forced termination', () => {
      const graceful = buildBridgeStopCommand({ sessionId: 'ca_stop01', force: false });
      expect(graceful).toContain('kill -INT');
      expect(graceful).toContain("tmux send-keys -t 'cherry_ca_ca_stop01' C-c");

      const forced = buildBridgeStopCommand({ sessionId: 'ca_stop01', force: true });
      expect(forced).toContain('kill -TERM');
      expect(forced).toContain("tmux kill-session -t 'cherry_ca_ca_stop01'");
    });

    it('stops supervisors, removes the session directory, and rejects unsafe session IDs on delete', () => {
      const del = buildBridgeDeleteSessionCommand({ sessionId: 'ca_del01' });
      expect(del).toContain('kill -TERM');
      expect(del).toContain("tmux kill-session -t 'cherry_ca_ca_del01'");
      expect(del).toContain('rm -rf -- "$DIR"');
      expect(del).toContain('DELETED|1');
      expect(() => buildBridgeDeleteSessionCommand({ sessionId: '../etc' })).toThrow(
        /Invalid session ID/,
      );
    });
  });
});
