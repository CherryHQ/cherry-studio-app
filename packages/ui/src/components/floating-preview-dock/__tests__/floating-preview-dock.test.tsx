import { StyleSheet } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { toolbarMetrics } from '../../../layout/toolbar-metrics';
import { composerContentGap } from '../../composer/utils/composer-dock-layout';
import { FloatingPreviewDock, type FloatingPreviewDockProps } from '../floating-preview-dock';

jest.mock('../../background-press', () => ({ BackgroundPressExclusion: 'Exclusion' }));
jest.mock('../../bottom-sheet', () => ({
  BottomSheet: ({
    children,
    footer,
    headerAction,
    ...props
  }: {
    children?: React.ReactNode;
    footer?: React.ReactNode;
    headerAction?: React.ReactNode;
    open?: boolean;
  }) =>
    props.open
      ? jest.requireActual('react').createElement('Sheet', props, headerAction, children, footer)
      : null,
}));
jest.mock('../../button', () => ({ Button: 'Button' }));
jest.mock('../../chip/badge', () => ({ Badge: 'Badge' }));
jest.mock('../../surface', () => ({ Surface: 'Surface' }));
jest.mock('../../tactile-pressable', () => ({ TactilePressable: 'Target' }));
jest.mock('../../image', () => ({ Image: 'Image' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34 }),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Anchor' },
  Easing: { bezier: () => () => 0, linear: () => 0 },
  ReduceMotion: { System: 'system' },
  useAnimatedStyle: jest.fn((calculate: () => object) => calculate()),
  useDerivedValue: (get: () => number) => ({ get }),
  useSharedValue: <T,>(initial: T) => {
    let current = initial;
    return {
      get: () => current,
      set: (next: T) => {
        current = next;
      },
    };
  },
  withSpring: <T,>(value: T) => value,
}));

const height = (value: number) => ({ get: () => value }) as SharedValue<number>;
let renderer: ReactTestRenderer;

function renderDock(props: FloatingPreviewDockProps) {
  act(() => {
    renderer = create(<FloatingPreviewDock {...props} />);
  });
  return renderer.root;
}

afterEach(() => {
  act(() => renderer.unmount());
  jest.clearAllMocks();
});

it.each([
  [undefined, 34],
  [height(12), 34 + 80],
  [height(110), 110 + 80],
] as const)(
  'notice clears the safe area and follows lift only with a composer (%#)',
  (composerHeight, inset) => {
    const root = renderDock({
      variant: 'notice',
      message: 'Timed out',
      closeLabel: 'Close',
      onClose: jest.fn(),
      composerHeight,
      dockLift: height(80),
    });
    const anchor = root.find(
      (node) => node.props.pointerEvents === 'box-none' && node.props.style != null,
    );
    const style = StyleSheet.flatten(anchor.props.style);
    expect(style.transform).toEqual([{ translateY: -(inset + composerContentGap) }]);
    expect(style.bottom).toBeUndefined();
  },
);

it('anchors the minimized pill at the top-right below the header inset', () => {
  const onPress = jest.fn();
  const root = renderDock({
    variant: 'pill',
    label: 'Notes',
    countLabel: '2/10',
    topInset: 92,
    onPress,
    testID: 'pill',
  });
  const anchor = root.find(
    (node) => node.props.pointerEvents === 'box-none' && node.props.style != null,
  );
  const style = StyleSheet.flatten(anchor.props.style);
  expect(style.top).toBe(100);
  const target = root.findByProps({ testID: 'pill' });
  target.props.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('anchors the collapsed PiP at the top-right by default, expands on tap, and closes cleanly', () => {
  const onExpand = jest.fn();
  const onClose = jest.fn();
  const onTakeOver = jest.fn();
  const root = renderDock({
    variant: 'collapsed',
    title: 'Notes',
    countLabel: '1/5',
    closeLabel: 'Hide',
    expandLabel: 'Expand Notes',
    onClose,
    onExpand,
    testID: 'pip-collapsed',
    preview: {
      screenshotBase64: 'c2NyZWVu',
      accessibilityLabel: 'Preview',
      unavailableLabel: 'Unavailable',
      action: { label: 'Take over', onPress: onTakeOver, testID: 'takeover' },
    },
  });
  const anchor = root.find(
    (node) => node.props.pointerEvents === 'box-none' && node.props.style != null,
  );
  const style = StyleSheet.flatten(anchor.props.style);
  expect(style.top).toBe(44 + toolbarMetrics.rowHeight + 8);
  expect(style.transform).toEqual([{ translateX: 0 }, { translateY: 0 }]);
  expect(root.findAllByProps({ testID: 'takeover' })).toHaveLength(0);

  root.findByProps({ testID: 'pip-collapsed' }).props.onPress();
  expect(onExpand).toHaveBeenCalledTimes(1);
  expect(onTakeOver).not.toHaveBeenCalled();

  root.findByProps({ accessibilityLabel: 'Hide' }).props.onPress();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('renders expanded controls inside CherryUI BottomSheet and activates takeover on preview press', () => {
  const onCollapse = jest.fn();
  const onTakeOver = jest.fn();
  const root = renderDock({
    variant: 'expanded',
    title: 'Notes',
    countLabel: '1/5',
    status: 'Active',
    actions: null,
    closeLabel: 'Collapse',
    onCollapse,
    testID: 'pip-expanded',
    preview: {
      screenshotBase64: 'c2NyZWVu',
      accessibilityLabel: 'Preview',
      unavailableLabel: 'Unavailable',
      action: { label: 'Take over', onPress: onTakeOver, testID: 'takeover' },
    },
  });
  const sheet = root.findByProps({ testID: 'pip-expanded' });
  expect(sheet.props.size).toBe('content');
  expect(sheet.props.title).toBe('Notes');
  expect(sheet.props.open).toBe(true);
  sheet.props.onClose();
  expect(onCollapse).toHaveBeenCalledTimes(1);

  root.findByProps({ testID: 'takeover' }).props.onPress();
  expect(onTakeOver).toHaveBeenCalledTimes(1);
});
