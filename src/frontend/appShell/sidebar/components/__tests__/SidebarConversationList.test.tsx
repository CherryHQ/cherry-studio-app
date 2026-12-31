import type { RenderDrawerViewport } from '@cherrystudio/ui/components';
import { Fragment, type ReactNode, useLayoutEffect, useSyncExternalStore } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  AgentSummary,
  ConversationSource,
  ConversationSummary,
  OperationOutcome,
} from '@/frontend/appShell/conversation';
import type { ContextMenuLinkItem } from '@/frontend/appShell/navigation';
import { appSidebar } from '@/frontend/utils/constants';

import type {
  useSidebarSelection,
  useSidebarSelectionSnapshot,
} from '../../SidebarSelectionProvider';
import { ConversationDestinationList, SidebarConversationList } from '../SidebarConversationList';

const mockAgent: AgentSummary = {
  id: 'agent-1',
  ref: 'agent-ref' as AgentSummary['ref'],
  name: 'Programming',
  configuration: 'available',
};
const mockSession: ConversationSummary = {
  ref: { source: { kind: 'local' }, sessionId: 'session-1' },
  agentId: 'agent-1',
  title: 'Existing discussion',
};
const mockSessions = jest.fn();
const mockChildren = jest.fn();
const mockPath = jest.fn();
const mockConfirm = jest.fn();
const mockToast = jest.fn();
const mockStartNewConversation = jest.fn();
const mockProgress = { set: jest.fn() };
let mockSelectedSessionId: string | undefined;
let mockSidebarPresence: 'open' | 'closed' = 'open';
let mockIsSessionTreeEnabled = true;
let mockSource: ConversationSource | undefined;
let mockUseSelectionProvider = false;
let mockRetainDisclosureContent = false;
let mockSelectionStore: ReturnType<typeof useSidebarSelection> | undefined;
const mockPreview = jest.fn((_ref: ConversationSummary['ref']) => ({}));
const mockDrawerSelection = jest.fn((): { registerList: (...args: unknown[]) => () => void } => {
  throw new Error('The destination list must not require drawer selection');
});

// Memoized lists subscribe to the same changing inputs as the real hooks.
const mockSidebarListeners = new Set<() => void>();
function mockSubscribeSidebar(listener: () => void) {
  mockSidebarListeners.add(listener);
  return () => mockSidebarListeners.delete(listener);
}

const mockUseSidebarValue = function useSidebarValue<T>(read: () => T) {
  return useSyncExternalStore(mockSubscribeSidebar, read);
};

function notifySidebar() {
  act(() => {
    for (const listener of mockSidebarListeners) listener();
  });
}

const mockCloseDrawer = jest.fn();
const mockOpenLocal = jest.fn();
const mockOpenTeam = jest.fn();
let mockTeamOverlay: {
  source: ConversationSource;
  agents: readonly AgentSummary[];
  sessions: readonly ConversationSummary[];
  selectedSessionId?: string;
  isAgentsError?: boolean;
  refetchAgents?: () => void;
} | null = null;
let mockChatSource: {
  source: 'local' | 'remote' | 'team';
  openLocal: jest.Mock;
  openTeam: jest.Mock;
} = {
  source: 'local',
  openLocal: mockOpenLocal,
  openTeam: mockOpenTeam,
};

