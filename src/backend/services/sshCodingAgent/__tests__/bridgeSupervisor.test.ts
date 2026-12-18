import { Buffer } from 'node:buffer';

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
  buildBridgeUpdateSettingsCommand,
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
      expect(command).not.toContain('inbox.ndjson');
    });

    it('rejects path-traversal session IDs and invalid custom ACP argv', () => {
      expect(() =>
        buildBridgeInitSessionCommand({
          sessionId: '../escape',
          engineId: 'claude-code',
          workingDirectory: '.',
          permissionMode: 'read-only',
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
        permissionMode: 'read-only',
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
        permissionMode: 'read-only',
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

    it('dispatches a single ACP stdio coordinator and rejects NUL bytes', () => {
      const { command, stdin } = buildBridgeDispatchTurnCommand({
        sessionId: 'ca_acp02',
        turnId: 'turn_3',
        engineId: 'acp',
        workingDirectory: '/workspace',
        prompt: 'Inspect tests',
        permissionMode: 'ask',
        customAcpArgv: ['/usr/local/bin/my-acp', '--stdio'],
      });

      expect(stdin).toBe('Inspect tests');
      expect(command).toContain('python3 -I -u "$DIR/acp.py"');
      expect(command).toContain('session = call("session/new", setup)["sessionId"]');
      expect(command).toContain('call("session/prompt", {"sessionId": session');
      expect(command).toContain('get("loadSession") is not True');
      expect(command).toContain('meta["externalSessionId"] = session');
      expect(command).not.toContain('acp_turn.ndjson');

      expect(() =>
        buildBridgeDispatchTurnCommand({
          sessionId: 'ca_acp02',
          turnId: 'turn_4',
          engineId: 'claude-code',
          workingDirectory: '.',
          prompt: 'bad\0prompt',
          permissionMode: 'read-only',
        }),
      ).toThrow(/NUL/);
    });
  });

  describe('buildBridgeSendControlCommand', () => {
    it('only sends a decision for the active token and requires the coordinator acknowledgement', () => {
      const input = {
        sessionId: 'ca_ctrl01',
        interactionId: 'a'.repeat(32),
        decision: 'approve' as const,
      };
      const { command, stdin } = buildBridgeSendControlCommand(input);
      expect(command).toContain('test "$(cat "$RUN/pending")" = "$TOKEN"');
      expect(command).toContain('if [ -f "$DIR/ack-$TOKEN" ]');
      expect(JSON.parse(stdin)).toEqual({ decision: 'approve' });
      expect(() =>
        buildBridgeSendControlCommand({ ...input, interactionId: '../pending' }),
      ).toThrow();
    });
  });

  it('checks the prior mode and replaces metadata atomically', () => {
    const command = buildBridgeUpdateSettingsCommand({
      sessionId: 'ca_test',
      permissionMode: 'auto-edit',
      patch: { permissionMode: 'read-only' },
    });
    expect(command).toContain('"permissionMode":"auto-edit"');
    expect(command).toContain('"permissionMode":"read-only"');
    expect(command).toContain('mv "$TMP" "$DIR/meta.json"');
  });

  describe('byte-bounded event replay', () => {
    const options = {
      sessionId: 'ca_poll01',
      engineId: 'claude-code' as const,
      offset: 0,
      afterSeq: 4,
    };
    function frame(data: Buffer, total: number, alive = true) {
      return [
        'MOTD',
        BRIDGE_BEGIN_MARKER,
        'SUPERVISOR|tmux',
        'STATUS|running',
        'PID|4321',
        `ALIVE|${alive ? 1 : 0}`,
        `BYTES|${total}`,
        `DATA|${data.toString('base64')}`,
        BRIDGE_END_MARKER,
      ].join('\n');
    }

    it('reassembles an oversized line split inside UTF-8 and ignores embedded sequence numbers', () => {
      const first = JSON.stringify({ seq: 9999, event: { type: 'text.delta', delta: 'A' } }) + '\n';
      const delta = 'x'.repeat(40_000) + '中文' + 'y'.repeat(40_000);
      const log = Buffer.from(
        first + JSON.stringify({ event: { type: 'text.delta', delta } }) + '\n',
      );
      const split = log.indexOf('中文') + 1;
      const cmd = buildBridgePollCommand({ sessionId: options.sessionId, offset: 4 });
      expect(cmd).toContain('tail -c +5');
      expect(cmd).toContain('COUNT=65536');
      const page = parseBridgePollOutput(frame(log.subarray(0, split), log.length), {
        ...options,
        maxBytes: split,
      });
      expect(page.lastSeq).toBe(5);
      expect(page.envelopes[0].seq).toBe(5);
      expect(page.totalBytes).toBeGreaterThan(page.bytesRead);
      const next = parseBridgePollOutput(frame(log.subarray(split), log.length), {
        ...options,
        afterSeq: page.lastSeq,
        offset: page.bytesRead,
        remainder: page.remainder,
      });
      expect(next.envelopes).toMatchObject([{ seq: 6, event: { type: 'text.delta', delta } }]);
      expect(next.remainder.length).toBe(0);
      expect(next.totalBytes).toBe(page.bytesRead + next.bytesRead);
    });

    it('rejects incomplete pages and detects crashed supervisors', () => {
      const empty = Buffer.alloc(0);
      expect(() => parseBridgePollOutput(frame(empty, 100), options)).toThrow();
      expect(() =>
        parseBridgePollOutput(frame(empty, 0).replace(BRIDGE_END_MARKER, ''), options),
      ).toThrow();
      expect(parseBridgePollOutput(frame(empty, 0, false), options)).toMatchObject({
        state: 'failed',
        lastSeq: 4,
        alive: false,
      });
    });
  });

  describe('buildBridgeListSessionsCommand and parseBridgeListSessionsOutput', () => {
    it('parses valid sessions, ignores corrupted rows, and sorts newest first', () => {
      expect(buildBridgeListSessionsCommand()).toContain(BRIDGE_BEGIN_MARKER);

      const older = JSON.stringify({
        sessionId: 'ca_older',
        engineId: 'codex',
        workingDirectory: '/srv/a',
        permissionMode: 'read-only',
        createdAt: '2026-12-16T08:00:00.000Z',
        updatedAt: '2026-12-16T08:30:00.000Z',
        title: 'Older session',
      });
      const newer = JSON.stringify({
        sessionId: 'ca_newer',
        engineId: 'acp',
        workingDirectory: '/srv/b',
        permissionMode: 'ask',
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
      expect(graceful).toContain('TARGET=$(cat "$RUN/target")');
      expect(graceful).toContain('kill -TERM "$TARGET"');
      expect(graceful).toContain('kill -KILL "$TARGET"');
      expect(graceful).toContain(
        'if kill -0 "$TARGET" 2>/dev/null || [ -d "$RUN" ]; then exit 1; fi',
      );
      const forced = buildBridgeStopCommand({ sessionId: 'ca_stop01', force: true });
      expect(forced).toContain('stopped > "$DIR/status"');
    });

    it('stops supervisors, removes the session directory, and rejects unsafe session IDs on delete', () => {
      const del = buildBridgeDeleteSessionCommand({ sessionId: 'ca_del01' });
      expect(del).toContain('kill -TERM');
      expect(del).toContain('kill -KILL "$TARGET"');
      expect(del).toContain('rm -rf -- "$DIR"');
      expect(del).toContain('DELETED|1');
      expect(() => buildBridgeDeleteSessionCommand({ sessionId: '../etc' })).toThrow(
        /Invalid session ID/,
      );
    });
  });
});
