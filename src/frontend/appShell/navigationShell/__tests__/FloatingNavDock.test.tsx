import type { ReactNode } from 'react';
import { View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { NavDestinationId, NavTabId } from '../dockTabs';
import { FloatingNavDock } from '../FloatingNavDock';
import { NavIcon } from '../NavIcon';
import type { NavDragState } from '../state';

const createMockSharedValue = <T,>(initialValue: T) => {
  let current = initialValue;
  return {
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
};

let mockShellState = {
  activeDestination: 'more' as NavDestinationId,
  activeDockTab: 'more' as NavTabId,
  dragState: null as NavDragState | null,
  isAtRoot: true,
  isDockVisible: true,
  isOnboardingBlocking: false,
  navigateToDestination: jest.fn(),
  pinnedTabs: ['agents'] as (
    | 'agents'
    | 'drawings'
    | 'files'
    | 'plugins'
    | 'marketplace'
    | 'devices'
  )[],
  registerDockRect: jest.fn(),
  reportDockHeight: jest.fn(),
  shellMode: 'compact-dock' as const,
};

const mockHapticsSelection = jest.fn();
const mockUseNavigationShell = jest.fn(() => mockShellState);
const mockAnimatedStyles = new WeakMap<object, () => Record<string, unknown>>();
let mockPlatformOS: 'ios' | 'android' | 'web' = 'android';

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperties(Object.create(actual), {
    Platform: {
      enumerable: true,
      value: Object.defineProperties(Object.create(actual.Platform), {
        OS: { enumerable: true, get: () => mockPlatformOS },
        select: {
          enumerable: true,
          value: <T,>(spec: Partial<Record<'ios' | 'android' | 'web' | 'default', T>>) =>
            spec[mockPlatformOS] ?? spec.default,
        },
      }),
    },
  });
});

function readAnimatedStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(readAnimatedStyle));
  }
  if (style && typeof style === 'object') {
    const updater = mockAnimatedStyles.get(style);
    if (updater) {
      return updater();
    }
    return style as Record<string, unknown>;
  }
  return {};
}

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement, Fragment } = jest.requireActual('react');
  const { View: RNView } = jest.requireActual('react-native');
  return {
    BottomTabBar: ({
      containerRef,
      items,
      onLayout,
      renderItemWrapper,
      testID,
      ...rest
    }: {
      containerRef?: React.Ref<ViewInstance>;
      items: {
        accessibilityLabel: string;
        detached?: boolean;
        isPreview?: boolean;
        renderIcon: (state: { isActive: boolean }) => ReactNode;
        testID?: string;
        value: string;
      }[];
      onLayout?: (event: unknown) => void;
      renderItemWrapper?: (item: unknown, children: ReactNode) => ReactNode;
      testID?: string;
    }) =>
      createElement(
        RNView,
        {
          ...rest,
          items,
          onLayout,
          ref: containerRef,
          testID: testID ? `${testID}-row` : undefined,
        },
        items.map((item) => {
          const isActive = (rest as { value?: string }).value === item.value;
          const node = createElement(
            RNView,
            { testID: item.testID },
            item.renderIcon({ isActive }),
          );
          return createElement(
            Fragment,
            { key: item.value },
            renderItemWrapper ? renderItemWrapper(item, node) : node,
          );
        }),
      ),
    Surface: ({ children, ...props }: { children?: ReactNode }) =>
      createElement('Surface', props, children),
  };
});

jest.mock('react-native-gesture-handler', () => {
  const { createElement } = jest.requireActual('react');
  return {
    GestureDetector: ({ children }: { children?: ReactNode }) =>
      createElement('GestureDetector', null, children),
  };
});

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    selection: () => mockHapticsSelection(),
  },
}));

jest.mock('expo-linear-gradient', () => {
  const { createElement } = jest.requireActual('react');
  return {
    LinearGradient: (props: object) => createElement('LinearGradient', props),
  };
});