jest.mock('@/frontend/appShell/conversation', () => {
  const {
    createContext,
    createElement: h,
    useContext,
  } = jest.requireActual<typeof import('react')>('react');
  const ScopeContext = createContext<ConversationSource | null>(null);
  return {
    isReplyingListStatus: jest.requireActual('@/frontend/appShell/conversation/contracts')
      .isReplyingListStatus,
    ConversationSourceScope: ({
      value,
      children,
    }: {
      value: ConversationSource;
      children: ReactNode;
    }) => h(ScopeContext.Provider, { value }, children),
    useConversationAgents: () => ({
      data: {},
      items: [mockAgent],
      isPending: false,
      isSuccess: true,
    }),
    useConversationSessions: (...args: unknown[]) => mockSessions(...args),
    useConversationSessionChildren: (...args: unknown[]) => mockChildren(...args),
    useConversationSessionPath: (...args: unknown[]) => mockPath(...args),
    useConversationSource: () => {
      const source = mockUseSidebarValue(() => mockSource);
      return (
        useContext(ScopeContext) ??
        source ?? {
          scope: 'local-scope',
          ref: { kind: 'local' },
          state: {
            getSnapshot: () => ({ availability: { state: 'enabled' } }),
            subscribe: () => () => {},
          },
          catalog: {
            listSessionChildren: jest.fn(),
            previewSession: () => ({
              remove: { availability: { state: 'enabled' }, execute: jest.fn() },
            }),
          },
        }
      );
    },
    useConversationPreview: (ref: ConversationSummary['ref']) => mockPreview(ref),
    useConversationAgentStatus: () => undefined,
    useConversationSourceState: () => ({ availability: { state: 'enabled' } }),
  };
});
jest.mock('@/frontend/appShell/conversation/team', () => {
  const { createElement: h } = jest.requireActual<typeof import('react')>('react');
  return {
    TeamCatalogErrorNotice: ({ onRetry }: { onRetry: () => void }) =>
      h(jest.requireActual('react-native').Pressable, {
        onPress: onRetry,
        testID: 'team-catalog-retry',
      }),
    useOptionalTeamCatalogOverlay: () => mockTeamOverlay,
  };
});
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useConversationTarget: () => ({ sessionId: mockUseSidebarValue(() => mockSelectedSessionId) }),
  useOptionalChatSource: () => mockChatSource,
  conversationHref: (ref: ConversationSummary['ref']) => ({
    pathname: ref.source.kind === 'team' ? '/team' : '/',
    params:
      ref.source.kind === 'team'
        ? { bindingId: ref.source.bindingId, sessionId: ref.sessionId }
        : { sessionId: ref.sessionId },
  }),
}));
jest.mock('@/frontend/appShell/navigation', () => {
  const { createElement: h } = jest.requireActual<typeof import('react')>('react');
  return {
    ContextMenuLink: ({
      children,
      href,
      items,
      onPress,
      replace,
    }: {
      children: ReactNode;
      href?: unknown;
      items?: readonly ContextMenuLinkItem[];
      onPress?: unknown;
      replace?: boolean;
    }) => h('ContextMenuLink', { href, items, onPress, replace }, children),
    useFocusedBackPress: jest.fn(),
  };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ reconnect: jest.fn() }),
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockUseSidebarValue(() => mockIsSessionTreeEnabled), jest.fn()],
}));
jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({}),
  useUniwind: () => ({ theme: 'light' }),
  useCSSVariable: (tokens: string[]) => tokens.map(() => 'currentColor'),
}));
jest.mock('../../hooks/useSidebarPresence', () => ({
  useSidebarPresence: () => mockUseSidebarValue(() => mockSidebarPresence),
}));
jest.mock('../../context', () => ({
  useSidebarActions: () => ({
    closeDrawer: mockCloseDrawer,
    navigateToSession: jest.fn(),
    startNewConversation: mockStartNewConversation,
  }),
}));
const mockAgentAvatarRender = jest.fn();
jest.mock('@/frontend/components/Avatar', () => ({
  AgentAvatar: (props: Record<string, unknown>) => {
    mockAgentAvatarRender(props);
    return null;
  },
}));
jest.mock('@/frontend/components/ConversationStatus', () => ({ ConversationStatus: () => null }));
jest.mock('@/frontend/components/Selection', () =>
  jest.requireActual('@/frontend/components/Selection/selection'),
);
jest.mock('../../SidebarSelectionProvider', () => ({
  useSidebarSelection: () =>
    mockUseSelectionProvider ? mockSelectionModule.useSidebarSelection() : mockDrawerSelection(),
  useSidebarSelectionSnapshot: (select: Parameters<typeof useSidebarSelectionSnapshot>[0]) =>
    mockUseSelectionProvider ? mockSelectionModule.useSidebarSelectionSnapshot(select) : false,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  AttachmentTray: jest.requireActual('@cherrystudio/ui/components').AttachmentTray,

  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  getComposerExtraBottomOffset: jest.requireActual('@cherrystudio/ui/components')
    .getComposerExtraBottomOffset,

  Drawer: jest.requireActual('@cherrystudio/ui/components').Drawer,
  useDrawerBranchLayoutRefresh: jest.requireActual('@cherrystudio/ui/components')
    .useDrawerBranchLayoutRefresh,
  useDrawerBranchTransition: jest.requireActual('@cherrystudio/ui/components')
    .useDrawerBranchTransition,

  AttachmentImage: () => null,
  FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  DisclosureContent: ({ children }: { children?: ReactNode }) => {
    const { useState } = jest.requireActual('react') as typeof import('react');
    const [retained, setRetained] = useState(children);
    if (mockRetainDisclosureContent && children && children !== retained) setRetained(children);
    return children ?? (mockRetainDisclosureContent ? retained : null) ?? null;
  },
  DisclosureChevron: () => null,
  ContentState: {
    Loading: () => null,
    Empty: ({ description }: { description?: string }) =>
      (jest.requireActual('react') as typeof import('react')).createElement('ContentStateEmpty', {
        testID: 'content-state-empty',
        description,
      }),
    Error: () => null,
  },
  ContextMenu: { Trigger: jest.requireActual('react-native').Pressable },
  SelectionIndicator: () => null,
  useAlert: () => ({ alert: { confirm: mockConfirm } }),
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('@cherrystudio/ui/shell', () => ({
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('@cherrystudio/ui/motion', () => ({
  useSelectionProgress: jest.requireActual('@cherrystudio/ui/motion').useSelectionProgress,
  fadeFastEnter: {},
  fadeExit: {},
  rowLayoutTransition: {},
  duration: { base: 1, fast: 1 },
  easing: { settle: undefined },
}));
jest.mock('@test/cherry-ui/motion-tokens', () => ({
  duration: { base: 1, fast: 1 },
  easing: { settle: undefined },
}));
jest.mock('@test/cherry-ui/motion-presets', () => ({
  fadeFastEnter: {},
  fadeExit: {},
  rowLayoutTransition: {},
}));
jest.mock('@cherrystudio/ui/utils', () => ({
  useLoadingFeedback: jest.requireActual('@cherrystudio/ui/utils').useLoadingFeedback,
  useProductColorScheme: jest.requireActual('@cherrystudio/ui/utils').useProductColorScheme,

  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-worklets', () => ({
  ...jest.requireActual('react-native-worklets'),
  scheduleOnRN: (callback: () => void) => callback(),
}));
jest.mock('@legendapp/list/reanimated', () => ({ AnimatedLegendList: () => null }));
jest.mock('react-native-reanimated', () => {
  return {
    ...jest.requireActual('react-native-reanimated/mock'),
    __esModule: true,
    default: {
      ...jest.requireActual('react-native-reanimated/mock').default,
      View: jest.requireActual('react-native').View,
    },
    ReduceMotion: { System: 'system' },
    cancelAnimation: jest.fn(),
    useSharedValue: () => mockProgress,
    useAnimatedStyle: () => ({}),
    withTiming: (value: number) => value,
  };
});

const mockSelectionModule = jest.requireActual<typeof import('../../SidebarSelectionProvider')>(
  '../../SidebarSelectionProvider',
);
function SelectionProbe() {
  const current = mockSelectionModule.useSidebarSelection();
  useLayoutEffect(() => {
    mockSelectionStore = current;
  });
  return null;
}

function SelectableSidebar() {
  return (
    <mockSelectionModule.SidebarSelectionProvider scope="local-scope">
      <SelectionProbe />
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />
    </mockSelectionModule.SidebarSelectionProvider>
  );
}

let renderer: ReactTestRenderer;
const onSelect = jest.fn();

function renderSessionList(renderViewport: RenderDrawerViewport) {
  act(() => {
    renderer.update(
      <SidebarConversationList
        mode="sessions"
        showLoading
        registerEndReachedHandler={jest.fn()}
        renderViewport={renderViewport}
      />,
    );
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPreview.mockReset().mockReturnValue({});
  mockSelectedSessionId = undefined;
  mockSidebarPresence = 'open';
  mockIsSessionTreeEnabled = true;
  mockSource = undefined;
  mockTeamOverlay = null;
  mockChatSource = { source: 'local', openLocal: mockOpenLocal, openTeam: mockOpenTeam };
  mockUseSelectionProvider = false;
  mockRetainDisclosureContent = false;
  mockSelectionStore = undefined;
  mockPath.mockReturnValue({ items: [] });
  mockChildren.mockReturnValue({ items: [], hasNextPage: false, isLoading: false, isError: false });
  mockSessions.mockReturnValue({
    data: {},
    items: [mockSession],
    isPending: false,
    isSuccess: true,
    isError: false,
    hasNextPage: false,
  });
  act(() => {
    renderer = create(<ConversationDestinationList onSelect={onSelect} />);
  });
});

afterEach(() => act(() => renderer.unmount()));

it('keeps root navigation separate from lazy child expansion', () => {
  // The destination picker retains its tree independently of the sidebar preference.
  mockIsSessionTreeEnabled = false;
  const branch = {
    ...mockSession,
    ref: { source: { kind: 'local' } as const, sessionId: 'fork-1' },
    title: 'A different discussion',
  };
  mockSessions.mockReturnValue({
    data: {},
    items: [{ ...mockSession, hasChildren: true }],
    isSuccess: true,
  });
  mockChildren.mockReturnValue({
    items: [branch],
    isLoading: false,
    isError: false,
    hasNextPage: false,
  });
  press('share-agent-expand-agent-1');
  expect(mockChildren).not.toHaveBeenCalled();
  press('share-session-session-1');
  expect(onSelect).toHaveBeenCalledWith({
    kind: 'session',
    session: expect.objectContaining({ ref: mockSession.ref }),
  });
  expect(mockChildren).not.toHaveBeenCalled();
  onSelect.mockClear();
  press('sidebar-session-expand-session-1');
  expect(mockChildren).toHaveBeenCalledWith(mockSession.ref, true);
  expect(renderer.root.findAllByProps({ testID: 'share-session-session-1' })).not.toHaveLength(0);
  press('share-session-fork-1');
  expect(onSelect).toHaveBeenCalledWith({ kind: 'session', session: branch });
  press('sidebar-session-expand-session-1');
  expect(renderer.root.findAllByProps({ testID: 'share-session-fork-1' })).toHaveLength(0);
});

it('loads each nested sibling list only after its own disclosure is expanded', () => {
  const root = { ...mockSession, hasChildren: true };
  const branch = {
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: 'child' },
    hasChildren: true,
    forkedFromSessionId: root.ref.sessionId,
  };
  const leaf = {
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: 'grandchild' },
    hasChildren: false,
    forkedFromSessionId: 'child',
  };
  mockSessions.mockReturnValue({ data: {}, items: [root], isSuccess: true });
  mockChildren.mockImplementation((parent: ConversationSummary['ref']) => ({
    items: parent.sessionId === root.ref.sessionId ? [branch] : [leaf],
    hasNextPage: false,
    isLoading: false,
    isError: false,
  }));
  press('share-agent-expand-agent-1');
  expect(mockChildren).not.toHaveBeenCalled();
  press('sidebar-session-expand-session-1');
  expect(mockChildren).toHaveBeenCalledWith(root.ref, true);
  expect(renderer.root.findAllByProps({ testID: 'share-session-grandchild' })).toHaveLength(0);
  press('sidebar-session-expand-child');
  expect(mockChildren).toHaveBeenCalledWith(branch.ref, true);
  press('share-session-grandchild');
  expect(onSelect).toHaveBeenCalledWith({ kind: 'session', session: leaf });
  press('sidebar-session-expand-child');
  expect(renderer.root.findAllByProps({ testID: 'share-session-grandchild' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'share-session-child' })).not.toHaveLength(0);
});

it('removes collapsing branches from bulk selection while their rows finish exiting', () => {
  const root = { ...mockSession, hasChildren: true };
  const child = { ...mockSession, ref: { ...mockSession.ref, sessionId: 'child' } };
  mockSessions.mockReturnValue({ data: {}, items: [root], isSuccess: true });
  mockChildren.mockReturnValue({ items: [child] });
  const unregisterChildList = jest.fn();
  const registerList = jest.fn((key: unknown) =>
    key === 'local-scope:children:session-1' ? unregisterChildList : () => {},
  );
  mockDrawerSelection.mockReturnValue({ registerList });
  mockRetainDisclosureContent = true;
  act(() =>
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );

  press('sidebar-session-expand-session-1');
  expect(registerList).toHaveBeenCalledWith('local-scope:children:session-1', expect.anything(), [
    child,
  ]);
  expect(unregisterChildList).not.toHaveBeenCalled();

  press('sidebar-session-expand-session-1');
  expect(renderer.root.findByProps({ testID: 'sidebar-session-child' })).toBeDefined();
  expect(mockChildren).toHaveBeenLastCalledWith(root.ref, false);
  expect(unregisterChildList).toHaveBeenCalledTimes(1);
});

it.each(['sessions', 'agents'] as const)(
  'lists branches independently in the flat %s view and restores the selected tree path',
  (mode) => {
    mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
    mockIsSessionTreeEnabled = false;
    const root = { ...mockSession, hasChildren: true };
    const branch = {
      ...mockSession,
      ref: { ...mockSession.ref, sessionId: 'branch' },
      forkedFromSessionId: root.ref.sessionId,
    };
    mockSelectedSessionId = branch.ref.sessionId;
    mockPath.mockImplementation((sessionId?: string) => ({
      items: sessionId ? [root, branch] : [],
    }));
    mockSessions.mockReturnValue({ data: {}, items: [branch, root], isSuccess: true });
    mockChildren.mockReturnValue({ items: [branch] });
    const sidebar = () => (
      <SidebarConversationList mode={mode} showLoading registerEndReachedHandler={jest.fn()} />
    );
    act(() => renderer.update(sidebar()));
    if (mode === 'agents') press('sidebar-agent-agent-1');

    expect(mockSessions).toHaveBeenLastCalledWith(
      mode === 'agents' ? mockAgent.ref : undefined,
      true,
      { includeBranches: true },
    );
    const rows = renderer.root.findAllByProps({ accessibilityRole: 'link' }, { deep: false });
    expect(rows.map((row) => row.props.testID)).toEqual([
      'sidebar-session-branch',
      'sidebar-session-session-1',
    ]);
    expect(rows[0].props.accessibilityState.selected).toBe(true);
    expect(
      renderer.root.findAllByProps({ testID: 'sidebar-session-expand-session-1' }),
    ).toHaveLength(0);
    expect(mockPath).toHaveBeenLastCalledWith(undefined, true);
    expect(mockChildren).not.toHaveBeenCalled();

    mockIsSessionTreeEnabled = true;
    mockSessions.mockReturnValue({ data: {}, items: [root], isSuccess: true });
    notifySidebar();
    expect(mockPath).toHaveBeenLastCalledWith('branch', true);
    expect(mockChildren).toHaveBeenCalledWith(root.ref, true);
    expect(
      renderer.root.findByProps({ testID: 'sidebar-session-branch' }).props.accessibilityState
        .selected,
    ).toBe(true);
  },
);

it('keeps flat viewport references stable while drawer visibility gates desktop queries', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockIsSessionTreeEnabled = false;
  mockSidebarPresence = 'closed';
  mockPath.mockImplementation(() => ({ items: [] }));
  mockSource = {
    ref: { kind: 'desktop', connectionId: 'pc-1' },
    scope: 'desktop-scope' as ConversationSource['scope'],
    state: {
      getSnapshot: () => ({ availability: { state: 'enabled' } }),
      subscribe: () => () => {},
    },
    catalog: {
      listAgents: async () => ({ items: [] }),
      listSessions: async () => ({ items: [] }),
      listSessionChildren: async () => ({ items: [] }),
    },
    dispose: () => {},
  };

  let viewport: { renderItem?: unknown; extraData?: unknown } = {};
  const renderViewport: RenderDrawerViewport = (header, list) => {
    viewport = { renderItem: list?.renderItem, extraData: list?.extraData };
    return header;
  };
  renderSessionList(renderViewport);
  expect(mockSessions).toHaveBeenLastCalledWith(undefined, false, { includeBranches: true });
  const closedList = viewport;
  expect(closedList.renderItem).toEqual(expect.any(Function));
  expect(closedList.extraData).toBeDefined();

  mockSidebarPresence = 'open';
  notifySidebar();
  expect(mockSessions).toHaveBeenLastCalledWith(undefined, true, { includeBranches: true });
  expect(viewport.renderItem).toBe(closedList.renderItem);
  expect(viewport.extraData).toBe(closedList.extraData);
});

it('keeps the selected lineage visible when its root and ancestors are outside loaded pages', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const root = { ...mockSession, hasChildren: true };
  const branch = {
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: 'child' },
    hasChildren: true,
    forkedFromSessionId: root.ref.sessionId,
  };
  const leaf = {
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: 'grandchild' },
    hasChildren: false,
    forkedFromSessionId: 'child',
  };
  mockSelectedSessionId = 'grandchild';
  mockPath.mockImplementation((sessionId?: string) => ({
    items: sessionId ? [root, branch, leaf] : [],
  }));
  mockSessions.mockReturnValue({
    data: {},
    items: [{ ...mockSession, ref: { ...mockSession.ref, sessionId: 'other' } }],
    isSuccess: true,
  });
  act(() =>
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );
  expect(mockPath).toHaveBeenCalledWith('grandchild', true);
  expect(mockChildren).toHaveBeenCalledWith(root.ref, true);
  expect(mockChildren).toHaveBeenCalledWith(branch.ref, true);
  expect(
    renderer.root.findByProps({ testID: 'sidebar-session-grandchild' }).props.accessibilityState
      .selected,
  ).toBe(true);
  expect(renderer.root.findAllByProps({ testID: 'sidebar-session-session-1' })).not.toHaveLength(0);

  const rootRow = renderer.root.findByProps({ testID: 'sidebar-session-session-1' });
  press('sidebar-session-expand-child');
  expect(renderer.root.findAllByProps({ testID: 'sidebar-session-grandchild' })).toHaveLength(0);
  mockChildren.mockClear();
  mockSidebarPresence = 'closed';
  act(() =>
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );
  expect(mockPath).toHaveBeenLastCalledWith('grandchild', false);
  expect(mockChildren).toHaveBeenCalledWith(root.ref, false);
  expect(renderer.root.findByProps({ testID: 'sidebar-session-session-1' })).toBe(rootRow);

  mockSidebarPresence = 'open';
  act(() =>
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );
  expect(mockChildren).toHaveBeenCalledWith(root.ref, true);
  expect(mockChildren).toHaveBeenCalledWith(branch.ref, true);
  expect(renderer.root.findByProps({ testID: 'sidebar-session-session-1' })).toBe(rootRow);
  expect(
    renderer.root.findByProps({ testID: 'sidebar-session-grandchild' }).props.accessibilityState
      .selected,
  ).toBe(true);
});

it('releases auto-expanded roots on family changes and retains manually expanded roots', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const family = (rootId: string, forkId: string) => {
    const root = {
      ...mockSession,
      ref: { ...mockSession.ref, sessionId: rootId },
      hasChildren: true,
    };
    const fork = {
      ...mockSession,
      ref: { ...mockSession.ref, sessionId: forkId },
      forkedFromSessionId: rootId,
    };
    return { root, fork };
  };
  const a = family('root-a', 'fork-a');
  const b = family('root-b', 'fork-b');
  mockSessions.mockReturnValue({ data: {}, items: [a.root, b.root], isSuccess: true });
  mockPath.mockImplementation((sessionId?: string) => ({
    items:
      sessionId === 'fork-a' ? [a.root, a.fork] : sessionId === 'fork-b' ? [b.root, b.fork] : [],
  }));
  mockChildren.mockImplementation((parent: ConversationSummary['ref']) => ({
    items: [parent.sessionId === 'root-a' ? a.fork : b.fork],
  }));

  let alwaysRenderKeys: string[] | undefined;
  const renderViewport: RenderDrawerViewport = (header, list) => {
    alwaysRenderKeys = list?.alwaysRender?.keys;
    return (
      <>
        {header}
        {list?.data?.map((item, index, data) => (
          <Fragment key={list.keyExtractor?.(item, index)}>
            {list.renderItem?.({ item, index, data, extraData: list.extraData, type: undefined })}
          </Fragment>
        ))}
      </>
    );
  };
  function selectFork(sessionId: string) {
    mockSelectedSessionId = sessionId;
    act(() =>
      renderer.update(
        <SidebarConversationList
          mode="sessions"
          showLoading
          registerEndReachedHandler={jest.fn()}
          renderViewport={renderViewport}
        />,
      ),
    );
  }
  const forkRows = (id: string) =>
    renderer.root.findAllByProps({ testID: `sidebar-session-${id}` });

  selectFork('fork-a');
  expect(alwaysRenderKeys).toEqual(['local:root-a']);
  expect(forkRows('fork-a')).not.toHaveLength(0);

  selectFork('fork-b');
  expect(alwaysRenderKeys).toEqual(['local:root-b']);
  expect(forkRows('fork-a')).toHaveLength(0);
  expect(forkRows('fork-b')).not.toHaveLength(0);

  press('sidebar-session-expand-root-a');
  selectFork('fork-a');
  selectFork('fork-b');
  expect(alwaysRenderKeys).toEqual(['local:root-a', 'local:root-b']);
  expect(forkRows('fork-a')).not.toHaveLength(0);

  press('sidebar-session-expand-root-a');
  expect(alwaysRenderKeys).toEqual(['local:root-b']);
  expect(forkRows('fork-a')).toHaveLength(0);
});

