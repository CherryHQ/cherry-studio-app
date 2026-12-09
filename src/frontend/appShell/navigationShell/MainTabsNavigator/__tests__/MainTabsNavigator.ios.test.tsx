import type { ComponentType, ReactNode } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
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
let mockRoutes: { key: string; name: string; state?: unknown }[] = routeIds.map((id) => ({
  name: getNavStackRoute(id),
  key: id,
}));
const mockDescriptors = Object.fromEntries(
  mockRoutes.map(({ key }) => [key, { render: () => <View testID={`route-${key}`} /> }]),
);
const mockBack = jest.fn();
const mockInvokeLocalBackHandler = jest.fn(() => true);
const mockNavigateToDestination = jest.fn();
const mockReorderMiddleTab = jest.fn();
const mockReportDockHeight = jest.fn();
const mockReportTabBarInlineMetrics = jest.fn();
const mockUnpinTabFromDock = jest.fn();
const mockNavigatorProps = jest.fn();
let mockPinnedTabs: NavigationShellLayoutState['pinnedTabs'];
let mockShellMode: NavigationShellLayoutState['shellMode'];
let mockIsDockVisible: boolean;
let mockIsShellNavVisible: boolean;
let mockHasLocalEdgeBack: boolean;
let mockIsTabBarMinimizeLocked: boolean;
let mockFocusedTab: NavTabId;
let mockRouterHistory: { key: string; type: 'route' }[] | undefined;
let mockTheme: 'light' | 'dark';
let mockLiquidGlass = false;
let mockReducedMotion = false;

jest.mock('@cherrystudio/ui/motion', () => ({
  spring: { settle: { damping: 31.5, mass: 1, stiffness: 248 } },
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: jest.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args),
  ),
}));

jest.mock('react-native-gesture-handler', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Gesture: {
      Pan: () => {
        const config: Record<string, unknown> = {};
        const handlers: Record<string, (...args: unknown[]) => void> = {};
        const gesture = {
          config,
          handlers,
          activeOffsetX(value: unknown) {
            config.activeOffsetX = value;
            return gesture;
          },
          enabled(value: boolean) {
            config.enabled = value;
            return gesture;
          },
          failOffsetX(value: unknown) {
            config.failOffsetX = value;
            return gesture;
          },
          failOffsetY(value: unknown) {
            config.failOffsetY = value;
            return gesture;
          },
          hitSlop(value: unknown) {
            config.hitSlop = value;
            return gesture;
          },
          maxPointers(value: number) {
            config.maxPointers = value;
            return gesture;
          },
          onEnd(fn: (...args: unknown[]) => void) {
            handlers.onEnd = fn;
            return gesture;
          },
          onFinalize(fn: (...args: unknown[]) => void) {
            handlers.onFinalize = fn;
            return gesture;
          },
          onStart(fn: (...args: unknown[]) => void) {
            handlers.onStart = fn;
            return gesture;
          },
          onUpdate(fn: (...args: unknown[]) => void) {
            handlers.onUpdate = fn;
            return gesture;
          },
        };
        return gesture;
      },
    },
    GestureDetector: ({ children, gesture }: { children?: ReactNode; gesture: unknown }) =>
      createElement('GestureDetector', { gesture }, children),
  };
});

jest.mock('react-native-reanimated', () => {
  const { createElement, useRef } = jest.requireActual('react');
  return {
    __esModule: true,
    cancelAnimation: jest.fn(),
    default: {
      View: ({ children, ...props }: { children?: ReactNode }) =>
        createElement('AnimatedView', props, children),
    },
    useAnimatedStyle: (updater: () => unknown) => updater(),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: <T,>(initialValue: T) => {
      const ref = useRef(null as unknown);
      if (ref.current === null) {
        let current = initialValue;
        ref.current = {
          get: () => current,
          set: (next: T) => {
            current = next;
          },
          get value() {
            return current;
          },
          set value(next: T) {
            current = next;
          },
        };
      }
      return ref.current;
    },
    withSpring: jest.fn(
      (toValue: number, _config: unknown, callback?: (finished: boolean) => void) => {
        callback?.(true);
        return toValue;
      },
    ),
  };
});