jest.mock('@cherrystudio/ui/motion', () => ({
  duration: { fast: 200 },
  easing: { settle: 'settle' },
}));
jest.mock('@cherrystudio/ui/motion-preferences', () => ({ useLiveReducedMotion: () => false }));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  const transition = {
    duration: () => transition,
    easing: () => transition,
    reduceMotion: () => transition,
  };
  return {
    __esModule: true,
    default: {
      View: (props: Record<string, unknown>) => {
        const { createElement } = jest.requireActual('react');
        return createElement(View, props);
      },
    },
    FadeIn: transition,
    FadeOut: transition,
    LinearTransition: transition,
    ReduceMotion: { Never: 'never', System: 'system' },
    ZoomIn: transition,
    useAnimatedStyle: (factory: () => Record<string, unknown>) => {
      const style = {};
      mockAnimatedStyles.set(style, factory);
      return style;
    },
    useSharedValue: <T,>(initialValue: T) => {
      const { useRef } = jest.requireActual('react');
      const ref = useRef(null as unknown);
      if (ref.current === null) {
        ref.current = createMockSharedValue(initialValue);
      }
      return ref.current;
    },
    withTiming: jest.fn((value: number) => value),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ backgroundColor: 'rgba(255,255,255,0)' }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: (tokens: string[]) => tokens,
}));

jest.mock('../NavIcon', () => {
  const { createElement } = jest.requireActual('react');
  return {
    NavIcon: (props: object) => createElement('NavIcon', props),
  };
});

jest.mock('../usePinDragGesture', () => ({
  usePinDragGesture: () => ({}),
}));

jest.mock('../state', () => ({
  useNavigationShell: () => mockUseNavigationShell(),
  useNavigationShellInteraction: () => ({
    dragPosition: { x: createMockSharedValue(0), y: createMockSharedValue(0) },
    dragState: mockShellState.dragState,
    popover: null,
  }),
}));

function renderedDockOrder(renderer: ReactTestRenderer): string[] {
  return renderer.root
    .findAll(
      (node) =>
        typeof node.type === 'string' &&
        typeof node.props.testID === 'string' &&
        (node.props.testID.startsWith('floating-nav-tab-') ||
          node.props.testID.startsWith('floating-nav-preview-')),
    )
    .map((node) => String(node.props.testID));
}

