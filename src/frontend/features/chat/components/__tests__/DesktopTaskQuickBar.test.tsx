import type { PropsWithChildren } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import type { MessageListItem } from '@/frontend/components/Message';
import type { RemoteSessionLivePreview } from '@/shared/contracts/remoteAgent';
import type { AgentSessionResources } from '@/shared/data/api/schemas/agentSessionMessages';
import type { DesktopDispatchResult } from '@/shared/data/types/desktopDispatchTool';

import { DesktopTaskQuickBar } from '../DesktopTaskQuickBar';

const mockUseQuery = jest.fn();
const mockOpenSheet = jest.fn();
const mockLiveListeners = new Set<() => void>();
const mockPreviews = new Map<string, RemoteSessionLivePreview>();

const mockAgent = {
  peekLiveSession: (connectionId: string, sessionId: string) =>
    mockPreviews.get(`${connectionId}:${sessionId}`),
  subscribeLiveSession: jest.fn(
    (_connectionId: string, _sessionId: string, listener: () => void) => {
      mockLiveListeners.add(listener);
      return () => {
        mockLiveListeners.delete(listener);
      };
    },
  ),
};

jest.mock('@/frontend/data', () => ({
  queryKeys: { agentSessions: { messages: (id: string) => [`/agent-sessions/${id}/messages`] } },
  useQuery: (...args: unknown[]) => mockUseQuery(...args),
  useBackendModule: () => mockAgent,
}));

jest.mock('@/frontend/components/Message', () =>
  jest.requireActual('@/frontend/components/Message/parts/tools/desktopTaskPipHooks'),
);

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  OpenRemoteSessionSheetContext: jest.requireActual('react').createContext(undefined),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text, View } = jest.requireActual('react-native');
  return {
    TaskCard: {
      Strip: ({ children, testID }: PropsWithChildren<{ testID?: string }>) =>
        createElement(View, { testID }, children),
      Pill: ({
        dismiss,
        onPress,
        state,
        status,
        testID,
        title,
      }: {
        dismiss?: { onPress: () => void; testID?: string };
        onPress: () => void;
        state: string;
        status?: string;
        testID?: string;
        title: string;
      }) =>
        createElement(
          View,
          { state },
          createElement(
            Pressable,
            { onPress, state, testID },
            createElement(Text, null, title),
            status ? createElement(Text, null, status) : null,
          ),
          dismiss
            ? createElement(Pressable, { onPress: dismiss.onPress, testID: dismiss.testID })
            : null,
        ),
    },
  };
});

function makeDispatch(
  sessionId: string,
  title: string,
  status: DesktopDispatchResult['status'] = 'dispatched',
): DesktopDispatchResult {
  return {
    status,
    connectionId: 'pc',
    connectionName: 'Mac Studio',
    agentId: 'agent-1',
    agentName: 'Builder',
    workspace: { kind: 'system' },
    workspaceName: 'System default',
    sessionId,
    title,
    promptPreview: title,
    attachments: [],
  };
}

function makeMessage(id: string, output: DesktopDispatchResult): MessageListItem {
  return {
    id,
    role: 'assistant',
    status: 'success',
    data: {
      parts: [
        {
          type: 'dynamic-tool',
          toolName: 'desktop_dispatch_task',
          toolRef: { source: 'builtin', capabilityId: 'desktop_dispatch_task' },
          toolCallId: `call-${id}`,
          state: 'output-available',
          input: {},
          output,
        },
      ],
    },
  };
}

