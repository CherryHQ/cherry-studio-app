import { Platform, StyleSheet, Text, View } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { easing } from '../../../motion';
import { popoverCloseMotion, popoverOpenMotion } from '../menu-motion';
import { PopoverMenu } from '../popover-menu/popover-menu';

let mockShouldUseNativePresses = false;
let mockAnchor = { height: 44, pageX: 16, pageY: 700, width: 44 };
let mockProgress = 1;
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

jest.mock('../use-menu-motion', () => ({
  useMenuMotion: (
    isOpen: boolean,
    isMeasured?: boolean,
    motion?: { closeMotion?: unknown; openMotion?: unknown },
  ) => {
    mockUseMenuMotionCalls.push({ isOpen, isMeasured, motion });
    return { isVisible: true, progress: { value: mockProgress } };
  },
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: (...args: number[]) => ({ bezier: args }), linear: 'linear' },
    useAnimatedStyle: (factory: () => object) => factory(),
  };
});

jest.mock('../menu-surface', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    MenuSurface: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(MockView, props, children),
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
    ...props
  }: {
    children: React.ReactNode;
    isOpen: boolean;
    onClose: () => void;
    onClosed: () => void;
  }) => {
    const wasOpen = React.useRef(isOpen);
    React.useEffect(() => {
      if (wasOpen.current && !isOpen) onClosed();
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
    mockShouldUseNativePresses = shouldUseNativePresses;
    mockAnchor = { height: 44, pageX: 16, pageY: 700, width: 44 };
    mockProgress = 1;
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
    });
    act(() => {
      renderer!.root
        .findByProps({ accessibilityRole: 'menuitem', testID: 'row-out' })
        .props.onPress();
    });
    expect(onSignOutPress).toHaveBeenCalledTimes(1);
    expect(onSubPress).not.toHaveBeenCalled();
  });

  it('uses monotonic GPU settle motion without layout resizing or overshoot jitter', () => {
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

    const measureView = renderer!.root
      .findAllByType(View)
      .find((node) => node.props.className === 'absolute opacity-0');
    expect(measureView).toBeTruthy();
    expect(renderer!.root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(mockUseMenuMotionCalls.at(-1)).toEqual({
      isOpen: true,
      isMeasured: false,
      motion: { closeMotion: popoverCloseMotion, openMotion: popoverOpenMotion },
    });
    expect(popoverOpenMotion.easing).toBe(easing.settle);
    expect(popoverCloseMotion.easing).toBe(easing.settle);

    act(() => {
      measureView!.props.onLayout({ nativeEvent: { layout: { height: 180 } } });
    });
    expect(mockUseMenuMotionCalls.at(-1)).toMatchObject({ isOpen: true, isMeasured: true });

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
      width: 256,
    });
    expect(settledContainerStyle).not.toHaveProperty('transform');
    expect(StyleSheet.flatten(menuContent().props.style)).toMatchObject({
      bottom: 0,
      maxHeight: 480,
      opacity: 1,
      position: 'absolute',
      transform: [{ translateY: 0 }],
      width: 256,
    });

    mockProgress = 0.5;
    act(() => renderer!.update(renderTree()));
    const midContainerStyle = StyleSheet.flatten(menuContainer().props.style);
    expect(midContainerStyle).toEqual({
      height: 180,
      left: 16,
      opacity: 1,
      top: 512,
      width: 256,
    });
    expect(midContainerStyle).not.toHaveProperty('transform');
    expect(StyleSheet.flatten(menuContent().props.style)).toMatchObject({
      bottom: 0,
      maxHeight: 480,
      opacity: 0.5,
      position: 'absolute',
      transform: [{ translateY: 3 }],
      width: 256,
    });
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
});