function press(testID: string) {
  const target = renderer.root.find(
    (node) => node.props.testID === testID && typeof node.props.onPress === 'function',
  );
  act(() => target.props.onPress());
}

it('chooses a new conversation from the Agent row without expanding or querying sessions', () => {
  press('share-agent-agent-1');
  expect(onSelect.mock.calls).toEqual([[{ kind: 'agent', agent: mockAgent }]]);
  expect(mockSessions).not.toHaveBeenCalled();
  expect(mockDrawerSelection).not.toHaveBeenCalled();
});

it('expands independently and chooses only the pressed existing conversation', () => {
  press('share-agent-expand-agent-1');
  expect(onSelect).not.toHaveBeenCalled();
  expect(mockDrawerSelection).not.toHaveBeenCalled();

  press('share-session-session-1');
  expect(onSelect.mock.calls).toEqual([[{ kind: 'session', session: mockSession }]]);

  press('share-agent-expand-agent-1');
  expect(renderer.root.findAllByProps({ testID: 'share-session-session-1' })).toHaveLength(0);
});

it('retains the existing per-Agent pagination in the destination list', () => {
  const sessions = Array.from({ length: 12 }, (_, index) => ({
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: `paged-${index}` },
  }));
  mockSessions.mockReturnValue({
    data: {},
    items: sessions,
    isPending: false,
    isSuccess: true,
    isError: false,
    hasNextPage: false,
  });
  press('share-agent-expand-agent-1');
  expect(renderer.root.findByProps({ testID: 'share-session-paged-4' })).toBeDefined();
  expect(renderer.root.findAllByProps({ testID: 'share-session-paged-5' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'share-session-paged-11' })).toHaveLength(0);
  press('sidebar-sessions-view-all');
  expect(renderer.root.findByProps({ testID: 'share-session-paged-5' })).toBeDefined();
  expect(renderer.root.findByProps({ testID: 'share-session-paged-11' })).toBeDefined();
  expect(onSelect).not.toHaveBeenCalled();
});