describe('DesktopTaskQuickBar', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockLiveListeners.clear();
    mockPreviews.clear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderBar(
    data: AgentSessionResources,
    messages: readonly MessageListItem[] = [],
    sessionId = 'session-1',
    isPending = false,
  ) {
    mockUseQuery.mockReturnValue({ data, isPending });
    const tree = (
      <OpenRemoteSessionSheetContext value={mockOpenSheet}>
        <DesktopTaskQuickBar messages={messages} sessionId={sessionId} />
      </OpenRemoteSessionSheetContext>
    );
    act(() => {
      if (renderer) renderer.update(tree);
      else renderer = create(tree);
    });
  }

  function pillTestIDs() {
    return renderer!.root
      .findAll(
        (node) =>
          typeof node.props.testID === 'string' &&
          node.props.testID.startsWith('desktop-task-pill-session:'),
      )
      .map((node) => node.props.testID as string);
  }

  test('hides historical completed tasks on initial open while surfacing active and approval-blocked tasks first', () => {
    mockPreviews.set('pc:done-old', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'completed',
    });
    mockPreviews.set('pc:running-1', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'running',
    });
    mockPreviews.set('pc:approve-1', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'awaiting-approval',
      pendingInteraction: { id: 'p1', kind: 'decision', title: 'Approve push' },
    });

    renderBar({
      dispatches: [
        { messageId: 'm1', toolCallId: 'c1', input: null, output: makeDispatch('done-old', 'Old') },
        {
          messageId: 'm2',
          toolCallId: 'c2',
          input: null,
          output: makeDispatch('running-1', 'Build'),
        },
        {
          messageId: 'm3',
          toolCallId: 'c3',
          input: null,
          output: makeDispatch('approve-1', 'Deploy'),
        },
      ],
      files: [],
    });

    expect(pillTestIDs()).toEqual([
      'desktop-task-pill-session:pc:approve-1',
      'desktop-task-pill-session:pc:running-1',
    ]);
    // Active pills cannot be dismissed while live.
    expect(
      renderer!.root.findAll(
        (node) =>
          typeof node.props.testID === 'string' &&
          node.props.testID.startsWith('desktop-task-pill-dismiss-'),
      ),
    ).toHaveLength(0);
  });

  test('keeps a newly completed task pill until opened or dismissed, and resurfaces if it needs approval again', () => {
    mockPreviews.set('pc:task-1', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'running',
    });
    const resources: AgentSessionResources = {
      dispatches: [
        { messageId: 'm1', toolCallId: 'c1', input: null, output: makeDispatch('task-1', 'Audit') },
      ],
      files: [],
    };
    renderBar(resources);
    expect(pillTestIDs()).toEqual(['desktop-task-pill-session:pc:task-1']);

    // Opening while still running keeps the pill visible.
    act(() =>
      renderer!.root.findByProps({ testID: 'desktop-task-pill-session:pc:task-1' }).props.onPress(),
    );
    expect(mockOpenSheet).toHaveBeenCalledTimes(1);
    expect(pillTestIDs()).toEqual(['desktop-task-pill-session:pc:task-1']);

    // Completing keeps the pill with a dismiss affordance until viewed or dismissed.
    act(() => {
      mockPreviews.set('pc:task-1', {
        connectionStatus: 'ready',
        current: true,
        executionState: 'completed',
      });
      mockLiveListeners.forEach((listener) => listener());
    });
    expect(pillTestIDs()).toEqual(['desktop-task-pill-session:pc:task-1']);
    expect(
      renderer!.root.findByProps({ testID: 'desktop-task-pill-dismiss-session:pc:task-1' }),
    ).toBeDefined();

    // Tapping a completed pill opens the sheet and clears the pill.
    act(() =>
      renderer!.root.findByProps({ testID: 'desktop-task-pill-session:pc:task-1' }).props.onPress(),
    );
    expect(mockOpenSheet).toHaveBeenCalledTimes(2);
    expect(pillTestIDs()).toEqual([]);

    // Returning to awaiting-approval automatically resurfaces the pill.
    act(() => {
      mockPreviews.set('pc:task-1', {
        connectionStatus: 'ready',
        current: true,
        executionState: 'awaiting-approval',
      });
      mockLiveListeners.forEach((listener) => listener());
    });
    expect(pillTestIDs()).toEqual(['desktop-task-pill-session:pc:task-1']);
  });

  test('shows freshly dispatched tasks immediately and supports manual dismissal', () => {
    const empty: AgentSessionResources = { dispatches: [], files: [] };
    renderBar(empty, []);
    expect(pillTestIDs()).toEqual([]);

    const fresh = makeDispatch('fresh-1', 'New feature');
    renderBar(empty, [makeMessage('m-live', fresh)]);
    expect(pillTestIDs()).toEqual(['desktop-task-pill-session:pc:fresh-1']);

    act(() =>
      renderer!.root
        .findByProps({ testID: 'desktop-task-pill-dismiss-session:pc:fresh-1' })
        .props.onPress(),
    );
    expect(pillTestIDs()).toEqual([]);
  });
});
