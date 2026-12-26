import type { ComponentType, ReactNode } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { getNavStackRoute, NAV_DESTINATION_IDS, type NavTabId } from '../../dockTabs';
import { mainTabsRouterOverride } from '../../mainTabsRouter';
import type { NavigationShellLayoutState } from '../../state';
import { MainTabsNavigator } from '../MainTabsNavigator.ios';

const routeIds = NAV_DESTINATION_IDS.filter((id) => id !== 'settings');
let mockRoutes: { key: string; name: string; state?: unknown }[] = routeIds.map((id) => ({
  name: getNavStackRoute(id),
  key: id,
}));
const mockDescriptors = Object.fromEntries(
  mockRoutes.map(({ key }) => [key, { render: () => <View testID={`route-${key}`} /> }]),
);
const mockBack = jest.fn();
const mockInvokeLocalBackHandler = jest.fn(() => true);
const mockNavigatorProps = jest.fn();
let mockPinnedTabs: NavigationShellLayoutState['pinnedTabs'];
let mockShellMode: NavigationShellLayoutState['shellMode'];
let mockIsShellNavVisible: boolean;
let mockHasLocalEdgeBack: boolean;
let mockFocusedTab: NavTabId;
let mockRouterHistory: { key: string; type: 'route' }[] | undefined;
let mockReducedMotion = false;
let mockNativeGlass = false;
let mockDescriptorRenderFactory: ((key: string) => () => ReactNode) | undefined;

jest.mock('@test/cherry-ui/use-glass-capabilities', () => ({
  useNativeLiquidGlass: () => mockNativeGlass,
}));

jest.mock('react-native-worklets', () => ({
  // Clone arrays like Worklets' SerializableArray so tests catch accidental reference checks.
  scheduleOnRN: jest.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args.map((arg) => (Array.isArray(arg) ? [...arg] : arg))),
  ),
  scheduleOnUI: jest.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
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
    Easing: jest.requireActual('react-native').Easing,
    cancelAnimation: jest.fn(),
    ReduceMotion: { Never: 'never' },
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
    withTiming: jest.fn(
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
      descriptors: Record<string, { render: () => ReactNode }>;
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
        const descriptors = mockDescriptorRenderFactory
          ? Object.fromEntries(
              mockRoutes.map(({ key }) => [key, { render: mockDescriptorRenderFactory!(key) }]),
            )
          : mockDescriptors;
        const clonedRoutes = mockDescriptorRenderFactory
          ? mockRoutes.map((route) => ({ ...route }))
          : mockRoutes;
        return (
          <Content
            actions={{ back: mockBack, navigate: jest.fn() }}
            descriptors={descriptors}
            routerHistory={derived.routerHistory}
            state={{
              index: clonedRoutes.findIndex(({ key }) => key === mockFocusedTab),
              routes: clonedRoutes,
            }}
          />
        );
      },
      { Screen: () => null },
    ),
}));

jest.mock('react-native-screens', () => ({
  ScreenContainer: 'ScreenContainer',
  Screen: 'Screen',
}));

jest.mock('../../state', () => ({
  useHasLocalEdgeBack: () => mockHasLocalEdgeBack,
  useNavigationShellActions: () => ({
    invokeLocalBackHandler: mockInvokeLocalBackHandler,
  }),
  useNavigationShellLayout: () => ({ pinnedTabs: mockPinnedTabs, shellMode: mockShellMode }),
  useNavigationShellVisibility: () => ({
    isShellNavVisible: mockIsShellNavVisible,
  }),
}));

jest.mock('uniwind', () => ({
  useCSSVariable: () => ['#101010', '#000000'],
}));