it('keeps full-row expansion for local phone and desktop agents', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-expand-agent-1' })).toHaveLength(0);
  press('sidebar-agent-agent-1');
  expect(mockCloseDrawer).not.toHaveBeenCalled();
  expect(mockOpenLocal).not.toHaveBeenCalled();
  expect(renderer.root.findByProps({ testID: 'sidebar-session-session-1' })).toBeDefined();
  expect(onSelect).not.toHaveBeenCalled();

  mockSource = {
    scope: 'desktop-scope' as ConversationSource['scope'],
    ref: { kind: 'desktop', connectionId: 'pc-1' },
    catalog: {
      listAgents: jest.fn(),
      listSessions: jest.fn(),
    },
    state: {
      getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
      subscribe: () => () => {},
    },
    dispose() {},
  };
  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-expand-agent-1' })).toHaveLength(0);
  press('sidebar-agent-agent-1');
  expect(renderer.root.findByProps({ testID: 'sidebar-session-session-1' })).toBeDefined();
});

it('merges overlaid team agents and sessions with CloudMark, local-only selection, and cross-route replace', () => {
  const registerList = jest.fn(() => () => {});
  mockDrawerSelection.mockReturnValue({ registerList });
  const teamSource = {
    scope: 'team-scope' as ConversationSource['scope'],
    ref: { kind: 'team', bindingId: 'binding-1' } as const,
    catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
    state: {
      getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
      subscribe: () => () => {},
    },
    dispose() {},
  };
  const teamAgent: AgentSummary = {
    id: 'team-agent-1',
    ref: 'team:team-agent-1' as AgentSummary['ref'],
    source: { kind: 'team', bindingId: 'binding-1' },
    name: 'Cloud Researcher',
    configuration: 'unknown',
  };
  const teamSession: ConversationSummary = {
    ref: { source: { kind: 'team', bindingId: 'binding-1' }, sessionId: 'team-session-1' },
    agentId: 'team-agent-1',
    title: 'Quarterly research',
    updatedAt: '2026-11-27T12:00:00Z',
  };
  mockTeamOverlay = {
    source: teamSource,
    agents: [teamAgent],
    sessions: [teamSession],
  };

  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(
    renderer.root.findAllByProps({ testID: 'cloud-execution-mark' }, { deep: false }),
  ).toHaveLength(1);
  expect(
    renderer.root.findAllByProps({ testID: 'sidebar-agent-expand-team-agent-1' }),
  ).toHaveLength(0);
  press('sidebar-agent-team-agent-1');
  expect(mockCloseDrawer).not.toHaveBeenCalled();
  expect(mockOpenTeam).not.toHaveBeenCalled();
  expect(mockSessions).toHaveBeenLastCalledWith(teamAgent.ref, true, { includeBranches: false });
  press('sidebar-agent-new-chat-team-agent-1');
  expect(mockStartNewConversation).toHaveBeenCalledWith({
    source: { kind: 'team', bindingId: 'binding-1' },
    agentId: 'team-agent-1',
  });

  act(() => {
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(renderer.root.findByProps({ testID: 'sidebar-session-team-session-1' })).toBeDefined();
  expect(registerList).toHaveBeenLastCalledWith('local-scope:', expect.anything(), [mockSession]);
  const links = renderer.root.findAllByType('ContextMenuLink' as never);
  expect(links).toHaveLength(2);
  expect(links[0].props.replace).toBe(true);
  expect(links[1].props.replace).toBe(false);
});

it('keeps local agents available beside a failed Team catalog and retries that catalog', () => {
  const refetchAgents = jest.fn();
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockTeamOverlay = {
    source: {} as ConversationSource,
    agents: [],
    sessions: [],
    isAgentsError: true,
    refetchAgents,
  };
  act(() =>
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );
  press('team-catalog-retry');
  press('sidebar-agent-agent-1');
  expect(refetchAgents).toHaveBeenCalledTimes(1);
  expect(mockOpenLocal).not.toHaveBeenCalled();
  expect(renderer.root.findByProps({ testID: 'sidebar-session-session-1' })).toBeDefined();
  act(() => renderer.update(<ConversationDestinationList onSelect={onSelect} />));
  expect(renderer.root.findAllByProps({ testID: 'team-catalog-retry' })).toHaveLength(0);
});

it.each(['applied', 'rejected', 'unselected'] as const)(
  'renders the Team session status and routes to draft after deletion only when selected and applied (%s)',
  async (outcome) => {
    mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
    const ref = { kind: 'team', bindingId: 'binding-1' } as const;
    const session = {
      ref: { source: ref, sessionId: 'team-session' },
      agentId: 'team-agent',
      title: 'Team session',
    };
    mockTeamOverlay = {
      source: { ref, scope: 'team-scope' as ConversationSource['scope'] } as ConversationSource,
      agents: [],
      sessions: [session],
      selectedSessionId: outcome === 'unselected' ? undefined : session.ref.sessionId,
    };
    mockChatSource = { ...mockChatSource, source: 'team' };
    const execute = jest.fn(async (): Promise<OperationOutcome<void>> =>
      outcome === 'rejected'
        ? { state: 'rejected', failure: { code: 'target-unavailable', retry: 'read-again' } }
        : { state: 'applied', value: undefined },
    );
    mockPreview.mockImplementation((address) =>
      address.source.kind === 'team'
        ? { status: 'awaiting-approval', remove: { availability: { state: 'enabled' }, execute } }
        : {},
    );
    act(() =>
      renderer.update(
        <SidebarConversationList
          mode="sessions"
          showLoading
          registerEndReachedHandler={jest.fn()}
        />,
      ),
    );
    const row = renderer.root.findByProps({ testID: 'sidebar-session-team-session' });
    expect(row.props.accessibilityValue).toEqual({ text: 'session.status.awaitingApproval' });
    const link = renderer.root
      .findAllByType('ContextMenuLink' as never)
      .find(({ props }) => props.href.params.sessionId === session.ref.sessionId);
    const items: readonly ContextMenuLinkItem[] = link?.props.items;
    const action = items.find((item) => item.id === 'delete');
    act(() => {
      if (action && 'onPress' in action) action.onPress?.();
    });
    await act(async () => mockConfirm.mock.calls.at(-1)![0].onConfirm());
    expect(execute).toHaveBeenCalledTimes(1);
    if (outcome === 'applied')
      expect(mockOpenTeam).toHaveBeenCalledWith({ bindingId: 'binding-1', agentId: 'team-agent' });
    else expect(mockOpenTeam).not.toHaveBeenCalled();
  },
);

it('renders a New chat item at the top of an expanded local Agent group and dispatches startNewConversation', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-new-chat-agent-1' })).toHaveLength(
    0,
  );

  press('sidebar-agent-agent-1');

  const actionNodes = renderer.root.findAll(
    (node) =>
      (node.props.testID === 'sidebar-agent-new-chat-agent-1' ||
        node.props.testID === 'sidebar-session-session-1') &&
      (node.props.accessibilityRole === 'button' || node.props.accessibilityRole === 'link'),
  );
  expect([...new Set(actionNodes.map((node) => node.props.testID))]).toEqual([
    'sidebar-agent-new-chat-agent-1',
    'sidebar-session-session-1',
  ]);

  press('sidebar-agent-new-chat-agent-1');
  expect(mockStartNewConversation).toHaveBeenCalledWith({
    source: { kind: 'local' },
    agentId: 'agent-1',
  });
});

