import { Profiler } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import type { MessageListItem } from '@/frontend/components/Message';
import type {
  RemoteDispatchReceipt,
  RemoteSessionLivePreview,
} from '@/shared/contracts/remoteAgent';
import type { AgentSessionResources } from '@/shared/data/api/schemas/agentSessionMessages';
import type { DesktopDispatchResult } from '@/shared/data/types/desktopDispatchTool';

import {
  SessionDesktopTasksProvider,
  useSharedSessionDesktopTasks,
} from '../../hooks/useSessionDesktopTasks';
import { DesktopTaskQuickBar } from '../DesktopTaskQuickBar';

const mockUseQuery = jest.fn();
const mockOpenSheet = jest.fn();
const mockLiveListeners = new Set<() => void>();
const mockDispatchListeners = new Set<() => void>();
const mockAvatarListeners = new Map<string, Set<() => void>>();
const mockPreviews = new Map<string, RemoteSessionLivePreview>();
const mockDispatches = new Map<string, RemoteDispatchReceipt>();
const mockAvatarUris = new Map<string, string>();
const mockReadAvatar = jest.fn(async () => undefined);

const mockAgent = {
  peekAvatarUri: (digest: string) => mockAvatarUris.get(digest),
  readAvatar: mockReadAvatar,
  subscribeAvatarUri: jest.fn((digest: string, listener: () => void) => {
    let listeners = mockAvatarListeners.get(digest);
    if (!listeners) {
      listeners = new Set();
      mockAvatarListeners.set(digest, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }),
  peekDispatch: (connectionId: string, draftId?: string, operationId?: string) =>
    mockDispatches.get(`${connectionId}:${draftId ?? ''}:${operationId ?? ''}`),
  subscribeDispatches: jest.fn((_connectionId: string, listener: () => void) => {
    mockDispatchListeners.add(listener);
    return () => {
      mockDispatchListeners.delete(listener);
    };
  }),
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

jest.mock('@cherrystudio/ui/utils', () => ({
  useProductColorScheme: () => 'light',
}));

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    AgentAvatar: (props: { emoji?: string; name: string; size?: number; uri?: string }) =>
      createElement(View, { ...props, testID: 'quick-bar-agent-avatar' }),
  };
});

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
  const { View } = jest.requireActual('react-native');
  return {
    TaskCard: {
      AvatarDock: ({
        items,
        testID,
      }: {
        items: {
          id: string;
          onPress: () => void;
          renderAvatar?: (size: number) => React.ReactNode;
          state: string;
          testID?: string;
        }[];
        testID?: string;
      }) =>
        createElement(
          View,
          { testID },
          items.map((item) =>
            createElement(
              'MockAvatarButton',
              { key: item.id, onPress: item.onPress, state: item.state, testID: item.testID },
              item.renderAvatar?.(32),
            ),
          ),
        ),
    },
  };
});

function makeDispatch(
  sessionId: string,
  title: string,
  overrides: Partial<DesktopDispatchResult> = {},
): DesktopDispatchResult {
  return {
    status: 'dispatched',
    connectionId: 'pc',
    connectionName: 'Mac Studio',
    agentId: 'agent-1',
    agentName: 'Builder',
    agentEmoji: '🛠️',
    workspace: { kind: 'system' },
    workspaceName: 'System default',
    sessionId,
    title,
    promptPreview: title,
    attachments: [],
    ...overrides,
  };
}

