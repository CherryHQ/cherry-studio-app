import type { ComponentType, ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { mainTabsRouterOverride } from '../../mainTabsRouter';
import { getNavStackRoute, type NavTabId } from '../../navRouteManifest';
import type { NavigationShellLayoutState } from '../../state';
import { MainTabsNavigator } from '../MainTabsNavigator.ios';

const routeIds: NavTabId[] = [
  'chat',
  'agents',
  'skills',
  'drawings',
  'files',
  'mcp',
  'plugins',
  'builtinTools',
  'devices',
  'ssh',
  'agentMarket',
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
const mockNavigatorProps = jest.fn();
let mockPinnedTabs: NavigationShellLayoutState['pinnedTabs'];
let mockShellMode: NavigationShellLayoutState['shellMode'];
let mockIsShellNavVisible: boolean;
let mockHasLocalEdgeBack: boolean;
let mockFocusedTab: NavTabId;
let mockRouterHistory: { key: string; type: 'route' }[] | undefined;
let mockReducedMotion = false;
let mockDescriptorRenderFactory: ((key: string) => () => ReactNode) | undefined;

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
        return (
          <Content
            actions={{ back: mockBack, navigate: jest.fn() }}
            descriptors={descriptors}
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
    return renderer.root.findByProps({ testID: 'ios-tab-deck' });
  }

  function screens() {
    return container().findAll(
      (node) =>
        typeof node.type === 'string' &&
        typeof node.props.testID === 'string' &&
        node.props.testID.startsWith('ios-tab-screen-'),
    );
  }

  function countRoute(key: string) {
    return renderer.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === `route-${key}`,
    ).length;
  }

  function screenStyle(node: { props: { style?: unknown } }) {
    return StyleSheet.flatten(node.props.style as never) as {
      opacity?: number;
      zIndex?: number;
    };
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
    expect(screenStyle(screens()[0])).toMatchObject({ opacity: 1, zIndex: 2 });
    expect(screens()[0].props.pointerEvents).toBe('auto');
    expect(screens()[0].props.accessibilityElementsHidden).toBe(false);
    expect(screens()[0].props.importantForAccessibility).toBe('auto');
    expect(renderer.root.findAllByProps({ testID: 'route-chat' })).not.toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'route-agents' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'route-more' })).toHaveLength(0);
  });

  test('pre-warms unvisited pinned dock tabs after idle delay without mounting unpinned modules', async () => {
    jest.useFakeTimers();
    const originalRequestIdle = globalThis.requestIdleCallback;
    const originalCancelIdle = globalThis.cancelIdleCallback;
    const idleCallbacks: IdleRequestCallback[] = [];
    globalThis.requestIdleCallback = jest.fn((cb: IdleRequestCallback) => {
      idleCallbacks.push(cb);
      return idleCallbacks.length;
    });
    globalThis.cancelIdleCallback = jest.fn();

    try {
      // Re-mount cleanly so the mock captures the initial pre-warm task.
      act(() => renderer.unmount());
      await act(async () => {
        renderer = create(<MainTabsNavigator />);
      });
      expect(countRoute('chat')).toBe(1);
      expect(countRoute('agents')).toBe(0);
      expect(countRoute('more')).toBe(0);

      // Advance first idle task -> mounts `agents` (inactive behind `chat`).
      act(() => {
        jest.advanceTimersByTime(350);
        idleCallbacks.shift()?.({ didTimeout: false, timeRemaining: () => 16 });
      });
      expect(countRoute('agents')).toBe(1);
      expect(countRoute('more')).toBe(0);
      expect(countRoute('plugins')).toBe(0);

      // Advance second idle task -> mounts `more`.
      act(() => {
        jest.advanceTimersByTime(350);
        idleCallbacks.shift()?.({ didTimeout: false, timeRemaining: () => 16 });
      });
      expect(countRoute('more')).toBe(1);
      // Unpinned modules stay lazy until explicitly visited.
      expect(countRoute('plugins')).toBe(0);
      expect(countRoute('skills')).toBe(0);
    } finally {
      globalThis.requestIdleCallback = originalRequestIdle;
      globalThis.cancelIdleCallback = originalCancelIdle;
      jest.useRealTimers();
    }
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

    // More is ordered first inside the tab deck so it sits underneath unpinned module screens.
    const renderedScreens = screens();
    expect(renderedScreens.map((node) => node.props.testID)).toEqual([
      'ios-tab-screen-more',
      'ios-tab-screen-chat',
      'ios-tab-screen-agents',
      'ios-tab-screen-plugins',
    ]);
    expect(screenStyle(renderedScreens[0])).toMatchObject({ opacity: 0, zIndex: 0 });
    expect(renderedScreens[0].props.pointerEvents).toBe('none');
    expect(renderedScreens[0].props.accessibilityElementsHidden).toBe(true);
    expect(renderedScreens[0].props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screenStyle(renderedScreens[3])).toMatchObject({ opacity: 1, zIndex: 2 });
    expect(renderedScreens[3].props.pointerEvents).toBe('auto');

    mockPinnedTabs = ['agents', 'devices'];
    update();
    expect(renderer.root.findAllByProps({ testID: 'route-chat' })[0]).toBe(chat);
    expect(renderer.root.findAllByProps({ testID: 'route-agents' })[0]).toBe(agents);
  });

  test('supports leading-edge swipe-back on unpinned modules over More, cross-tab pushes, and local back handlers', () => {
    // Top-level pinned/root tabs keep edge-back disabled so drawer swipe stays intact,
    // and skip attaching an extra AnimatedView transform until edge-back is eligible.
    expect(detectorGesture().config.enabled).toBe(false);
    expect(screens()[0].findByType('AnimatedView' as never).props.style[1]).toBeUndefined();

    mockFocusedTab = 'agents';
    mockRouterHistory = [
      { key: 'chat', type: 'route' },
      { key: 'agents', type: 'route' },
    ];
    update();
    expect(detectorGesture().config.enabled).toBe(false);
    expect(screens()[1].findByType('AnimatedView' as never).props.style[1]).toBeUndefined();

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
      transform: [{ translateX: 0 }],
    });
    expect(detectorGesture().config.hitSlop).toEqual({ left: 0, width: 32 });
    expect(detectorGesture().handlers.onFinalize).toBeUndefined();

    expect(screenStyle(screens()[0])).toMatchObject({ opacity: 0, zIndex: 0 });

    // Cancelled drag preserves release velocity in a single spring and hides More again.
    act(() => {
      detectorGesture().handlers.onStart?.();
    });
    expect(screenStyle(screens()[0])).toMatchObject({ opacity: 1, zIndex: 1 });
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
    expect(screenStyle(screens()[0])).toMatchObject({ opacity: 0, zIndex: 0 });
    expect(mockBack).not.toHaveBeenCalled();

    act(() => {
      detectorGesture().handlers.onStart?.();
    });
    expect(screenStyle(screens()[0])).toMatchObject({ opacity: 1, zIndex: 1 });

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
    expect(screenStyle(moreScreenAtRoot())).toMatchObject({ opacity: 1, zIndex: 1 });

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
    expect(screenStyle(moreScreenAtRoot())).toMatchObject({ opacity: 0, zIndex: 0 });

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
});