it('renders the New chat item for a desktop Agent group and dispatches with the desktop source', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockSource = {
    ref: { kind: 'desktop', connectionId: 'pc-1' },
    scope: 'desktop-scope' as ConversationSource['scope'],
    state: {
      getSnapshot: () => ({ availability: { state: 'enabled' } }),
      subscribe: () => () => {},
    },
    catalog: {
      listAgents: async () => ({ items: [] }),
      listSessions: async () => ({ items: [] }),
    },
    dispose() {},
  };
  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });

  press('sidebar-agent-agent-1');
  press('sidebar-agent-new-chat-agent-1');

  expect(mockStartNewConversation).toHaveBeenCalledWith({
    source: { kind: 'desktop', connectionId: 'pc-1' },
    agentId: 'agent-1',
  });
});

it.each([
  ['empty', { data: {}, items: [], isPending: false, isSuccess: true, isError: false }],
  ['loading', { data: undefined, items: [], isPending: true, isLoading: true, isSuccess: false }],
])(
  'shows the Agent group New session item when sessions are %s without empty placeholder',
  (_state, queryState) => {
    mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
    mockSessions.mockReturnValue(queryState);
    act(() => {
      renderer.update(
        <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
      );
    });

    press('sidebar-agent-agent-1');
    const newSessionItem = renderer.root.findByProps({ testID: 'sidebar-agent-new-chat-agent-1' });
    expect(newSessionItem).toBeDefined();
    expect(renderer.root.findByProps({ children: 'session.list.newSession' })).toBeDefined();
    expect(renderer.root.findAllByProps({ testID: 'content-state-empty' })).toHaveLength(0);
  },
);

