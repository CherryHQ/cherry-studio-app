import type { PropsWithChildren, ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AgentRef, AgentSummary, Availability } from '@/frontend/appShell/conversation';

import { RemoteAgentListSection } from '../RemoteAgentListSection';

const mockPush = jest.fn();
const mockReconnect = jest.fn();
const mockRefetch = jest.fn();
const mockFetchNextPage = jest.fn();
const mockCatalogSync = jest.fn();

let mockIsFocused = true;
let mockConnections: { id: string; name: string; status: string }[] = [];
let mockConnectionsLoading = false;
let mockAvailability: Availability = { state: 'enabled' };
let mockAgents: AgentSummary[] = [];
let mockIsLoading = false;
let mockIsPending = false;
let mockIsError = false;
let mockIsCachedCatalog = false;
let mockHasNextPage = false;

jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused,
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/app-icons/icons/info', () => () => null);
jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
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
    Button: ({ children, onPress }: PropsWithChildren<{ onPress?: () => void }>) =>
      createElement('Button', { onPress }, children),
    ContentState: {
      Loading: (props: Record<string, unknown>) => createElement('ContentLoading', props),
      Error: (props: Record<string, unknown>) => createElement('ContentError', props),
      Empty: (props: Record<string, unknown>) => createElement('ContentEmpty', props),
    },
    Typography: {
      Description: ({ children }: PropsWithChildren) =>
        createElement('Description', null, children),
    },
    IdentityList: Object.assign(
      ({
        data,
        extraData,
        ListEmptyComponent,
        ListHeaderComponent,
        ListFooterComponent,
        renderItem,
        testID,
      }: {
        data: readonly AgentSummary[];
        extraData?: unknown;
        ListEmptyComponent?: ReactElement;
        ListHeaderComponent?: ReactElement;
        ListFooterComponent?: ReactElement;
        renderItem: (info: {
          item: AgentSummary;
          index: number;
          extraData?: unknown;
        }) => ReactElement;
        testID?: string;
      }) =>
        createElement(
          'IdentityList',
          { testID },
          ListHeaderComponent,
          data.length
            ? data.map((item, index) =>
                createElement('ListItem', { key: item.id }, renderItem({ item, index, extraData })),
              )
            : ListEmptyComponent,
          ListFooterComponent,
        ),
      {
        Slice: ({ children }: PropsWithChildren) => createElement('Slice', null, children),
        Row: (props: Record<string, unknown>) => createElement('IdentityRow', props),
      },
    ),
  };
});
jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = require('react');
  return { AgentAvatar: (props: Record<string, unknown>) => createElement('AgentAvatar', props) };
});
jest.mock('@/frontend/components/ConversationStatus', () => {
  const { createElement } = require('react');
  return {
    ConversationStatus: (props: Record<string, unknown>) =>
      createElement('ConversationStatus', props),
  };
});
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ reconnect: mockReconnect }),
}));
jest.mock('@/frontend/data/hooks', () => ({
  useAutoLoadNextPage: () => undefined,
}));
jest.mock('@/frontend/hooks/useDesktopConnections', () => ({
  useDesktopConnections: () => ({
    connections: mockConnections,
    isLoading: mockConnectionsLoading,
  }),
}));
jest.mock('@/frontend/appShell/conversation', () => {
  const { createElement } = require('react');
  return {
    ConversationSourceBoundary: ({ children, source }: PropsWithChildren<{ source: unknown }>) =>
      createElement('ConversationSourceBoundary', { source }, children),
    useConversationAgents: () => ({
      data: mockIsError || (!mockAgents.length && mockIsPending) ? undefined : { pages: [] },
      fetchNextPage: mockFetchNextPage,
      hasNextPage: mockHasNextPage,
      isCachedCatalog: mockIsCachedCatalog,
      isError: mockIsError,
      isFetchingNextPage: false,
      isLoading: mockIsLoading,
      isPending: mockIsPending,
      items: mockAgents,
      refetch: mockRefetch,
    }),
    useConversationSource: () => ({ catalog: {} }),
    useConversationSourceState: () => ({ availability: mockAvailability }),
  };
});
jest.mock('@/frontend/appShell/conversation/remote', () => {
  const { createElement } = require('react');
  return {
    RemoteAgentDetailSheet: (props: Record<string, unknown>) =>
      createElement('RemoteAgentDetailSheet', props),
    useRemoteAgentAvatarUri: () => 'file:///cached-remote-avatar.png',
    useRemoteCatalogSync: (enabled: boolean, options?: { syncAttention?: boolean }) =>
      mockCatalogSync(enabled, options),
  };
});