jest.mock('expo-router', () => ({
  TabRouter: jest.fn(),
  createStandardRouterNavigator: (
    Content: ComponentType<{
      actions: { back: jest.Mock; navigate: jest.Mock };
      descriptors: typeof mockDescriptors;
      routerHistory?: { key: string; type: 'route' }[];
      state: { index: number; routes: typeof mockRoutes };
    }>,
    _router: unknown,
    options?: {
      createProps?: (deps: { state: { history?: { key: string; type: 'route' }[] } }) => {
        routerHistory?: { key: string; type: 'route' }[];
      };
    },
  ) =>
    Object.assign(
      (props: object) => {
        mockNavigatorProps(props);
        const derived = options?.createProps?.({ state: { history: mockRouterHistory } }) ?? {};
        return (
          <Content
            actions={{ back: mockBack, navigate: jest.fn() }}
            descriptors={mockDescriptors}
            routerHistory={derived.routerHistory}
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
  useHasLocalEdgeBack: () => mockHasLocalEdgeBack,
  useIsTabBarMinimizeLocked: () => mockIsTabBarMinimizeLocked,
  useNavigationShellActions: () => ({
    invokeLocalBackHandler: mockInvokeLocalBackHandler,
    navigateToDestination: mockNavigateToDestination,
    reorderMiddleTab: mockReorderMiddleTab,
    reportDockHeight: mockReportDockHeight,
    reportTabBarInlineMetrics: mockReportTabBarInlineMetrics,
    unpinTabFromDock: mockUnpinTabFromDock,
  }),
  useNavigationShellLayout: () => ({ pinnedTabs: mockPinnedTabs, shellMode: mockShellMode }),
  useNavigationShellVisibility: () => ({
    isDockVisible: mockIsDockVisible,
    isShellNavVisible: mockIsShellNavVisible,
  }),
}));

jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => ['#101010', '#f0f0f0', '#000000'],
}));

jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: mockTheme }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('MainTabsNavigator on iOS', () => {
  let renderer: ReactTestRenderer;
  let reduceMotionListener: ((enabled: boolean) => void) | undefined;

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
    mockRoutes = routeIds.map((id) => ({ name: getNavStackRoute(id), key: id }));
    mockPinnedTabs = ['agents'];
    mockShellMode = 'compact-dock';
    mockIsDockVisible = true;
    mockIsShellNavVisible = true;
    mockHasLocalEdgeBack = false;
    mockIsTabBarMinimizeLocked = false;
    mockFocusedTab = 'chat';
    mockRouterHistory = [{ key: 'chat', type: 'route' }];
    mockTheme = 'dark';
    mockLiquidGlass = false;
    mockReducedMotion = false;
    reduceMotionListener = undefined;
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockImplementation(() => Promise.resolve(mockReducedMotion));
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
      event: string,
      listener: (enabled: boolean) => void,
    ) => {
      if (event === 'reduceMotionChanged') {
        reduceMotionListener = listener;
      }
      return { remove: jest.fn() };
    }) as never);
    act(() => {
      renderer = create(<MainTabsNavigator />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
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
    const [moreScreen, pluginsScreen] = container.findAllByType('Screen' as never);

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
      tabBarMinimizeBehavior: 'onScrollUp',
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

  test('supports leading-edge swipe-back on unpinned modules over More, cross-tab pushes, and local back handlers', () => {
    type GestureMock = {
      config: { enabled?: boolean; hitSlop?: unknown };
      handlers: {
        onEnd?: (event: { translationX: number; velocityX: number }, success: boolean) => void;
        onFinalize?: () => void;
        onStart?: () => void;
        onUpdate?: (event: { translationX: number }) => void;
      };
    };

    const selectedDetectorGesture = (screenKey: string): GestureMock => {
      const targetScreen = screens().find(({ props }) => props.screenKey === screenKey)!;
      return targetScreen.findByType('GestureDetector' as never).props.gesture as GestureMock;
    };

    // Top-level pinned/root tabs keep edge-back disabled so drawer swipe stays intact,
    // and each Tabs.Screen owns a distinct Gesture.Pan() instance so Worklets never shares handlerTags.
    expect(selectedDetectorGesture('(chat)').config.enabled).toBe(false);
    expect(selectedDetectorGesture('(chat)')).not.toBe(selectedDetectorGesture('agents'));
    expect(selectedDetectorGesture('agents')).not.toBe(selectedDetectorGesture('more'));

    mockFocusedTab = 'agents';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();
    expect(selectedDetectorGesture('agents').config.enabled).toBe(false);

    // Unpinned module opened from More enables edge-back, reveals More underneath on drag, and pops on commit.
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();
    expect(selectedDetectorGesture('more').config.enabled).toBe(false);

    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    const pluginsGesture = selectedDetectorGesture('more');
    expect(pluginsGesture.config.enabled).toBe(true);
    expect(pluginsGesture.config.hitSlop).toEqual({ left: 0, width: 32 });
    expect(pluginsGesture.handlers.onFinalize).toBeUndefined();

    const moreContainer = screens()
      .find(({ props }) => props.screenKey === 'more')!
      .findByType('ScreenContainer' as never);
    expect(moreContainer.findAllByType('Screen' as never)[0].props.activityState).toBe(0);

    // Cancelled drag preserves release velocity in a single spring and hides More again.
    act(() => {
      pluginsGesture.handlers.onStart?.();
    });
    expect(moreContainer.findAllByType('Screen' as never)[0].props.activityState).toBe(1);
    jest.mocked(withSpring).mockClear();
    act(() => {
      pluginsGesture.handlers.onUpdate?.({ translationX: 40 });
      pluginsGesture.handlers.onEnd?.({ translationX: 40, velocityX: -120 }, true);
    });
    expect(withSpring).toHaveBeenCalledTimes(1);
    expect(withSpring).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ velocity: -120 }),
      expect.any(Function),
    );
    expect(moreContainer.findAllByType('Screen' as never)[0].props.activityState).toBe(0);
    expect(mockBack).not.toHaveBeenCalled();

    act(() => {
      pluginsGesture.handlers.onStart?.();
    });
    expect(moreContainer.findAllByType('Screen' as never)[0].props.activityState).toBe(1);

    act(() => {
      pluginsGesture.handlers.onUpdate?.({ translationX: 160 });
      pluginsGesture.handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
    });
    expect(mockBack).toHaveBeenCalledTimes(1);

    // Cross-tab entry on a pinned tab restores edge-back.
    mockFocusedTab = 'agents';
    mockRoutes = mockRoutes.map((route) =>
      route.key === 'agents'
        ? {
            ...route,
            state: {
              crossTabReturnEntries: [{ key: 'agents-edit', ownRoute: true }],
              index: 1,
              routes: [
                { key: 'agents-index', name: 'index' },
                { key: 'agents-edit', name: '[agentId]/edit' },
              ],
              type: 'stack',
            },
          }
        : route,
    );
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();
    const crossTabGesture = selectedDetectorGesture('agents');
    expect(crossTabGesture.config.enabled).toBe(true);

    // Active local edge-back handler takes priority over tab-back.
    mockHasLocalEdgeBack = true;
    update();
    const localGesture = selectedDetectorGesture('agents');
    expect(localGesture.config.enabled).toBe(true);
    act(() => {
      localGesture.handlers.onStart?.();
      localGesture.handlers.onEnd?.({ translationX: 140, velocityX: 0 }, true);
    });
    expect(mockInvokeLocalBackHandler).toHaveBeenCalledTimes(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  test('clears underlay reveal on commit, ignores stale queued commits after tab switches, and follows live Reduce Motion changes', () => {
    type GestureMock = {
      handlers: {
        onEnd?: (event: { translationX: number; velocityX: number }, success: boolean) => void;
        onStart?: () => void;
        onUpdate?: (event: { translationX: number }) => void;
      };
    };

    const moreDetectorGesture = (): GestureMock =>
      screens()
        .find(({ props }) => props.screenKey === 'more')!
        .findByType('GestureDetector' as never).props.gesture as GestureMock;
    const moreScreenAtRoot = () =>
      screens()
        .find(({ props }) => props.screenKey === 'more')!
        .findByType('ScreenContainer' as never)
        .findAllByType('Screen' as never)[0];

    // Re-entering the same module after a committed swipe-back must not resurrect More at activityState=1.
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();

    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();

    act(() => {
      moreDetectorGesture().handlers.onStart?.();
    });
    expect(moreScreenAtRoot().props.activityState).toBe(1);

    act(() => {
      moreDetectorGesture().handlers.onUpdate?.({ translationX: 160 });
      moreDetectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
    });
    expect(mockBack).toHaveBeenCalledTimes(1);

    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();

    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    expect(moreScreenAtRoot().props.activityState).toBe(0);

    // A stale queued commit callback from an earlier gesture must bail out after switching tabs.
    mockBack.mockClear();
    act(() => {
      moreDetectorGesture().handlers.onStart?.();
    });
    let queuedCommit: (() => void) | undefined;
    jest
      .mocked(scheduleOnRN)
      .mockImplementationOnce((callback: (...args: unknown[]) => void, ...args: unknown[]) => {
        queuedCommit = () => callback(...args);
      });
    act(() => {
      moreDetectorGesture().handlers.onUpdate?.({ translationX: 160 });
      moreDetectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
    });
    expect(queuedCommit).toBeDefined();

    mockFocusedTab = 'agents';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();

    act(() => {
      queuedCommit?.();
    });
    expect(mockBack).not.toHaveBeenCalled();

    // Toggling Reduce Motion while mounted disables exit spring animation on subsequent edge-backs.
    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    act(() => {
      reduceMotionListener?.(true);
    });
    jest.mocked(withSpring).mockClear();
    mockBack.mockClear();
    act(() => {
      moreDetectorGesture().handlers.onStart?.();
      moreDetectorGesture().handlers.onUpdate?.({ translationX: 160 });
      moreDetectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
    });
    expect(withSpring).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
