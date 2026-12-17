import { Buffer } from 'node:buffer';
import { randomUUID as mockRandomUUID } from 'node:crypto';

import type {
  BackgroundReplyLifecycle,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply/backgroundReplyTypes';
import { sshCodingAgentDraftKey } from '@/shared/contracts/sshCodingAgent';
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

function pollResult(status: string, content = '', offset = 0): SshCommandResult {
  const bytes = Buffer.from(content);
  return okResult(
    [
      BRIDGE_BEGIN_MARKER,
      'SUPERVISOR|tmux',
      `STATUS|${status}`,
      `ALIVE|${status === 'running' ? 1 : 0}`,
      `BYTES|${offset + bytes.length}`,
      `DATA|${bytes.toString('base64')}`,
      BRIDGE_END_MARKER,
    ].join('\n'),
  );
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
      if (input.command.includes('for d in "$ROOT"/*')) {
        return okResult(
          [
            BRIDGE_BEGIN_MARKER,
            'ROW|idle|tmux|0|{"sessionId":"ca_rev01","engineId":"codex","permissionMode":"read-only"}',
            BRIDGE_END_MARKER,
          ].join('\n'),
        );
      }
      return pollResult('idle');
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

  it('queues one-shot follow-ups locally, suppresses controls and projects active tools safely', async () => {
    const output = [
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } },
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'tool1', name: 'Bash' }] },
      },
      { type: 'control_request', request_id: 'perm1', request: { tool_name: 'Bash' } },
    ]
      .map((item) => JSON.stringify(item) + '\n')
      .join('');
    execute
      .mockResolvedValueOnce(okResult('SUPERVISOR|tmux'))
      .mockResolvedValueOnce(pollResult('idle'))
      .mockResolvedValueOnce(okResult('DISPATCHED|1'))
      .mockResolvedValueOnce(pollResult('running', output))
      .mockResolvedValueOnce(
        pollResult('idle', '{"event":{"type":"turn.completed"}}\n', Buffer.byteLength(output)),
      )
      .mockResolvedValueOnce(okResult('DISPATCHED|1'));
    const summary = await runtime.startSession({ profileId: profile.id, engineId: 'claude-code' });
    const handle = runtime.openConversation(profile.id, summary.sessionId);
    await handle.refresh();
    await handle.send('First');
    await handle.refresh();
    expect(handle.getState().pendingInteractions).toEqual([]);
    expect(backgroundTurn.update).toHaveBeenCalledWith({
      parts: [
        expect.objectContaining({ type: 'text', id: expect.any(String), state: 'streaming' }),
        expect.objectContaining({
          type: 'dynamic-tool',
          id: expect.any(String),
          state: 'running',
          title: 'Bash',
          toolRef: { source: 'meta', name: 'ssh_agent_tool' },
        }),
      ],
    });
    await expect(handle.send('/compact', 'steer')).rejects.toMatchObject({ code: 'command' });
    await expect(handle.respond('perm1', { kind: 'approve' })).rejects.toMatchObject({
      code: 'command',
    });
    await handle.send('Follow up', 'queue');
    expect(handle.getState().queuedPrompts).toEqual(['Follow up']);
    expect(execute).toHaveBeenCalledTimes(4);
    await handle.refresh();
    expect(backgroundTurn.finish).toHaveBeenCalledWith('completed');
    expect(handle.getState().queuedPrompts).toEqual([]);
    handle.dispose();
  });

  it('keeps an ACP approval until an acknowledged decision is replayed without skipping events', async () => {
    const id = 'b'.repeat(32);
    const request =
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'session/request_permission',
        params: { toolCall: { title: 'Edit file' } },
      }) + '\n';
    const resolution =
      JSON.stringify({
        event: { type: 'interaction.resolved', interactionId: id, outcome: 'approved' },
      }) + '\n';
    execute
      .mockResolvedValueOnce(okResult('SUPERVISOR|tmux'))
      .mockResolvedValueOnce(pollResult('idle'))
      .mockResolvedValueOnce(okResult('DISPATCHED|1'))
      .mockResolvedValueOnce(pollResult('running', request))
      .mockResolvedValueOnce(okResult(''))
      .mockResolvedValueOnce(okResult(`CONTROL_ACCEPTED|${id}`))
      .mockResolvedValueOnce(pollResult('running', resolution, Buffer.byteLength(request)));
    const summary = await runtime.startSession({
      profileId: profile.id,
      engineId: 'acp',
      customAcpCommand: 'agent --stdio',
    });
    const handle = runtime.openConversation(profile.id, summary.sessionId);
    await handle.refresh();
    await handle.send('Edit');
    await handle.refresh();
    expect(backgroundTurn.awaitApproval).toHaveBeenCalledTimes(1);
    await expect(handle.respond(id, { kind: 'approve' })).rejects.toMatchObject({
      code: 'command',
    });
    expect(handle.getState().pendingInteractions).toHaveLength(1);
    expect(handle.getState().lastSeq).toBe(1);
    await handle.respond(id, { kind: 'approve' });
    expect(handle.getState().pendingInteractions).toHaveLength(0);
    expect(handle.getState().lastSeq).toBe(2);
    handle.dispose();
  });

  it('preserves permission settings and active state on failed remote writes or stop', async () => {
    const failure = { ...okResult(''), exitCode: 1 };
    execute
      .mockResolvedValueOnce(okResult('SUPERVISOR|tmux'))
      .mockResolvedValueOnce(pollResult('idle'))
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(okResult(''))
      .mockResolvedValueOnce(okResult('DISPATCHED|1'))
      .mockResolvedValueOnce(failure);
    const summary = await runtime.startSession({
      profileId: profile.id,
      engineId: 'codex',
      permissionMode: 'auto-edit',
    });
    const handle = runtime.openConversation(profile.id, summary.sessionId);
    await handle.refresh();
    await expect(handle.setPermissionMode('read-only')).rejects.toMatchObject({ code: 'command' });
    expect(handle.getState().permissionMode).toBe('auto-edit');
    expect(runtime.getHostSnapshot(profile.id)?.sessions[0].permissionMode).toBe('auto-edit');
    await handle.setPermissionMode('read-only');
    expect(handle.getState().permissionMode).toBe('read-only');
    expect(runtime.getHostSnapshot(profile.id)?.sessions[0].permissionMode).toBe('read-only');
    await handle.send('Run');
    await expect(handle.cancel()).rejects.toMatchObject({ code: 'command' });
    expect(handle.getState().lifecycleState).toBe('running');
    expect(backgroundTurn.finish).not.toHaveBeenCalled();
    handle.dispose();
  });

  it('retries a truncated page at the same offset and reports failed refreshes and exit errors', async () => {
    const event = '{"event":{"type":"error","message":"Missing binary","exitCode":127}}\n';
    execute
      .mockResolvedValueOnce(okResult('SUPERVISOR|tmux'))
      .mockResolvedValueOnce({ ...pollResult('idle', 'bogus\n'), truncated: true })
      .mockResolvedValueOnce(pollResult('failed', event))
      .mockResolvedValueOnce(pollResult('failed', '', Buffer.byteLength(event)))
      .mockRejectedValueOnce(new SshError('connection'));
    const summary = await runtime.startSession({ profileId: profile.id, engineId: 'codex' });
    const handle = runtime.openConversation(profile.id, summary.sessionId);
    await expect(handle.refresh()).resolves.toBe(false);
    expect(execute.mock.calls[2][1].command).toContain('COUNT=32768');
    expect(execute.mock.calls[2][1].command).toContain('tail -c +1 ');
    expect(handle.getState()).toMatchObject({
      lastSeq: 1,
      exitCode: 127,
      errorMessage: 'Missing binary',
    });
    await expect(handle.refresh()).resolves.toBe(false);
    expect(handle.getState().errorMessage).toBe('Missing binary');
    await expect(handle.refresh()).resolves.toBe(false);
    expect(handle.getState().errorCode).toBe('connection');
    handle.dispose();
  });

  it('hydrates cold-opened sessions once and deletes sessions from both host state and snapshots', async () => {
    let listCalls = 0;
    const remoteMeta = JSON.stringify({
      sessionId: 'ca_cold01',
      engineId: 'codex',
      workingDirectory: '/srv/app',
      permissionMode: 'read-only',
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
      return pollResult('idle');
    });

    const handle = runtime.openConversation(profile.id, 'ca_cold01');
    await handle.refresh();
    expect(handle.getState().engineId).toBe('codex');
    expect(handle.getState().permissionMode).toBe('read-only');
    expect(runtime.getHostSnapshot(profile.id)?.sessions.map((s) => s.sessionId)).toEqual([
      'ca_cold01',
    ]);
    expect(listCalls).toBe(1);

    // Subsequent polls must not re-run host session listing.
    await handle.refresh();
    expect(listCalls).toBe(1);

    runtime.writeDraft(sshCodingAgentDraftKey(profile.id, 'ca_cold01'), 'unsent draft');
    await runtime.deleteSession(profile.id, 'ca_cold01');
    expect(handle.getState().phase).toBe('retired');
    expect(runtime.getHostSnapshot(profile.id)?.sessions).toEqual([]);
    expect(runtime.readDraft(sshCodingAgentDraftKey(profile.id, 'ca_cold01'))).toBe('');
    handle.dispose();
  });
});
