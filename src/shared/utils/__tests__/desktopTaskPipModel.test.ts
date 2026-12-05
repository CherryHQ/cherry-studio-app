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
  attachments: [],
};

function live(fields: Partial<RemoteSessionLivePreview>): RemoteSessionLivePreview {
  return { connectionStatus: 'ready', current: true, ...fields };
}

describe('desktopTaskPipModel', () => {
  it('treats a retired connection as offline even when prior execution or approval state exists', () => {
    const view = buildDesktopTaskPipViewModel({
      output,
      livePreview: live({
        connectionStatus: 'retired',
        current: false,
        executionState: 'running',
        pendingInteraction: { id: 'approval-1', title: 'Approve command', kind: 'decision' },
      }),
    });
    expect(view.state).toBe('offline');
  });

  it.each(['offline', 'suspended', 'retired'] as const)(
    'maps connection status %s ahead of dispatched or live execution state',
    (connectionStatus) => {
      const view = buildDesktopTaskPipViewModel({
        output,
        livePreview: live({ connectionStatus, executionState: 'awaiting-approval' }),
      });
      expect(view.state).toBe('offline');
    },
  );
});
