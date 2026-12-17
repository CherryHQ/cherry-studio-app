import { randomUUID as mockRandomUUID } from 'node:crypto';

import type {
  BackgroundReplyLifecycle,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply/backgroundReplyTypes';
import {
  SshError,
  type SshCommandInput,
  type SshCommandResult,
  type SshProfile,
  type SshReference,
} from '@/shared/data/types/ssh';

import { BRIDGE_BEGIN_MARKER, BRIDGE_END_MARKER } from '../bridgeSupervisor';
import { HOST_PROBE_BEGIN_MARKER, HOST_PROBE_END_MARKER } from '../hostProbe';
import { SshCodingAgentRuntime, type SshCodingAgentTransport } from '../SshCodingAgentRuntime';

jest.mock('expo-crypto', () => ({ randomUUID: mockRandomUUID }));

function okResult(stdout: string): SshCommandResult {
  return {
    state: 'exited',
    stdout,
    stderr: '',
    stdoutBytes: stdout.length,
    stderrBytes: 0,
    exitCode: 0,
    truncated: false,
  };
}

function makeProfile(overrides: Partial<SshProfile> = {}): SshProfile {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    revision: '22222222-2222-4222-8222-222222222222',
    isEnabled: true,
    aiPermissions: { read: true, writeAndExecute: false },
    name: 'Build Box',
    host: 'build.internal',
    port: 22,
    username: 'dev',
    authMethod: 'privateKey',
    remoteDirectory: '/srv/app',
    fingerprint: 'SHA256:verified-fingerprint-token',
    ...overrides,
  };
}