describe('DesktopTaskQuickBar', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockLiveListeners.clear();
    mockDispatchListeners.clear();
    mockAvatarListeners.clear();
    mockPreviews.clear();
    mockDispatches.clear();
    mockAvatarUris.clear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderBar(
    data: AgentSessionResources | undefined,
    messages: readonly MessageListItem[] = [],
    sessionId = 'session-1',
  ) {
    mockUseQuery.mockReturnValue({ data });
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

  function avatarButtons() {
    return renderer!.root.findAll(
      (node) =>
        typeof node.type === 'string' &&
        typeof node.props.testID === 'string' &&
        node.props.testID.startsWith('desktop-task-avatar-'),
    );
  }

  test('shows only active tasks as Agent avatars ordered with awaiting-approval first and opens the remote sheet on tap', () => {
    const digest = 'b'.repeat(64);
    mockAvatarUris.set(digest, 'file:///cache/builder.webp');
    mockPreviews.set('pc:done-1', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'completed',
    });
    mockPreviews.set('pc:failed-1', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'failed',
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
        { messageId: 'm1', toolCallId: 'c1', input: null, output: makeDispatch('done-1', 'Done') },
        {
          messageId: 'm2',
          toolCallId: 'c2',
          input: null,
          output: makeDispatch('failed-1', 'Failed'),
        },
        {
          messageId: 'm3',
          toolCallId: 'c3',
          input: null,
          output: makeDispatch('running-1', 'Build'),
        },
        {
          messageId: 'm4',
          toolCallId: 'c4',
          input: null,
          output: makeDispatch('approve-1', 'Deploy', {
            agentAvatar: { mediaType: 'image/webp', lightDigest: digest },
          }),
        },
      ],
      files: [],
    });

    const buttons = avatarButtons();
    expect(buttons.map((node) => [node.props.testID, node.props.state])).toEqual([
      ['desktop-task-avatar-session:pc:approve-1', 'attention'],
      ['desktop-task-avatar-session:pc:running-1', 'running'],
    ]);
    const avatars = renderer!.root.findAllByProps({ testID: 'quick-bar-agent-avatar' });
    expect(avatars[0]!.props).toMatchObject({
      emoji: '🛠️',
      name: 'Builder',
      size: 32,
      uri: 'file:///cache/builder.webp',
    });

    act(() => buttons[0]!.props.onPress());
    expect(mockOpenSheet).toHaveBeenCalledWith({
      connectionId: 'pc',
      agentId: 'agent-1',
      sessionId: 'approve-1',
    });
  });

  test('removes a task from active avatars immediately once it completes so the dock animates it away', () => {
    mockPreviews.set('pc:task-1', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'running',
    });
    renderBar({
      dispatches: [
        { messageId: 'm1', toolCallId: 'c1', input: null, output: makeDispatch('task-1', 'Audit') },
      ],
      files: [],
    });
    expect(avatarButtons().map((node) => node.props.testID)).toEqual([
      'desktop-task-avatar-session:pc:task-1',
    ]);

    act(() => {
      mockPreviews.set('pc:task-1', {
        connectionStatus: 'ready',
        current: true,
        executionState: 'completed',
      });
      mockLiveListeners.forEach((listener) => listener());
    });
    expect(avatarButtons()).toEqual([]);
  });

  test('hides stale or rejected pending_confirmation receipts and shows live pending dispatches', () => {
    mockDispatches.set('pc:draft-rejected:op-rejected', {
      id: 'op-rejected',
      draftId: 'draft-rejected',
      sessionId: 'sess-rejected',
      status: 'rejected',
      error: 'DESKTOP_TIMEOUT',
    });
    mockDispatches.set('pc:draft-live:op-live', {
      id: 'op-live',
      draftId: 'draft-live',
      status: 'pending',
    });

    renderBar({
      dispatches: [
        {
          messageId: 'm-stale',
          toolCallId: 'c-stale',
          input: null,
          output: makeDispatch('sess-stale', 'Historical unconfirmed', {
            status: 'pending_confirmation',
            draftId: 'draft-stale',
            operationId: 'op-stale',
          }),
        },
        {
          messageId: 'm-rejected',
          toolCallId: 'c-rejected',
          input: null,
          output: makeDispatch('sess-rejected', 'Rejected with sessionId', {
            status: 'pending_confirmation',
            draftId: 'draft-rejected',
            operationId: 'op-rejected',
          }),
        },
        {
          messageId: 'm-live',
          toolCallId: 'c-live',
          input: null,
          output: makeDispatch('', 'Live confirming', {
            status: 'pending_confirmation',
            sessionId: undefined,
            draftId: 'draft-live',
            operationId: 'op-live',
          }),
        },
      ],
      files: [],
    });

    expect(avatarButtons().map((node) => [node.props.testID, node.props.state])).toEqual([
      ['desktop-task-avatar-draft:pc:draft-live:op-live', 'attention'],
    ]);
  });

  test('falls back to default icon without avatar or emoji and updates passively when cached avatar loads', () => {
    const digest = 'c'.repeat(64);
    mockPreviews.set('pc:task-avatar', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'running',
    });

    renderBar({
      dispatches: [
        {
          messageId: 'm1',
          toolCallId: 'c1',
          input: null,
          output: makeDispatch('task-avatar', 'Build app', {
            agentEmoji: undefined,
            agentAvatar: { mediaType: 'image/webp', lightDigest: digest },
          }),
        },
      ],
      files: [],
    });

    expect(avatarButtons()).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ testID: 'quick-bar-agent-avatar' })).toHaveLength(0);

    act(() => {
      mockAvatarUris.set(digest, 'file:///cache/late-avatar.webp');
      mockAvatarListeners.get(digest)?.forEach((listener) => listener());
    });

    const avatars = renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'quick-bar-agent-avatar',
    );
    expect(avatars).toHaveLength(1);
    expect(avatars[0]!.props.uri).toBe('file:///cache/late-avatar.webp');
  });

  test('does not query or observe desktop tasks while a draft or preview has no active session', () => {
    mockUseQuery.mockReturnValue({
      data: {
        dispatches: [
          { messageId: 'm', toolCallId: 'c', input: null, output: makeDispatch('task', 'Build') },
        ],
      },
    });
    const tree = (sessionId?: string) => (
      <SessionDesktopTasksProvider sessionId={sessionId}>{null}</SessionDesktopTasksProvider>
    );
    act(() => {
      renderer = create(tree());
    });
    expect(mockUseQuery).toHaveBeenLastCalledWith(
      '/agent-sessions/:sessionId/messages/resources',
      expect.objectContaining({ enabled: false }),
    );
    expect(mockLiveListeners.size).toBe(0);
    act(() => renderer!.update(tree('session-1')));
    expect(mockLiveListeners.size).toBe(1);
    act(() => renderer!.update(tree()));
    expect(mockLiveListeners.size).toBe(0);
  });

  test('shares one session task query via provider and skips quick-bar re-renders on unrelated streaming text updates', () => {
    const quickBarRenders = jest.fn();
    mockPreviews.set('pc:task-stream', {
      connectionStatus: 'ready',
      current: true,
      executionState: 'running',
    });
    mockUseQuery.mockReturnValue({ data: { dispatches: [], files: [] } });

    function SiblingDrawerProbe({ sessionId }: { sessionId: string }) {
      useSharedSessionDesktopTasks(sessionId);
      return null;
    }

    const makeMessages = (streamText: string): readonly MessageListItem[] => [
      {
        id: 'm1',
        role: 'assistant',
        data: {
          parts: [
            { type: 'text', text: streamText },
            {
              type: 'dynamic-tool',
              toolName: 'desktop_dispatch_task',
              toolCallId: 'c-stream',
              state: 'output-available',
              input: {},
              output: makeDispatch('task-stream', 'Long build'),
            },
          ],
        },
      } as unknown as MessageListItem,
    ];

    const stableChildren = (
      <>
        <SiblingDrawerProbe sessionId="session-shared" />
        <Profiler id="quick-bar" onRender={quickBarRenders}>
          <DesktopTaskQuickBar sessionId="session-shared" />
        </Profiler>
      </>
    );

    const renderWithProvider = (messages: readonly MessageListItem[]) => (
      <OpenRemoteSessionSheetContext value={mockOpenSheet}>
        <SessionDesktopTasksProvider messages={messages} sessionId="session-shared">
          {stableChildren}
        </SessionDesktopTasksProvider>
      </OpenRemoteSessionSheetContext>
    );

    act(() => {
      renderer = create(renderWithProvider(makeMessages('Working...')));
    });
    expect(mockUseQuery).toHaveBeenCalledTimes(1);
    expect(quickBarRenders).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(renderWithProvider(makeMessages('Working... still streaming tokens')));
    });
    expect(mockUseQuery).toHaveBeenCalledTimes(2);
    expect(quickBarRenders).toHaveBeenCalledTimes(1);
  });
});