describe('RemoteAgentListSection', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused = true;
    mockConnections = [{ id: 'conn-1', name: 'MacBook Pro', status: 'paired' }];
    mockConnectionsLoading = false;
    mockAvailability = { state: 'enabled' };
    mockIsLoading = false;
    mockIsPending = false;
    mockIsError = false;
    mockIsCachedCatalog = false;
    mockHasNextPage = false;
    mockAgents = [
      {
        id: 'agent-1',
        ref: 'agent-1' as AgentRef,
        name: 'Claude Code',
        configuration: 'available',
        modelDefaultKind: 'native-default',
      },
      {
        id: 'agent-2',
        ref: 'agent-2' as AgentRef,
        name: 'Codex Helper',
        configuration: 'available',
        modelName: 'GPT-5.4',
      },
    ];
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('shows scan guidance when no paired desktop connection exists', async () => {
    mockConnections = [];
    await act(async () => {
      renderer = create(
        <RemoteAgentListSection
          bottomInset={0}
          isFiltering={false}
          onSelectAgent={jest.fn()}
          query=""
        />,
      );
    });

    const empty = renderer!.root.findByType('ContentEmpty' as never);
    expect(empty.props.title).toBe('settings.deviceConnections.empty');
    empty.props.primaryAction.onPress();
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/settings/device-connections/scan',
      params: {},
    });
  });

  it('renders desktop agents, filters by query, opens chat on tap, and opens RemoteAgentDetailSheet on detail action', async () => {
    const onSelectAgent = jest.fn();
    await act(async () => {
      renderer = create(
        <RemoteAgentListSection
          bottomInset={0}
          connectionId="conn-1"
          isFiltering={false}
          onSelectAgent={onSelectAgent}
          query=""
        />,
      );
    });

    expect(mockCatalogSync).toHaveBeenCalledWith(true, { syncAttention: false });
    const boundary = renderer!.root.findByType('ConversationSourceBoundary' as never);
    expect(boundary.props.source).toEqual({ kind: 'desktop', connectionId: 'conn-1' });

    const rows = renderer!.root.findAllByType('IdentityRow' as never);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.props.title).toBe('Claude Code');
    expect(rows[0]!.props.description).toBe('remoteAgent.detail.cliDefaultModel');
    expect(rows[1]!.props.description).toBe('GPT-5.4');

    // Tapping row opens remote agent chat
    rows[0]!.props.onPress();
    expect(onSelectAgent).toHaveBeenCalledWith('agent-1');

    // Tapping detail action opens RemoteAgentDetailSheet with resolved remote avatar URI
    await act(async () => {
      rows[0]!.props.action.onPress();
    });
    const detailSheet = renderer!.root.findByType('RemoteAgentDetailSheet' as never);
    expect(detailSheet.props.open).toBe(true);
    expect(detailSheet.props.agent.id).toBe('agent-1');
    expect(detailSheet.props.agentAvatarUri).toBe('file:///cached-remote-avatar.png');

    // Filtering supports multi-keyword matching across name and model fields
    await act(async () => {
      renderer!.update(
        <RemoteAgentListSection
          bottomInset={0}
          connectionId="conn-1"
          isFiltering
          onSelectAgent={onSelectAgent}
          query="codex gpt"
        />,
      );
    });
    const filteredRows = renderer!.root.findAllByType('IdentityRow' as never);
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0]!.props.title).toBe('Codex Helper');
  });

  it('shows page-level ConversationStatus when the paired desktop is offline', async () => {
    mockAvailability = { state: 'disabled', reason: 'disconnected' };
    mockIsCachedCatalog = true;

    await act(async () => {
      renderer = create(
        <RemoteAgentListSection
          bottomInset={0}
          connectionId="conn-1"
          isFiltering={false}
          onSelectAgent={jest.fn()}
          query=""
        />,
      );
    });

    const status = renderer!.root.findByType('ConversationStatus' as never);
    expect(status.props.placement).toBe('page');
    status.props.onReconnect();
    expect(mockReconnect).toHaveBeenCalledWith('conn-1');
    expect(mockCatalogSync).toHaveBeenCalledWith(false, { syncAttention: false });
  });

  it('pauses catalog sync when unfocused and avoids infinite loading or empty flash when offline without cached data', async () => {
    mockIsFocused = false;
    mockAvailability = { state: 'enabled' };
    await act(async () => {
      renderer = create(
        <RemoteAgentListSection
          bottomInset={0}
          connectionId="conn-1"
          isFiltering={false}
          onSelectAgent={jest.fn()}
          query=""
        />,
      );
    });
    expect(mockCatalogSync).toHaveBeenLastCalledWith(false, { syncAttention: false });

    mockIsFocused = true;
    mockAvailability = { state: 'disabled', reason: 'disconnected' };
    mockAgents = [];
    mockIsPending = true;
    mockIsLoading = false;
    await act(async () => {
      renderer!.update(
        <RemoteAgentListSection
          bottomInset={0}
          connectionId="conn-1"
          isFiltering
          onSelectAgent={jest.fn()}
          query="claude"
        />,
      );
    });
    expect(renderer!.root.findAllByType('ConversationStatus' as never)).toHaveLength(1);
    expect(renderer!.root.findAllByType('ContentLoading' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('ContentEmpty' as never)).toHaveLength(0);
  });
});
