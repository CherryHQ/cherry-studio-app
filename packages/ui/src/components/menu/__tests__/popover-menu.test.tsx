import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { easing } from '../../../motion';
import { GestureTouchBarrier } from '../../../utils/gesture-touch-barrier';
import { pressSurface } from '../../../utils/press-surface';
import { popoverCloseMotion, popoverOpenMotion } from '../menu-motion';
import { PopoverMenu } from '../popover-menu/popover-menu';

let mockShouldUseNativePresses = false;
let mockAnchor = { height: 44, pageX: 16, pageY: 700, width: 44 };
let mockProgress = 1;
let mockIsVisible = true;
let mockSupportsLiquidGlass = true;
let mockReducedTransparency = false;
let mockSurfaceMountCount = 0;
let mockDeferDismiss = false;
let latestOnShow: (() => void) | undefined;
const mockUseMenuMotionCalls: {
  isOpen: boolean;
  isMeasured?: boolean;
  motion?: { closeMotion?: unknown; openMotion?: unknown };
}[] = [];

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => ({ fontScale: 1, height: 800, scale: 1, width: 400 }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
}));

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({}) }));

jest.mock('../../../materials/glass-capability', () => ({
  supportsLiquidGlass: () => mockSupportsLiquidGlass,
}));

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

jest.mock('../use-menu-motion', () => ({
  useMenuMotion: (
    isOpen: boolean,
    isMeasured?: boolean,
    motion?: { closeMotion?: unknown; openMotion?: unknown },
  ) => {
    mockUseMenuMotionCalls.push({ isOpen, isMeasured, motion });
    return { isVisible: mockIsVisible, progress: { value: mockProgress } };
  },
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: (...args: number[]) => ({ bezier: args }), linear: 'linear' },
    interpolate: (value: number, input: number[], output: number[]) => {
      const span = input[1] - input[0];
      const ratio = span === 0 ? 0 : (value - input[0]) / span;
      return output[0] + (output[1] - output[0]) * ratio;
    },
    useAnimatedStyle: (factory: () => object) => factory(),
  };
});

jest.mock('../menu-surface', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    MenuSurface: ({ children, ...props }: { children?: React.ReactNode }) => {
      React.useEffect(() => {
        mockSurfaceMountCount += 1;
      }, []);
      return React.createElement(MockView, props, children);
    },
  };
});

jest.mock('../menu-overlay', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  const { MenuInteraction } = jest.requireActual('../menu-interaction');
  const MockOverlay = ({
    children,
    isOpen,
    onClose,
    onClosed,
    onShow,
    ...props
  }: {
    children: React.ReactNode;
    isOpen: boolean;
    onClose: () => void;
    onClosed: () => void;
    onShow?: () => void;
  }) => {
    latestOnShow = onShow;
    const wasOpen = React.useRef(isOpen);
    React.useEffect(() => {
      if (wasOpen.current && !isOpen && !mockDeferDismiss) onClosed();
      wasOpen.current = isOpen;
    }, [isOpen, onClosed]);
    return React.createElement(
      MenuInteraction,
      {
        value: {
          isOpen,
          close: onClose,
          shouldUseNativePresses: mockShouldUseNativePresses,
        },
      },
      React.createElement(MockView, props, children),
    );
  };
  return {
    MenuOverlay: MockOverlay,
  };
});

jest.mock('../anchored-trigger', () => {
  const React = jest.requireActual('react');
  return {
    AnchoredTrigger: ({
      children,
      disabled,
      onOpen,
      testID,
    }: {
      children: React.ReactNode;
      disabled?: boolean;
      onOpen: (anchor: typeof mockAnchor) => void;
      testID?: string;
    }) =>
      React.createElement(
        'AnchoredTriggerMock',
        {
          disabled,
          onPress: () => onOpen(mockAnchor),
          testID,
        },
        children,
      ),
  };
});