describe('FloatingNavDock', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPlatformOS = 'android';
    mockShellState = {
      activeDestination: 'more',
      activeDockTab: 'more',
      dragState: null,
      isAtRoot: true,
      isDockVisible: true,
      isOnboardingBlocking: false,
      navigateToDestination: jest.fn(),
      pinnedTabs: ['agents'],
      registerDockRect: jest.fn(),
      reportDockHeight: jest.fn(),
      shellMode: 'compact-dock',
    };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('keeps the borderless dock and toggles mounted surface backdrops without remounting LinearGradient', () => {
    act(() => {
      renderer = create(<FloatingNavDock />);
    });
    const dock = renderer!.root.findByProps({ testID: 'floating-nav-dock' });
    expect(dock.findAllByType('Surface' as never)).toHaveLength(0);
    const gradient = dock.findByType('LinearGradient' as never);
    const chatBackdrop = dock.findByProps({ className: 'absolute inset-0 bg-chat-background' });
    expect(gradient.props.pointerEvents).toBe('none');
    expect(gradient.props.style).toMatchObject({ opacity: 1 });
    expect(chatBackdrop.props.pointerEvents).toBe('none');
    expect(chatBackdrop.props.style).toEqual({ opacity: 0 });

    mockShellState.activeDestination = 'chat';
    mockShellState.activeDockTab = 'chat';
    act(() => renderer!.update(<FloatingNavDock />));
    expect(dock.findByType('LinearGradient' as never)).toBe(gradient);
    expect(gradient.props.style).toMatchObject({ opacity: 0 });
    expect(
      dock.findByProps({ className: 'absolute inset-0 bg-chat-background' }).props.style,
    ).toEqual({ opacity: 1 });
  });

  test('animates slot layouts only while dragging', () => {
    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const row = renderer!.root.findByProps({ testID: 'floating-nav-row' });
    const slots = () =>
      row.findAllByType(View).filter((view) => view.props.className?.includes('max-w-[100px]'));
    expect(slots().length).toBeGreaterThan(0);
    expect(slots().every((slot) => slot.props.layout === undefined)).toBe(true);

    mockShellState.dragState = {
      draggingOut: false,
      id: 'drawings',
      insertIndex: 0,
      overDock: true,
      source: 'more',
    };
    act(() => renderer!.update(<FloatingNavDock />));
    expect(slots().every((slot) => slot.props.layout !== undefined)).toBe(true);
  });

  test('reports row height and measured dock bounds on layout', () => {
    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const row = renderer!.root.findByProps({ testID: 'floating-nav-row' });
    jest
      .spyOn(View.prototype as ViewInstance, 'measureInWindow')
      .mockImplementationOnce((measure) => measure(20, 760, 360, 46));
    act(() => row.props.onLayout({ nativeEvent: { layout: { height: 46 } } }));

    expect(mockShellState.reportDockHeight).toHaveBeenCalledWith(46);
    expect(mockShellState.registerDockRect).toHaveBeenCalledWith({
      height: 46,
      width: 360,
      x: 20,
      y: 760,
    });
  });

  test('mounts no dock or controls while first-use admission is blocked', () => {
    mockShellState.isDockVisible = false;
    mockShellState.isOnboardingBlocking = true;
    act(() => {
      renderer = create(<FloatingNavDock />);
    });
    expect(renderer!.toJSON()).toBeNull();

    mockShellState.isDockVisible = true;
    mockShellState.isOnboardingBlocking = false;
    act(() => renderer!.update(<FloatingNavDock />));
    expect(renderer!.root.findByProps({ testID: 'floating-nav-dock' }).props.pointerEvents).toBe(
      'box-none',
    );
  });

  test('renders ChatGPT-aligned full-pill active background, spacing, and 24dp icons', () => {
    mockShellState.dragState = {
      draggingOut: false,
      id: 'drawings',
      insertIndex: 0,
      overDock: true,
      source: 'more',
    };
    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const row = renderer!.root.findByProps({ testID: 'floating-nav-row' });
    expect(row.props.className.split(' ')).toEqual(expect.arrayContaining(['gap-2', 'px-6']));

    const activeTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-more' });
    const activeClip = renderer!.root
      .findAllByType(View)
      .find(
        (view) =>
          view.props.className?.split(' ').includes('h-[46px]') &&
          view.findAllByProps({ testID: 'floating-nav-tab-more' }).length > 0,
      );
    expect(activeClip).toBeDefined();
    expect(activeClip!.props.collapsable).toBe(false);
    expect(activeClip!.props.className.split(' ')).toEqual(
      expect.arrayContaining(['h-[46px]', 'w-full', 'overflow-hidden', 'rounded-full']),
    );
    expect(activeClip!.props.className).not.toMatch(/border/);

    const activeSlotWrapper = renderer!.root
      .findAllByType(View)
      .find(
        (view) =>
          view.props.className?.split(' ').includes('max-w-[100px]') &&
          view.findAllByProps({ testID: 'floating-nav-tab-more' }).length > 0,
      );
    expect(activeSlotWrapper?.props.className.split(' ')).toEqual(
      expect.arrayContaining(['flex-1', 'max-w-[100px]']),
    );

    const activePill = renderer!.root.findByProps({ testID: 'floating-nav-active-pill-more' });
    expect(activePill.props.collapsable).toBe(false);
    expect(activePill.props.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-secondary', 'dark:bg-secondary-active', 'rounded-full']),
    );
    expect(activePill.props.className).not.toMatch(/border/);
    expect(activePill.props.style).toEqual({ opacity: 1 });

    const activeIcons = activeTab.findAllByType(NavIcon);
    expect(activeIcons).toHaveLength(1);
    expect(activeIcons[0].props).toMatchObject({
      color: 'foreground',
      filled: true,
      size: 24,
      strokeWidth: 2,
    });
    expect(activeTab.findAll((node) => node.props?.className === 'opacity-75')).toHaveLength(0);

    const inactiveTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-chat' });
    const inactiveIcons = inactiveTab.findAllByType(NavIcon);
    expect(inactiveIcons).toHaveLength(1);
    expect(inactiveIcons[0].props).toMatchObject({
      color: 'muted-foreground',
      filled: false,
      size: 24,
      strokeWidth: 2,
    });

    const inactivePill = renderer!.root.findByProps({ testID: 'floating-nav-active-pill-chat' });
    expect(inactivePill.props.collapsable).toBe(false);
    expect(inactivePill.props.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-secondary', 'dark:bg-secondary-active', 'rounded-full']),
    );
    expect(inactivePill.props.style).toEqual({ opacity: 0 });

    const preview = renderer!.root.findByProps({ testID: 'floating-nav-preview-drawings' });
    const previewCapsule = preview
      .findAllByType(View)
      .find((view) => view.props.className?.split(' ').includes('h-[46px]'));
    expect(previewCapsule?.props.collapsable).toBe(false);
    expect(previewCapsule?.props.className.split(' ')).toEqual(
      expect.arrayContaining(['rounded-full', 'bg-secondary', 'dark:bg-secondary-active']),
    );
    const previewBorder = renderer!.root.findByProps({
      testID: 'floating-nav-dashed-border-drawings',
    });
    expect(previewBorder.props.className.split(' ')).toEqual(
      expect.arrayContaining(['rounded-full', 'border-border-selected', 'border-dashed']),
    );
  });

  test('toggles local selection pills on Android without dropping rounded clipping', () => {
    mockPlatformOS = 'android';
    mockShellState.activeDestination = 'chat';
    mockShellState.activeDockTab = 'chat';

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const initialChatPill = renderer!.root.findByProps({
      testID: 'floating-nav-active-pill-chat',
    });
    const initialMorePill = renderer!.root.findByProps({
      testID: 'floating-nav-active-pill-more',
    });
    const initialClassName = initialMorePill.props.className;
    expect(initialChatPill.props.collapsable).toBe(false);
    expect(initialChatPill.props.style).toEqual({ opacity: 1 });
    expect(initialMorePill.props.collapsable).toBe(false);
    expect(initialMorePill.props.style).toEqual({ opacity: 0 });
    expect(
      renderer!.root.findByProps({ testID: 'floating-nav-tab-chat' }).findByType(NavIcon).props,
    ).toMatchObject({ color: 'foreground', filled: true });
    expect(
      renderer!.root.findByProps({ testID: 'floating-nav-tab-more' }).findByType(NavIcon).props,
    ).toMatchObject({ color: 'muted-foreground', filled: false });

    mockShellState.activeDestination = 'more';
    mockShellState.activeDockTab = 'more';
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });

    const selectedMorePill = renderer!.root.findByProps({
      testID: 'floating-nav-active-pill-more',
    });
    const unselectedChatPill = renderer!.root.findByProps({
      testID: 'floating-nav-active-pill-chat',
    });
    expect(selectedMorePill.props.collapsable).toBe(false);
    expect(selectedMorePill.props.className).toBe(initialClassName);
    expect(selectedMorePill.props.style).toEqual({ opacity: 1 });
    expect(unselectedChatPill.props.collapsable).toBe(false);
    expect(unselectedChatPill.props.style).toEqual({ opacity: 0 });
    expect(
      renderer!.root.findByProps({ testID: 'floating-nav-tab-more' }).findByType(NavIcon).props,
    ).toMatchObject({ color: 'foreground', filled: true });
    expect(
      renderer!.root.findByProps({ testID: 'floating-nav-tab-chat' }).findByType(NavIcon).props,
    ).toMatchObject({ color: 'muted-foreground', filled: false });

    mockShellState.activeDestination = 'chat';
    mockShellState.activeDockTab = 'chat';
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });

    const reselectedChatPill = renderer!.root.findByProps({
      testID: 'floating-nav-active-pill-chat',
    });
    expect(reselectedChatPill.props.collapsable).toBe(false);
    expect(reselectedChatPill.props.className).toBe(initialClassName);
    expect(reselectedChatPill.props.style).toEqual({ opacity: 1 });
  });

  test('renders CherryUI BottomTabBar on iOS with borderless chrome, 24pt icons, and middle-tab gesture wrappers', () => {
    mockPlatformOS = 'ios';
    mockShellState.activeDestination = 'chat';
    mockShellState.activeDockTab = 'chat';

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const dock = renderer!.root.findByProps({ testID: 'floating-nav-dock' });
    expect(dock.findAllByType('Surface' as never)).toHaveLength(0);

    const row = renderer!.root.findByProps({ testID: 'floating-nav-row' });
    expect(row.props.interactive).toBe(true);
    expect(row.props.suppressIndicator).toBe(false);
    expect(row.props.value).toBe('chat');

    const chatIcon = renderer!.root
      .findByProps({ testID: 'floating-nav-tab-chat' })
      .findByType(NavIcon);
    expect(chatIcon.props).toMatchObject({ color: 'foreground', filled: true, size: 24 });

    const agentsIcon = renderer!.root
      .findByProps({ testID: 'floating-nav-tab-agents' })
      .findByType(NavIcon);
    expect(agentsIcon.props).toMatchObject({ color: 'muted-foreground', filled: false, size: 24 });

    // Only middle pinned tabs are wrapped in a drag GestureDetector; chat/more are excluded.
    expect(dock.findAllByType('GestureDetector' as never)).toHaveLength(1);
    expect(renderer!.root.findByProps({ testID: 'floating-nav-tab-agents' }).parent?.type).toBe(
      'GestureDetector',
    );

    mockShellState.pinnedTabs = ['agents', 'drawings'];
    mockShellState.dragState = {
      draggingOut: true,
      id: 'drawings',
      insertIndex: 1,
      overDock: false,
      source: 'dock',
    };
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });
    expect(renderer!.root.findByProps({ testID: 'floating-nav-row' }).props.suppressIndicator).toBe(
      true,
    );
    expect(
      renderer!.root
        .findByProps({ testID: 'floating-nav-row' })
        .props.items.find((item: { value: string }) => item.value === 'drawings'),
    ).toMatchObject({ detached: true });
  });

  test('uses Web press wash, selection haptics on inactive switches, and bounded ripple on Android', () => {
    mockPlatformOS = 'web';
    mockShellState.activeDestination = 'chat';
    mockShellState.activeDockTab = 'chat';

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const moreTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-more' });
    expect(
      moreTab
        .findAllByType(View)
        .filter((view) => view.props.className?.split(' ').includes('h-6')),
    ).toHaveLength(0);

    act(() => {
      moreTab.props.onPressIn();
    });
    expect(
      readAnimatedStyle(
        renderer!.root.findByProps({ testID: 'floating-nav-press-wash-more' }).props.style,
      ),
    ).toEqual({ opacity: 0.75 });

    act(() => {
      moreTab.props.onPressOut();
    });
    expect(
      readAnimatedStyle(
        renderer!.root.findByProps({ testID: 'floating-nav-press-wash-more' }).props.style,
      ),
    ).toEqual({ opacity: 0 });

    act(() => {
      moreTab.props.onPress();
    });
    expect(mockHapticsSelection).toHaveBeenCalledTimes(1);
    expect(mockShellState.navigateToDestination).toHaveBeenCalledWith('more');

    const chatTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-chat' });
    act(() => {
      chatTab.props.onPress();
    });
    expect(mockHapticsSelection).toHaveBeenCalledTimes(1);
    expect(mockShellState.navigateToDestination).toHaveBeenCalledWith('chat');

    // Android uses native bounded foreground ripple with the secondary token and omits JS press wash.
    mockPlatformOS = 'android';
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });
    const androidTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-more' });
    expect(androidTab.props.android_ripple).toEqual({
      borderless: false,
      color: 'secondary',
      foreground: true,
    });
    expect(renderer!.root.findAllByProps({ testID: 'floating-nav-press-wash-more' })).toHaveLength(
      0,
    );
  });

  test('inserts live dashed preview slot inside the middle band and shows drop banner when dragging from More', () => {
    mockShellState.dragState = {
      draggingOut: false,
      id: 'drawings',
      insertIndex: 0,
      overDock: true,
      source: 'more',
    };

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const dock = renderer!.root.findByProps({ testID: 'floating-nav-dock' });
    const tray = dock.findByProps({ testID: 'floating-dock-drop-tray' });
    expect(tray.props.className).toContain('bg-secondary/25');
    expect(tray.props.className).not.toContain('border-primary');

    const glassSurfaces = dock.findAllByType('Surface' as never);
    expect(glassSurfaces.every((surface) => surface.props.shape === 'pill')).toBe(true);
    expect(glassSurfaces.length).toBeGreaterThanOrEqual(2);

    const banner = dock.findByProps({ testID: 'floating-dock-status-pill' });
    expect(banner.props.children.props.children).toBe('navigation.dropToPin');

    expect(renderedDockOrder(renderer!)).toEqual([
      'floating-nav-tab-chat',
      'floating-nav-preview-drawings',
      'floating-nav-tab-agents',
      'floating-nav-tab-more',
    ]);

    mockShellState.dragState = { ...mockShellState.dragState, insertIndex: 1 };
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });

    expect(renderedDockOrder(renderer!)).toEqual([
      'floating-nav-tab-chat',
      'floating-nav-tab-agents',
      'floating-nav-preview-drawings',
      'floating-nav-tab-more',
    ]);
  });

  test('shows full-dock warning pill without preview slot when 3 middle tabs are already pinned', () => {
    mockShellState.pinnedTabs = ['agents', 'files', 'plugins'];
    mockShellState.dragState = {
      draggingOut: false,
      id: 'drawings',
      insertIndex: 1,
      overDock: true,
      source: 'more',
    };

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const dock = renderer!.root.findByProps({ testID: 'floating-nav-dock' });
    const tray = dock.findByProps({ testID: 'floating-dock-drop-tray' });
    expect(tray.props.className).toContain('bg-secondary/50');
    expect(tray.props.className).not.toContain('border-destructive');

    const banner = dock.findByProps({ testID: 'floating-dock-status-pill' });
    expect(banner.props.children.props.children).toBe('navigation.dockFullToast');
    expect(renderer!.root.findAllByProps({ testID: 'floating-nav-preview-drawings' })).toHaveLength(
      0,
    );
  });

  test('keeps dragged dock tab mounted inside collapsed container when dragging out to unpin', () => {
    mockShellState.pinnedTabs = ['agents', 'drawings'];
    mockShellState.dragState = {
      draggingOut: true,
      id: 'drawings',
      insertIndex: 1,
      overDock: false,
      source: 'dock',
    };

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const banner = renderer!.root.findByProps({ testID: 'floating-dock-status-pill' });
    expect(banner.props.children.props.children).toBe('navigation.dropToUnpin');

    const detached = renderer!.root.findByProps({ testID: 'floating-nav-detached-drawings' });
    expect(detached.props.style).toEqual({
      height: 1,
      left: 0,
      opacity: 0,
      overflow: 'hidden',
      position: 'absolute',
      top: 0,
      width: 1,
    });
    expect(detached.findByProps({ testID: 'floating-nav-tab-drawings' })).toBeTruthy();

    const row = renderer!.root.findByProps({
      testID: 'floating-nav-row',
    });
    act(() => {
      row.props.onLayout({ nativeEvent: { layout: { height: 46 } } });
    });
    expect(mockShellState.reportDockHeight).toHaveBeenCalledWith(46);
  });

  test('keeps dragged tab fiber mounted in-place across drag-out transitions and hides dock without unmounting on child screens', () => {
    mockShellState.pinnedTabs = ['agents', 'drawings'];
    mockShellState.dragState = {
      draggingOut: false,
      id: 'drawings',
      insertIndex: 1,
      overDock: true,
      source: 'dock',
    };

    act(() => {
      renderer = create(<FloatingNavDock />);
    });

    const initialTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-drawings' });

    mockShellState.dragState = {
      draggingOut: true,
      id: 'drawings',
      insertIndex: 1,
      overDock: false,
      source: 'dock',
    };
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });

    const detachedTab = renderer!.root.findByProps({ testID: 'floating-nav-tab-drawings' });
    expect(detachedTab).toBe(initialTab);

    mockShellState.dragState = null;
    mockShellState.isAtRoot = false;
    mockShellState.isDockVisible = false;
    act(() => {
      renderer!.update(<FloatingNavDock />);
    });

    const hiddenDock = renderer!.root.findByProps({ testID: 'floating-nav-dock' });
    expect(hiddenDock.props.pointerEvents).toBe('none');
    expect(hiddenDock.props.accessibilityElementsHidden).toBe(true);
  });
});
