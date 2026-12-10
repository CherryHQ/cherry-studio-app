import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PopoverMenu } from '../popover-menu/popover-menu';

let mockShouldUseNativePresses = false;
let mockAnchor = { height: 44, pageX: 16, pageY: 700, width: 44 };

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => ({ fontScale: 1, height: 800, scale: 1, width: 400 }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
}));

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({}) }));

jest.mock('heroui-native/utils', () => {
  const { twMerge } = jest.requireActual('tailwind-merge');
  return { cn: (...values: unknown[]) => twMerge(values.filter(Boolean).join(' ')) };
});

jest.mock('../use-menu-motion', () => ({
  useMenuMotion: () => ({ isVisible: true, progress: { value: 1 } }),
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    interpolate: (value: number, _input: number[], output: number[]) =>
      output[0] + (output[1] - output[0]) * value,
    useAnimatedStyle: (factory: () => object) => factory(),
  };
});

jest.mock('../menu-panel', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    MenuPanel: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(MockView, props, children),
  };
});

jest.mock('../menu-overlay', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  const { MenuInteraction } = jest.requireActual('../menu-interaction');
  return {
    MenuOverlay: ({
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
    },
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
    mockShouldUseNativePresses = shouldUseNativePresses;
    mockAnchor = { height: 44, pageX: 16, pageY: 700, width: 44 };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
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

    act(() => {
      openTrigger().props.onPress();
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
      renderer!.root
        .findByProps({ accessibilityRole: 'menuitem', testID: 'row-out' })
        .props.onPress();
    });
    expect(onSignOutPress).toHaveBeenCalledTimes(1);
    expect(onSubPress).not.toHaveBeenCalled();
  });
});
