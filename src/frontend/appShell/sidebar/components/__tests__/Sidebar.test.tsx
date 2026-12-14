import { duration, easing } from '@cherrystudio/ui/motion';
import { type ComponentProps, createContext, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AppSearchOutcome, AppSearchRequest } from '@/frontend/appShell/search';

import type { SidebarActions } from '../../context';
import type { SessionSearchResult } from '../../hooks/sessionSearch';
import type { SidebarColumnContent } from '../../resolveSidebarColumn';
import { DockedSidebar, Sidebar } from '../Sidebar';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockNavigate = jest.fn();
const mockNavigateToDestination = jest.fn();
const mockCloseDrawer = jest.fn();
const mockCancelPending = jest.fn();
const mockWaitForClose = jest.fn(async () => true);
const mockDispatch = jest.fn();
const mockOpenSessionSearch = jest.fn<
  Promise<AppSearchOutcome<SessionSearchResult>>,
  [AppSearchRequest<SessionSearchResult>, () => void]
>();
const mockSetContent = jest.fn((content: SidebarColumnContent) => {
  mockColumnContent = content;
});
const mockWithTiming = jest.fn(
  (target: number, _config: unknown, _onComplete?: (finished: boolean) => void) => target,
);
const mockScheduleOnRN = jest.fn<void, [() => void]>();
let mockConnectionId: string | undefined;
let mockSource: 'local' | 'remote' | 'team' = 'local';
let mockCanDock = false;
let mockColumnKind: 'permanent' | 'overlay' | undefined;
let mockColumnContent: SidebarColumnContent = 'sidebar';
let mockReducedMotion = false;
let mockPage = ['(chat)'];
let mockParams: Record<string, string> = {};
let mockContentStack: { index: number; key: string; routes?: unknown[] } | undefined;
let mockActions: SidebarActions;
let mockDrawerStatus: 'open' | 'closed' = 'open';
let mockCoverVisible = false;
const mockRouteContext = createContext<{ page: string[]; params: Record<string, string> } | null>(
  null,
);

jest.mock('expo-router', () => {
  const { use } = jest.requireActual<typeof import('react')>('react');
  return {
    useSegments: () => {
      const page = use(mockRouteContext)?.page ?? mockPage;
      return page[0] === 'settings'
        ? ['(drawer)', ...page]
        : ['(drawer)', '(content)', '(main)', ...page];
    },
    useGlobalSearchParams: () => use(mockRouteContext)?.params ?? mockParams,
    useRouter: () => ({
      dismissTo: mockDismissTo,
      navigate: mockNavigate,
      push: mockPush,
      replace: mockReplace,
    }),
  };
});

jest.mock('expo-router/drawer', () => ({ useDrawerStatus: () => mockDrawerStatus }));
jest.mock('@cherrystudio/ui/motion', () => ({
  duration: { fast: 200, instant: 120 },
  easing: { settle: (value: number) => value },
}));
jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  return {
    __esModule: true,
    default: { View: jest.requireActual('react-native').View },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (initial: number) => {
      const [sharedValue] = useState(() => {
        let value = initial;
        return {
          get: () => value,
          set: (next: number) => {
            value = next;
          },
        };
      });
      return sharedValue;
    },
    withTiming: (...args: Parameters<typeof mockWithTiming>) => mockWithTiming(...args),
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: () => void) => mockScheduleOnRN(callback),
}));
jest.mock('@/frontend/appShell/startup', () => ({
  useStartupCoverVisible: () => mockCoverVisible,
}));

jest.mock('expo-router/react-navigation', () => ({
  StackActions: { popToTop: () => ({ type: 'POP_TO_TOP' }) },
  TabActions: { replace: (name: string) => ({ payload: { name }, type: 'REPLACE' }) },
}));

jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: 'light' }) }));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: (tokens: string | string[]) => tokens,
}));