describe('MainTabsNavigator on iOS', () => {
  let renderer: ReactTestRenderer;
  let reduceMotionListener: ((enabled: boolean) => void) | undefined;

  type GestureMock = {
    config: { enabled?: boolean; hitSlop?: unknown };
    handlers: {
      onEnd?: (event: { translationX: number; velocityX: number }, success: boolean) => void;
      onFinalize?: () => void;
      onStart?: () => void;
      onUpdate?: (event: { translationX: number }) => void;
    };
  };

  function container() {
    return renderer.root.findByType('ScreenContainer' as never);
  }

  function screens() {
    return container().findAllByType('Screen' as never);
  }

  function detectorGesture(): GestureMock {
    return renderer.root.findByType('GestureDetector' as never).props.gesture as GestureMock;
  }

  function update() {
    act(() => renderer.update(<MainTabsNavigator />));
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    mockRoutes = routeIds.map((id) => ({ name: getNavStackRoute(id), key: id }));
    mockPinnedTabs = ['agents'];
    mockShellMode = 'compact-dock';
    mockIsShellNavVisible = true;
    mockHasLocalEdgeBack = false;
    mockFocusedTab = 'chat';
    mockRouterHistory = [{ key: 'chat', type: 'route' }];
    mockReducedMotion = false;
    mockNativeGlass = false;
    mockDescriptorRenderFactory = undefined;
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
    await act(async () => {
      renderer = create(<MainTabsNavigator />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
  });

  test('keeps all routes in the history router, mounts only visited screens, and avoids native UITabBar', () => {
    expect(mockNavigatorProps).toHaveBeenCalledWith(
      expect.objectContaining({
        backBehavior: 'history',
        UNSTABLE_router: mainTabsRouterOverride,
        children: routeIds.map((id) =>
          expect.objectContaining({ props: { name: getNavStackRoute(id) } }),
        ),
      }),
    );
    expect(screens()).toHaveLength(1);
    expect(screens()[0].props.activityState).toBe(2);
    expect(renderer.root.findAllByProps({ testID: 'route-chat' })).not.toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'route-agents' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'route-more' })).toHaveLength(0);
  });

  test('retains visited screens with More ordered underneath unpinned modules across switches and pin updates', () => {
    const chat = renderer.root.findAllByProps({ testID: 'route-chat' })[0];
    mockFocusedTab = 'agents';
    update();
    const agents = renderer.root.findAllByProps({ testID: 'route-agents' })[0];

    mockFocusedTab = 'more';
    update();
    mockFocusedTab = 'plugins';
    update();

    // More is ordered first inside ScreenContainer so it sits underneath unpinned module screens.
    const renderedScreens = screens();
    expect(renderedScreens.map((node) => node.findAllByType(View)[0].props.testID)).toEqual([
      'route-more',
      'route-chat',
      'route-agents',
      'route-plugins',
    ]);
    expect(renderedScreens[0].props.activityState).toBe(0);
    expect(renderedScreens[3].props.activityState).toBe(2);

    mockPinnedTabs = ['agents', 'devices'];
    update();
    expect(renderer.root.findAllByProps({ testID: 'route-chat' })[0]).toBe(chat);
    expect(renderer.root.findAllByProps({ testID: 'route-agents' })[0]).toBe(agents);
  });

  test('supports leading-edge swipe-back on unpinned modules over More, cross-tab pushes, and local back handlers', () => {
    // Top-level pinned/root tabs keep edge-back disabled so drawer swipe stays intact,
    // and every screen keeps its single permanent animated style mounted.
    expect(detectorGesture().config.enabled).toBe(false);
    expect(screens()[0].findByType('AnimatedView' as never).props.style[1]).toEqual({
      opacity: 1,
      transform: [{ translateX: 0 }],
    });

    mockFocusedTab = 'agents';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();
    expect(detectorGesture().config.enabled).toBe(false);
    expect(screens()[1].findByType('AnimatedView' as never).props.style[1]).toEqual({
      opacity: 1,
      transform: [{ translateX: 0 }],
    });

    // Unpinned module opened from More enables edge-back, attaches foreground transform,
    // reveals More underneath with underlay transform on drag, and pops on commit.
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();
    expect(detectorGesture().config.enabled).toBe(false);

    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    expect(detectorGesture().config.enabled).toBe(true);
    expect(screens()[3].findByType('AnimatedView' as never).props.style[1]).toEqual({
      opacity: 1,
      transform: [{ translateX: 0 }],
    });
    expect(detectorGesture().config.hitSlop).toEqual({ left: 0, width: 32 });
    expect(detectorGesture().handlers.onFinalize).toBeUndefined();

    expect(screens()[0].props.activityState).toBe(0);

    // Cancelled drag preserves release velocity in a single spring and hides More again.
    act(() => {
      detectorGesture().handlers.onStart?.();
    });
    expect(screens()[0].props.activityState).toBe(1);
    jest.mocked(withSpring).mockClear();
    act(() => {
      detectorGesture().handlers.onUpdate?.({ translationX: 40 });
      detectorGesture().handlers.onEnd?.({ translationX: 40, velocityX: -120 }, true);
    });
    expect(withSpring).toHaveBeenCalledTimes(1);
    expect(withSpring).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ velocity: -120, reduceMotion: 'never' }),
      expect.any(Function),
    );
    expect(screens()[0].props.activityState).toBe(0);
    expect(mockBack).not.toHaveBeenCalled();

    act(() => {
      detectorGesture().handlers.onStart?.();
    });
    expect(screens()[0].props.activityState).toBe(1);

    act(() => {
      detectorGesture().handlers.onUpdate?.({ translationX: 160 });
      detectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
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
    expect(detectorGesture().config.enabled).toBe(true);

    // Active local edge-back handler takes priority over tab-back.
    mockHasLocalEdgeBack = true;
    update();
    expect(detectorGesture().config.enabled).toBe(true);
    act(() => {
      detectorGesture().handlers.onStart?.();
      detectorGesture().handlers.onEnd?.({ translationX: 140, velocityX: 0 }, true);
    });
    expect(mockInvokeLocalBackHandler).toHaveBeenCalledTimes(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  test('clears underlay reveal on commit, ignores stale queued commits after tab switches, and follows live Reduce Motion changes', () => {
    const moreScreenAtRoot = () => screens()[0];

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
      detectorGesture().handlers.onStart?.();
    });
    expect(moreScreenAtRoot().props.activityState).toBe(1);

    act(() => {
      detectorGesture().handlers.onUpdate?.({ translationX: 160 });
      detectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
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
      detectorGesture().handlers.onStart?.();
    });
    let queuedCommit: (() => void) | undefined;
    jest
      .mocked(scheduleOnRN)
      .mockImplementationOnce((callback: (...args: unknown[]) => void, ...args: unknown[]) => {
        queuedCommit = () => callback(...args);
      });
    act(() => {
      detectorGesture().handlers.onUpdate?.({ translationX: 160 });
      detectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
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
      detectorGesture().handlers.onStart?.();
      detectorGesture().handlers.onUpdate?.({ translationX: 160 });
      detectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
    });
    expect(withSpring).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  test('skips re-rendering untouched inactive screens when fresh descriptor render closures are created across tab switches', () => {
    const renderCalls: Record<string, number> = {};
    mockDescriptorRenderFactory = (key) => () => {
      renderCalls[key] = (renderCalls[key] ?? 0) + 1;
      return <View testID={`dynamic-route-${key}-${renderCalls[key]}`} />;
    };

    // Visit chat -> agents -> more so chat becomes an untouched inactive screen (activityState === 0).
    mockFocusedTab = 'chat';
    update();
    mockFocusedTab = 'agents';
    update();
    mockFocusedTab = 'more';
    update();

    const chatCallsAfterBlur = renderCalls.chat;
    expect(chatCallsAfterBlur).toBeGreaterThan(0);

    // Switch back and forth between agents and more while descriptors recreate fresh closures.
    mockFocusedTab = 'agents';
    update();
    mockFocusedTab = 'more';
    update();
    mockFocusedTab = 'agents';
    update();

    expect(renderCalls.chat).toBe(chatCallsAfterBlur);

    // Focusing chat again (activityState: 0 -> 2) immediately invokes its latest render closure.
    mockFocusedTab = 'chat';
    update();
    expect(renderCalls.chat).toBe(chatCallsAfterBlur + 1);
  });

  test('keeps glass opaque on the first frame when revisiting chat and drawings', () => {
    mockNativeGlass = true;
    mockPinnedTabs = ['drawings'];
    for (const tab of ['drawings', 'chat', 'drawings'] as const) {
      mockFocusedTab = tab;
      update();
      const focused = screens().find((screen) => screen.props.activityState === 2)!;
      expect(focused.findByType('AnimatedView' as never).props.style[1].opacity).toBe(1);
      expect(screens().filter((screen) => screen.props.activityState === 0)).toHaveLength(1);
    }
    expect(withTiming).not.toHaveBeenCalled();
  });

  test('preserves glass on More slides and skips their reduced-motion fade', () => {
    mockNativeGlass = true;
    mockFocusedTab = 'more';
    update();
    let finishPush: (() => void) | undefined;
    jest
      .mocked(scheduleOnRN)
      .mockImplementationOnce((callback: (...args: unknown[]) => void, ...args: unknown[]) => {
        finishPush = () => callback(...args);
      });
    mockFocusedTab = 'plugins';
    update();
    const entering = screens().find((screen) => screen.props.activityState === 2)!;
    const firstFrame = entering.findByType('AnimatedView' as never).props.style[1];
    expect(firstFrame.opacity).toBe(1);
    expect(Math.abs(firstFrame.transform[0].translateX)).toBeGreaterThan(0);
    expect(withTiming).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ duration: 250 }),
      expect.any(Function),
    );

    act(() => finishPush?.());
    act(() => reduceMotionListener?.(true));
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'more';
    update();
    expect(withTiming).not.toHaveBeenCalled();
    expect(screens()[0].props.activityState).toBe(2);
    expect(screens()[0].findByType('AnimatedView' as never).props.style[1].opacity).toBe(1);
  });

  test('runs peer fade on dock switches, horizontal slides on More <-> unpinned, skips replay after edge-back, and snaps fade under Reduce Motion', () => {
    const manualTimingCallbacks: ((finished: boolean) => void)[] = [];
    jest.mocked(withTiming).mockImplementation(((
      toValue: unknown,
      _config: unknown,
      callback?: (finished: boolean) => void,
    ) => {
      if (callback) manualTimingCallbacks.push(callback);
      return callback ? `IN_FLIGHT_TO_${String(toValue)}` : toValue;
    }) as typeof withTiming);

    // Peer fade: chat -> agents keeps chat attached at activityState=1 until fade completes.
    mockFocusedTab = 'agents';
    update();
    expect(screens().map((node) => node.props.activityState)).toEqual([1, 2]);
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });
    expect(screens().map((node) => node.props.activityState)).toEqual([0, 2]);

    // More -> Plugins plays horizontal push slide (More stays at activityState=1 with scrim).
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });

    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    expect(screens()[0].props.activityState).toBe(1);
    expect(screens()[3].props.activityState).toBe(2);
    // Exiting More underlay must disable pointer events while Plugins is focused on top.
    expect(screens()[0].props.pointerEvents).toBe('none');
    expect(screens()[3].props.pointerEvents).toBe('auto');
    // P1-1: During programmatic push-in, Plugins must read translateX (not dragOffset=0).
    update();
    expect(
      screens()[3].findByType('AnimatedView' as never).props.style[1].transform[0].translateX,
    ).toBe('IN_FLIGHT_TO_0');
    expect(withTiming).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ duration: 250, reduceMotion: 'never' }),
      expect.any(Function),
    );
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });
    expect(screens()[0].props.activityState).toBe(0);

    // Programmatic Plugins -> More back plays horizontal pop slide.
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();
    expect(screens()[0].props.activityState).toBe(2);
    expect(screens()[3].props.activityState).toBe(1);
    expect(screens()[0].props.pointerEvents).toBe('auto');
    expect(screens()[3].props.pointerEvents).toBe('none');
    expect(withTiming).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ duration: 250, reduceMotion: 'never' }),
      expect.any(Function),
    );
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });
    expect(screens()[3].props.activityState).toBe(0);

    // Interactive edge-back commit skips programmatic pop replay.
    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });
    act(() => {
      detectorGesture().handlers.onStart?.();
      detectorGesture().handlers.onUpdate?.({ translationX: 160 });
      detectorGesture().handlers.onEnd?.({ translationX: 180, velocityX: 600 }, true);
    });
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();
    expect(withTiming).not.toHaveBeenCalled();
    expect(screens()[3].props.activityState).toBe(0);

    // P2-4: Local-handler edge-back must NOT suppress the next peer fade transition.
    mockHasLocalEdgeBack = true;
    update();
    act(() => {
      detectorGesture().handlers.onStart?.();
      detectorGesture().handlers.onEnd?.({ translationX: 140, velocityX: 0 }, true);
    });
    expect(mockInvokeLocalBackHandler).toHaveBeenCalledTimes(1);
    mockHasLocalEdgeBack = false;
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'agents';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();
    expect(withTiming).toHaveBeenCalled();
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });

    // P2-7: Mutating exiting tab's nested stack on switch drops it to activityState=0 immediately.
    mockRoutes = mockRoutes.map((route) =>
      route.key === 'agents'
        ? {
            ...route,
            state: {
              index: 1,
              routes: [
                { key: 'a-i', name: 'index' },
                { key: 'a-n', name: 'new' },
              ],
              type: 'stack',
            },
          }
        : route,
    );
    update();
    jest.mocked(withTiming).mockClear();
    jest.mocked(scheduleOnUI).mockClear();
    mockRoutes = mockRoutes.map((route) =>
      route.key === 'agents'
        ? { ...route, state: { index: 0, routes: [{ key: 'a-i', name: 'index' }], type: 'stack' } }
        : route,
    );
    mockFocusedTab = 'chat';
    mockRouterHistory = [{ key: 'chat', type: 'route' }];
    update();
    expect(screens()[1].props.activityState).toBe(2);
    expect(screens()[2].props.activityState).toBe(0);
    expect(withTiming).not.toHaveBeenCalled();
    expect(scheduleOnUI).toHaveBeenCalledWith(
      expect.any(Function),
      'settled-visible',
      0,
      false,
      false,
      false,
      expect.any(Number),
      1,
      expect.any(Object),
      expect.any(Object),
      expect.any(Object),
      expect.any(Function),
    );

    // P2-5: Reduce Motion keeps cached hidden screens at opacity 1 and snaps peer switches.
    act(() => {
      reduceMotionListener?.(true);
    });
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'agents';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();
    expect(withTiming).not.toHaveBeenCalled();
    expect(screens()[1].props.activityState).toBe(0);
    expect(screens()[2].props.activityState).toBe(2);
    expect(screens()[1].findByType('AnimatedView' as never).props.style[1].opacity).toBe(1);
    expect(screens()[2].findByType('AnimatedView' as never).props.style[1].opacity).toBe(1);

    // P2-5: Revisiting cached Plugins under Reduce Motion still plays 200ms drill-fade (starts from 0).
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'more';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
    ];
    update();
    jest.mocked(withTiming).mockClear();
    mockFocusedTab = 'plugins';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'more', type: 'route' },
      { key: 'plugins', type: 'route' },
    ];
    update();
    expect(withTiming).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ duration: 200, reduceMotion: 'never' }),
      expect.any(Function),
    );
    act(() => {
      manualTimingCallbacks.splice(0).forEach((cb) => cb(true));
    });
  });
});
