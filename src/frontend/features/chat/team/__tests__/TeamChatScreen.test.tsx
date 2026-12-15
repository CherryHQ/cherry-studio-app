import { type ReactElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ConversationSource } from '@/frontend/appShell/conversation';
import type { TeamAgentModule, TeamDirectoryState } from '@/shared/contracts/teamAgent';

import { ConversationInteractionHost } from '../../components/ConversationInteractionDock';
import { TeamChatScreen } from '../TeamChatScreen';

const mockSources = {
  open: jest.fn<Promise<{ source: ConversationSource; release(): void }>, [unknown, AbortSignal]>(),
  peek: jest.fn<ConversationSource | undefined, [unknown]>(),
};

const mockTeamModule = {
  getState: () => mockDirectoryState,
  subscribe: () => () => {},
  readDraft: () => '',
  writeDraft: jest.fn(),
  refresh: jest.fn(async () => {}),
} as unknown as TeamAgentModule;

let mockDirectoryState: TeamDirectoryState = {
  context: { bindingId: 'enterprise', key: 'ctx-1' },
  phase: 'ready',
  agents: [{ id: 'agent-1', name: 'Cloud Agent', status: 'ready', canCreateSession: true }],
};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ bindingId: 'enterprise', agentId: 'agent-1' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), setParams: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => {
    // Exercise a real Hook so passing a hook-using component directly as fallback would fail.
    const { useState } = jest.requireActual<typeof import('react')>('react');
    useState(0);
    return { t: (key: string) => key };
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    Composer: { Clearance: ({ children }: { children?: ReactNode }) => children },
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    ComposerNotice: jest.requireActual('@cherrystudio/ui/components').ComposerNotice,
    getComposerExtraBottomOffset: () => 0,
    composerContentGap: 0,
    getComposerKeyboardStickyOffset: () => 0,
    ContentState: {
      Loading: ({ accessibilityLabel, title }: { accessibilityLabel?: string; title?: string }) =>
        createElement('Loading', { testID: 'team-loading', accessibilityLabel, title }),
      Empty: ({ title }: { title: string }) =>
        createElement('Empty', { testID: 'team-empty', title }),
      Error: () => null,
    },
  };
});

jest.mock('react-native-reanimated', () => ({
  useSharedValue: () => ({ set: jest.fn(), value: 0 }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, top: 0, left: 0, right: 0 }),
}));

jest.mock('@/frontend/appShell/conversation/ConversationProvider', () => ({
  useConversationSources: () => mockSources,
}));

jest.mock('@/frontend/appShell/conversation', () => ({
  ConversationSourceBoundary: jest.requireActual(
    '@/frontend/appShell/conversation/ConversationSourceBoundary',
  ).ConversationSourceBoundary,
}));

const mockUseTeamConversation = jest.fn(
  (..._args: unknown[]): { conversation: unknown; state: Record<string, unknown> } => ({
    conversation: undefined,
    state: { phase: 'idle', submitting: false },
  }),
);

jest.mock('@/frontend/appShell/conversation/team', () => ({
  createTeamConversationProjector: () => () => ({
    title: '',
    freshness: { state: 'current' },
    liveMessages: [],
    executions: [],
    interactions: [],
  }),
  TeamAgentDetailSheet: () => null,
  teamSessionId: jest.fn(({ agentId, sessionId }: { agentId: string; sessionId: string }) =>
    JSON.stringify([agentId, sessionId]),
  ),
  teamSessionRef: jest.fn(),
  useTeamAgentPortrait: () => undefined,
  useTeamAgentState: () => ({ module: mockTeamModule, state: mockDirectoryState }),
  useTeamConversation: (...args: unknown[]) => mockUseTeamConversation(...args),
  useTeamDirectorySync: jest.fn(),
  useTeamDraftHandoff: jest.requireActual(
    '@/frontend/appShell/conversation/team/useTeamDraftHandoff',
  ).useTeamDraftHandoff,
}));

jest.mock('@/frontend/appShell/header', () => ({
  MainHeaderView: () => null,
  UnifiedAgentPicker: () => null,
}));

