import type { PropsWithChildren } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentListScreen } from '../index';

const mockNavigate = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSetParams = jest.fn();
const mockOpenRemote = jest.fn();
const mockOpenTeam = jest.fn();
const mockNavigateToDestination = jest.fn();

let mockChatSource: {
  source: 'local' | 'remote' | 'team';
  remoteTarget: { connectionId?: string };
  openRemote: jest.Mock;
  openTeam: jest.Mock;
};
let mockConnections: { id: string; name: string; status: string }[] = [];
let mockTeamAgents: { id: string; name: string; canCreateSession: boolean }[] = [];

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({
    navigate: mockNavigate,
    push: mockPush,
    replace: mockReplace,
    setParams: mockSetParams,
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/app-icons/icons/plus', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/spark-pen', () => () => null);
jest.mock('@cherrystudio/ui/layout', () => {
  const { createElement } = require('react');
  return {
    ContentStack: ({ children }: PropsWithChildren) =>
      createElement('ContentStack', null, children),
    PageContainer: ({ children }: PropsWithChildren) =>
      createElement('PageContainer', null, children),
    StateRegion: ({ children }: PropsWithChildren) => createElement('StateRegion', null, children),
  };
});
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = require('react');
  return {
    ContentState: {
      Empty: (props: Record<string, unknown>) => createElement('ContentEmpty', props),
      Error: (props: Record<string, unknown>) => createElement('ContentError', props),
      Loading: (props: Record<string, unknown>) => createElement('ContentLoading', props),
    },
    IdentityList: Object.assign(
      (props: Record<string, unknown>) => createElement('IdentityList', props),
      {
        Controls: ({ children }: PropsWithChildren) => createElement('Controls', null, children),
        Item: ({ children }: PropsWithChildren) => createElement('Item', null, children),
        Ordered: (props: Record<string, unknown>) => createElement('LocalAgentList', props),
        Row: (props: Record<string, unknown>) => createElement('Row', props),
        Slice: ({ children }: PropsWithChildren) => createElement('Slice', null, children),
      },
    ),
    Tabs: (props: Record<string, unknown>) => createElement('Tabs', props),
    useAlert: () => ({ alert: { confirm: jest.fn() } }),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = require('react');
  return {
    RouteHeader: (props: Record<string, unknown>) => createElement('RouteHeader', props),
  };
});
jest.mock('@/frontend/appShell/conversation/team', () => ({
  useTeamAgentState: () => ({
    module: { refresh: jest.fn() },
    state: {
      context: mockTeamAgents.length ? { bindingId: 'enterprise', key: 'ctx-1' } : undefined,
      phase: 'ready',
      agents: mockTeamAgents,
    },
  }),
  useTeamDirectorySync: () => undefined,
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  chatRouteParams: (target: unknown) => target,
  remoteChatHref: (target: unknown) => ({ pathname: '/remote', params: target }),
  teamChatHref: (target: unknown) => ({ pathname: '/team', params: target }),
  useChatSource: () => mockChatSource,
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellActions: () => ({
    navigateToDestination: mockNavigateToDestination,
  }),
}));
jest.mock('@/frontend/components/Avatar', () => ({ AgentAvatar: () => null }));
jest.mock('@/frontend/components/InlineSearch', () => {
  const { createElement } = require('react');
  return {
    InlineSearch: (props: Record<string, unknown>) => createElement('InlineSearch', props),
    useInlineSearch: ({ items }: { items: unknown[] }) => ({
      isFiltering: false,
      query: '',
      results: items,
      setQuery: jest.fn(),
    }),
  };
});
jest.mock('@/frontend/components/Policy', () => ({
  ManagedMark: () => null,
  useManagedLabel: (name: string) => name,
  withPolicy: (Component: unknown) => Component,
  withResourcePolicy: (Component: unknown) => Component,
}));
jest.mock('@/frontend/components/Selection', () => ({
  SelectionControls: () => null,
  SelectionProvider: ({ children }: PropsWithChildren) => children,
  useListBottomInset: () => 0,
  usePendingDeletionIds: () => new Set(),
  useRegisterSelectionSource: () => undefined,
  useSelectionActions: () => ({
    enterEditing: jest.fn(),
    exitEditing: jest.fn(),
    toggleId: jest.fn(),
  }),
  useSelectionState: () => ({
    isDeletionPending: false,
    isEditing: false,
    selectedIds: new Set(),
  }),
}));
jest.mock('@/frontend/data', () => ({ useReorder: () => ({ reorder: jest.fn() }) }));
const mockUseAgentsApi = jest.fn((_options?: { enabled?: boolean }) => ({
  agents: [],
  error: null,
  isLoading: false,
  refetch: jest.fn(),
}));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentMutations: () => ({ deleteAgents: jest.fn() }),
  useAgentsApi: (options?: { enabled?: boolean }) => mockUseAgentsApi(options),
  useHasReplyingAgentSessions: () => () => false,
}));
jest.mock('@/frontend/hooks/useDesktopConnections', () => ({
  useDesktopConnections: () => ({ connections: mockConnections }),
}));
jest.mock('../RemoteAgentListSection', () => {
  const { createElement } = require('react');
  return {
    RemoteAgentListSection: (props: Record<string, unknown>) =>
      createElement('RemoteAgentListSection', props),
  };
});
jest.mock('../TeamAgentListSection', () => {
  const { createElement } = require('react');
  return {
    TeamAgentListSection: (props: Record<string, unknown>) =>
      createElement('TeamAgentListSection', props),
  };
});

