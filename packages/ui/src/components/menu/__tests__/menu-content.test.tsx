import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { pressSurface } from '../../../utils/press-surface';
import { MenuContent } from '../menu-content';
import { menuRestingScale, menuSlideDistance } from '../menu-motion';
import { MenuPanel } from '../menu-panel';

const mockOpenChange = jest.fn();
const mockClosed = jest.fn();
let mockShouldUseNativePresses = false;
let mockProgress = 1;
const anchor = { height: 48, pageX: 16, pageY: 120, width: 200 };

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => ({ fontScale: 1, height: 800, scale: 1, width: 400 }),
}));

jest.mock('../use-menu-motion', () => ({
  useMenuMotion: () => ({ isVisible: true, progress: { value: mockProgress } }),
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    cancelAnimation: jest.fn(),
    Easing: { bezier: () => 'bezier' },
    interpolate: (value: number, _input: number[], output: number[]) =>
      output[0] + (output[1] - output[0]) * value,
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) => {
      const ref = React.useRef({
        value: initial,
        set(next: number) {
          this.value = next;
        },
      });
      return ref.current;
    },
    withTiming: (value: number) => value,
  };
});

jest.mock('../menu-overlay', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const { MenuInteraction } = jest.requireActual('../menu-interaction');

  return {
    MenuOverlay: ({
      children,
      isOpen,
      onClose,
      ...props
    }: {
      children: React.ReactNode;
      isOpen: boolean;
      onClose: () => void;
    }) =>
      React.createElement(
        MenuInteraction,
        {
          value: {
            isOpen,
            close: onClose,
            shouldUseNativePresses: mockShouldUseNativePresses,
          },
        },
        React.createElement(View, props, children),
      ),
  };
});

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({}) }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
}));

jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/git-fork', () => () => null);

