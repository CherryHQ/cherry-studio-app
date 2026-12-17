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
const mockAvatarUris = new Map<string, string>();

const mockAgent = {
  peekAvatarUri: (digest: string) => mockAvatarUris.get(digest),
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
        bottomAccessoryHeight,
        items,
        testID,
      }: {
        bottomAccessoryHeight?: unknown;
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
          { bottomAccessoryHeight, testID },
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
    mockPreviews.clear();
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
        node.props.testID.startsWith('desktop-task-avatar-session:'),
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
});