describe.each([false, true])('PopoverMenu (native presses: %s)', (shouldUseNativePresses) => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockShouldUseNativePresses = shouldUseNativePresses;
    mockAnchor = { height: 44, pageX: 16, pageY: 700, width: 44 };
    mockProgress = 1;
    mockIsVisible = true;
    mockSupportsLiquidGlass = true;
    mockReducedTransparency = false;
    mockSurfaceMountCount = 0;
    mockDeferDismiss = false;
    latestOnShow = undefined;
    mockUseMenuMotionCalls.length = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it('opens above with start alignment, closes on header or item press, and invokes callbacks', () => {
    const onHeaderPress = jest.fn();
    const onSubPress = jest.fn();
    const onSignOutPress = jest.fn();

    act(() => {
      renderer = create(
        <PopoverMenu
          header={<Text>Profile Header</Text>}
          headerTestID="menu-header"
          items={[
            {
              accessibilityValue: { text: 'Pro · 80%' },
              group: 'cloud',
              id: 'sub',
              label: 'Subscription',
              onPress: onSubPress,
              testID: 'row-sub',
            },
            {
              destructive: true,
              group: 'account',
              id: 'out',
              label: 'Sign Out',
              onPress: onSignOutPress,
              testID: 'row-out',
            },
          ]}
          menuTestID="account-popover"
          onHeaderPress={onHeaderPress}
          preferredAlign="start"
          preferredPlacement="above"
          testID="avatar-trigger"
        >
          <View />
        </PopoverMenu>,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'account-popover' })).toHaveLength(0);

    const openTrigger = () => renderer!.root.findByType('AnchoredTriggerMock' as never);
    const measureView = () =>
      renderer!.root
        .findAllByType(View)
        .find((node) => node.props.className === 'absolute opacity-0')!;

    act(() => {
      openTrigger().props.onPress();
    });
    act(() => {
      measureView().props.onLayout({ nativeEvent: { layout: { height: 180 } } });
      latestOnShow?.();
    });

    expect(renderer!.root.findAllByProps({ testID: 'account-popover' }).length).toBeGreaterThan(0);
    const dividerViews = renderer!.root.findAllByType(View).filter((node) => {
      const className = String(node.props.className ?? '');
      return className.includes('h-px') || className.includes('bg-border');
    });
    expect(dividerViews).toHaveLength(0);
    const rowSub = renderer!.root.findByProps({ accessibilityRole: 'menuitem', testID: 'row-sub' });
    expect(rowSub).toBeTruthy();
    expect(rowSub.props.accessibilityValue).toEqual({ text: 'Pro · 80%' });
    expect(rowSub.findByType(Text).props.numberOfLines).toBe(1);

    const scrollView = renderer!.root.findByType(ScrollView);
    expect(scrollView.props.contentContainerClassName).toContain(
      pressSurface.menu.containerPaddingClassName,
    );
    const headerButton = renderer!.root.findByProps({
      accessibilityRole: 'button',
      testID: 'menu-header',
    });
    for (const target of [headerButton, rowSub]) {
      const surface = shouldUseNativePresses ? target.props.children({ pressed: true }) : target;
      const surfaceClasses = String(surface.props.className);
      expect(surfaceClasses).toContain('rounded-2xl');
      expect(surfaceClasses).toContain('border-continuous');
      if (shouldUseNativePresses) {
        expect(target.props.children({ pressed: false }).props.collapsable).toBe(false);
        expect(surface.props.collapsable).toBe(false);
      }
    }

    act(() => {
      renderer!.root
        .findByProps({ accessibilityRole: 'button', testID: 'menu-header' })
        .props.onPress();
    });

    expect(onHeaderPress).toHaveBeenCalledTimes(1);

    act(() => {
      openTrigger().props.onPress();
    });
    act(() => {
      measureView().props.onLayout({ nativeEvent: { layout: { height: 180 } } });
      latestOnShow?.();
    });
    act(() => {
      renderer!.root
        .findByProps({ accessibilityRole: 'menuitem', testID: 'row-out' })
        .props.onPress();
    });
    expect(onSignOutPress).toHaveBeenCalledTimes(1);
    expect(onSubPress).not.toHaveBeenCalled();
  });

  it('defers MenuSurface until both layout measurement and overlay presentation complete, and animates from the anchor without overshoot jitter', () => {
    const items = [{ id: 'sub', label: 'Subscription', onPress: jest.fn(), testID: 'row-sub' }];
    const renderTree = () => (
      <PopoverMenu
        items={items}
        menuTestID="account-popover"
        preferredAlign="start"
        preferredPlacement="above"
        preferredWidth={256}
        testID="avatar-trigger"
      >
        <View />
      </PopoverMenu>
    );

    act(() => {
      renderer = create(renderTree());
    });
    act(() => {
      renderer!.root.findByType('AnchoredTriggerMock' as never).props.onPress();
    });

    const measureView = () =>
      renderer!.root
        .findAllByType(View)
        .find((node) => node.props.className === 'absolute opacity-0');
    expect(measureView()).toBeTruthy();
    expect(renderer!.root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(mockUseMenuMotionCalls.at(-1)).toEqual({
      isOpen: true,
      isMeasured: false,
      motion: { closeMotion: popoverCloseMotion, openMotion: popoverOpenMotion },
    });
    expect(popoverOpenMotion.easing).toBe(easing.settle);
    expect(popoverCloseMotion.easing).toBe(easing.settle);

    // Measuring before Modal.onShow must keep MenuSurface unmounted so GlassView cannot install prematurely.
    act(() => {
      measureView()!.props.onLayout({ nativeEvent: { layout: { height: 180 } } });
    });
    expect(renderer!.root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'account-popover' }).props.focusReady).toBe(false);
    expect(mockUseMenuMotionCalls.at(-1)).toMatchObject({ isOpen: true, isMeasured: false });

    act(() => {
      latestOnShow?.();
    });
    expect(
      renderer!.root
        .findAllByProps({ testID: 'account-popover' })
        .some((node) => node.props.focusReady === true),
    ).toBe(true);
    expect(mockUseMenuMotionCalls.at(-1)).toMatchObject({ isOpen: true, isMeasured: true });
    expect(mockSurfaceMountCount).toBe(1);

    const menuContainer = () => renderer!.root.findByProps({ role: 'menu' });
    const menuContent = () =>
      renderer!.root
        .findAllByProps({ testID: 'account-popover' })
        .find((node) => typeof node.props.onLayout === 'function')!;
    const surfaceNode = menuContainer().findAll(
      (node) =>
        Boolean(node.props.contentStyle) &&
        node.findAllByProps({ testID: 'account-popover' }).length > 0,
    )[0];
    const overlaySlot = renderer!.root
      .findAllByType(View)
      .find(
        (node) =>
          node.props.className === 'absolute' &&
          node.findAllByProps({ testID: 'account-popover' }).length > 0,
      );
    expect(overlaySlot).toBeTruthy();
    expect(surfaceNode?.props).toMatchObject({
      contentStyle: { height: '100%', width: '100%' },
      style: { height: '100%', width: '100%' },
      tintClassName: 'bg-popover',
    });

    mockProgress = 1.2;
    act(() => renderer!.update(renderTree()));
    const settledContainerStyle = StyleSheet.flatten(menuContainer().props.style);
    expect(settledContainerStyle).toEqual({
      height: 180,
      left: 16,
      opacity: 1,
      top: 512,
      transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      width: 256,
    });
    expect(StyleSheet.flatten(menuContent().props.style)).toMatchObject({
      bottom: 0,
      maxHeight: 480,
      opacity: 1,
      position: 'absolute',
      width: 256,
    });

    // Mid-open: keeps outer GlassView wrapper at opacity 1 while scaling from the bottom-left anchor.
    mockProgress = 0.5;
    act(() => renderer!.update(renderTree()));
    const midContainerStyle = StyleSheet.flatten(menuContainer().props.style);
    expect(midContainerStyle.height).toBe(180);
    expect(midContainerStyle.width).toBe(256);
    expect(midContainerStyle.left).toBe(16);
    expect(midContainerStyle.top).toBe(512);
    expect(midContainerStyle.opacity).toBe(1);
    const midTransform = midContainerStyle.transform as Record<string, number>[];
    expect(midTransform[0].translateX).toBeCloseTo(-7.42, 4);
    expect(midTransform[1].translateY).toBeCloseTo(10.3, 4);
    expect(midTransform[2].scale).toBeCloseTo(0.93, 4);
    expect(StyleSheet.flatten(menuContent().props.style)).toMatchObject({
      bottom: 0,
      maxHeight: 480,
      opacity: 0.5,
      position: 'absolute',
      width: 256,
    });

    // Fallback/non-glass surface fades smoothly during open as well.
    mockSupportsLiquidGlass = false;
    mockProgress = 0.2;
    act(() => renderer!.update(renderTree()));
    expect(StyleSheet.flatten(menuContainer().props.style).opacity).toBeCloseTo(0.6, 4);

    // Reduce Transparency forces the same non-glass fallback even when Liquid Glass is supported.
    mockSupportsLiquidGlass = true;
    mockReducedTransparency = true;
    act(() => renderer!.update(renderTree()));
    expect(StyleSheet.flatten(menuContainer().props.style).opacity).toBeCloseTo(0.6, 4);
  });

  it('also waits for layout if onShow fires first and remounts MenuSurface on rapid reopen', () => {
    mockDeferDismiss = true;
    const items = [{ id: 'sub', label: 'Subscription', onPress: jest.fn(), testID: 'row-sub' }];
    act(() => {
      renderer = create(
        <PopoverMenu
          items={items}
          menuTestID="account-popover"
          preferredAlign="start"
          preferredPlacement="above"
          testID="avatar-trigger"
        >
          <View />
        </PopoverMenu>,
      );
    });
    const openTrigger = () => renderer!.root.findByType('AnchoredTriggerMock' as never);
    act(() => {
      openTrigger().props.onPress();
    });

    const measureView = () =>
      renderer!.root
        .findAllByType(View)
        .find((node) => node.props.className === 'absolute opacity-0');

    act(() => {
      latestOnShow?.();
    });
    expect(renderer!.root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(mockUseMenuMotionCalls.at(-1)).toMatchObject({ isOpen: true, isMeasured: false });

    act(() => {
      measureView()!.props.onLayout({ nativeEvent: { layout: { height: 180 } } });
    });
    expect(renderer!.root.findByProps({ role: 'menu' })).toBeTruthy();
    expect(mockSurfaceMountCount).toBe(1);

    // Close without Modal dismissal finishing, verify closing fade, then reopen and verify fresh mount.
    const mockOverlay = renderer!.root.findByProps({ testID: 'account-popover' });
    mockProgress = 0.5;
    act(() => {
      mockOverlay.props.onClose();
    });
    expect(
      StyleSheet.flatten(renderer!.root.findByProps({ role: 'menu' }).props.style).opacity,
    ).toBe(0.5);

    mockProgress = 1;
    act(() => {
      openTrigger().props.onPress();
    });
    expect(mockSurfaceMountCount).toBe(2);

    // Completing exit (`isVisible: false`) must not remount the hidden measurement view, and
    // reopening after `isVisible` became false must wait for `onShow` again before mounting GlassView.
    mockProgress = 0;
    mockIsVisible = false;
    act(() => {
      mockOverlay.props.onClose();
    });
    expect(measureView()).toBeUndefined();
    expect(renderer!.root.findAllByProps({ role: 'menu' })).toHaveLength(0);

    mockProgress = 1;
    mockIsVisible = true;
    act(() => {
      openTrigger().props.onPress();
    });
    expect(renderer!.root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    act(() => {
      latestOnShow?.();
    });
    expect(renderer!.root.findByProps({ role: 'menu' })).toBeTruthy();
    expect(mockSurfaceMountCount).toBe(3);
  });

  it('dismisses the Android popover when the keyboard moves the trigger', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const remove = jest.fn();
    const subscribe = jest
      .spyOn(KeyboardEvents, 'addListener')
      .mockImplementation(
        () => ({ remove }) as unknown as ReturnType<typeof KeyboardEvents.addListener>,
      );

    act(() => {
      renderer = create(
        <PopoverMenu
          items={[{ id: 'sub', label: 'Subscription', onPress: jest.fn(), testID: 'row-sub' }]}
          menuTestID="account-popover"
          testID="avatar-trigger"
        >
          <View />
        </PopoverMenu>,
      );
    });
    act(() => {
      renderer!.root.findByType('AnchoredTriggerMock' as never).props.onPress();
    });

    expect(subscribe).toHaveBeenCalledTimes(2);
    const showListener = subscribe.mock.calls.find(([event]) => event === 'keyboardWillShow')?.[1];
    act(() => showListener?.(KeyboardController.state()));
    expect(renderer!.root.findAllByProps({ testID: 'account-popover' })).toHaveLength(0);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('wraps the popover trigger in GestureTouchBarrier', () => {
    jest.replaceProperty(Platform, 'OS', 'android');

    act(() => {
      renderer = create(
        <PopoverMenu
          items={[{ id: 'sub', label: 'Subscription', onPress: jest.fn(), testID: 'row-sub' }]}
          menuTestID="account-popover"
          testID="avatar-trigger"
        >
          <View />
        </PopoverMenu>,
      );
    });

    const barrier = renderer!.root.findByType(GestureTouchBarrier);
    expect(barrier.findByType('AnchoredTriggerMock' as never).props.testID).toBe('avatar-trigger');
  });

  it('uses AnchoredMenuSurface with default expanding overshoot motion on Android without waiting for onShow', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onHeaderPress = jest.fn();
    const onSubPress = jest.fn();

    act(() => {
      renderer = create(
        <PopoverMenu
          header={<Text>Profile Header</Text>}
          headerTestID="menu-header"
          items={[
            {
              id: 'sub',
              label: 'Subscription',
              onPress: onSubPress,
              testID: 'row-sub',
            },
          ]}
          menuTestID="account-popover"
          onHeaderPress={onHeaderPress}
          preferredAlign="start"
          preferredPlacement="above"
          preferredWidth={256}
          testID="avatar-trigger"
        >
          <View />
        </PopoverMenu>,
      );
    });

    act(() => {
      renderer!.root.findByType('AnchoredTriggerMock' as never).props.onPress();
    });

    // Mounts the expanding menu panel immediately without iOS GlassView's deferred onShow gate.
    expect(renderer!.root.findByProps({ role: 'menu' })).toBeTruthy();
    expect(mockUseMenuMotionCalls.at(-1)).toEqual({
      isOpen: true,
      isMeasured: false,
      motion: undefined,
    });

    // Only one ScrollView (owned by MenuPanel), never a nested ScrollView.
    expect(renderer!.root.findAllByType(ScrollView)).toHaveLength(1);
    expect(renderer!.root.findByType(ScrollView).props.contentContainerClassName).toContain(
      pressSurface.menu.containerPaddingClassName,
    );

    const headerButton = renderer!.root.findByProps({
      accessibilityRole: 'button',
      testID: 'menu-header',
    });
    const rowSub = renderer!.root.findByProps({ accessibilityRole: 'menuitem', testID: 'row-sub' });
    for (const target of [headerButton, rowSub]) {
      const surface = shouldUseNativePresses ? target.props.children({ pressed: true }) : target;
      expect(String(surface.props.className)).toContain('rounded-2xl');
      expect(String(surface.props.className)).toContain('border-continuous');
    }

    act(() => {
      headerButton.props.onPress();
    });
    expect(onHeaderPress).toHaveBeenCalledTimes(1);
  });
});
