import { AnchoredMenuSurface } from '@ui/components/menu/anchored-menu-surface';
import { MenuPanel } from '@ui/components/menu/menu-panel';
import { Dimensions, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DockMenu } from '../menu';

let lastOverlayProps:
  | {
      isOpen: boolean;
      onClose: (action?: () => void) => void;
      onClosed: () => void;
      testID?: string;
    }
  | undefined;

jest.mock('@cherrystudio/app-icons/icons/chevron-left', () => 'ChevronLeftIcon');
jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => 'ChevronRightIcon');
jest.mock('@cherrystudio/app-icons/icons/pin', () => 'PinIcon');
jest.mock('@cherrystudio/app-icons/icons/pin-off', () => 'PinOffIcon');

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => ({ fontScale: 1, height: 800, scale: 1, width: 400 }),
}));

jest.mock('@ui/components/menu/use-menu-motion', () => ({
  useMenuMotion: () => ({ isVisible: true, progress: { value: 1 } }),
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

jest.mock('@ui/components/menu/menu-overlay', () => {
  const React = jest.requireActual('react');
  const { Pressable, View } = jest.requireActual('react-native');
  const { MenuInteraction } = jest.requireActual('@ui/components/menu/menu-interaction');

  return {
    MenuOverlay: ({
      children,
      isOpen,
      onClose,
      onClosed,
      testID,
    }: {
      children: React.ReactNode;
      isOpen: boolean;
      onClose: (action?: () => void) => void;
      onClosed: () => void;
      testID?: string;
    }) => {
      lastOverlayProps = { isOpen, onClose, onClosed, testID };
      return React.createElement(
        MenuInteraction,
        {
          value: {
            isOpen,
            close: onClose,
            shouldUseNativePresses: false,
          },
        },
        React.createElement(
          View,
          null,
          React.createElement(Pressable, {
            onPress: () => {
              if (isOpen) onClose();
            },
            testID: testID ? `${testID}-backdrop` : undefined,
          }),
          children,
        ),
      );
    },
  };
});

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ borderRadius: 32 }) }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
}));