const mockCreateNewConversationHref = jest.fn(
  (target: {
    source:
      | { kind: 'local' }
      | { kind: 'desktop'; connectionId: string }
      | { kind: 'team'; bindingId: string };
    agentId: string;
  }) =>
    target.source.kind === 'local'
      ? {
          pathname: '/' as const,
          params: { agentId: target.agentId, composerHandoff: 'handoff-1' },
        }
      : target.source.kind === 'team'
        ? {
            pathname: '/team' as const,
            params: {
              bindingId: target.source.bindingId,
              agentId: target.agentId,
              sessionId: undefined,
            },
          }
        : {
            pathname: '/remote' as const,
            params: {
              connectionId: target.source.connectionId,
              agentId: target.agentId,
              sessionId: undefined,
              draftId: 'draft-1',
            },
          },
);

const mockUseChatSource = jest.fn(() => ({
  source: mockSource,
  remoteTarget: { connectionId: mockConnectionId },
  viewMode: 'sessions',
}));

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useConversationTarget: () => ({}),
  chatHref: ({ sessionId }: { sessionId: string }) => ({ pathname: '/', params: { sessionId } }),
  createNewConversationHref: (target: Parameters<typeof mockCreateNewConversationHref>[0]) =>
    mockCreateNewConversationHref(target),
  useChatSource: () => mockUseChatSource(),
}));

let mockUseShellActions = false;

jest.mock('@/frontend/appShell/layout', () => ({ useCanDockSidebar: () => mockCanDock }));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellActions: () =>
    mockUseShellActions ? { navigateToDestination: mockNavigateToDestination } : undefined,
}));
jest.mock('../../SidebarColumn', () => ({
  useSidebarColumn: () => ({
    column:
      (mockColumnKind ?? (mockCanDock ? 'permanent' : 'overlay')) === 'permanent'
        ? { kind: 'permanent', content: mockColumnContent, foldGap: 0 }
        : { kind: 'overlay' },
    setContent: mockSetContent,
  }),
}));
jest.mock('@/frontend/appShell/search', () => ({
  useAppSearch: () => ({ open: mockOpenSessionSearch }),
}));
jest.mock('../../hooks/useSessionSearch', () => ({
  ...jest.requireActual('../../hooks/useSessionSearch'),
  useSessionSearchRequest: () => ({}),
}));
jest.mock('@/frontend/components/EmptyIllustration', () => ({ EmptyIllustration: () => null }));
jest.mock('../../hooks/useCloseDrawerForNavigation', () => ({
  useCloseDrawerForNavigation: () => ({
    cancelPending: mockCancelPending,
    waitForClose: mockWaitForClose,
  }),
}));
jest.mock('../../SidebarSelectionProvider', () => ({
  SidebarSelectionProvider: ({ children }: { children: ReactNode }) => children,
}));
let mockBodyMountCount = 0;
let lastFooterProps: Record<string, unknown> | undefined;

jest.mock('../SidebarHeader', () => ({ SidebarHeader: () => null }));
jest.mock('../SidebarFooter', () => ({
  SidebarFooter: (props: Record<string, unknown>) => {
    lastFooterProps = props;
    return null;
  },
}));
jest.mock('../SidebarBody', () => ({
  SidebarBody: () => {
    const { useSidebarActions } = jest.requireActual('../../context');
    mockBodyMountCount += 1;
    mockActions = useSidebarActions('SidebarBody');
    return null;
  },
}));

const navigation = {
  closeDrawer: mockCloseDrawer,
  dispatch: mockDispatch,
  getState: () => ({
    routes: [{ name: '(main)', state: mockContentStack }],
  }),
} as unknown as ComponentProps<typeof Sidebar>['navigation'];

const SearchPanel = () => null;
const searchOverlay = { className: 'absolute inset-0' };