// Native coordinate/scroll arbitration needs device coverage. These cases
// protect the shared action, dismissal, and accessibility contract in both paths.
describe.each([false, true])('MenuContent (native presses: %s)', (shouldUseNativePresses) => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockOpenChange.mockReset();
    mockShouldUseNativePresses = shouldUseNativePresses;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockProgress = 1;
    jest.restoreAllMocks();
  });

  it.each([
    { name: 'ordinary touch', pageX: 100, pageY: 240, left: 100, top: 248, direction: -1 },
    { name: 'lower-right edge', pageX: 390, pageY: 730, left: 176, top: 602, direction: 1 },
    { name: 'upper-left edge', pageX: 2, pageY: 2, left: 16, top: 40, direction: -1 },
  ])(
    'positions a pointer menu within the safe area: $name',
    ({ pageX, pageY, left, top, direction }) => {
      act(() => {
        renderer = create(
          <MenuContent
            anchor={{ height: 0, pageX, pageY, width: 0 }}
            isOpen
            items={[{ id: 'copy', label: 'Copy', onPress: jest.fn() }]}
            onClose={mockOpenChange}
            onClosed={mockClosed}
          />,
        );
      });
      act(() => {
        renderer!.root.findByType(MenuPanel).props.onLayout({
          nativeEvent: { layout: { height: 120 } },
        });
      });

      expect(renderer!.root.findByProps({ role: 'menu' }).props.style).toMatchObject({
        height: 120,
        left,
        top,
        width: 208,
      });
      mockProgress = 0.5;
      const halfway = (
        <MenuContent
          anchor={{ height: 0, pageX, pageY, width: 0 }}
          isOpen
          items={[]}
          onClose={mockOpenChange}
          onClosed={mockClosed}
        />
      );
      act(() => renderer!.update(halfway));
      const panel = renderer!.root.find(
        (node) => node.type === View && typeof node.props.onLayout === 'function',
      );
      const style = StyleSheet.flatten(panel.props.style);
      expect(style).toMatchObject({
        opacity: 0.5,
        transform: [
          { translateX: (menuSlideDistance * direction) / 2 },
          { scale: menuRestingScale + (1 - menuRestingScale) / 2 },
        ],
      });
      expect(style).not.toHaveProperty('filter');
    },
  );

  it('keeps a button menu aligned to the right edge of its measured trigger', () => {
    act(() => {
      renderer = create(
        <MenuContent
          anchor={{ height: 44, pageX: 200, pageY: 240, width: 44 }}
          isOpen
          items={[{ id: 'copy', label: 'Copy', onPress: jest.fn() }]}
          onClose={mockOpenChange}
          onClosed={mockClosed}
        />,
      );
    });
    act(() => {
      renderer!.root.findByType(MenuPanel).props.onLayout({
        nativeEvent: { layout: { height: 120 } },
      });
    });

    expect(renderer!.root.findByProps({ role: 'menu' }).props.style).toMatchObject({
      left: 36,
      top: 292,
    });
    expect(renderer!.root.findByType(MenuPanel).props.slideDirection).toBe(1);
  });

  it('hands the selected action to dismissal without running it in the open menu', () => {
    const order: string[] = [];
    mockOpenChange.mockImplementation(() => order.push('close'));
    const onPress = jest.fn(() => {
      order.push('action');
      throw new Error('Action failed');
    });

    act(() => {
      renderer = create(
        <MenuContent
          anchor={anchor}
          isOpen
          onClose={mockOpenChange}
          onClosed={mockClosed}
          items={[{ destructive: true, id: 'delete', label: 'Delete', onPress }]}
        />,
      );
    });

    act(() => renderer!.root.findByProps({ accessibilityLabel: 'Delete' }).props.onPress());
    expect(order).toEqual(['close']);
    expect(mockOpenChange).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    expect(() => mockOpenChange.mock.calls[0][0]()).toThrow('Action failed');
    expect(order).toEqual(['close', 'action']);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('never dispatches a disabled action or dismisses for it', () => {
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <MenuContent
          anchor={anchor}
          isOpen
          onClose={mockOpenChange}
          onClosed={mockClosed}
          items={[{ disabled: true, id: 'delete', label: 'Delete', onPress }]}
        />,
      );
    });

    const item = renderer!.root.findByProps({ accessibilityLabel: 'Delete' });
    expect(item.props.disabled).toBe(true);
    act(() => item.props.onPress());
    expect(onPress).not.toHaveBeenCalled();
    expect(mockOpenChange).not.toHaveBeenCalled();
  });

  it('keeps check state controlled by the caller and exposes it to accessibility', () => {
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <MenuContent
          anchor={anchor}
          isOpen
          onClose={mockOpenChange}
          onClosed={mockClosed}
          items={[{ checked: true, id: 'pin', label: 'Pin', onPress }]}
        />,
      );
    });

    const item = renderer!.root.findByProps({ accessibilityLabel: 'Pin' });
    expect(item.props).toMatchObject({
      accessibilityLabel: 'Pin',
      accessibilityRole: 'checkbox',
      accessibilityState: { checked: true, disabled: false },
    });
    act(() => item.props.onPress());
    expect(mockOpenChange).toHaveBeenCalledWith(onPress);
    expect(item.props.accessibilityState.checked).toBe(true);
  });

  it('stops accepting selections as soon as closing begins', () => {
    const items = [{ id: 'rename', label: 'Rename', onPress: jest.fn() }];
    act(() => {
      renderer = create(
        <MenuContent
          anchor={anchor}
          isOpen
          items={items}
          onClose={mockOpenChange}
          onClosed={mockClosed}
        />,
      );
    });
    act(() =>
      renderer!.update(
        <MenuContent
          anchor={anchor}
          isOpen={false}
          items={items}
          onClose={mockOpenChange}
          onClosed={mockClosed}
        />,
      ),
    );
    act(() => renderer!.root.findByProps({ accessibilityLabel: 'Rename' }).props.onPress());
    expect(items[0].onPress).not.toHaveBeenCalled();
    expect(mockOpenChange).not.toHaveBeenCalled();
  });

  it('renders concentric menu container padding and continuous rounded press rows', () => {
    act(() => {
      renderer = create(
        <MenuContent
          anchor={anchor}
          isOpen
          items={[{ id: 'rename', label: 'Rename', onPress: jest.fn() }]}
          onClose={mockOpenChange}
          onClosed={mockClosed}
        />,
      );
    });

    const scrollView = renderer!.root.findByType(ScrollView);
    expect(scrollView.props.contentContainerClassName).toContain(
      pressSurface.menu.containerPaddingClassName,
    );

    const item = renderer!.root.findByProps({ accessibilityLabel: 'Rename' });
    const rowSurface = shouldUseNativePresses ? item.props.children({ pressed: true }) : item;
    const rowSurfaceClassName = String(rowSurface.props.className);
    expect(rowSurfaceClassName).toContain('rounded-2xl');
    expect(rowSurfaceClassName).toContain('border-continuous');
    expect(rowSurfaceClassName).toContain(
      shouldUseNativePresses ? 'bg-secondary-active' : 'active:bg-secondary-active',
    );
    if (shouldUseNativePresses) {
      expect(item.props.children({ pressed: false }).props.collapsable).toBe(false);
      expect(rowSurface.props.collapsable).toBe(false);
    }
  });
});

describe('measured menu anchors during keyboard motion', () => {
  let renderer: ReactTestRenderer | undefined;
  const onClose = jest.fn();
  const render = (isOpen = true) => (
    <MenuContent
      anchor={anchor}
      isOpen={isOpen}
      items={[{ id: 'copy', label: 'Copy', onPress: jest.fn() }]}
      onClose={onClose}
      onClosed={mockClosed}
    />
  );

  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.clearAllMocks();
    jest
      .spyOn(KeyboardEvents, 'addListener')
      .mockImplementation(
        () => ({ remove: jest.fn() }) as unknown as ReturnType<typeof KeyboardEvents.addListener>,
      );
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.restoreAllMocks();
  });

  it.each(['keyboardWillShow', 'keyboardWillHide'] as const)(
    'dismisses an Android menu when %s invalidates its measured anchor',
    (event) => {
      act(() => {
        renderer = create(render());
      });
      expect(onClose).not.toHaveBeenCalled();
      const subscribe = jest.mocked(KeyboardEvents.addListener);
      const listener = subscribe.mock.calls.find(([name]) => name === event)?.[1];
      act(() => listener?.(KeyboardController.state()));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledWith();

      act(() => renderer!.update(render(false)));
      for (const subscription of subscribe.mock.results) {
        expect(subscription.value.remove).toHaveBeenCalledTimes(1);
      }
      expect(subscribe).toHaveBeenCalledTimes(2);
    },
  );

  it('leaves the iOS modal keyboard lifecycle unchanged', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    act(() => {
      renderer = create(render());
    });
    expect(KeyboardEvents.addListener).not.toHaveBeenCalled();
  });
});