describe('DockMenu', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    lastOverlayProps = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it('returns null when no dock actions are provided', () => {
    act(() => {
      renderer = create(
        <DockMenu
          closeLabel="Close"
          onClose={jest.fn()}
          target={{ id: 'agents', x: 100, y: 700 }}
        />,
      );
    });

    expect(renderer!.toJSON()).toBeNull();
  });

  it('renders inside AnchoredMenuSurface with pointer anchor and shared MenuPanel testID', () => {
    const onClose = jest.fn();
    act(() => {
      renderer = create(
        <DockMenu
          closeLabel="Close"
          moveLeft={{ label: 'Move left', onPress: jest.fn() }}
          onClose={onClose}
          target={{ id: 'drawings', x: 160, y: 740 }}
          unpin={{ label: 'Unpin', onPress: jest.fn() }}
        />,
      );
    });

    const surface = renderer!.root.findByType(AnchoredMenuSurface);
    expect(surface.props).toMatchObject({
      anchor: { height: 0, pageX: 160, pageY: 740, width: 0 },
      isOpen: true,
      menuTestID: 'nav-pin-popover',
      preferredPlacement: 'above',
      preferredWidth: 208,
    });
    expect(renderer!.root.findByType(MenuPanel).props.testID).toBe('nav-pin-popover');
    expect(renderer!.root.findByProps({ testID: 'nav-pin-popover-backdrop' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'nav-popover-move-left-drawings' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'nav-popover-unpin-drawings' })).toBeTruthy();
  });

  it('applies muted styling to pin while keeping it pressable', () => {
    const onPin = jest.fn();
    const onClose = jest.fn();
    act(() => {
      renderer = create(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          pin={{ label: 'Pin to dock', muted: true, onPress: onPin }}
          target={{ id: 'drawings', x: 100, y: 200 }}
        />,
      );
    });

    const row = renderer!.root.findByProps({
      accessibilityRole: 'menuitem',
      testID: 'nav-popover-pin-drawings',
    });
    expect(row.props.disabled).toBe(false);
    expect(String(row.props.className)).toContain('opacity-60');
    const label = row.findByType(Text);
    expect(String(label.props.className)).toContain('text-muted-foreground');

    act(() => row.props.onPress());
    expect(lastOverlayProps?.isOpen).toBe(false);
    expect(onPin).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    act(() => lastOverlayProps?.onClosed());
    expect(onPin).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('defers action and onClose until dismissal completes and ignores duplicate presses', () => {
    const order: string[] = [];
    const onUnpin = jest.fn(() => order.push('action'));
    const onClose = jest.fn(() => order.push('close'));

    act(() => {
      renderer = create(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          target={{ id: 'drawings', x: 160, y: 740 }}
          unpin={{ label: 'Unpin', onPress: onUnpin }}
        />,
      );
    });

    const row = renderer!.root.findByProps({
      accessibilityRole: 'menuitem',
      testID: 'nav-popover-unpin-drawings',
    });
    act(() => row.props.onPress());
    expect(lastOverlayProps?.isOpen).toBe(false);
    expect(order).toEqual([]);

    // Pressing again while closing must not overwrite or duplicate the action.
    act(() => row.props.onPress());
    act(() => lastOverlayProps?.onClosed());
    expect(order).toEqual(['action', 'close']);
    expect(onUnpin).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on backdrop press and on window dimension changes', () => {
    const onClose = jest.fn();
    let onDimensionChange:
      | ((event: { window: { width: number; height: number; fontScale: number } }) => void)
      | undefined;
    const remove = jest.fn();
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      fontScale: 1,
      height: 800,
      scale: 1,
      width: 400,
    });
    jest.spyOn(Dimensions, 'addEventListener').mockImplementation((_event, handler) => {
      onDimensionChange = handler as typeof onDimensionChange;
      return { remove };
    });

    act(() => {
      renderer = create(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          pin={{ label: 'Pin to dock', onPress: jest.fn() }}
          target={{ id: 'drawings', x: 100, y: 200 }}
        />,
      );
    });

    act(() => renderer!.root.findByProps({ testID: 'nav-pin-popover-backdrop' }).props.onPress());
    expect(lastOverlayProps?.isOpen).toBe(false);
    act(() => lastOverlayProps?.onClosed());
    expect(onClose).toHaveBeenCalledTimes(1);

    // Re-open with a new target and verify window resize triggers close.
    act(() => {
      renderer!.update(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          pin={{ label: 'Pin to dock', onPress: jest.fn() }}
          target={{ id: 'files', x: 120, y: 240 }}
        />,
      );
    });
    expect(lastOverlayProps?.isOpen).toBe(true);

    act(() => onDimensionChange?.({ window: { fontScale: 1, height: 800, width: 500 } }));
    expect(lastOverlayProps?.isOpen).toBe(false);
    act(() => lastOverlayProps?.onClosed());
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps closing state stable for identical target coordinates and resets when target changes', () => {
    const onClose = jest.fn();
    act(() => {
      renderer = create(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          pin={{ label: 'Pin to dock', onPress: jest.fn() }}
          target={{ id: 'drawings', x: 100, y: 200 }}
        />,
      );
    });

    act(() =>
      renderer!.root
        .findByProps({ accessibilityRole: 'menuitem', testID: 'nav-popover-pin-drawings' })
        .props.onPress(),
    );
    expect(lastOverlayProps?.isOpen).toBe(false);

    // Fresh object reference with identical coordinates must not reopen mid-close.
    act(() => {
      renderer!.update(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          pin={{ label: 'Pin to dock', onPress: jest.fn() }}
          target={{ id: 'drawings', x: 100, y: 200 }}
        />,
      );
    });
    expect(lastOverlayProps?.isOpen).toBe(false);

    // A genuinely new target resets open state.
    act(() => {
      renderer!.update(
        <DockMenu
          closeLabel="Close"
          onClose={onClose}
          pin={{ label: 'Pin to dock', onPress: jest.fn() }}
          target={{ id: 'files', x: 100, y: 200 }}
        />,
      );
    });
    expect(lastOverlayProps?.isOpen).toBe(true);
  });
});
