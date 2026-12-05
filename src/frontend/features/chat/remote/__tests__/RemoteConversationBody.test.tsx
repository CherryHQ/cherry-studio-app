import type { PropsWithChildren, ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  AgentRef,
  AgentSummary,
  Availability,
  WorkspaceRef,
  WorkspaceSummary,
} from '@/frontend/appShell/conversation';
import type {
  DraftId,
  HistoryVersion,
  OperationId,
  PendingRemoteSubmission,
  RemoteConversationSnapshot,
  RemoteConversationSource,
} from '@/frontend/appShell/conversation/remote';

import { matchesRemoteWorkspace, RemoteConversationBody } from '../RemoteConversationBody';

let mockAvailability: Availability = { state: 'enabled' };
let mockWorkspaces: WorkspaceSummary[] = [];
let mockDraftState: { pendingSubmission?: PendingRemoteSubmission } | undefined;
let mockChatWorkspaceProps: Record<string, unknown> | undefined;
let mockRemoteComposerProps: Record<string, unknown> | undefined;
let composerMountCount = 0;

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useIsFocused: () => true,
  useIsPreview: () => false,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-reanimated', () => ({
  useSharedValue: (initial: unknown) => ({ get: () => initial, set: jest.fn() }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Text, View } = jest.requireActual('react-native');
  return {
    composerContentGap: 12,
    getComposerBottomPadding: (bottom: number) => bottom,
    getComposerKeyboardStickyOffset: () => 0,
    ContentState: {
      Empty: ({ title }: { title: string }) =>
        createElement(View, { testID: 'content-empty' }, createElement(Text, null, title)),
      Error: ({ title }: { title: string }) =>
        createElement(View, { testID: 'content-error' }, createElement(Text, null, title)),
      Loading: ({ title }: { title: string }) =>
        createElement(View, { testID: 'content-loading' }, createElement(Text, null, title)),
    },
  };
});

jest.mock('@/frontend/appShell/conversation', () => ({
  useConversationSourceState: () => ({ availability: mockAvailability }),
  useConversationWorkspaces: () => ({
    items: mockWorkspaces,
    isLoading: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    isError: false,
    fetchNextPage: jest.fn(),
  }),
}));

jest.mock('@/frontend/appShell/conversation/remote', () => ({
  readRemoteDraft: () => '',
  useConversationDraft: () => ({ draft: undefined, state: mockDraftState, error: undefined }),
  useConversationHistory: jest.fn(),
  useConversationSnapshot: jest.fn(),
  useRemoteDraftModel: () => ({ model: undefined, setModel: jest.fn() }),
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useNavigationDockClearance: () => 0,
}));

jest.mock('@/frontend/components/Composer', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ComposerDismissArea: ({ children }: PropsWithChildren) => createElement(View, null, children),
    ComposerDropArea: ({ children }: PropsWithChildren) => createElement(View, null, children),
    ComposerSessionProvider: ({ children }: PropsWithChildren) =>
      createElement(View, null, children),
    getComposerExtraBottomOffset: (bottom: number) => bottom + 8,
  };
});

jest.mock('@/frontend/components/ConversationStatus', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ConversationStatus: (props: Record<string, unknown>) =>
      createElement(View, { ...props, testID: 'conversation-status' }),
  };
});

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ reconnect: jest.fn() }),
}));

jest.mock('@/frontend/utils/constants', () => ({
  isLiquidGlassAvailable: false,
}));

jest.mock('../../components/ChatScreenFrame', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ChatScreenFrame: ({ children }: PropsWithChildren) => createElement(View, null, children),
  };
});

jest.mock('../../components/ChatWorkspace', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ChatComposerClearance: ({ children }: PropsWithChildren) => createElement(View, null, children),
    ChatWorkspace: (props: Record<string, unknown>) => {
      mockChatWorkspaceProps = props;
      return createElement(View, { testID: 'chat-workspace' });
    },
    RemoteAssistantMessageUsage: () => null,
  };
});

jest.mock('../../components/ConversationInteractionDock', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ConversationInteractionHost: ({ children }: PropsWithChildren) =>
      createElement(View, null, children),
  };
});

jest.mock('../../components/FullScreenLayer', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    FullScreenLayerHost: ({ children }: PropsWithChildren) => createElement(View, null, children),
  };
});

jest.mock('../../share/ChatShareControls', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ChatShareComposerGuard: ({ children }: PropsWithChildren) =>
      createElement(View, null, children),
    ChatShareSelectionControls: () => null,
  };
});

