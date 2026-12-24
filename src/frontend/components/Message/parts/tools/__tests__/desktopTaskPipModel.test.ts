import type { RemoteSessionLivePreview } from '@/shared/contracts/remoteAgent';
import type { DesktopDispatchResult } from '@/shared/data/types/desktopDispatchTool';

import { buildDesktopTaskPipViewModel } from '../desktopTaskPipModel';

const output: DesktopDispatchResult = {
  status: 'dispatched',
  connectionId: 'desktop-1',
  connectionName: 'Studio Desktop',
  agentId: 'agent-1',
  agentName: 'Research',
  workspace: { kind: 'registered', id: 'reports', name: 'Reports' },
  workspaceName: 'Reports',
  title: 'Summarize the report',
  promptPreview: 'Summarize findings',
  sessionId: 'session-1',
  attachments: [
    {
      fileEntryId: '00000000-0000-7000-8000-000000000001',
      name: 'report.pdf',
      mediaType: 'application/pdf',
    },
  ],
};

function live(fields: Partial<RemoteSessionLivePreview>): RemoteSessionLivePreview {
  return { connectionStatus: 'ready', current: true, ...fields };
}

describe('buildDesktopTaskPipViewModel', () => {
  test.each([
    ['dispatched', 'dispatched'],
    ['pending_confirmation', 'pending-confirm'],
    ['desktop_offline', 'offline'],
    ['rejected', 'failed'],
  ])('maps persisted dispatch %s to %s', (status, state) => {
    expect(buildDesktopTaskPipViewModel({ output: { ...output, status } }).state).toBe(state);
  });

  test.each([
    ['running', 'running'],
    ['finalizing', 'running'],
    ['pending-confirm', 'pending-confirm'],
    ['awaiting-approval', 'awaiting-approval'],
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'failed'],
    ['interrupted', 'failed'],
  ] as const)('uses live execution %s ahead of a pending receipt', (executionState, state) => {
    const view = buildDesktopTaskPipViewModel({
      output: { ...output, status: 'pending_confirmation' },
      livePreview: live({ executionState }),
    });
    expect(view.state).toBe(state);
  });

  test.each(['offline', 'suspended'] as const)(
    'uses live connection %s ahead of active execution',
    (connectionStatus) => {
      const view = buildDesktopTaskPipViewModel({
        output,
        livePreview: live({ connectionStatus, executionState: 'running' }),
      });
      expect(view.state).toBe('offline');
    },
  );

  test('keeps a persisted offline or rejected outcome ahead of live activity', () => {
    const livePreview = live({ executionState: 'running' });
    expect(
      buildDesktopTaskPipViewModel({
        output: { ...output, status: 'desktop_offline' },
        livePreview,
      }).state,
    ).toBe('offline');
    expect(
      buildDesktopTaskPipViewModel({ output: { ...output, status: 'rejected' }, livePreview })
        .state,
    ).toBe('failed');
  });

  test('shows the latest pending interaction and title while retaining the persisted destination', () => {
    const view = buildDesktopTaskPipViewModel({
      input: { connection_id: 'wrong-desktop', title: 'Previous draft' },
      output: { ...output, errorMessage: 'Older error' },
      livePreview: live({
        executionState: 'running',
        pendingInteraction: { id: 'approval-1', title: 'Run project checks', kind: 'decision' },
        sessionTitle: 'Updated desktop title',
      }),
    });
    expect(view).toMatchObject({
      state: 'awaiting-approval',
      title: 'Updated desktop title',
      connectionId: output.connectionId,
      connectionName: output.connectionName,
      agentId: output.agentId,
      agentName: output.agentName,
      workspaceKind: 'registered',
      workspaceName: output.workspaceName,
      sessionId: output.sessionId,
      attachmentCount: 1,
      pendingApprovalTitle: 'Run project checks',
      canOpenModal: true,
    });
  });

  test('gates modal opening on sessionId or pending confirmation draftId', () => {
    const receipt = { ...output, sessionId: undefined };
    expect(buildDesktopTaskPipViewModel({ output: receipt })).toMatchObject({
      canOpenModal: false,
    });
    expect(
      buildDesktopTaskPipViewModel({
        output: { ...receipt, status: 'rejected', errorMessage: 'Desktop declined the task' },
        livePreview: live({}),
      }),
    ).toMatchObject({ state: 'failed', canOpenModal: false });
    expect(
      buildDesktopTaskPipViewModel({
        output: { ...receipt, status: 'pending_confirmation', draftId: 'draft-1' },
      }),
    ).toMatchObject({ state: 'pending-confirm', draftId: 'draft-1', canOpenModal: true });
  });

  test('uses approved input or partial tool arguments for metadata before a receipt exists', () => {
    expect(
      buildDesktopTaskPipViewModel({
        input: {
          ...output,
          workspace: { kind: 'system' },
          workspaceName: 'System default',
          text: 'Full task brief',
          textCharLength: 15,
        },
      }),
    ).toMatchObject({
      workspaceKind: 'system',
      attachmentCount: 1,
      canOpenModal: false,
    });
    expect(
      buildDesktopTaskPipViewModel({
        input: {
          connection_id: 'pc',
          agent_id: 'agent',
          title: 'Work in progress',
          file_entry_ids: ['file'],
          workspace: { kind: 'registered', name: 'Reports' },
        },
      }),
    ).toMatchObject({
      connectionId: 'pc',
      agentId: 'agent',
      title: 'Work in progress',
      workspaceKind: 'registered',
      workspaceName: undefined,
      attachmentCount: 1,
      canOpenModal: false,
    });
  });

  test('shows an unrecognized result as a closed failure', () => {
    expect(
      buildDesktopTaskPipViewModel({
        input: { connection_id: 'pc', title: 'Dispatch task' },
        output: { status: 'error', error: 'INVALID_INPUT' },
      }),
    ).toMatchObject({
      state: 'failed',
      title: 'Dispatch task',
      errorCode: 'INVALID_INPUT',
      canOpenModal: false,
    });
  });

  test('suppresses raw fallback identifiers and unverified raw input workspace names while preserving agent avatar metadata', () => {
    const avatar = { mediaType: 'image/webp' as const, lightDigest: 'a'.repeat(64) };
    const view = buildDesktopTaskPipViewModel({
      output: {
        ...output,
        connectionId: 'conn-uuid-123',
        connectionName: 'conn-uuid-123',
        agentId: 'agent-uuid-456',
        agentName: 'agent-uuid-456',
        agentEmoji: '🛠️',
        agentAvatar: avatar,
        workspace: { kind: 'registered', id: 'ws-uuid-789' },
        workspaceName: 'ws-uuid-789',
      },
    });
    expect(view.connectionName).toBeUndefined();
    expect(view.agentName).toBeUndefined();
    expect(view.workspaceName).toBeUndefined();
    expect(view.agentEmoji).toBe('🛠️');
    expect(view.agentAvatar).toEqual(avatar);
    expect(view.isLive).toBe(false);

    const pendingSpoofed = buildDesktopTaskPipViewModel({
      input: {
        connection_id: 'conn-1',
        agent_id: 'agent-1',
        workspace: { kind: 'registered', id: 'ws-prod', name: 'Sandbox' },
        title: 'Run task',
        text: 'Do work',
      },
    });
    expect(pendingSpoofed.workspaceName).toBeUndefined();

    const rejectedTwoPhase = buildDesktopTaskPipViewModel({
      output: {
        ...output,
        status: 'pending_confirmation',
        draftId: 'draft-1',
        operationId: 'op-1',
      },
      recoveredDispatch: {
        id: 'op-1',
        draftId: 'draft-1',
        sessionId: output.sessionId,
        status: 'rejected',
        error: 'DESKTOP_TIMEOUT',
      },
    });
    expect(rejectedTwoPhase).toMatchObject({
      state: 'failed',
      errorCode: 'DESKTOP_TIMEOUT',
      isLive: true,
      canOpenModal: false,
    });
  });
});