it('still renders the empty placeholder in sessions mode and destination picker when empty', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockSessions.mockReturnValue({
    data: {},
    items: [],
    isPending: false,
    isSuccess: true,
    isError: false,
  });

  act(() => {
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(renderer.root.findAllByProps({ testID: 'content-state-empty' })).toHaveLength(1);
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-new-chat-agent-1' })).toHaveLength(
    0,
  );

  act(() => renderer.update(<ConversationDestinationList onSelect={onSelect} />));
  press('share-agent-expand-agent-1');
  expect(renderer.root.findAllByProps({ testID: 'content-state-empty' })).toHaveLength(1);
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-new-chat-agent-1' })).toHaveLength(
    0,
  );
});

it('disables the Agent New chat item during selection mode and omits it in destination and sessions modes', () => {
  mockUseSelectionProvider = true;
  act(() => renderer.update(<SelectableSidebar />));
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-new-chat-agent-1' })).toHaveLength(
    0,
  );

  act(() =>
    renderer.update(
      <mockSelectionModule.SidebarSelectionProvider scope="local-scope">
        <SelectionProbe />
        <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />
      </mockSelectionModule.SidebarSelectionProvider>,
    ),
  );
  const selection = mockSelectionStore!;
  press('sidebar-agent-agent-1');
  expect(
    renderer.root.findByProps({ testID: 'sidebar-agent-new-chat-agent-1' }).props.disabled,
  ).toBe(false);

  act(() => selection.enter());
  expect(
    renderer.root.findByProps({ testID: 'sidebar-agent-new-chat-agent-1' }).props.disabled,
  ).toBe(true);
  expect(selection.shownIds()).toEqual([
    JSON.stringify(['local-scope', mockSession.ref.sessionId]),
  ]);

  mockUseSelectionProvider = false;
  act(() => renderer.update(<ConversationDestinationList onSelect={onSelect} />));
  press('share-agent-expand-agent-1');
  expect(renderer.root.findAllByProps({ testID: 'sidebar-agent-new-chat-agent-1' })).toHaveLength(
    0,
  );
});
it('updates a registered list without unregistering it until the list unmounts', () => {
  const unregisterFirst = jest.fn();
  const unregisterLatest = jest.fn();
  const registerList = jest
    .fn()
    .mockReturnValueOnce(unregisterFirst)
    .mockReturnValue(unregisterLatest);
  mockDrawerSelection.mockReturnValue({ registerList });
  const list = (
    <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />
  );
  act(() => renderer.update(list));

  const sessions = [
    mockSession,
    { ...mockSession, ref: { ...mockSession.ref, sessionId: 'session-2' } },
  ];
  mockSessions.mockReturnValue({ data: {}, items: sessions, isSuccess: true });
  act(() =>
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );

  expect(registerList).toHaveBeenLastCalledWith('local-scope:', expect.anything(), sessions);
  expect(unregisterFirst).not.toHaveBeenCalled();
  expect(unregisterLatest).not.toHaveBeenCalled();

  act(() => renderer.update(<ConversationDestinationList onSelect={onSelect} />));
  expect(unregisterLatest).toHaveBeenCalledTimes(1);
  expect(unregisterFirst).not.toHaveBeenCalled();
});

it.each(['before', 'after'] as const)(
  'keeps a failed child selected when deletion finishes %s its promotion to a root',
  async (timing) => {
    const deletion = Promise.withResolvers<OperationOutcome<void>>();
    const remove = jest.fn(async (_id: string): Promise<OperationOutcome<void>> => ({
      state: 'applied',
      value: undefined,
    }));
    const root = { ...mockSession, hasChildren: true };
    const child: ConversationSummary = {
      ...mockSession,
      ref: { ...mockSession.ref, sessionId: 'child' },
      forkedFromSessionId: root.ref.sessionId,
    };
    mockSource = {
      ref: { kind: 'local' },
      scope: 'local-scope' as ConversationSource['scope'],
      state: {
        getSnapshot: () => ({ availability: { state: 'enabled' } }),
        subscribe: () => () => {},
      },
      catalog: {
        listAgents: async () => ({ items: [] }),
        listSessions: async () => ({ items: [] }),
        listSessionChildren: async () => ({ items: [] }),
        previewSession: (ref) => ({
          remove: {
            availability: { state: 'enabled' },
            execute: () => remove(ref.sessionId),
          },
        }),
      },
      dispose() {},
    };
    mockSelectedSessionId = child.ref.sessionId;
    mockPath.mockReturnValue({ items: [root, child] });
    mockSessions.mockReturnValue({ data: {}, items: [root], isSuccess: true });
    mockChildren.mockReturnValue({ items: [child] });
    mockUseSelectionProvider = true;
    act(() => renderer.update(<SelectableSidebar />));
    const selection = mockSelectionStore!;
    const childKey = JSON.stringify([mockSource.scope, child.ref.sessionId]);
    remove.mockResolvedValueOnce({ state: 'applied', value: undefined });
    remove.mockImplementationOnce(() => deletion.promise);

    await act(async () => {
      selection.enter();
      selection.toggleAll();
      selection.requestDelete();
      mockConfirm.mock.calls.at(-1)![0].onConfirm();
    });
    act(() => renderer.update(<SelectableSidebar />));
    expect(remove.mock.calls).toEqual([[root.ref.sessionId], [child.ref.sessionId]]);
    expect(renderer.root.findAllByProps({ testID: 'sidebar-session-session-1' })).toHaveLength(0);
    expect(selection.shownIds()).toEqual([]);
    expect(selection.selectedEntries()).toEqual([]);

    const failDeletion = async () => {
      await act(async () => deletion.reject(new Error('Could not stop the running turn')));
    };
    if (timing === 'before') await failDeletion();

    const promoted = { ...child, forkedFromSessionId: null };
    mockSessions.mockReturnValue({ data: {}, items: [promoted], isSuccess: true });
    mockPath.mockReturnValue({ items: [promoted] });
    await act(async () => renderer.update(<SelectableSidebar />));
    if (timing === 'after') await failDeletion();

    expect(selection.getSnapshot()).toMatchObject({
      isDeleting: false,
      isSelecting: true,
      selectedIds: new Set([childKey]),
    });
    expect(selection.shownIds()).toEqual([childKey]);
    expect(selection.selectedEntries().map((entry) => entry.ref.sessionId)).toEqual(['child']);
    expect(
      renderer.root.findByProps({ testID: 'sidebar-session-child' }).props.accessibilityState
        .checked,
    ).toBe(true);

    await act(async () => {
      selection.requestDelete();
      mockConfirm.mock.calls.at(-1)![0].onConfirm();
    });
    expect(remove.mock.calls).toEqual([
      [root.ref.sessionId],
      [child.ref.sessionId],
      [child.ref.sessionId],
    ]);
    expect(selection.getSnapshot().isSelecting).toBe(false);
  },
);