describe('AgentListScreen environment switching', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockConnections = [{ id: 'conn-mac', name: 'MacBook Pro', status: 'paired' }];
    mockTeamAgents = [{ id: 'team-1', name: 'Cloud Analyst', canCreateSession: true }];
    mockChatSource = {
      source: 'local',
      remoteTarget: {},
      openRemote: mockOpenRemote,
      openTeam: mockOpenTeam,
    };
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('shows desktop agents, device title, and opens remote chat when chatSource is remote', async () => {
    mockChatSource = {
      source: 'remote',
      remoteTarget: { connectionId: 'conn-mac' },
      openRemote: mockOpenRemote,
      openTeam: mockOpenTeam,
    };

    await act(async () => {
      renderer = create(<AgentListScreen />);
    });

    const header = renderer!.root.findByType('RouteHeader' as never);
    expect(header.props.title).toBe('MacBook Pro');
    expect(header.props.rightActions).toBeUndefined();
    expect(renderer!.root.findAllByType('Tabs' as never)).toHaveLength(0);
    expect(mockUseAgentsApi).toHaveBeenLastCalledWith({ enabled: false });

    const remoteSection = renderer!.root.findByType('RemoteAgentListSection' as never);
    expect(remoteSection.props.connectionId).toBe('conn-mac');

    remoteSection.props.onSelectAgent('desktop-agent-1');
    expect(mockNavigateToDestination).toHaveBeenCalledWith('chat');
    expect(mockOpenRemote).toHaveBeenCalledWith({
      connectionId: 'conn-mac',
      agentId: 'desktop-agent-1',
    });
  });

  it('defaults to TeamAgentListSection when chatSource is team and switches back to local on local source', async () => {
    mockChatSource = {
      source: 'team',
      remoteTarget: {},
      openRemote: mockOpenRemote,
      openTeam: mockOpenTeam,
    };

    await act(async () => {
      renderer = create(<AgentListScreen />);
    });

    expect(renderer!.root.findAllByType('TeamAgentListSection' as never)).toHaveLength(1);
    expect(renderer!.root.findByType('RouteHeader' as never).props.rightActions).toBeUndefined();
    expect(mockUseAgentsApi).toHaveBeenLastCalledWith({ enabled: false });

    mockChatSource = {
      source: 'local',
      remoteTarget: {},
      openRemote: mockOpenRemote,
      openTeam: mockOpenTeam,
    };

    await act(async () => {
      renderer!.update(<AgentListScreen />);
    });

    expect(renderer!.root.findAllByType('LocalAgentList' as never)).toHaveLength(1);
    expect(renderer!.root.findByType('RouteHeader' as never).props.rightActions).toHaveLength(1);
    expect(mockUseAgentsApi).toHaveBeenLastCalledWith({ enabled: true });
  });
});
