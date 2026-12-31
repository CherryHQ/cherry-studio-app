import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AnchoredInfoPopover, InfoPopover } from '..';

let mockOnClosed: (() => void) | undefined;
let mockProgress: number | undefined;

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => ({ fontScale: 1, height: 800, scale: 1, width: 400 }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 24, left: 0, right: 0, top: 24 }),
}));

jest.mock('@ui/components/menu/use-menu-motion', () => ({
  useMenuMotion: (isOpen: boolean) => ({
    isVisible: isOpen,
    progress: { value: mockProgress ?? (isOpen ? 1 : 0) },
  }),
}));

jest.mock('react-native-reanimated', () => {
  const { View: RNView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: RNView },
    useAnimatedStyle: (factory: () => object) => factory(),
  };
});

jest.mock('@ui/components/menu/menu-surface', () => {
  const React = jest.requireActual('react');
  const { View: RNView } = jest.requireActual('react-native');
  return {
    MenuSurface: ({ children }: { children: ReactNode }) =>
      React.createElement(RNView, null, children),
  };
});

jest.mock('@ui/components/menu/menu-overlay', () => {
  const React = jest.requireActual('react');
  const { Platform, View: RNView } = jest.requireActual('react-native');
  const { MenuInteraction } = jest.requireActual('@ui/components/menu/menu-interaction');
  return {
    KeyboardMenuOverlay: ({
      children,
      isOpen,
      onClose,
      onClosed,
      testID,
    }: {
      children: ReactNode;
      isOpen: boolean;
      onClose: () => void;
      onClosed: () => void;
      testID?: string;
    }) => {
      mockOnClosed = onClosed;
      return React.createElement(
        MenuInteraction,
        {
          value: {
            isOpen,
            close: onClose,
            shouldUseNativePresses: Platform.OS === 'android',
          },
        },
        React.createElement(RNView, { testID: testID ? `${testID}-overlay` : undefined }, children),
      );
    },
    MenuOverlay: ({ children }: { children: ReactNode }) => children,
  };
});

test('reports a locked value on the trigger that opens the explanation', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <InfoPopover
        accessibilityLabel="Model, Managed"
        accessibilityValue={{ text: 'Pro' }}
        text="Managed"
      >
        <View />
      </InfoPopover>,
    );
  });
  const trigger = tree!.root.find(
    (node) => typeof node.type === 'string' && node.props.accessibilityRole === 'button',
  );
  expect(trigger.props.accessibilityValue).toEqual({ text: 'Pro' });
  act(() => tree.unmount());
});

describe('AnchoredInfoPopover', () => {
  const anchor = { height: 24, pageX: 40, pageY: 200, width: 24 };
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockOnClosed = undefined;
    mockProgress = undefined;
  });

  it.each([
    ['above', 3],
    ['below', -3],
  ] as const)('emerges from the anchor for a panel placed %s', (placement, translateY) => {
    const popover = () => (
      <AnchoredInfoPopover
        anchor={anchor}
        onClose={jest.fn()}
        placement={placement}
        testID="info-popover"
        text="Context summary"
      />
    );
    const style = () =>
      StyleSheet.flatten(
        renderer!.root.find((node) => node.type === View && node.props.testID === 'info-popover')
          .props.style,
      );

    mockProgress = 0.5;
    act(() => {
      renderer = create(popover());
    });
    expect(style()).toMatchObject({
      opacity: 0.5,
      transform: [{ translateY }, { scale: 0.97 }],
    });

    mockProgress = 1.1;
    act(() => renderer!.update(popover()));
    expect(style().opacity).toBe(1);

    mockProgress = 1;
    act(() => renderer!.update(popover()));
    expect(style()).toMatchObject({
      opacity: 1,
      transform: [{ translateY: expect.closeTo(0) }, { scale: 1 }],
    });
  });

  test('renders footer outside the accessible readout container and retains it through close', () => {
    const onClose = jest.fn();
    act(() => {
      renderer = create(
        <AnchoredInfoPopover
          anchor={anchor}
          footer={<View accessibilityRole="button" testID="popover-action" />}
          onClose={onClose}
          text="Context summary"
          testID="info-popover"
        >
          <View testID="popover-readout" />
        </AnchoredInfoPopover>,
      );
    });

    const accessibleReadout = renderer!.root.findByProps({ accessibilityLabel: 'Context summary' });
    expect(accessibleReadout.props.accessible).toBe(true);
    expect(
      accessibleReadout.findAllByProps({ testID: 'popover-readout' }, { deep: false }),
    ).toHaveLength(1);
    expect(
      accessibleReadout.findAllByProps({ testID: 'popover-action' }, { deep: false }),
    ).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'popover-action' })).toBeTruthy();

    act(() => {
      renderer!.update(
        <AnchoredInfoPopover
          anchor={undefined}
          footer={<View accessibilityRole="button" testID="popover-action" />}
          onClose={onClose}
          text="Context summary"
          testID="info-popover"
        >
          <View testID="popover-readout" />
        </AnchoredInfoPopover>,
      );
    });
    expect(
      renderer!.root.findAllByProps({ testID: 'popover-action' }, { deep: false }),
    ).toHaveLength(1);

    act(() => {
      mockOnClosed?.();
    });
    expect(
      renderer!.root.findAllByProps({ testID: 'popover-action' }, { deep: false }),
    ).toHaveLength(0);
  });
});