const mockOpenTeam = jest.fn();
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  parseTeamChatRoute: (params: { bindingId?: string; agentId?: string; sessionId?: string }) =>
    params,
  useChatSource: () => ({ openTeam: mockOpenTeam }),
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useNavigationDockClearance: () => 0,
  useOptionalNavigationShellLayout: () => ({ shellMode: 'compact-dock' }),
  useRootNavigationDockClearance: () => 0,
}));

jest.mock('@/frontend/components/Avatar', () => ({
  AgentAvatar: () => null,
}));

jest.mock('@/frontend/components/Composer', () => ({
  ComposerDismissArea: ({ children }: { children?: ReactNode }) => children,
  ComposerSessionProvider: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('../../components/ChatScreenFrame', () => ({
  ChatScreenFrame: ({ children }: { children?: ReactNode }) => children,
}));

let capturedRenderUsage: ((item: unknown) => ReactNode) | undefined;
let capturedWorkspaceProps: Record<string, unknown> | undefined;
jest.mock('../../components/ChatWorkspace', () => ({
  ChatWorkspace: (props: Record<string, unknown>) => {
    capturedWorkspaceProps = props;
    capturedRenderUsage = props.renderUsage as typeof capturedRenderUsage;
    return null;
  },
  RemoteAssistantMessageUsage: () => null,
}));

jest.mock('../../components/ConversationInteractionDock', () => ({
  ConversationInteractionHost: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('../../share/ChatShareSelectionProvider', () => ({
  ChatShareSelectionProvider: ({ children }: { children?: ReactNode }) => children,
}));

let capturedComposerProps: Record<string, unknown> | undefined;
jest.mock('../TeamComposer', () => ({
  TeamComposer: (props: Record<string, unknown>) => {
    capturedComposerProps = props;
    return null;
  },
}));

describe('TeamChatScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedRenderUsage = undefined;
    capturedWorkspaceProps = undefined;
    capturedComposerProps = undefined;
    mockUseTeamConversation.mockImplementation(() => ({
      conversation: undefined,
      state: { phase: 'loading', submitting: false },
    }));
    mockDirectoryState = {
      context: { bindingId: 'enterprise', key: 'ctx-1' },
      phase: 'ready',
      agents: [{ id: 'agent-1', name: 'Cloud Agent', status: 'ready', canCreateSession: true }],
    };
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('requests a conversation floor after loading and leaves material selection to the dock', async () => {
    let resolveOpen!: (lease: { source: ConversationSource; release(): void }) => void;
    mockSources.peek.mockReturnValue(undefined);
    mockSources.open.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
    );

    await act(async () => {
      renderer = create(<TeamChatScreen />);
    });
    const loading = renderer!.root.findByProps({ testID: 'team-loading' });
    expect(loading.props.title).toBeUndefined();
    expect(loading.props.accessibilityLabel).toBe('remoteAgent.loading');

    await act(async () => {
      resolveOpen({
        source: {
          scope: 'team:enterprise' as ConversationSource['scope'],
          ref: { kind: 'team', bindingId: 'enterprise' },
          catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
          state: {
            getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
            subscribe: () => () => {},
          },
          dispose: jest.fn(),
        },
        release: jest.fn(),
      });
    });

    expect(renderer!.root.findAllByProps({ testID: 'team-loading' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'team-empty' }).props.title).toBe('Cloud Agent');
    expect(
      renderer!.root.findByType(ConversationInteractionHost).props.composerDockProps.surface,
    ).toBe('conversation');
  });

  it('passes a static renderUsage callback that reads modelName from the message item', async () => {
    const routerMock = jest.requireMock('expo-router') as {
      useLocalSearchParams: () => { bindingId?: string; agentId?: string; sessionId?: string };
    };
    const originalParams = routerMock.useLocalSearchParams;
    routerMock.useLocalSearchParams = () => ({
      bindingId: 'enterprise',
      agentId: 'agent-1',
      sessionId: 'encoded-session',
    });
    const teamMock = jest.requireMock('@/frontend/appShell/conversation/team') as {
      teamSessionRef: jest.Mock;
    };
    teamMock.teamSessionRef.mockReturnValue({ agentId: 'agent-1', sessionId: 's-1' });
    mockSources.peek.mockReturnValue({
      scope: 'team:enterprise' as ConversationSource['scope'],
      ref: { kind: 'team', bindingId: 'enterprise' },
      catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
      state: {
        getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
        subscribe: () => () => {},
      },
      dispose: jest.fn(),
    });

    try {
      await act(async () => {
        renderer = create(<TeamChatScreen />);
      });
      const firstRenderer = capturedRenderUsage;
      expect(typeof firstRenderer).toBe('function');

      await act(async () => {
        renderer!.update(<TeamChatScreen />);
      });
      expect(capturedRenderUsage).toBe(firstRenderer);

      let usageTree: ReactTestRenderer | undefined;
      await act(async () => {
        usageTree = create(
          firstRenderer!({
            id: 'm1',
            role: 'assistant',
            status: 'success',
            data: {},
            modelName: 'claude-sonnet',
            usage: { totalTokens: 42 },
          }) as ReactElement,
        );
      });
      expect(usageTree!.root.findByProps({ children: 'claude-sonnet' })).toBeDefined();
      await act(async () => usageTree?.unmount());
    } finally {
      routerMock.useLocalSearchParams = originalParams;
    }
  });

  it('shows optimistic pendingSend on first draft send, preserves list identity across session handoff, and disposes handoff on unmount', async () => {
    const routerMock = jest.requireMock('expo-router') as {
      useLocalSearchParams: () => { bindingId?: string; agentId?: string; sessionId?: string };
    };
    const originalParams = routerMock.useLocalSearchParams;
    let routeParams: { bindingId?: string; agentId?: string; sessionId?: string } = {
      bindingId: 'enterprise',
      agentId: 'agent-1',
    };
    routerMock.useLocalSearchParams = () => routeParams;
    const teamMock = jest.requireMock('@/frontend/appShell/conversation/team') as {
      teamSessionRef: jest.Mock;
    };
    teamMock.teamSessionRef.mockImplementation((encoded: string) => {
      const [agentId, sessionId] = JSON.parse(encoded) as [string, string];
      return { agentId, sessionId };
    });
    mockSources.peek.mockReturnValue({
      scope: 'team:enterprise' as ConversationSource['scope'],
      ref: { kind: 'team', bindingId: 'enterprise' },
      catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
      state: {
        getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
        subscribe: () => () => {},
      },
      dispose: jest.fn(),
    });

    const handedOffConversation = {
      dispose: jest.fn(),
      subscribe: () => () => {},
      getState: () => ({
        phase: 'current',
        view: {
          messages: [],
          run: null,
          pending: [],
          canSend: true,
          canStop: false,
          canRespond: false,
        },
        submitting: false,
        pendingSubmission: { requestId: 'req-first', input: 'Hello team' },
      }),
    };
    mockUseTeamConversation.mockImplementation(
      (
        _module: unknown,
        _key: unknown,
        _contextKey: unknown,
        _target: unknown,
        handoff: unknown,
      ) => {
        const current = handoff as typeof handedOffConversation | undefined;
        return {
          conversation: current,
          state: current ? current.getState() : { phase: 'loading', view: null, submitting: false },
        };
      },
    );

    try {
      await act(async () => {
        renderer = create(<TeamChatScreen />);
      });
      expect(renderer!.root.findByProps({ testID: 'team-empty' })).toBeDefined();
      expect(capturedWorkspaceProps).toBeUndefined();

      // 0ms on Send tap: switch immediately from empty state to ChatWorkspace with pendingSend.
      const onDraftSendStart = capturedComposerProps!.onDraftSendStart as (sub: {
        requestId: string;
        input: string;
      }) => number;
      const onDraftSendEnd = capturedComposerProps!.onDraftSendEnd as (requestId: string) => void;
      const onSessionCreated = capturedComposerProps!.onSessionCreated as (
        session: { agentId: string; sessionId: string; canDelete: boolean },
        conversation: unknown,
        sendToken?: number,
      ) => boolean;

      let sendToken = 0;
      await act(async () => {
        sendToken = onDraftSendStart({ requestId: 'req-first', input: 'Hello team' });
      });

      expect(renderer!.root.findAllByProps({ testID: 'team-empty' })).toHaveLength(0);
      expect(capturedWorkspaceProps).toBeDefined();
      const draftDataKey = (capturedWorkspaceProps!.messageWindow as { dataKey: string }).dataKey;
      const initialPendingSend = capturedWorkspaceProps!.pendingSend as {
        isNewSession: boolean;
        messages: readonly [
          { id: string; role: string },
          { id: string; role: string; status: string },
        ];
      };
      expect(initialPendingSend.isNewSession).toBe(true);
      expect(initialPendingSend.messages[0].role).toBe('user');
      expect(initialPendingSend.messages[1]).toMatchObject({
        role: 'assistant',
        status: 'pending',
      });
      expect(capturedWorkspaceProps!.enteringUserMessageId).toBe(initialPendingSend.messages[0].id);

      // Hand off to created session before Expo Router commits the new sessionId param.
      let claimed = false;
      await act(async () => {
        claimed = onSessionCreated(
          { agentId: 'agent-1', sessionId: 's-1', canDelete: true },
          handedOffConversation,
          sendToken,
        );
        onDraftSendEnd('req-first');
      });
      expect(claimed).toBe(true);
      expect(mockOpenTeam).toHaveBeenCalledWith({
        bindingId: 'enterprise',
        sessionId: JSON.stringify(['agent-1', 's-1']),
      });
      expect((capturedWorkspaceProps!.messageWindow as { dataKey: string }).dataKey).toBe(
        draftDataKey,
      );
      expect(
        (capturedWorkspaceProps!.messageWindow as { isLoadingInitial: boolean }).isLoadingInitial,
      ).toBe(false);
      expect(capturedWorkspaceProps!.pendingSend).toBe(initialPendingSend);

      // Router commits sessionId: dataKey and pendingSend stay stable without loading cover.
      routeParams = {
        bindingId: 'enterprise',
        sessionId: JSON.stringify(['agent-1', 's-1']),
      };
      await act(async () => {
        renderer!.update(<TeamChatScreen />);
      });
      expect((capturedWorkspaceProps!.messageWindow as { dataKey: string }).dataKey).toBe(
        draftDataKey,
      );
      expect(capturedWorkspaceProps!.pendingSend).toBe(initialPendingSend);
      expect(handedOffConversation.dispose).not.toHaveBeenCalled();

      // Leaving the handed-off session (e.g. New Chat) disposes the handoff lease cleanly.
      routeParams = { bindingId: 'enterprise', agentId: 'agent-1' };
      await act(async () => {
        renderer!.update(<TeamChatScreen />);
      });
      expect(handedOffConversation.dispose).toHaveBeenCalledTimes(1);

      // Returning to the same agent draft after leaving invalidates an earlier sendToken so a
      // late first-message completion cannot hijack navigation.
      let staleToken = 0;
      await act(async () => {
        staleToken = (
          capturedComposerProps!.onDraftSendStart as (sub: {
            requestId: string;
            input: string;
          }) => number
        )({ requestId: 'req-stale', input: 'old draft' });
      });
      routeParams = { bindingId: 'enterprise', agentId: 'agent-2' };
      mockDirectoryState = {
        ...mockDirectoryState,
        agents: [
          ...mockDirectoryState.agents,
          { id: 'agent-2', name: 'Second Agent', status: 'ready', canCreateSession: true },
        ],
      };
      await act(async () => {
        renderer!.update(<TeamChatScreen />);
      });
      routeParams = { bindingId: 'enterprise', agentId: 'agent-1' };
      await act(async () => {
        renderer!.update(<TeamChatScreen />);
      });
      mockOpenTeam.mockClear();
      let staleClaimed = true;
      await act(async () => {
        staleClaimed = (
          capturedComposerProps!.onSessionCreated as (
            session: { agentId: string; sessionId: string; canDelete: boolean },
            conversation: unknown,
            token?: number,
          ) => boolean
        )(
          { agentId: 'agent-1', sessionId: 's-stale', canDelete: true },
          handedOffConversation,
          staleToken,
        );
      });
      expect(staleClaimed).toBe(false);
      expect(mockOpenTeam).not.toHaveBeenCalled();
    } finally {
      routerMock.useLocalSearchParams = originalParams;
    }
  });
});