jest.mock('../../share/ChatShareSelectionProvider', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ChatShareSelectionProvider: ({ children }: PropsWithChildren) =>
      createElement(View, null, children),
  };
});

jest.mock('../RemoteComposer', () => {
  const { createElement, useEffect } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    RemoteComposer: (props: Record<string, unknown>) => {
      mockRemoteComposerProps = props;
      useEffect(() => {
        composerMountCount += 1;
      }, []);
      return createElement(View, { testID: 'remote-composer' });
    },
  };
});

function baseSnapshot(
  overrides: Partial<RemoteConversationSnapshot> = {},
): RemoteConversationSnapshot {
  return {
    title: '',
    freshness: { state: 'current' },
    historyVersion: '1' as HistoryVersion,
    liveMessages: [],
    executions: [],
    interactions: [],
    actions: {
      inputPolicy: { attachments: false, modelSelection: false, pluginReferences: false },
    },
    ...overrides,
  };
}

function baseProps(overrides: Partial<Parameters<typeof RemoteConversationBody>[0]> = {}) {
  const source = {
    scope: 'scope-1',
    draftScope: 'draft-scope-1',
    ref: { kind: 'desktop', connectionId: 'pc-1' },
  } as unknown as RemoteConversationSource;
  return {
    source,
    connectionId: 'pc-1',
    target: { connectionId: 'pc-1' },
    opened: {
      session: undefined,
      error: undefined,
      isLoading: false,
      retry: jest.fn(),
    },
    snapshot: baseSnapshot(),
    turns: { navigation: undefined, navigator: undefined } as never,
    history: {
      dataKey: 'k',
      messages: [],
      isLoadingInitial: false,
      isRefreshing: false,
      isLoadingOlder: false,
      isLoadingNewer: false,
      hasNewerMessages: false,
      hasOlderMessages: false,
      loadOlder: jest.fn(),
      loadNewer: jest.fn(),
      retry: jest.fn(),
    },
    messages: [],
    agent: {
      id: 'agent-1',
      ref: 'agent:1' as AgentRef,
      name: 'Agent 1',
      configuration: 'available',
    } as AgentSummary,
    agents: {
      items: [
        {
          id: 'agent-1',
          ref: 'agent:1' as AgentRef,
          name: 'Agent 1',
          configuration: 'available',
        },
      ],
      isError: false,
      isSuccess: true,
      refetch: jest.fn(),
    } as never,
    draftId: 'draft-1' as DraftId,
    draftKey: 'draft:1',
    identity: 'draft:1',
    header: (() => null) as unknown as () => ReactNode,
    ...overrides,
  };
}

