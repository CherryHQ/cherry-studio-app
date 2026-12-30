import { haptics } from '@cherrystudio/ui/haptics';
import { NavigationContext } from 'expo-router/react-navigation';
import { type ContextType, useLayoutEffect } from 'react';
import { Keyboard, type KeyboardEvent } from 'react-native';
import { scheduleOnRN } from 'react-native-worklets';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NavigationShellProvider } from '../NavigationShellProvider';
import { DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT } from '../shellMode';
import {
  useHasLocalEdgeBack,
  useHideFloatingDock,
  useLocalEdgeBack,
  useNavigationShell,
  useNavigationShellActions,
  useNavigationShellInteraction,
  useReportMiddleColumnWidth,
} from '../state';
import { usePinDragGesture } from '../usePinDragGesture';

const mockToastShow = jest.fn();
const mockSetPreference = jest.fn().mockResolvedValue(undefined);
let mockPinnedPreference: string[] = ['agents'];
let mockPathname = '/';
let mockDimensions = { height: 852, width: 393 };
let mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
let mockWindowClass: 'compact' | 'wide' = 'compact';
let mockFold: { height: number; width: number; x: number; y: number } | null = null;
let mockPlatformOS: 'ios' | 'android' = 'ios';

jest.mock('@cherrystudio/ui/shell', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    error: jest.fn(),
    light: jest.fn(),
    medium: jest.fn(),
    selection: jest.fn(),
    success: jest.fn(),
    trigger: jest.fn(),
    warning: jest.fn(),
  },
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: jest.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args),
  ),
}));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => {
      const handlers: Record<string, unknown> = {};
      const gesture = {
        handlers,
        activateAfterLongPress: () => gesture,
        shouldCancelWhenOutside: () => gesture,
        onStart(fn: unknown) {
          handlers.onStart = fn;
          return gesture;
        },
        onUpdate(fn: unknown) {
          handlers.onUpdate = fn;
          return gesture;
        },
        onEnd(fn: unknown) {
          handlers.onEnd = fn;
          return gesture;
        },
        onFinalize(fn: unknown) {
          handlers.onFinalize = fn;
          return gesture;
        },
      };
      return gesture;
    },
  },
}));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  return {
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    useAnimatedReaction: jest.fn(),
    useReducedMotion: () => false,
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
  };
});
jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    dismiss: jest.fn(),
    navigate: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
  }),
}));
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperties(Object.create(actual), {
    Platform: {
      enumerable: true,
      value: Object.defineProperties(Object.create(actual.Platform), {
        OS: { enumerable: true, get: () => mockPlatformOS },
        select: {
          enumerable: true,
          value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
            spec[mockPlatformOS] ?? spec.default,
        },
      }),
    },
    useWindowDimensions: { enumerable: true, value: () => mockDimensions },
  });
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));
jest.mock('@/frontend/appShell/layout', () => ({
  isAcross: () => false,
  useFoldRegionLayout: () => (mockFold ? { fold: mockFold } : null),
  useWindowClass: () => mockWindowClass,
}));
jest.mock('@/frontend/appShell/navigation', () => ({
  useFirstUseAdmission: () => 'admitted' as const,
}));
jest.mock('@/frontend/data/hooks/usePreference', () => ({
  usePreference: () => [
    mockPinnedPreference,
    (next: string[]) => {
      mockPinnedPreference = next;
      return mockSetPreference(next);
    },
  ],
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

let latest: ReturnType<typeof useNavigationShell>;
let latestInteraction: ReturnType<typeof useNavigationShellInteraction>;
let renderer: ReactTestRenderer;

function createFocusableNavigation(initialFocused = true) {
  let focused = initialFocused;
  const listeners: Record<'blur' | 'focus', Set<() => void>> = {
    blur: new Set(),
    focus: new Set(),
  };
  const navigation = {
    addListener: (event: 'blur' | 'focus', listener: () => void) => {
      listeners[event].add(listener);
      return () => {
        listeners[event].delete(listener);
      };
    },
    isFocused: () => focused,
  } as unknown as ContextType<typeof NavigationContext>;

  const emit = (event: 'blur' | 'focus') => {
    focused = event === 'focus';
    for (const listener of listeners[event]) {
      listener();
    }
  };

  return { emit, navigation };
}

function Probe({
  hideDock = false,
  middleWidth = 0,
}: {
  hideDock?: boolean;
  middleWidth?: number;
}) {
  const shell = useNavigationShell();
  const interaction = useNavigationShellInteraction();
  useHideFloatingDock(hideDock);
  useReportMiddleColumnWidth('sidebar', middleWidth);
  useLayoutEffect(() => {
    latest = shell;
    latestInteraction = interaction;
  });
  return null;
}

type PinDragHandlers = ReturnType<typeof usePinDragGesture>['handlers'];
type PinDragEvent = Parameters<NonNullable<PinDragHandlers['onStart']>>[0];
let moreHandlers: PinDragHandlers;
let drawingsHandlers: PinDragHandlers;
let agentsHandlers: PinDragHandlers;

function PinDragProbe() {
  const more = usePinDragGesture('drawings', 'more');
  const drawings = usePinDragGesture('drawings', 'dock');
  const agents = usePinDragGesture('agents', 'dock');
  useLayoutEffect(() => {
    moreHandlers = more.handlers;
    drawingsHandlers = drawings.handlers;
    agentsHandlers = agents.handlers;
  }, [more, drawings, agents]);
  return null;
}

function dragShell(hideDock = false) {
  return (
    <NavigationShellProvider>
      <Probe hideDock={hideDock} />
      <PinDragProbe />
    </NavigationShellProvider>
  );
}

const eventAt = (absoluteX: number, absoluteY: number, translationX = 10) =>
  ({ absoluteX, absoluteY, translationX, translationY: 0 }) as PinDragEvent;

function beginDrag(handlers: PinDragHandlers, x: number, y: number) {
  handlers.onStart?.(eventAt(x, y, 0));
  handlers.onUpdate?.(eventAt(x, y));
}

describe('NavigationShellProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPinnedPreference = ['agents'];
    mockPathname = '/';
    mockDimensions = { height: 852, width: 393 };
    mockInsets = { bottom: 34, left: 0, right: 0, top: 59 };
    mockWindowClass = 'compact';
    mockFold = null;
    mockPlatformOS = 'ios';
  });

  afterEach(() => {
    act(() => renderer?.unmount());
  });

  it('resolves shellMode cleanly for compact-dock, wide-rail, and vertical-rail', () => {
    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });
    expect(latest.shellMode).toBe('compact-dock');
    expect(latest.isDockVisible).toBe(true);
    expect(latest.isVerticalRailVisible).toBe(false);
    expect(latest.restingDockHeight).toBe(DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT);
    expect(latest.dockClearance).toBe(42);

    mockInsets = { bottom: 0, left: 0, right: 0, top: 20 };
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });
    expect(latest.shellMode).toBe('compact-dock');
    expect(latest.isVerticalRailVisible).toBe(false);
    expect(latest.dockClearance).toBe(68);

    mockWindowClass = 'wide';
    mockDimensions = { height: 834, width: 1194 };
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe middleWidth={280} />
        </NavigationShellProvider>,
      );
    });
    expect(latest.shellMode).toBe('wide-rail');
    expect(latest.isDockVisible).toBe(false);
    expect(latest.isVerticalRailVisible).toBe(false);
    expect(latest.dockClearance).toBe(0);
    expect(latest.middleColumnWidth).toBe(280);

    mockWindowClass = 'compact';
    mockInsets = { bottom: 0, left: 0, right: 64, top: 12 };
    mockDimensions = { height: 420, width: 780 };
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });
    expect(latest.shellMode).toBe('vertical-rail');
    expect(latest.isDockVisible).toBe(false);
    expect(latest.isVerticalRailVisible).toBe(true);
  });

  it('keeps dock visible when keyboard opens, cancels active drag on keyboardDidShow, and hides dock for overlays or detail routes', () => {
    const keyboardListeners: Record<string, (event: KeyboardEvent) => void> = {};
    const addListenerSpy = jest
      .spyOn(Keyboard, 'addListener')
      .mockImplementation((event, listener) => {
        keyboardListeners[event] = listener as (keyboardEvent: KeyboardEvent) => void;
        return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
      });

    try {
      act(() => {
        renderer = create(dragShell());
      });
      expect(latest.isDockVisible).toBe(true);
      expect(addListenerSpy).not.toHaveBeenCalled();

      act(() => {
        latest.registerDockRect({ height: 46, width: 400, x: 0, y: 760 });
        beginDrag(moreHandlers, 140, 700);
      });
      expect(latestInteraction.dragState).not.toBeNull();
      expect(keyboardListeners.keyboardDidShow).toBeDefined();

      act(() => {
        keyboardListeners.keyboardDidShow?.({} as KeyboardEvent);
      });
      expect(latestInteraction.dragState).toBeNull();
      expect(latest.isDockVisible).toBe(true);

      act(() => {
        renderer.update(dragShell(true));
      });
      expect(latest.isDockVisible).toBe(false);

      mockPathname = '/files/123';
      act(() => {
        renderer.update(dragShell());
      });
      expect(latest.isDockVisible).toBe(false);
      expect(latest.dockClearance).toBe(0);
      expect(latest.restingDockClearance).toBe(42);
    } finally {
      addListenerSpy.mockRestore();
    }
  });

  it('scopes useHideFloatingDock registration to screen focus and blur transitions', () => {
    const focusedScreen = createFocusableNavigation(true);
    const blurredScreen = createFocusableNavigation(false);

    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <NavigationContext value={focusedScreen.navigation}>
            <Probe hideDock />
          </NavigationContext>
        </NavigationShellProvider>,
      );
    });
    expect(latest.isDockVisible).toBe(false);

    act(() => {
      focusedScreen.emit('blur');
    });
    expect(latest.isDockVisible).toBe(true);

    act(() => {
      focusedScreen.emit('focus');
    });
    expect(latest.isDockVisible).toBe(false);

    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <NavigationContext value={blurredScreen.navigation}>
            <Probe hideDock />
          </NavigationContext>
        </NavigationShellProvider>,
      );
    });
    expect(latest.isDockVisible).toBe(true);

    act(() => {
      blurredScreen.emit('focus');
    });
    expect(latest.isDockVisible).toBe(false);
  });

  it('keeps Android floating dock clear of system bar and auto-cancels active drag when leaving root', () => {
    mockPlatformOS = 'android';
    mockInsets = { bottom: 24, left: 0, right: 0, top: 24 };
    act(() => {
      renderer = create(dragShell());
    });

    expect(latest.dockClearance).toBe(70);
    expect(latest.restingDockClearance).toBe(70);

    act(() => {
      latest.registerDockRect({ height: 46, width: 400, x: 0, y: 760 });
      beginDrag(moreHandlers, 140, 700);
    });
    expect(latestInteraction.dragState).not.toBeNull();

    mockPathname = '/drawings/templates';
    act(() => {
      renderer.update(dragShell());
    });
    expect(latest.dockClearance).toBe(0);
    expect(latest.restingDockClearance).toBe(70);
    expect(latestInteraction.dragState).toBeNull();
  });

  it('enforces max 3 middle tabs and prevents unpinning core agents tab', () => {
    mockPinnedPreference = ['agents', 'drawings', 'files'];
    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });

    expect(latest.pinTabToDock('plugins')).toBe(false);
    expect(mockToastShow).toHaveBeenLastCalledWith({ label: 'navigation.dockFullToast' });

    expect(latest.unpinTabFromDock('agents')).toBe(false);
    expect(mockToastShow).toHaveBeenLastCalledWith({ label: 'navigation.coreTabCannotUnpin' });

    expect(latest.unpinTabFromDock('drawings')).toBe(true);
    expect(mockSetPreference).toHaveBeenLastCalledWith(['agents', 'files']);
  });

  it('skips opening dock popover when no dock action is available and clears stale popovers', () => {
    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });

    act(() => {
      latest.openPinPopover({ id: 'drawings', source: 'more', x: 100, y: 200 });
    });
    expect(latestInteraction.popover).toEqual({ id: 'drawings', source: 'more', x: 100, y: 200 });
    expect(haptics.light).toHaveBeenCalledTimes(1);

    act(() => {
      latest.openPinPopover({ id: 'agents', source: 'dock', x: 100, y: 200 });
    });
    expect(latestInteraction.popover).toBeNull();
    expect(haptics.light).toHaveBeenCalledTimes(1);

    mockPinnedPreference = ['agents', 'drawings'];
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });

    act(() => {
      latest.openPinPopover({ id: 'agents', source: 'dock', x: 100, y: 200 });
    });
    expect(latestInteraction.popover).toEqual({ id: 'agents', source: 'dock', x: 100, y: 200 });
    expect(haptics.light).toHaveBeenCalledTimes(2);

    mockPinnedPreference = ['agents'];
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });
    expect(latestInteraction.popover).toBeNull();

    // Repinning later must not resurrect the stale popover from before the shrink.
    mockPinnedPreference = ['agents', 'drawings'];
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });
    expect(latestInteraction.popover).toBeNull();

    act(() => {
      latest.openPinPopover({ id: 'agents', source: 'dock', x: 100, y: 200 });
    });
    expect(latestInteraction.popover).not.toBeNull();

    mockPathname = '/files/123';
    act(() => {
      renderer.update(
        <NavigationShellProvider>
          <Probe />
        </NavigationShellProvider>,
      );
    });
    expect(latestInteraction.popover).toBeNull();
  });

  it('bridges pin gestures only when drag metadata changes and keeps coordinates live', () => {
    act(() => {
      renderer = create(dragShell());
    });
    act(() => latest.registerDockRect({ height: 46, width: 400, x: 0, y: 780 }));

    act(() => {
      moreHandlers.onStart?.(eventAt(80, 700));
      moreHandlers.onUpdate?.(eventAt(80, 700, 2));
    });
    expect(scheduleOnRN).toHaveBeenCalledTimes(1);
    expect(latestInteraction.dragState).toBeNull();

    act(() => moreHandlers.onUpdate?.(eventAt(80, 710)));
    expect(latestInteraction.dragState).toMatchObject({ overDock: true, insertIndex: 0 });
    expect(scheduleOnRN).toHaveBeenCalledTimes(2);

    act(() => {
      moreHandlers.onUpdate?.(eventAt(85, 711));
      moreHandlers.onUpdate?.(eventAt(90, 712));
    });
    expect(latestInteraction.dragPosition.x.get()).toBe(90);
    expect(latestInteraction.dragPosition.y.get()).toBe(712);
    expect(scheduleOnRN).toHaveBeenCalledTimes(2);

    act(() => moreHandlers.onUpdate?.(eventAt(300, 720)));
    expect(latestInteraction.dragState?.insertIndex).toBe(1);
    expect(scheduleOnRN).toHaveBeenCalledTimes(3);
    act(() => {
      moreHandlers.onEnd?.(eventAt(300, 720), true);
      moreHandlers.onFinalize?.(eventAt(300, 720), true);
    });
    expect(scheduleOnRN).toHaveBeenCalledTimes(4);
    expect(latestInteraction.dragState).toBeNull();
    expect(mockSetPreference).toHaveBeenCalledWith(['agents', 'drawings']);
  });

  it.each(['pin', 'reorder', 'unpin'] as const)(
    'clears a cancelled %s drag without saving its preview',
    (operation) => {
      if (operation !== 'pin') mockPinnedPreference = ['agents', 'drawings'];
      act(() => {
        renderer = create(dragShell());
      });
      const handlers = operation === 'pin' ? moreHandlers : drawingsHandlers;
      const y = operation === 'unpin' ? 700 : 790;
      const event = eventAt(140, y);
      act(() => {
        latest.registerDockRect({ height: 46, width: 400, x: 0, y: 780 });
        beginDrag(handlers, 140, y);
      });
      expect(latestInteraction.dragState).toMatchObject({
        draggingOut: operation === 'unpin',
        id: 'drawings',
        overDock: operation !== 'unpin',
      });

      act(() => {
        // Some cancellations reach onFinalize without an onEnd callback.
        if (operation !== 'reorder') handlers.onEnd?.(event, false);
        handlers.onFinalize?.(event, false);
      });

      expect(latestInteraction.dragState).toBeNull();
      expect(mockSetPreference).not.toHaveBeenCalled();
    },
  );

  it('tracks symmetrical middle drop slots, 72pt top slop, and executes pin/reorder/unpin on drop', () => {
    act(() => {
      renderer = create(dragShell());
    });

    act(() => {
      latest.registerDockRect({ height: 46, width: 400, x: 0, y: 780 });
      // Enter top hit slop (780 - 72 = 708): x in left half of middle band -> insertIndex 0
      beginDrag(moreHandlers, 140, 720);
    });
    expect(latestInteraction.dragState).toMatchObject({
      draggingOut: false,
      id: 'drawings',
      insertIndex: 0,
      overDock: true,
      source: 'more',
    });
    expect(latestInteraction.dragPosition.x.get()).toBe(140);
    expect(latestInteraction.dragPosition.y.get()).toBe(720);

    // Move to right half of middle band -> insertIndex 1
    act(() => {
      moreHandlers.onUpdate?.(eventAt(280, 790));
    });
    expect(latestInteraction.dragState).toMatchObject({
      insertIndex: 1,
      overDock: true,
    });
    expect(latestInteraction.dragPosition.x.get()).toBe(280);
    expect(latestInteraction.dragPosition.y.get()).toBe(790);

    // Drop on dock -> pins drawings at index 1
    act(() => {
      moreHandlers.onEnd?.(eventAt(280, 790), true);
    });
    expect(latestInteraction.dragState).toBeNull();
    expect(mockSetPreference).toHaveBeenLastCalledWith(['agents', 'drawings']);

    // Now reorder drawings to slot 0 inside dock
    act(() => {
      beginDrag(drawingsHandlers, 260, 800);
      drawingsHandlers.onUpdate?.(eventAt(120, 800));
    });
    expect(latestInteraction.dragState).toMatchObject({
      draggingOut: false,
      insertIndex: 0,
      overDock: true,
    });
    act(() => {
      drawingsHandlers.onEnd?.(eventAt(120, 800), true);
    });
    expect(mockSetPreference).toHaveBeenLastCalledWith(['drawings', 'agents']);

    // Drag drawings above dock (780 - 56 = 724) -> unpins on release, whereas agents cannot unpin
    act(() => {
      beginDrag(agentsHandlers, 260, 800);
      agentsHandlers.onUpdate?.(eventAt(260, 700));
    });
    expect(latestInteraction.dragState?.draggingOut).toBe(false);
    act(() => {
      agentsHandlers.onEnd?.(eventAt(260, 700), true);
    });

    act(() => {
      beginDrag(drawingsHandlers, 140, 800);
      drawingsHandlers.onUpdate?.(eventAt(140, 700));
    });
    expect(latestInteraction.dragState?.draggingOut).toBe(true);
    act(() => {
      drawingsHandlers.onEnd?.(eventAt(140, 700), true);
    });
    expect(mockSetPreference).toHaveBeenLastCalledWith(['agents']);
  });

  it('supports vertical-rail drag pin, vertical reorder, and leftward unpin on Duo', () => {
    mockWindowClass = 'compact';
    mockInsets = { bottom: 0, left: 0, right: 86, top: 0 };
    mockDimensions = { height: 678, width: 466 };

    act(() => {
      renderer = create(dragShell());
    });

    expect(latest.shellMode).toBe('vertical-rail');
    expect(latest.isVerticalRailVisible).toBe(true);

    act(() => {
      latest.registerDockRect({ height: 152, width: 52, x: 397, y: 500 });
      // Enter leftward hit slop (397 - 56 = 341): y in upper middle band -> insertIndex 0
      beginDrag(moreHandlers, 360, 540);
    });
    expect(latestInteraction.dragState).toMatchObject({
      draggingOut: false,
      insertIndex: 0,
      overDock: true,
    });

    // Move to lower middle band -> insertIndex 1
    act(() => {
      moreHandlers.onUpdate?.(eventAt(420, 610));
    });
    expect(latestInteraction.dragState).toMatchObject({
      insertIndex: 1,
      overDock: true,
    });

    act(() => {
      moreHandlers.onEnd?.(eventAt(420, 610), true);
    });
    expect(mockSetPreference).toHaveBeenLastCalledWith(['agents', 'drawings']);

    // Reorder inside vertical rail
    act(() => {
      beginDrag(drawingsHandlers, 420, 600);
      drawingsHandlers.onUpdate?.(eventAt(420, 535));
    });
    expect(latestInteraction.dragState).toMatchObject({
      draggingOut: false,
      insertIndex: 0,
      overDock: true,
    });
    act(() => {
      drawingsHandlers.onEnd?.(eventAt(420, 535), true);
    });
    expect(mockSetPreference).toHaveBeenLastCalledWith(['drawings', 'agents']);

    // Drag left outside rail (x < 397 - 56 = 341) -> unpin drawings, while protecting core agents
    act(() => {
      beginDrag(agentsHandlers, 420, 580);
      agentsHandlers.onUpdate?.(eventAt(300, 580));
    });
    expect(latestInteraction.dragState?.draggingOut).toBe(false);
    act(() => {
      agentsHandlers.onEnd?.(eventAt(300, 580), true);
    });

    act(() => {
      beginDrag(drawingsHandlers, 420, 535);
      drawingsHandlers.onUpdate?.(eventAt(300, 535));
    });
    expect(latestInteraction.dragState?.draggingOut).toBe(true);
    act(() => {
      drawingsHandlers.onEnd?.(eventAt(300, 535), true);
    });
    expect(mockSetPreference).toHaveBeenLastCalledWith(['agents']);
  });

  it('isolates drag and popover interactions from layout and actions consumers', () => {
    let layoutRenders = 0;
    let actionRenders = 0;
    let interactionRenders = 0;
    let actionsRef: ReturnType<typeof useNavigationShellActions>;
    let interactionRef: ReturnType<typeof useNavigationShellInteraction>;

    function LayoutConsumer() {
      useNavigationShell();
      useLayoutEffect(() => {
        layoutRenders += 1;
      });
      return null;
    }

    function ActionConsumer() {
      const actions = useNavigationShellActions();
      useLayoutEffect(() => {
        actionsRef = actions;
        actionRenders += 1;
      });
      return null;
    }

    function InteractionConsumer() {
      const interaction = useNavigationShellInteraction();
      useLayoutEffect(() => {
        interactionRef = interaction;
        interactionRenders += 1;
      });
      return null;
    }

    const staticTree = (
      <>
        <LayoutConsumer />
        <ActionConsumer />
        <InteractionConsumer />
        <PinDragProbe />
      </>
    );

    act(() => {
      renderer = create(<NavigationShellProvider>{staticTree}</NavigationShellProvider>);
    });

    expect(layoutRenders).toBe(1);
    expect(actionRenders).toBe(1);
    expect(interactionRenders).toBe(1);

    act(() => {
      actionsRef.registerDockRect({ height: 46, width: 400, x: 0, y: 780 });
      actionsRef.openPinPopover({ id: 'drawings', source: 'more', x: 100, y: 200 });
    });

    expect(layoutRenders).toBe(1);
    expect(actionRenders).toBe(1);
    expect(interactionRenders).toBe(2);

    // Dragging outside the dock hit zone through release causes 0 layout/action re-renders.
    act(() => {
      beginDrag(moreHandlers, 100, 200);
    });
    expect(layoutRenders).toBe(1);
    expect(actionRenders).toBe(1);
    expect(interactionRenders).toBe(3);

    // Continuous pointer movement inside the same discrete region updates SharedValues with 0 React re-renders.
    act(() => {
      moreHandlers.onUpdate?.(eventAt(125, 225));
      moreHandlers.onUpdate?.(eventAt(130, 230));
      moreHandlers.onUpdate?.(eventAt(135, 235));
    });

    expect(layoutRenders).toBe(1);
    expect(actionRenders).toBe(1);
    expect(interactionRenders).toBe(3);
    expect(interactionRef!.dragPosition.x.get()).toBe(135);
    expect(interactionRef!.dragPosition.y.get()).toBe(235);

    act(() => {
      moreHandlers.onEnd?.(eventAt(135, 235), true);
    });
    expect(layoutRenders).toBe(1);
    expect(actionRenders).toBe(1);
    expect(interactionRenders).toBe(4);

    // Dropping on dock mutates pinnedTabs -> layout consumer updates once, actions stay constant.
    act(() => {
      beginDrag(moreHandlers, 120, 720);
    });
    act(() => {
      moreHandlers.onEnd?.(eventAt(120, 720), true);
    });
    expect(mockSetPreference).toHaveBeenLastCalledWith(['drawings', 'agents']);
    expect(layoutRenders).toBe(2);
    expect(actionRenders).toBe(1);
  });

  it('scopes useLocalEdgeBack to screen focus and invokes the latest active handler', () => {
    const focusedScreen = createFocusableNavigation(true);
    const blurredScreen = createFocusableNavigation(false);
    const onFirstBack = jest.fn();
    const onSecondBack = jest.fn();
    let hasLocalBack = false;
    let invokeLocalBack!: () => boolean;

    function LocalBackProbe({ onBack, enabled }: { onBack: () => void; enabled: boolean }) {
      useLocalEdgeBack(onBack, enabled);
      return null;
    }

    function LocalBackObserver() {
      const currentHasLocalBack = useHasLocalEdgeBack();
      const currentInvokeLocalBack = useNavigationShellActions().invokeLocalBackHandler;
      useLayoutEffect(() => {
        hasLocalBack = currentHasLocalBack;
        invokeLocalBack = currentInvokeLocalBack;
      });
      return null;
    }

    act(() => {
      renderer = create(
        <NavigationShellProvider>
          <LocalBackObserver />
          <NavigationContext value={focusedScreen.navigation}>
            <LocalBackProbe enabled onBack={onFirstBack} />
          </NavigationContext>
          <NavigationContext value={blurredScreen.navigation}>
            <LocalBackProbe enabled onBack={onSecondBack} />
          </NavigationContext>
        </NavigationShellProvider>,
      );
    });

    expect(hasLocalBack).toBe(true);
    expect(invokeLocalBack()).toBe(true);
    expect(onFirstBack).toHaveBeenCalledTimes(1);
    expect(onSecondBack).not.toHaveBeenCalled();

    act(() => {
      blurredScreen.emit('focus');
    });
    expect(invokeLocalBack()).toBe(true);
    expect(onSecondBack).toHaveBeenCalledTimes(1);

    act(() => {
      focusedScreen.emit('blur');
      blurredScreen.emit('blur');
    });
    expect(hasLocalBack).toBe(false);
    expect(invokeLocalBack()).toBe(false);
  });
});
