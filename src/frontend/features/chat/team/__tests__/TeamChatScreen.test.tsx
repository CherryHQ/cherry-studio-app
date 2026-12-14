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
  refresh: jest.fn(async () => {}),
} as unknown as TeamAgentModule;

let mockDirectoryState: TeamDirectoryState = {
  context: { bindingId: 'enterprise', key: 'ctx-1' },
  phase: 'ready',
  agents: [{ id: 'agent-1', name: 'Cloud Agent', status: 'ready', canCreateSession: true }],
};

let mockLiquidGlassAvailable: boolean;
jest.mock('@/frontend/utils/constants', () => ({
  get isLiquidGlassAvailable() {
    return mockLiquidGlassAvailable;
  },
}));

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

jest.mock('@/frontend/appShell/conversation/team', () => ({
  createTeamConversationProjector: () => () => ({
    title: '',
    freshness: { state: 'ready' },
    liveMessages: [],
    executions: [],
    interactions: [],
  }),
  TeamAgentDetailSheet: () => null,
  teamSessionId: jest.fn(),
  teamSessionRef: jest.fn(),
  useTeamAgentPortrait: () => undefined,
  useTeamAgentState: () => ({ module: mockTeamModule, state: mockDirectoryState }),
  useTeamConversation: () => ({
    conversation: undefined,
    state: { phase: 'idle', submitting: false },
  }),
  useTeamDirectorySync: jest.fn(),
}));

jest.mock('@/frontend/appShell/header', () => ({
  MainHeaderView: () => null,
  UnifiedAgentPicker: () => null,
}));

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  parseTeamChatRoute: (params: { bindingId?: string; agentId?: string; sessionId?: string }) =>
    params,
  useChatSource: () => ({ openTeam: jest.fn() }),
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

let capturedRenderUsage: ((message: unknown) => ReactNode) | undefined;
jest.mock('../../components/ChatWorkspace', () => ({
  ChatWorkspace: ({ renderUsage }: { renderUsage?: (message: unknown) => ReactNode }) => {
    capturedRenderUsage = renderUsage;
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

jest.mock('../TeamComposer', () => ({
  TeamComposer: () => null,
}));

describe('TeamChatScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedRenderUsage = undefined;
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

  it.each([
    [true, undefined],
    [false, 'bg-chat-background'],
  ] as const)(
    'sets the composer dock background after loading when Liquid Glass is %s',
    async (available, background) => {
      mockLiquidGlassAvailable = available;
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
        renderer!.root.findByType(ConversationInteractionHost).props.composerDockProps
          .backgroundClassName,
      ).toBe(background);
    },
  );

  it('passes a static renderUsage callback that reads modelName from the message item', async () => {
    mockLiquidGlassAvailable = false;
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
});