describe('SshCodingAgentRuntime', () => {
  let profile: SshProfile;
  let execute: jest.Mock<Promise<SshCommandResult>, [SshReference, SshCommandInput, AbortSignal]>;
  let transport: SshCodingAgentTransport;
  let backgroundTurn: jest.Mocked<BackgroundReplyTurn>;
  let backgroundReplies: jest.Mocked<Pick<BackgroundReplyLifecycle, 'startTurn' | 'clearSession'>>;
  let runtime: SshCodingAgentRuntime;

  beforeEach(() => {
    profile = makeProfile();
    execute = jest.fn();
    transport = {
      isAvailable: jest.fn(() => true),
      execute,
    };
    backgroundTurn = {
      setInteraction: jest.fn(),
      updateContent: jest.fn(),
      awaitApproval: jest.fn(),
      finish: jest.fn(),
      retire: jest.fn(),
      update: jest.fn(),
    };
    backgroundReplies = {
      startTurn: jest.fn(() => backgroundTurn),
      clearSession: jest.fn(),
    };
    runtime = new SshCodingAgentRuntime({
      ssh: transport,
      profiles: { list: async () => [profile] },
      backgroundReplies,
    });
  });

  afterEach(() => {
    runtime.dispose();
  });

  it('rejects unverified host-key, disabled, and missing SSH profiles', async () => {
    profile = makeProfile({ fingerprint: null });
    await expect(runtime.probeHost(profile.id)).rejects.toMatchObject({ code: 'host-key' });

    profile = makeProfile({ isEnabled: false });
    await expect(runtime.probeHost(profile.id)).rejects.toMatchObject({ code: 'disabled' });

    await expect(runtime.probeHost('missing-profile-id')).rejects.toMatchObject({
      code: 'not-found',
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('probes host engines, retries once on transient busy, and invalidates on revision change', async () => {
    let probeCalls = 0;
    execute.mockImplementation(async (_ref, input) => {
      if (input.command.includes(HOST_PROBE_BEGIN_MARKER)) {
        probeCalls += 1;
        if (probeCalls === 1) throw new SshError('busy');
        return okResult(
          [
            HOST_PROBE_BEGIN_MARKER,
            'META|os|Linux',
            'META|tmux|1',
            'META|cwd|/srv/app',
            'GIT|repo|1',
            'GIT|branch|main',
            'GIT|dirty|0',
            'ENGINE|claude-code|installed|1',
            'ENGINE|claude-code|path|/usr/local/bin/claude',
            'ENGINE|claude-code|version|2.1.0',
            'ENGINE|claude-code|auth|authenticated',
            HOST_PROBE_END_MARKER,
          ].join('\n'),
        );
      }
      return okResult([BRIDGE_BEGIN_MARKER, BRIDGE_END_MARKER].join('\n'));
    });

    const report = await runtime.probeHost(profile.id);
    expect(report.os).toBe('Linux');
    expect(report.git.branch).toBe('main');
    expect(runtime.getHostSnapshot(profile.id)?.probeState).toBe('ready');

    const handle = runtime.openConversation(profile.id, 'ca_rev01');
    await handle.refresh();
    expect(handle.getState().phase).toBe('current');

    // Rotating the profile revision retires stale conversations cleanly.
    profile = makeProfile({ revision: '33333333-3333-4333-8333-333333333333' });
    await runtime.listSessions(profile.id);
    expect(handle.getState().phase).toBe('retired');
    handle.dispose();
  });

  it('drives session start, streaming polls, approvals without cursor skip, steer/queue, and background replies', async () => {
    let pollStage = 0;
    const pollAfterSeqs: number[] = [];
    const controlPayloads: Record<string, unknown>[] = [];

    execute.mockImplementation(async (_ref, input) => {
      if (input.command.includes('mkdir -p "$DIR"') && input.command.includes('meta.json')) {
        return okResult([BRIDGE_BEGIN_MARKER, 'SUPERVISOR|tmux', BRIDGE_END_MARKER].join('\n'));
      }
      if (input.command.includes('cat > "$DIR/prompt.txt"')) {
        return okResult([BRIDGE_BEGIN_MARKER, 'DISPATCHED|1', BRIDGE_END_MARKER].join('\n'));
      }
      if (input.command.includes('cat >> "$DIR/inbox.ndjson"')) {
        if (input.stdin) {
          controlPayloads.push(JSON.parse(input.stdin.trim()) as Record<string, unknown>);
        }
        return okResult([BRIDGE_BEGIN_MARKER, 'CONTROL_ACCEPTED|1', BRIDGE_END_MARKER].join('\n'));
      }
      if (input.command.includes("sed -n '")) {
        const match = input.command.match(/sed -n '(\d+),/);
        if (match) pollAfterSeqs.push(Number.parseInt(match[1], 10) - 1);
        pollStage += 1;
        if (pollStage === 1) {
          return okResult(
            [
              BRIDGE_BEGIN_MARKER,
              'SUPERVISOR|tmux',
              'STATUS|idle',
              'ALIVE|0',
              'TOTAL|1',
              `EVENT|1|${JSON.stringify({ seq: 1, timestamp: '2026-12-17T10:00:00.000Z', event: { type: 'session.started', sessionId: 'ca_1', engineId: 'claude-code', workingDirectory: '/srv/app' } })}`,
              BRIDGE_END_MARKER,
            ].join('\n'),
          );
        }
        if (pollStage === 2) {
          return okResult(
            [
              BRIDGE_BEGIN_MARKER,
              'SUPERVISOR|tmux',
              'STATUS|awaiting-approval',
              'PID|100',
              'ALIVE|1',
              'TOTAL|3',
              `EVENT|2|${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Need permission.' } })}`,
              `EVENT|3|${JSON.stringify({ type: 'control_request', request_id: 'appr_1', request: { tool_name: 'Bash', title: 'Run tests' } })}`,
              BRIDGE_END_MARKER,
            ].join('\n'),
          );
        }
        return okResult(
          [
            BRIDGE_BEGIN_MARKER,
            'SUPERVISOR|tmux',
            'STATUS|idle',
            'ALIVE|0',
            'TOTAL|5',
            `EVENT|4|${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: ' All green.' } })}`,
            `EVENT|5|${JSON.stringify({ timestamp: '2026-12-17T10:02:00.000Z', event: { type: 'turn.completed', turnId: 'turn_1' } })}`,
            BRIDGE_END_MARKER,
          ].join('\n'),
        );
      }
      return okResult([BRIDGE_BEGIN_MARKER, BRIDGE_END_MARKER].join('\n'));
    });

    const summary = await runtime.startSession({
      profileId: profile.id,
      engineId: 'claude-code',
      workingDirectory: '/srv/app',
      permissionMode: 'ask',
    });
    expect(summary.supervisor).toBe('tmux');

    const handle = runtime.openConversation(profile.id, summary.sessionId);
    await handle.refresh();
    await handle.send('Run the test suite', 'send');
    expect(backgroundReplies.startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        sshProfileId: profile.id,
        sessionId: summary.sessionId,
      }),
    );

    // Poll receives text + approval request (seq 2..3).
    await handle.refresh();
    expect(handle.getState().lifecycleState).toBe('awaiting-approval');
    expect(handle.getState().lastSeq).toBe(3);
    expect(backgroundTurn.awaitApproval).toHaveBeenCalledTimes(1);

    // Steer with bare slash command '/compact' must NOT pass '/compact' as args.
    await handle.send('/compact', 'steer');
    expect(controlPayloads.at(-1)).toMatchObject({
      kind: 'slash_command',
      command: '/compact',
    });
    expect(controlPayloads.at(-1)?.args).toBeUndefined();

    // Responding to approval must NOT increment lastSeq (remains 3 so seq 4 is not skipped!).
    await handle.respond('appr_1', { kind: 'approve' });
    expect(handle.getState().pendingInteractions).toHaveLength(0);
    expect(handle.getState().lastSeq).toBe(3);

    // Next poll must request afterSeq === 3 (starting at line 4) and finish background turn.
    await handle.refresh();
    expect(pollAfterSeqs.at(-1)).toBe(3);
    expect(handle.getState().lifecycleState).toBe('idle');
    expect(handle.getState().lastSeq).toBe(5);
    expect(backgroundTurn.finish).toHaveBeenCalledWith('completed');

    handle.dispose();
  });

  it('hydrates cold-opened sessions once and deletes sessions from both host state and snapshots', async () => {
    let listCalls = 0;
    const remoteMeta = JSON.stringify({
      sessionId: 'ca_cold01',
      engineId: 'codex',
      workingDirectory: '/srv/app',
      permissionMode: 'plan',
      createdAt: '2026-12-17T09:00:00.000Z',
      updatedAt: '2026-12-17T09:30:00.000Z',
      title: 'Cold-opened Codex',
    });

    execute.mockImplementation(async (_ref, input) => {
      if (input.command.includes('for d in "$ROOT"/*')) {
        listCalls += 1;
        return okResult(
          [BRIDGE_BEGIN_MARKER, `ROW|idle|tmux|1|${remoteMeta}`, BRIDGE_END_MARKER].join('\n'),
        );
      }
      if (input.command.includes('rm -rf -- "$DIR"')) {
        return okResult([BRIDGE_BEGIN_MARKER, 'DELETED|1', BRIDGE_END_MARKER].join('\n'));
      }
      return okResult(
        [
          BRIDGE_BEGIN_MARKER,
          'SUPERVISOR|tmux',
          'STATUS|idle',
          'ALIVE|0',
          'TOTAL|1',
          BRIDGE_END_MARKER,
        ].join('\n'),
      );
    });

    const handle = runtime.openConversation(profile.id, 'ca_cold01');
    await handle.refresh();
    expect(handle.getState().engineId).toBe('codex');
    expect(runtime.getHostSnapshot(profile.id)?.sessions.map((s) => s.sessionId)).toEqual([
      'ca_cold01',
    ]);
    expect(listCalls).toBe(1);

    // Subsequent polls must not re-run host session listing.
    await handle.refresh();
    expect(listCalls).toBe(1);

    runtime.writeDraft(`ssh-agent:${profile.id}:ca_cold01`, 'unsent draft');
    await runtime.deleteSession(profile.id, 'ca_cold01');
    expect(handle.getState().phase).toBe('retired');
    expect(runtime.getHostSnapshot(profile.id)?.sessions).toEqual([]);
    expect(runtime.readDraft(`ssh-agent:${profile.id}:ca_cold01`)).toBe('');
    handle.dispose();
  });
});