it('fetches the next local page when Team sessions fill the merged list', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const ref = { kind: 'team', bindingId: 'binding-1' } as const;
  mockTeamOverlay = {
    source: { ref, scope: 'team-scope' } as ConversationSource,
    agents: [],
    sessions: Array.from({ length: appSidebar.recentSessionLimit * 2 }, (_, index) => ({
      ref: { source: ref, sessionId: `team-session-${index}` },
      agentId: 'team-agent',
      title: `Team session ${index}`,
    })),
  };
  const fetchNextPage = jest.fn(async () => {});
  mockSessions.mockReturnValue({
    data: {},
    items: [mockSession],
    isSuccess: true,
    hasNextPage: true,
    fetchNextPage,
  });

  act(() =>
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    ),
  );
  expect(fetchNextPage).not.toHaveBeenCalled();
  press('sidebar-sessions-view-all');
  expect(fetchNextPage).toHaveBeenCalledTimes(1);
});

it('disables expanded team agent session queries when the sidebar drawer is closed', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const teamSource = {
    scope: 'team-scope' as ConversationSource['scope'],
    ref: { kind: 'team', bindingId: 'binding-1' } as const,
    catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
    state: {
      getSnapshot: () => ({ availability: { state: 'enabled' as const } }),
      subscribe: () => () => {},
    },
    dispose() {},
  };
  const teamAgent: AgentSummary = {
    id: 'team-agent-1',
    ref: 'team:team-agent-1' as AgentSummary['ref'],
    source: { kind: 'team', bindingId: 'binding-1' },
    name: 'Cloud Researcher',
    configuration: 'unknown',
  };
  mockTeamOverlay = {
    source: teamSource,
    agents: [teamAgent],
    sessions: [],
  };

  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  press('sidebar-agent-team-agent-1');
  expect(mockSessions).toHaveBeenLastCalledWith(teamAgent.ref, true, { includeBranches: false });

  mockSidebarPresence = 'closed';
  notifySidebar();
  expect(mockSessions).toHaveBeenLastCalledWith(teamAgent.ref, false, { includeBranches: false });
});

it('does not recreate flat viewport extraData when chat source target changes without changing source or selection', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockIsSessionTreeEnabled = false;
  let viewport: { extraData?: unknown } = {};
  const renderViewport: RenderDrawerViewport = (header, list) => {
    viewport = { extraData: list?.extraData };
    return header;
  };
  const tree = () => (
    <SidebarConversationList
      mode="sessions"
      showLoading
      registerEndReachedHandler={jest.fn()}
      renderViewport={renderViewport}
    />
  );

  act(() => renderer.update(tree()));
  const firstExtraData = viewport.extraData;

  mockChatSource = { ...mockChatSource };
  act(() => renderer.update(tree()));
  expect(viewport.extraData).toBe(firstExtraData);
});

it('keeps tree viewport renderItem and extraData stable across drawer open and close', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockIsSessionTreeEnabled = true;
  mockSidebarPresence = 'closed';
  let viewport: { renderItem?: unknown; extraData?: unknown } = {};
  let renderViewportCalls = 0;
  const renderViewport: RenderDrawerViewport = (header, list) => {
    renderViewportCalls += 1;
    viewport = { renderItem: list?.renderItem, extraData: list?.extraData };
    return header;
  };
  // Local tree list keeps renderItem and extraData stable across drawer open and close.
  renderSessionList(renderViewport);
  expect(mockPath).toHaveBeenLastCalledWith(undefined, false);
  expect(renderViewportCalls).toBe(1);
  const closedLocalViewport = viewport;
  expect(closedLocalViewport.renderItem).toEqual(expect.any(Function));
  expect(closedLocalViewport.extraData).toBeDefined();

  mockSidebarPresence = 'open';
  notifySidebar();
  // Opening re-enables the path query. The local session list already stays enabled.
  expect(mockPath).toHaveBeenLastCalledWith(undefined, true);
  expect(renderViewportCalls).toBe(1);
  expect(viewport.renderItem).toBe(closedLocalViewport.renderItem);
  expect(viewport.extraData).toBe(closedLocalViewport.extraData);

  // Desktop tree list re-enables session queries on open while keeping renderItem/extraData stable.
  mockSidebarPresence = 'closed';
  mockSource = {
    ref: { kind: 'desktop', connectionId: 'pc-1' },
    scope: 'desktop-scope' as ConversationSource['scope'],
    state: {
      getSnapshot: () => ({ availability: { state: 'enabled' } }),
      subscribe: () => () => {},
    },
    catalog: {
      listAgents: async () => ({ items: [] }),
      listSessions: async () => ({ items: [] }),
      listSessionChildren: async () => ({ items: [] }),
    },
    dispose: () => {},
  };
  notifySidebar();
  const closedDesktopViewport = viewport;
  expect(mockSessions).toHaveBeenLastCalledWith(undefined, false, { includeBranches: false });

  mockSidebarPresence = 'open';
  notifySidebar();
  expect(mockSessions).toHaveBeenLastCalledWith(undefined, true, { includeBranches: false });
  expect(viewport.renderItem).toBe(closedDesktopViewport.renderItem);
  expect(viewport.extraData).toBe(closedDesktopViewport.extraData);
});

