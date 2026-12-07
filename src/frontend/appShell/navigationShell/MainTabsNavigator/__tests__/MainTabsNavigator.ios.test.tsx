import type { ComponentType } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { mainTabsRouterOverride } from '../../mainTabsRouter';
import { getNavStackRoute, type NavTabId } from '../../navRouteManifest';
import type { NavigationShellLayoutState } from '../../state';
import { MainTabsNavigator } from '../MainTabsNavigator.ios';
import { navTabBarIcons } from '../navTabBarIcons';

const routeIds: NavTabId[] = [
  'chat',
  'agents',
  'drawings',
  'plugins',
  'marketplace',
  'files',
  'devices',
  'more',
];
const mockRoutes = routeIds.map((id) => ({ name: getNavStackRoute(id), key: id }));
const mockDescriptors = Object.fromEntries(
  mockRoutes.map(({ key }) => [key, { render: () => <View testID={`route-${key}`} /> }]),
);
const mockNavigateToDestination = jest.fn();
const mockReorderMiddleTab = jest.fn();
const mockReportDockHeight = jest.fn();
const mockReportTabBarInlineMetrics = jest.fn();
const mockUnpinTabFromDock = jest.fn();
const mockNavigatorProps = jest.fn();
let mockPinnedTabs: NavigationShellLayoutState['pinnedTabs'];
let mockShellMode: NavigationShellLayoutState['shellMode'];
let mockIsDockVisible: boolean;
let mockIsTabBarMinimizeLocked: boolean;
let mockFocusedTab: NavTabId;
let mockTheme: 'light' | 'dark';
let mockLiquidGlass = false;

jest.mock('expo-router', () => ({
  TabRouter: jest.fn(),
  createStandardRouterNavigator: (
    Content: ComponentType<{
      state: { index: number; routes: typeof mockRoutes };
      descriptors: typeof mockDescriptors;
    }>,
  ) =>
    Object.assign(
      (props: object) => {
        mockNavigatorProps(props);
        return (
          <Content
            descriptors={mockDescriptors}
            state={{
              index: mockRoutes.findIndex(({ key }) => key === mockFocusedTab),
              routes: mockRoutes,
            }}
          />
        );
      },
      { Screen: () => null },
    ),
}));

jest.mock('react-native-screens', () => ({
  Tabs: { Host: 'NativeTabsHost', Screen: 'NativeTabsScreen' },
  ScreenContainer: 'ScreenContainer',
  Screen: 'Screen',
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaListener: 'SafeAreaListener',
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

jest.mock('../../../../../../modules/tab-bar-menu', () => ({
  TabBarMenuAnchorView: 'TabBarMenuAnchorView',
  TabBarScrollBindingView: 'TabBarScrollBindingView',
  TabBarStateObserverView: 'TabBarStateObserverView',
}));

jest.mock('@/frontend/utils/constants', () => ({
  get isLiquidGlassAvailable() {
    return mockLiquidGlass;
  },
}));

jest.mock('../../state', () => ({
  DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT: 56,
  DEFAULT_TAB_BAR_INLINE_METRICS: {
    minimized: false,
    orbLeadingExtent: 0,
    orbCenterFromBottom: 0,
    orbHeight: 0,
  },
  useIsTabBarMinimizeLocked: () => mockIsTabBarMinimizeLocked,
  useNavigationShellActions: () => ({
    navigateToDestination: mockNavigateToDestination,
    reorderMiddleTab: mockReorderMiddleTab,
    reportDockHeight: mockReportDockHeight,
    reportTabBarInlineMetrics: mockReportTabBarInlineMetrics,
    unpinTabFromDock: mockUnpinTabFromDock,
  }),
  useNavigationShellLayout: () => ({ pinnedTabs: mockPinnedTabs, shellMode: mockShellMode }),
  useNavigationShellVisibility: () => ({ isDockVisible: mockIsDockVisible }),
}));

jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => ['#101010', '#f0f0f0'],
}));

jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: mockTheme }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('MainTabsNavigator on iOS', () => {
  let renderer: ReactTestRenderer;

  function host() {
    return renderer.root.findByType('NativeTabsHost' as never);
  }

  function screens() {
    return host().findAllByType('NativeTabsScreen' as never);
  }

  function menuAnchor() {
    return renderer.root.findByType('TabBarMenuAnchorView' as never);
  }

  function update() {
    act(() => renderer.update(<MainTabsNavigator />));
  }

  function select(id: NavTabId, provenance: number, origin: 'user' | 'programmatic-js') {
    act(() => {
      host().props.onTabSelected({
        nativeEvent: {
          selectedScreenKey: getNavStackRoute(id),
          provenance,
          actionOrigin: origin,
        },
      });
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockPinnedTabs = ['agents'];
    mockShellMode = 'compact-dock';
    mockIsDockVisible = true;
    mockIsTabBarMinimizeLocked = false;
    mockFocusedTab = 'chat';
    mockTheme = 'dark';
    mockLiquidGlass = false;
    act(() => {
      renderer = create(<MainTabsNavigator />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  test('keeps all routes in the history router and mounts only the focused route on launch', () => {
    expect(mockNavigatorProps).toHaveBeenCalledWith(
      expect.objectContaining({
        backBehavior: 'history',
        UNSTABLE_router: mainTabsRouterOverride,
        children: routeIds.map((id) =>
          expect.objectContaining({ props: { name: getNavStackRoute(id) } }),
        ),
      }),
    );
    expect(screens().map(({ props }) => props.screenKey)).toEqual(['(chat)', 'agents', 'more']);
    expect(renderer.root.findAllByProps({ testID: 'route-chat' })).not.toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'route-agents' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'route-more' })).toHaveLength(0);
  });

  test('uses icon-only UIKit templates and lets the system apply theme and scroll insets', () => {
    mockPinnedTabs = ['agents', 'devices', 'files'];
    update();
    expect(host().props).toMatchObject({
      colorScheme: 'dark',
      nativeContainerStyle: { backgroundColor: '#101010' },
      tabBarHidden: false,
      ios: {
        tabBarControllerMode: 'tabBar',
        tabBarHiddenAnimationEnabled: true,
        tabBarMinimizeBehavior: 'never',
        tabBarTintColor: '#f0f0f0',
      },
    });
    const visibleTabs = ['chat', 'agents', 'devices', 'files', 'more'] as const;
    expect(screens().map(({ props }) => props.screenKey)).toEqual(
      visibleTabs.map(getNavStackRoute),
    );
    for (const [index, id] of visibleTabs.entries()) {
      expect(screens()[index].props).toMatchObject({
        tabBarItemTestID: `floating-nav-tab-${id}`,
        title: '',
        ios: {
          icon: {
            type: 'imageSource',
            imageSource: navTabBarIcons[id].icon,
            renderingMode: 'template',
          },
          selectedIcon: {
            type: 'imageSource',
            imageSource: navTabBarIcons[id].selectedIcon,
            renderingMode: 'template',
          },
          overrideScrollViewContentInsetAdjustmentBehavior: false,
        },
        specialEffects: { repeatedTabSelection: { popToRoot: false, scrollToTop: false } },
      });
    }
    const devices = screens().find(({ props }) => props.screenKey === 'devices');
    expect(devices?.props.tabBarItemAccessibilityLabel).toBe('settings.deviceConnections.title');
    mockTheme = 'light';
    update();
    expect(host().props.colorScheme).toBe('light');
  });

  test('attaches native tab bar context menu actions only for customizable pinned tabs', () => {
    expect(menuAnchor().props.enabled).toBe(true);
    expect(menuAnchor().props.items).toEqual([]);

    mockPinnedTabs = ['agents', 'plugins', 'files'];
    update();
    expect(menuAnchor().props.items).toEqual([
      {
        screenKey: 'agents',
        actions: [{ id: 'move-right', title: 'navigation.moveRight' }],
      },
      {
        screenKey: 'plugins',
        actions: [
          { id: 'move-left', title: 'navigation.moveLeft' },
          { id: 'move-right', title: 'navigation.moveRight' },
          { destructive: true, id: 'unpin', title: 'navigation.unpinFromDock' },
        ],
      },
      {
        screenKey: 'library',
        actions: [
          { id: 'move-left', title: 'navigation.moveLeft' },
          { destructive: true, id: 'unpin', title: 'navigation.unpinFromDock' },
        ],
      },
    ]);

    act(() => {
      menuAnchor().props.onAction({ actionId: 'move-left', screenKey: 'plugins' });
      menuAnchor().props.onAction({ actionId: 'move-right', screenKey: 'plugins' });
      menuAnchor().props.onAction({ actionId: 'unpin', screenKey: 'library' });
      menuAnchor().props.onAction({ actionId: 'unpin', screenKey: '(chat)' });
    });

    expect(mockReorderMiddleTab.mock.calls).toEqual([
      ['plugins', 0],
      ['plugins', 2],
    ]);
    expect(mockUnpinTabFromDock.mock.calls).toEqual([['files']]);

    mockFocusedTab = 'more';
    update();
    expect(
      screens()
        .find(({ props }) => props.screenKey === 'more')
        ?.findAllByType('TabBarMenuAnchorView' as never),
    ).toHaveLength(1);
    expect(
      screens()
        .find(({ props }) => props.screenKey === '(chat)')
        ?.findAllByType('TabBarMenuAnchorView' as never),
    ).toHaveLength(0);

    mockIsDockVisible = false;
    update();
    expect(menuAnchor().props.enabled).toBe(false);
  });

  test('keeps the host and retained tabs mounted when pinning, reordering and unpinning', () => {
    const originalHost = host();
    const chat = renderer.root.findAllByProps({ testID: 'route-chat' })[0];
    mockFocusedTab = 'agents';
    update();
    const agents = renderer.root.findAllByProps({ testID: 'route-agents' })[0];

    mockFocusedTab = 'devices';
    for (const [pinnedTabs, stackRoutes, selected] of [
      [['agents', 'devices'], ['(chat)', 'agents', 'devices', 'more'], 'devices'],
      [['devices', 'agents'], ['(chat)', 'devices', 'agents', 'more'], 'devices'],
      [['agents'], ['(chat)', 'agents', 'more'], 'more'],
    ] as const) {
      mockPinnedTabs = [...pinnedTabs];
      update();
      expect(host()).toBe(originalHost);
      expect(screens().map(({ props }) => props.screenKey)).toEqual(stackRoutes);
      expect(host().props.navStateRequest.selectedScreenKey).toBe(selected);
      expect(renderer.root.findAllByProps({ testID: 'route-chat' })[0]).toBe(chat);
      expect(renderer.root.findAllByProps({ testID: 'route-agents' })[0]).toBe(agents);
    }
  });

  test('keeps unpinned stacks under More and forwards repeated More taps without echoing JS selections', () => {
    mockFocusedTab = 'more';
    update();
    mockFocusedTab = 'plugins';
    update();
    const more = screens().find(({ props }) => props.screenKey === 'more')!;
    const container = more.findByType('ScreenContainer' as never);
    const [pluginsScreen, moreScreen] = container.findAllByType('Screen' as never);

    expect(host().props.navStateRequest.selectedScreenKey).toBe('more');
    expect(pluginsScreen.props.activityState).toBe(2);
    expect(pluginsScreen.findAllByProps({ testID: 'route-plugins' })).not.toHaveLength(0);
    expect(moreScreen.props.activityState).toBe(0);

    select('more', 1, 'user');
    expect(mockNavigateToDestination).toHaveBeenLastCalledWith('more');
    mockFocusedTab = 'more';
    update();
    expect(pluginsScreen.props.activityState).toBe(0);
    expect(moreScreen.props.activityState).toBe(2);

    select('agents', 2, 'user');
    expect(mockNavigateToDestination).toHaveBeenLastCalledWith('agents');
    mockFocusedTab = 'agents';
    update();
    select('agents', 3, 'programmatic-js');
    expect(host().props.navStateRequest).toEqual({
      selectedScreenKey: 'agents',
      baseProvenance: 3,
    });
    expect(mockNavigateToDestination).toHaveBeenCalledTimes(2);

    act(() => host().props.onTabSelectionRejected({ nativeEvent: { provenance: 4 } }));
    mockFocusedTab = 'chat';
    update();
    expect(host().props.navStateRequest).toEqual({
      selectedScreenKey: '(chat)',
      baseProvenance: 4,
    });
  });

  test('only measures positive extra insets on the visible compact tab', () => {
    const getObservers = () => renderer.root.findAllByType('SafeAreaListener' as never);
    expect(getObservers()).toHaveLength(1);
    const observe = getObservers()[0].props.onChange;
    observe({ insets: { bottom: 89.8 } });
    observe({ insets: { bottom: 34 } });
    observe({ insets: { bottom: 30 } });
    expect(mockReportDockHeight.mock.calls).toEqual([[56]]);

    for (const mode of ['wide-rail', 'vertical-rail', 'compact-dock'] as const) {
      mockShellMode = mode;
      mockIsDockVisible = false;
      update();
      expect(host().props.tabBarHidden).toBe(true);
      expect(getObservers()).toHaveLength(0);
      observe({ insets: { bottom: 105 } });
    }
    expect(mockReportDockHeight).toHaveBeenCalledTimes(1);
  });

  test('integrates iOS 26 per-tab minimizeBehavior, scroll binding, observer, and minimize lock', () => {
    mockLiquidGlass = true;
    update();

    expect(host().props.ios).toMatchObject({
      tabBarMinimizeBehavior: 'onScrollDown',
    });
    expect(host().props.ios.bottomAccessory).toBeUndefined();
    const stateObserver = renderer.root.findByType('TabBarStateObserverView' as never);
    expect(stateObserver.props.enabled).toBe(true);
    expect(stateObserver.props.outerBottomInset).toBe(34);
    act(() => {
      stateObserver.props.onStateChange({
        minimized: true,
        orbLeadingExtent: 83,
        orbCenterFromBottom: 52,
        orbHeight: 62,
      });
    });
    expect(mockReportTabBarInlineMetrics).toHaveBeenLastCalledWith({
      minimized: true,
      orbLeadingExtent: 83,
      orbCenterFromBottom: 52,
      orbHeight: 62,
    });

    const observer = renderer.root.findByType('SafeAreaListener' as never);
    // Transient minimized heights below threshold are ignored; canonical 56pt height is recorded.
    observer.props.onChange({ insets: { bottom: 68 } });
    observer.props.onChange({ insets: { bottom: 90 } });
    expect(mockReportDockHeight.mock.calls).toEqual([[56]]);
    // Chat scroll binding lives inside MessageList, not duplicated on Tabs.Screen.
    expect(renderer.root.findAllByType('TabBarScrollBindingView' as never)).toHaveLength(0);

    // Locking minimize (e.g. non-empty draft or empty chat) sets never and resets inline metrics.
    mockIsTabBarMinimizeLocked = true;
    update();
    expect(host().props.ios.tabBarMinimizeBehavior).toBe('never');
    expect(renderer.root.findByType('TabBarStateObserverView' as never).props.enabled).toBe(false);
    expect(mockReportTabBarInlineMetrics).toHaveBeenLastCalledWith({
      minimized: false,
      orbLeadingExtent: 0,
      orbCenterFromBottom: 0,
      orbHeight: 0,
    });
    mockIsTabBarMinimizeLocked = false;

    // Content tabs enable onScrollDown minimization and mount TabBarScrollBindingView.
    mockFocusedTab = 'agents';
    update();
    expect(host().props.ios.tabBarMinimizeBehavior).toBe('onScrollDown');
    expect(renderer.root.findAllByType('TabBarScrollBindingView' as never)).toHaveLength(1);

    // Canvas tab never minimizes UIKit's tab bar.
    mockPinnedTabs = ['drawings'];
    mockFocusedTab = 'drawings';
    update();
    expect(host().props.ios.tabBarMinimizeBehavior).toBe('never');
  });
});