describe('RemoteConversationBody', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockAvailability = { state: 'enabled' };
    mockWorkspaces = [];
    mockDraftState = undefined;
    mockChatWorkspaceProps = undefined;
    mockRemoteComposerProps = undefined;
    composerMountCount = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined!;
  });

  it('matches workspaces by stable id or system kind across ephemeral source ref changes', () => {
    const w1Scope1: WorkspaceSummary = { id: 'w1', name: 'Repo', ref: 'scope1:w1' as WorkspaceRef };
    const w1Scope2: WorkspaceSummary = { id: 'w1', name: 'Repo', ref: 'scope2:w1' as WorkspaceRef };
    const sys1: WorkspaceSummary = { kind: 'system', ref: 'scope1:sys' as WorkspaceRef };
    const sys2: WorkspaceSummary = { kind: 'system', ref: 'scope2:sys' as WorkspaceRef };

    expect(matchesRemoteWorkspace(w1Scope2, w1Scope1)).toBe(true);
    expect(matchesRemoteWorkspace(sys2, sys1)).toBe(true);
    expect(matchesRemoteWorkspace(w1Scope2, sys1)).toBe(false);
    expect(matchesRemoteWorkspace(sys2, w1Scope1)).toBe(false);
  });

  it('preserves selected draft workspace across reconnect when workspace refs change', () => {
    const w1Old: WorkspaceSummary = { id: 'w1', name: 'Repo', ref: 'scope1:w1' as WorkspaceRef };
    const w1New: WorkspaceSummary = { id: 'w1', name: 'Repo', ref: 'scope2:w1' as WorkspaceRef };
    mockWorkspaces = [w1Old];
    const props = baseProps();

    act(() => {
      renderer = create(<RemoteConversationBody {...props} />);
    });

    const onSelectWorkspace = mockRemoteComposerProps?.onSelectWorkspace as (
      workspace: WorkspaceSummary,
    ) => void;
    act(() => onSelectWorkspace(w1Old));
    expect(mockRemoteComposerProps?.selectedWorkspace).toBe(w1Old);

    // Reconnect reopens source with new ephemeral workspace.ref for the same workspace.id.
    mockWorkspaces = [w1New];
    act(() => {
      renderer.update(
        <RemoteConversationBody
          {...props}
          source={{ ...props.source, scope: 'scope-2' as never }}
        />,
      );
    });
    expect(mockRemoteComposerProps?.selectedWorkspace).toBe(w1New);
  });

  it('surfaces queued pending sends as optimistic pendingSend in ChatWorkspace', () => {
    mockDraftState = {
      pendingSubmission: {
        id: 'op-start-1' as OperationId,
        input: { parts: [{ type: 'text', text: 'Queued draft prompt' }] },
      },
    };
    const draftProps = baseProps();
    act(() => {
      renderer = create(<RemoteConversationBody {...draftProps} />);
    });
    expect(mockChatWorkspaceProps?.pendingSend).toMatchObject({
      isNewSession: true,
      sessionId: 'draft-1',
      messages: [
        { role: 'user', status: 'pending' },
        { role: 'assistant', status: 'pending' },
      ],
    });

    // Existing session pending send also surfaces optimistically.
    mockDraftState = undefined;
    const sessionProps = baseProps({
      target: { connectionId: 'pc-1', sessionId: 'sess-1' },
      draftId: undefined,
      snapshot: baseSnapshot({
        pendingSubmission: {
          id: 'op-send-1' as OperationId,
          userMessageId: 'u-1',
          input: { parts: [{ type: 'text', text: 'Queued follow-up' }] },
        },
      }),
    });
    act(() => {
      renderer.update(<RemoteConversationBody {...sessionProps} />);
    });
    expect(mockChatWorkspaceProps?.pendingSend).toMatchObject({
      isNewSession: false,
      sessionId: 'sess-1',
      messages: [
        { id: 'u-1', role: 'user', status: 'pending' },
        { role: 'assistant', status: 'pending' },
      ],
    });
  });

  it('renders a loading state instead of a blank canvas while opening an uncached session', () => {
    const props = baseProps({
      target: { connectionId: 'pc-1', sessionId: 'sess-uncached' },
      draftId: undefined,
      opened: {
        session: undefined,
        error: undefined,
        isLoading: true,
        retry: jest.fn(),
      },
    });
    act(() => {
      renderer = create(<RemoteConversationBody {...props} />);
    });

    expect(
      renderer.root.findAll((node) => node.props.testID === 'content-loading').length,
    ).toBeGreaterThan(0);
    expect(renderer.root.findAll((node) => node.props.testID === 'chat-workspace')).toHaveLength(0);
  });

  it('keeps RemoteComposer mounted across initial agent hydration and resets only on agent switch', () => {
    const props = baseProps({ agent: undefined });
    act(() => {
      renderer = create(<RemoteConversationBody {...props} />);
    });
    expect(composerMountCount).toBe(1);

    const agentA: AgentSummary = {
      id: 'a',
      ref: 'agent:a' as AgentRef,
      name: 'Agent A',
      configuration: 'available',
    };
    act(() => {
      renderer.update(<RemoteConversationBody {...props} agent={agentA} />);
    });
    expect(composerMountCount).toBe(1);

    const agentB: AgentSummary = {
      id: 'b',
      ref: 'agent:b' as AgentRef,
      name: 'Agent B',
      configuration: 'available',
    };
    act(() => {
      renderer.update(<RemoteConversationBody {...props} agent={agentB} />);
    });
    expect(composerMountCount).toBe(2);
  });

  it('applies bottom safe-area padding to ConversationStatus in sheet mode when composer is hidden', () => {
    mockAvailability = { state: 'disabled', reason: 'offline' };
    const props = baseProps({
      surface: 'sheet',
      opened: {
        session: undefined,
        error: new Error('offline'),
        isLoading: false,
        retry: jest.fn(),
      },
    });
    act(() => {
      renderer = create(<RemoteConversationBody {...props} />);
    });

    const status = renderer.root.find(
      (node) => node.props.testID === 'conversation-status' && typeof node.type === 'string',
    );
    const wrapper = status.parent?.parent?.parent;
    expect(wrapper?.type).toBe('View');
    expect(StyleSheet.flatten(wrapper?.props.style)).toMatchObject({ paddingBottom: 34 });
  });
});