it('keeps agent groups on the ScrollView viewport and skips avatar re-renders on expand/collapse', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  let capturedList: unknown = 'unset';
  const renderViewport: RenderDrawerViewport = (header, list) => {
    capturedList = list;
    return header;
  };

  mockAgentAvatarRender.mockClear();
  act(() => {
    renderer.update(
      <SidebarConversationList
        mode="agents"
        showLoading
        registerEndReachedHandler={jest.fn()}
        renderViewport={renderViewport}
      />,
    );
  });

  expect(capturedList).toBeUndefined();
  expect(mockAgentAvatarRender).toHaveBeenCalledTimes(1);

  press('sidebar-agent-agent-1');
  expect(renderer.root.findByProps({ testID: 'sidebar-session-session-1' })).toBeDefined();
  expect(mockAgentAvatarRender).toHaveBeenCalledTimes(1);

  press('sidebar-agent-agent-1');
  expect(renderer.root.findAllByProps({ testID: 'sidebar-session-session-1' })).toHaveLength(0);
  expect(mockAgentAvatarRender).toHaveBeenCalledTimes(1);
});

it('shows 5 sessions initially per expanded Agent group while keeping 10 in top-level sessions mode', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const sessions = Array.from({ length: 12 }, (_, index) => ({
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: `limit-${index}` },
  }));
  mockSessions.mockReturnValue({
    data: {},
    items: sessions,
    isPending: false,
    isSuccess: true,
    isError: false,
    hasNextPage: false,
  });

  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  press('sidebar-agent-agent-1');
  expect(renderer.root.findByProps({ testID: 'sidebar-session-limit-4' })).toBeDefined();
  expect(renderer.root.findAllByProps({ testID: 'sidebar-session-limit-5' })).toHaveLength(0);
  press('sidebar-sessions-view-all');
  expect(renderer.root.findByProps({ testID: 'sidebar-session-limit-11' })).toBeDefined();

  act(() => {
    renderer.update(
      <SidebarConversationList mode="sessions" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  expect(renderer.root.findByProps({ testID: 'sidebar-session-limit-9' })).toBeDefined();
  expect(renderer.root.findAllByProps({ testID: 'sidebar-session-limit-10' })).toHaveLength(0);
});

it('hides load more when an Agent group has 6 sessions and the 6th is already shown via activePath', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const sixSessions = Array.from({ length: 6 }, (_, index) => ({
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: `six-${index}` },
  }));
  mockSelectedSessionId = 'six-5';
  mockPath.mockReturnValue({ items: [sixSessions[5]] });
  mockSessions.mockReturnValue({
    data: {},
    items: sixSessions,
    isPending: false,
    isSuccess: true,
    isError: false,
    hasNextPage: false,
  });

  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  press('sidebar-agent-agent-1');
  expect(renderer.root.findByProps({ testID: 'sidebar-session-six-4' })).toBeDefined();
  expect(renderer.root.findByProps({ testID: 'sidebar-session-six-5' })).toBeDefined();
  expect(renderer.root.findAllByProps({ testID: 'sidebar-sessions-view-all' })).toHaveLength(0);

  // Adding a 7th session leaves 1 genuinely hidden session, so load more reappears.
  mockSessions.mockReturnValue({
    data: {},
    items: [...sixSessions, { ...mockSession, ref: { ...mockSession.ref, sessionId: 'six-6' } }],
    isPending: false,
    isSuccess: true,
    isError: false,
    hasNextPage: false,
  });
  press('sidebar-agent-agent-1');
  press('sidebar-agent-agent-1');
  expect(renderer.root.findByProps({ testID: 'sidebar-sessions-view-all' })).toBeDefined();
});

it('defers fetchNextPage while a background refetch is in flight and resumes with cancelRefetch false', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const fetchNextPage = jest.fn(async () => {});
  const sessions = Array.from({ length: 12 }, (_, index) => ({
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: `bg-${index}` },
  }));
  let queryResult = {
    data: {},
    items: sessions,
    isPending: false,
    isSuccess: true,
    isError: false,
    isFetching: true,
    isFetchingNextPage: false,
    hasNextPage: true,
    fetchNextPage,
  };
  mockSessions.mockImplementation(() => mockUseSidebarValue(() => queryResult));

  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  press('sidebar-agent-agent-1');
  // Limit increases 5 -> 15 (> 12 loaded), but isFetching is true so background refetch is not cancelled.
  press('sidebar-sessions-view-all');
  expect(fetchNextPage).not.toHaveBeenCalled();

  // Once the background refetch finishes (isFetching -> false), pagination resumes without cancelRefetch.
  queryResult = { ...queryResult, isFetching: false };
  notifySidebar();
  expect(fetchNextPage).toHaveBeenCalledTimes(1);
  expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
});

it('drops deferred pagination if the group collapses while a background refetch is still in flight', () => {
  mockRetainDisclosureContent = true;
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  const fetchNextPage = jest.fn(async () => {});
  const sessions = Array.from({ length: 12 }, (_, index) => ({
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: `collapse-bg-${index}` },
  }));
  let queryResult = {
    data: {},
    items: sessions,
    isPending: false,
    isSuccess: true,
    isError: false,
    isEnabled: true,
    isFetching: true,
    isFetchingNextPage: false,
    hasNextPage: true,
    fetchNextPage,
  };
  mockSessions.mockImplementation(() => mockUseSidebarValue(() => queryResult));

  act(() => {
    renderer.update(
      <SidebarConversationList mode="agents" showLoading registerEndReachedHandler={jest.fn()} />,
    );
  });
  press('sidebar-agent-agent-1');
  press('sidebar-sessions-view-all');
  expect(fetchNextPage).not.toHaveBeenCalled();

  // Collapse the group while the disclosure animation keeps the list mounted, then finish refetch.
  press('sidebar-agent-agent-1');
  queryResult = { ...queryResult, isEnabled: false, isFetching: false };
  notifySidebar();
  expect(fetchNextPage).not.toHaveBeenCalled();
});

it('retains the last visible selected session while closed and syncs when reopened', () => {
  mockDrawerSelection.mockReturnValue({ registerList: () => () => {} });
  mockSelectedSessionId = 'session-1';
  mockSidebarPresence = 'open';
  const secondSession = {
    ...mockSession,
    ref: { ...mockSession.ref, sessionId: 'session-2' },
    title: 'Second session',
  };
  mockSessions.mockReturnValue({
    data: {},
    items: [mockSession, secondSession],
    isPending: false,
    isSuccess: true,
    isError: false,
    hasNextPage: false,
  });

  let viewport: { renderItem?: unknown; extraData?: unknown } = {};
  const renderViewport: RenderDrawerViewport = (header, list) => {
    viewport = { renderItem: list?.renderItem, extraData: list?.extraData };
    return header;
  };
  renderSessionList(renderViewport);
  mockSidebarPresence = 'closed';
  notifySidebar();
  const closedViewport = viewport;
  expect(closedViewport.renderItem).toEqual(expect.any(Function));
  expect(closedViewport.extraData).toBeDefined();

  // Switching to another tab clears the chat session route param while the drawer stays closed.
  mockSelectedSessionId = undefined;
  notifySidebar();
  expect(viewport.renderItem).toBe(closedViewport.renderItem);
  expect(viewport.extraData).toBe(closedViewport.extraData);

  // Returning to another session and reopening the drawer immediately syncs selection.
  mockSelectedSessionId = 'session-2';
  mockSidebarPresence = 'open';
  notifySidebar();
  expect(viewport.extraData).not.toBe(closedViewport.extraData);
});