describe('Sidebar', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockOpenSessionSearch.mockResolvedValue({ type: 'cancelled' });
    mockSource = 'local';
    mockConnectionId = undefined;
    mockCanDock = false;
    mockColumnContent = 'sidebar';
    mockReducedMotion = false;
    mockPage = ['(chat)'];
    mockParams = {};
    mockContentStack = { index: 0, key: 'main' };
    mockDrawerStatus = 'open';
    mockCoverVisible = false;
    mockColumnKind = undefined;
    mockBodyMountCount = 0;
    mockUseShellActions = false;
    lastFooterProps = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
  });

  const sidebar = (searchPanel?: ComponentProps<typeof Sidebar>['searchPanel']) =>
    mockCanDock ? (
      <DockedSidebar searchPanel={searchPanel} />
    ) : (
      <Sidebar navigation={navigation} searchPanel={searchPanel} />
    );

  function render(searchPanel?: ComponentProps<typeof Sidebar>['searchPanel']) {
    act(() => {
      renderer = create(sidebar(searchPanel));
    });
  }

  it('cancels pending navigation without rendering the sidebar again for uncovered chat routes', () => {
    const content = sidebar();
    const atRoute = (value: { page: string[]; params: Record<string, string> }) => (
      <mockRouteContext.Provider value={value}>{content}</mockRouteContext.Provider>
    );
    act(() => {
      renderer = create(atRoute({ page: ['(chat)'], params: { sessionId: 'one' } }));
    });
    const contentRenderCount = mockUseChatSource.mock.calls.length;
    const bodyRenderCount = mockBodyMountCount;
    mockCancelPending.mockClear();

    act(() => renderer.update(atRoute({ page: ['(chat)'], params: { sessionId: 'two' } })));
    act(() =>
      renderer.update(atRoute({ page: ['(chat)', 'remote'], params: { sessionId: 'three' } })),
    );

    expect(mockCancelPending).toHaveBeenCalledTimes(2);
    expect(mockUseChatSource).toHaveBeenCalledTimes(contentRenderCount);
    expect(mockBodyMountCount).toBe(bodyRenderCount);
  });

  it('retains sidebar actions across navigation and uses the route at press time', () => {
    mockSource = 'remote';
    mockConnectionId = 'pc';
    mockPage = ['remote'];
    act(() => {
      renderer = create(sidebar());
    });
    const initialActions = mockActions;

    mockPage = ['scheduled-tasks', '[connectionId]'];
    mockParams = { connectionId: 'pc' };
    act(() => renderer.update(sidebar()));
    expect(mockActions).toBe(initialActions);
    act(() => initialActions.openScheduledTasks());
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();

    mockParams = { connectionId: 'other' };
    act(() => renderer.update(sidebar()));
    expect(mockActions).toBe(initialActions);
    act(() => initialActions.openScheduledTasks());
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/scheduled-tasks/[connectionId]',
      params: { connectionId: 'pc' },
    });

    mockPage = ['settings', 'device-connections'];
    act(() => renderer.update(sidebar()));
    expect(mockActions).toBe(initialActions);
    act(() => initialActions.openSettings());
    expect(mockDismissTo).toHaveBeenCalledWith('/settings');
  });

  it('closes an overlay before navigating a session link', () => {
    const href = { pathname: '/' as const, params: { sessionId: 's2' } };
    const preventDefault = jest.fn();
    act(() => {
      renderer = create(sidebar());
    });

    act(() => mockActions.navigateToSession(href, { preventDefault }));

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(href);
    expect(mockCloseDrawer.mock.invocationCallOrder[0]!).toBeLessThan(
      mockNavigate.mock.invocationCallOrder[0]!,
    );
  });

  it('replaces the route when navigateToSession is called with replace in overlay mode', () => {
    const href = { pathname: '/team' as const, params: { bindingId: 'b1', sessionId: 't1' } };
    const preventDefault = jest.fn();
    act(() => {
      renderer = create(sidebar());
    });

    act(() => mockActions.navigateToSession(href, { preventDefault }, { replace: true }));

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(href);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'local',
      target: { source: { kind: 'local' as const }, agentId: 'agent-1' },
      expectedHref: { pathname: '/', params: { agentId: 'agent-1', composerHandoff: 'handoff-1' } },
    },
    {
      label: 'desktop',
      target: { source: { kind: 'desktop' as const, connectionId: 'pc-1' }, agentId: 'agent-2' },
      expectedHref: {
        pathname: '/remote',
        params: {
          connectionId: 'pc-1',
          agentId: 'agent-2',
          sessionId: undefined,
          draftId: 'draft-1',
        },
      },
    },
  ])(
    'starts a $label conversation in compact overlay by closing the drawer before navigating',
    ({ target, expectedHref }) => {
      mockContentStack = { index: 1, key: 'main' };
      render();
      const initialActions = mockActions;

      act(() => mockActions.startNewConversation(target));

      expect(mockCreateNewConversationHref).toHaveBeenCalledWith(target);
      expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
      expect(mockDispatch).toHaveBeenCalledWith({ target: 'main', type: 'POP_TO_TOP' });
      expect(mockNavigate).toHaveBeenCalledWith(expectedHref);
      expect(mockCloseDrawer.mock.invocationCallOrder[0]!).toBeLessThan(
        mockNavigate.mock.invocationCallOrder[0]!,
      );
      expect(mockActions).toBe(initialActions);
    },
  );

  it.each([
    {
      label: 'team from local',
      currentSource: 'local' as const,
      target: { source: { kind: 'team' as const, bindingId: 'binding-1' }, agentId: 'team-1' },
      expectedHref: {
        pathname: '/team',
        params: { bindingId: 'binding-1', agentId: 'team-1', sessionId: undefined },
      },
    },
    {
      label: 'local from team',
      currentSource: 'team' as const,
      target: { source: { kind: 'local' as const }, agentId: 'agent-1' },
      expectedHref: {
        pathname: '/',
        params: { agentId: 'agent-1', composerHandoff: 'handoff-1' },
      },
    },
  ])(
    'replaces the route when starting a $label conversation across phone sources',
    ({ currentSource, target, expectedHref }) => {
      mockSource = currentSource;
      render();

      act(() => mockActions.startNewConversation(target));

      expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
      expect(mockReplace).toHaveBeenCalledWith(expectedHref);
      expect(mockNavigate).not.toHaveBeenCalled();
    },
  );

  it('starts a conversation in wide docked sidebar by returning to chat and navigating', () => {
    mockCanDock = true;
    mockUseShellActions = true;
    mockContentStack = { index: 1, key: 'main' };
    render();

    const target = {
      source: { kind: 'desktop' as const, connectionId: 'pc-1' },
      agentId: 'agent-2',
    };
    act(() => mockActions.startNewConversation(target));

    expect(mockCloseDrawer).not.toHaveBeenCalled();
    expect(mockNavigateToDestination).toHaveBeenCalledWith('chat');
    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/remote',
      params: {
        connectionId: 'pc-1',
        agentId: 'agent-2',
        sessionId: undefined,
        draftId: 'draft-1',
      },
    });
    expect(mockNavigateToDestination.mock.invocationCallOrder[0]!).toBeLessThan(
      mockNavigate.mock.invocationCallOrder[0]!,
    );
  });

  it('starts a conversation from Settings by cancelling pending closes, closing overlay, and dismissing to chat', () => {
    mockPage = ['settings', 'profile'];
    render();
    const initialActions = mockActions;

    const target = { source: { kind: 'local' as const }, agentId: 'agent-1' };
    act(() => mockActions.startNewConversation(target));

    expect(mockCancelPending).toHaveBeenCalledTimes(1);
    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockDismissTo).toHaveBeenCalledWith({
      pathname: '/',
      params: { agentId: 'agent-1', composerHandoff: 'handoff-1' },
    });
    expect(mockNavigate).not.toHaveBeenCalled();

    mockPage = ['(chat)'];
    act(() => renderer.update(sidebar()));
    expect(mockActions).toBe(initialActions);
  });

  test('opens scheduled tasks on the main stack and pushes Settings above it', () => {
    mockConnectionId = 'desktop';
    mockContentStack = { index: 1, key: 'main' };
    render();

    act(() => mockActions.openScheduledTasks());
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/scheduled-tasks/[connectionId]',
      params: { connectionId: 'desktop' },
    });

    act(() => mockActions.openSettings());
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });

  test.each([true, false])(
    'reselecting the visible Settings page keeps its screen (wide=%s)',
    async (wide) => {
      mockCanDock = wide;
      mockPage = ['settings'];
      mockContentStack = { index: 1, key: 'main' };
      render();

      await act(async () => mockActions.openSettings());
      await act(async () => mockActions.openSettings());
      expect(mockReplace).not.toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();
    },
  );

  test.each([true, false])(
    'reselecting scheduled tasks for the same connection keeps its screen (wide=%s)',
    async (wide) => {
      mockCanDock = wide;
      mockConnectionId = 'desktop';
      mockPage = ['scheduled-tasks', '[connectionId]'];
      mockParams = { connectionId: 'desktop' };
      mockContentStack = { index: 1, key: 'main' };
      render();

      await act(async () => mockActions.openScheduledTasks());
      await act(async () => mockActions.openScheduledTasks());

      expect(mockReplace).not.toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();
    },
  );

  test('reselecting Settings from a detail still opens its root page', async () => {
    mockCanDock = true;
    mockPage = ['settings', 'about'];
    mockContentStack = { index: 1, key: 'main' };
    render();

    await act(async () => mockActions.openSettings());
    expect(mockDismissTo).toHaveBeenCalledWith('/settings');
  });

  test('opens scheduled tasks for a changed connection on the same route', async () => {
    mockConnectionId = 'new-connection';
    mockPage = ['scheduled-tasks', '[connectionId]'];
    mockParams = { connectionId: 'previous-connection' };
    mockContentStack = { index: 1, key: 'main' };
    render();

    await act(async () => mockActions.openScheduledTasks());
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/scheduled-tasks/[connectionId]',
      params: { connectionId: 'new-connection' },
    });
  });

  test('keeps the current page when no scheduled-task connection is selected', () => {
    render();

    act(() => mockActions.openScheduledTasks());

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockCloseDrawer).not.toHaveBeenCalled();
  });

  test.each([
    { destination: ['(chat)'], params: { sessionId: 'previous' }, closes: false },
    { destination: ['(chat)', 'remote'], params: { connectionId: 'desktop' }, closes: true },
    { destination: ['(chat)'], params: { sessionId: 'from-notification' }, closes: true },
  ])(
    'restores or closes the drawer based on the destination after Settings: %o',
    ({ destination, params, closes }) => {
      mockParams = { sessionId: 'previous' };
      render();
      act(() => mockActions.openSettings());

      expect(mockCloseDrawer).not.toHaveBeenCalled();
      expect(mockCancelPending).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith('/settings');
      expect(mockWaitForClose).not.toHaveBeenCalled();

      mockPage = ['settings', 'profile'];
      mockParams = {};
      act(() => renderer.update(sidebar()));
      expect(mockCloseDrawer).not.toHaveBeenCalled();

      mockPage = destination;
      mockParams = Object.fromEntries(
        Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined),
      );
      act(() => renderer.update(sidebar()));
      expect(mockCloseDrawer).toHaveBeenCalledTimes(closes ? 1 : 0);
    },
  );

  test('preserves the open overlay drawer when opening a settings subpage and returning', () => {
    mockParams = { sessionId: 'previous' };
    render();
    act(() => mockActions.openSettingsSubpage('/settings/profile'));

    expect(mockCloseDrawer).not.toHaveBeenCalled();
    expect(mockCancelPending).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/settings/profile');

    mockPage = ['settings', 'profile'];
    mockParams = {};
    act(() => renderer.update(sidebar()));
    expect(mockCloseDrawer).not.toHaveBeenCalled();
    expect(lastFooterProps).toMatchObject({ accountMenuCovered: false, covered: true });

    act(() => mockActions.openSettingsSubpage('/settings/usage'));
    expect(mockReplace).toHaveBeenCalledWith('/settings/usage');
    expect(mockPush).toHaveBeenCalledTimes(1);

    mockPage = ['settings'];
    act(() => renderer.update(sidebar()));
    act(() => mockActions.openSettingsSubpage('/settings/profile'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/profile');

    mockPage = ['(chat)'];
    mockParams = { sessionId: 'previous' };
    act(() => renderer.update(sidebar()));
    expect(mockCloseDrawer).not.toHaveBeenCalled();
  });

  test('brings the chat back in front of a destination before opening a conversation', () => {
    mockContentStack = { index: 2, key: 'main' };
    render();

    act(() => mockActions.closeDrawer());

    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({ target: 'main', type: 'POP_TO_TOP' });
  });

  test('returns to the chat while leaving the overlay open', () => {
    mockContentStack = { index: 2, key: 'main' };
    render();

    act(() => mockActions.returnToChat());

    expect(mockCancelPending).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({ target: 'main', type: 'POP_TO_TOP' });
    expect(mockCloseDrawer).not.toHaveBeenCalled();
  });

  test('switches active non-chat (tabs) back to (chat) and pops any overlay above (tabs)', () => {
    mockContentStack = {
      index: 1,
      key: 'main',
      routes: [
        {
          key: 'tabs-route',
          name: '(tabs)',
          state: {
            index: 1,
            key: 'tabs-main',
            routes: [
              { key: 'chat-key', name: '(chat)' },
              { key: 'agents-key', name: 'agents' },
            ],
          },
        },
        { key: 'trash-key', name: 'trash' },
      ],
    };
    render();

    act(() => mockActions.returnToChat());

    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenNthCalledWith(1, { target: 'main', type: 'POP_TO_TOP' });
    expect(mockDispatch).toHaveBeenNthCalledWith(2, {
      payload: { name: '(chat)' },
      target: 'tabs-main',
      type: 'REPLACE',
    });
  });

  test('opens local search in the permanent sidebar column', () => {
    mockCanDock = true;
    render(SearchPanel);
    act(() => {
      mockActions.openSearch?.();
      renderer.update(sidebar(SearchPanel));
    });

    expect(mockSetContent).toHaveBeenCalledWith('search');
    expect(mockOpenSessionSearch).not.toHaveBeenCalled();
    expect(renderer.root.findByProps(searchOverlay).props).toMatchObject({
      pointerEvents: 'auto',
      accessibilityElementsHidden: false,
      importantForAccessibility: 'auto',
    });
    expect(mockWithTiming).toHaveBeenCalledWith(1, {
      duration: duration.fast,
      easing: easing.settle,
      reduceMotion: 'never',
    });
  });

  test('releases touches and accessibility as wide search fades out, then unmounts it', () => {
    mockCanDock = true;
    mockColumnContent = 'search';
    render(SearchPanel);

    act(() => {
      renderer.root.findByType(SearchPanel).props.onClose();
      renderer.update(sidebar(SearchPanel));
    });

    expect(renderer.root.findByProps(searchOverlay).props).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
    expect(mockWithTiming).toHaveBeenLastCalledWith(
      0,
      { duration: duration.instant, easing: easing.settle, reduceMotion: 'never' },
      expect.any(Function),
    );

    const finishAnimation = mockWithTiming.mock.lastCall?.[2];
    act(() => finishAnimation?.(true));
    expect(mockScheduleOnRN).toHaveBeenCalledTimes(1);
    act(() => mockScheduleOnRN.mock.lastCall?.[0]());

    expect(renderer.root.findAllByProps(searchOverlay)).toHaveLength(0);
  });

  test('unmounts wide search immediately with reduced motion', () => {
    mockCanDock = true;
    mockColumnContent = 'search';
    mockReducedMotion = true;
    render(SearchPanel);
    expect(renderer.root.findAllByProps(searchOverlay, { deep: false })).toHaveLength(1);

    mockColumnContent = 'sidebar';
    act(() => renderer.update(sidebar(SearchPanel)));

    expect(renderer.root.findAllByProps(searchOverlay)).toHaveLength(0);
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(mockScheduleOnRN).not.toHaveBeenCalled();
  });

  test.each([false, true])(
    'ignores the earlier fade-out completion after wide search reopens (closed again=%s)',
    (closedAgain) => {
      mockCanDock = true;
      mockColumnContent = 'search';
      render(SearchPanel);

      mockColumnContent = 'sidebar';
      act(() => renderer.update(sidebar(SearchPanel)));
      const finishAnimation = mockWithTiming.mock.lastCall?.[2];
      act(() => finishAnimation?.(true));
      expect(mockScheduleOnRN).toHaveBeenCalledTimes(1);
      const finishClose = mockScheduleOnRN.mock.lastCall?.[0];

      mockColumnContent = 'search';
      act(() => renderer.update(sidebar(SearchPanel)));
      expect(mockWithTiming).toHaveBeenLastCalledWith(1, {
        duration: duration.fast,
        easing: easing.settle,
        reduceMotion: 'never',
      });

      if (closedAgain) {
        mockColumnContent = 'sidebar';
        act(() => renderer.update(sidebar(SearchPanel)));
      }
      act(() => finishClose?.());

      expect(renderer.root.findByProps(searchOverlay).props.pointerEvents).toBe(
        closedAgain ? 'none' : 'auto',
      );
    },
  );

  test('removes the fading wrapper when the wide search panel prop is removed', () => {
    mockCanDock = true;
    mockColumnContent = 'search';
    render(SearchPanel);

    mockColumnContent = 'sidebar';
    act(() => renderer.update(sidebar(SearchPanel)));
    expect(renderer.root.findAllByProps(searchOverlay, { deep: false })).toHaveLength(1);
    act(() => renderer.update(sidebar()));
    expect(renderer.root.findAllByProps(searchOverlay)).toHaveLength(0);

    act(() => renderer.update(sidebar(SearchPanel)));
    expect(renderer.root.findAllByProps(searchOverlay)).toHaveLength(0);
  });

  test('keeps the compact drawer open while search is open and after cancellation', async () => {
    const search = Promise.withResolvers<AppSearchOutcome<SessionSearchResult>>();
    mockOpenSessionSearch.mockReturnValueOnce(search.promise);
    render();
    act(() => mockActions.openSearch?.());

    expect(mockCancelPending).toHaveBeenCalledTimes(1);
    expect(mockOpenSessionSearch).toHaveBeenCalledTimes(1);
    expect(mockCloseDrawer).not.toHaveBeenCalled();

    mockPage = ['search'];
    act(() => renderer.update(sidebar()));
    mockPage = ['(chat)'];
    await act(async () => {
      renderer.update(sidebar());
      search.resolve({ type: 'cancelled' });
    });
    expect(mockCloseDrawer).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  test('closes the covered drawer on selection and opens the session after search exits', async () => {
    const search = Promise.withResolvers<AppSearchOutcome<SessionSearchResult>>();
    mockOpenSessionSearch.mockReturnValueOnce(search.promise);
    mockContentStack = { index: 1, key: 'main' };
    render();
    act(() => mockActions.openSearch?.());
    expect(mockCloseDrawer).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();

    mockPage = ['search'];
    act(() => renderer.update(sidebar()));
    const [, onSelectionStart] = mockOpenSessionSearch.mock.calls[0];
    act(() => onSelectionStart());
    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();

    mockPage = ['(chat)'];
    await act(async () =>
      search.resolve({
        type: 'selected',
        item: { kind: 'session', item: { id: 'found' } as never },
      }),
    );
    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({ target: 'main', type: 'POP_TO_TOP' });
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/', params: { sessionId: 'found' } });
    expect(mockCloseDrawer.mock.invocationCallOrder[0]).toBeLessThan(
      mockNavigate.mock.invocationCallOrder[0],
    );
  });

  test('does not offer local search for a remote source', () => {
    mockSource = 'remote';
    render();

    expect(mockActions.openSearch).toBeUndefined();
  });

  test('enables search while viewing a team chat and replaces the route when selecting a result', async () => {
    const search = Promise.withResolvers<AppSearchOutcome<SessionSearchResult>>();
    mockOpenSessionSearch.mockReturnValueOnce(search.promise);
    mockSource = 'team';
    render();

    expect(mockActions.openSearch).toBeDefined();
    act(() => mockActions.openSearch?.());
    const [, onSelectionStart] = mockOpenSessionSearch.mock.calls[0];
    act(() => onSelectionStart());
    await act(async () =>
      search.resolve({
        type: 'selected',
        item: { kind: 'session', item: { id: 'found' } as never },
      }),
    );

    expect(mockCloseDrawer).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/', params: { sessionId: 'found' } });
  });

  test.each(['recent conversation', 'search', 'incoming link'])(
    'a newer %s supersedes an external launch while the drawer is closing',
    async (next) => {
      render();
      const closed = Promise.withResolvers<boolean>();
      mockWaitForClose.mockReturnValueOnce(closed.promise);
      mockCancelPending.mockImplementationOnce(() => closed.resolve(false));

      const ready = mockActions.prepareExternalNavigation(new AbortController().signal);
      act(() => {
        if (next === 'recent conversation') mockActions.closeDrawer();
        else if (next === 'search') mockActions.openSearch?.();
        else {
          mockParams = { sessionId: 'notification-session' };
          renderer.update(<Sidebar navigation={navigation} />);
        }
      });
      closed.resolve(true);
      await expect(ready).resolves.toBe(false);
    },
  );

  test('leaves the stack alone when the chat is already showing', () => {
    render();
    act(() => mockActions.closeDrawer());
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  test('defers mounting a closed phone sidebar while the startup cover is visible and warms up after dismissal', () => {
    jest.useFakeTimers();
    try {
      mockDrawerStatus = 'closed';
      mockCoverVisible = true;
      render();
      expect(mockBodyMountCount).toBe(0);

      mockCoverVisible = false;
      act(() => renderer.update(sidebar()));
      expect(mockBodyMountCount).toBe(0);

      act(() => jest.advanceTimersByTime(249));
      expect(mockBodyMountCount).toBe(0);

      act(() => jest.advanceTimersByTime(1));
      expect(mockBodyMountCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('mounts the deferred phone sidebar immediately when opened before warmup completes', () => {
    jest.useFakeTimers();
    try {
      mockDrawerStatus = 'closed';
      mockCoverVisible = true;
      render();
      expect(mockBodyMountCount).toBe(0);

      mockDrawerStatus = 'open';
      act(() => renderer.update(sidebar()));
      expect(mockBodyMountCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('does not mount collapsed DockedSidebar content until the column becomes permanent', () => {
    mockCanDock = true;
    mockColumnKind = 'overlay';
    render();
    expect(mockBodyMountCount).toBe(0);

    mockColumnKind = 'permanent';
    act(() => renderer.update(sidebar()));
    expect(mockBodyMountCount).toBe(1);
  });
});
