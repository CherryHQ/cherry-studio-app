import { StyleSheet, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { toolbarMetrics } from '../../../layout/toolbar-metrics';
import { composerContentGap } from '../../composer/utils/composer-dock-layout';
import {
  clampPipScale,
  fitPipSize,
  FloatingPreviewDock,
  type FloatingPreviewDockProps,
  PIP_MAX_SCALE,
  PIP_MIN_SCALE,
  projectPipVelocity,
  snapPipCorner,
} from '../floating-preview-dock';

jest.mock('../../background-press', () => ({ BackgroundPressExclusion: 'Exclusion' }));
jest.mock('../../button', () => ({ Button: 'Button' }));
jest.mock('../../surface', () => ({ Surface: 'Surface' }));
jest.mock('../../tactile-pressable', () => ({ TactilePressable: 'Target' }));
jest.mock('../../menu', () => ({ ActionMenu: 'Menu' }));
jest.mock('../../image', () => ({ Image: 'Image' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34 }),
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Anchor' },
  cancelAnimation: jest.fn(),
  Easing: { bezier: () => () => 0, linear: () => 0 },
  ReduceMotion: { System: 'system', Never: 'never' },
  useAnimatedStyle: jest.fn((calculate: () => object) => calculate()),
  useDerivedValue: (get: () => number) => ({ get }),
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => {
    let current = initial;
    return {
      get: () => current,
      set: (next: T) => {
        current = next;
      },
    };
  },
  withRepeat: <T,>(value: T) => value,
  withSpring: <T,>(value: T) => value,
  withTiming: <T,>(value: T) => value,
}));

const height = (value: number) => ({ get: () => value }) as SharedValue<number>;
const toolbarLabels = {
  back: 'Back',
  more: 'More',
  hide: 'Hide',
  controlStart: 'Take over',
  controlResume: 'Hand back',
  smaller: 'Smaller',
  larger: 'Larger',
  reset: 'Reset size',
};
let renderer: ReactTestRenderer;

function renderDock(props: FloatingPreviewDockProps) {
  act(() => {
    renderer = create(<FloatingPreviewDock {...props} />);
  });
  return renderer.root;
}

function pressMenuItem(id: string) {
  const menu = renderer.root.find((node) => node.type === 'Menu');
  menu.props.items.find((item: { id: string }) => item.id === id).onPress();
}

afterEach(() => {
  act(() => renderer?.unmount());
  jest.clearAllMocks();
});

it('fits PiP dimensions without cropping and clamps scale within bounds', () => {
  expect(clampPipScale(0.2)).toBe(PIP_MIN_SCALE);
  expect(clampPipScale(3.5)).toBe(PIP_MAX_SCALE);
  expect(clampPipScale(Number.NaN)).toBe(1);

  const portrait = fitPipSize(220, 2, 360, 700, 8);
  expect(portrait.width).toBe(220);
  expect(portrait.height).toBe(Math.round((220 - 8) * 2 + 8));

  const constrained = fitPipSize(320, 2, 360, 208, 8);
  expect(constrained.height).toBeLessThanOrEqual(208);
  expect(constrained.width).toBe(108);

  expect(projectPipVelocity(1000)).toBeCloseTo(499, 0);
  expect(snapPipCorner(-20, 10, -1000, 0, -280, 400)).toEqual({ cornerX: 0, cornerY: 0 });
  expect(snapPipCorner(-20, 350, 0, 1000, -280, 400)).toEqual({ cornerX: 1, cornerY: 1 });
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
    topInset: 92,
    onPress,
    testID: 'pill',
  });
  const anchor = root.find(
    (node) => node.props.pointerEvents === 'box-none' && node.props.style != null,
  );
  const style = StyleSheet.flatten(anchor.props.style);
  expect(style.top).toBe(100);
  const target = root.find((node) => node.type === 'Target' && node.props.testID === 'pill');
  target.props.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('anchors the collapsed PiP at the top-right by default, renders native previewSlot, and expands on tap', () => {
  const onExpand = jest.fn();
  const onTakeOver = jest.fn();
  const root = renderDock({
    variant: 'collapsed',
    expandLabel: 'Expand Notes',
    onExpand,
    testID: 'pip-collapsed',
    preview: {
      previewSlot: <View testID="native-preview-slot" />,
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
  expect(
    root.findAll((node) => node.type === View && node.props.testID === 'native-preview-slot'),
  ).toHaveLength(1);
  expect(root.findAllByProps({ testID: 'takeover' })).toHaveLength(0);

  root
    .find((node) => node.type === 'Target' && node.props.testID === 'pip-collapsed')
    .props.onPress();
  expect(onExpand).toHaveBeenCalledTimes(1);
  expect(onTakeOver).not.toHaveBeenCalled();
});

it('keeps native previewSlot mounted in the same frame across collapsed <-> expanded transitions', () => {
  const slot = <View testID="persistent-native-preview" />;
  const root = renderDock({
    variant: 'collapsed',
    expandLabel: 'Expand Notes',
    onExpand: jest.fn(),
    testID: 'pip-collapsed',
    preview: {
      previewSlot: slot,
      accessibilityLabel: 'Preview',
      unavailableLabel: 'Unavailable',
    },
  });
  const before = root.findByProps({ testID: 'pip-frame' });

  act(() => {
    renderer.update(
      <FloatingPreviewDock
        variant="expanded"
        toolbarLabels={toolbarLabels}
        closeLabel="Collapse"
        onCollapse={jest.fn()}
        testID="pip-expanded"
        preview={{
          previewSlot: slot,
          accessibilityLabel: 'Preview',
          unavailableLabel: 'Unavailable',
        }}
      />,
    );
  });
  const after = root.findByProps({ testID: 'pip-frame' });
  expect(after).toBe(before);
});

it('renders expanded PiP as an in-place floating viewport with toolbar, resize controls, and scrim collapse', () => {
  const onCollapse = jest.fn();
  const onHide = jest.fn();
  const onToggleSound = jest.fn();
  const onToggleManualControl = jest.fn();
  const onBack = jest.fn();
  const root = renderDock({
    variant: 'expanded',
    toolbarLabels,
    closeLabel: 'Collapse',
    onCollapse,
    onHide,
    menuItems: [{ id: 'sound', label: 'Unmute', onPress: onToggleSound }],
    onToggleManualControl,
    onBack,
    manualControl: true,
    testID: 'pip-expanded',
    preview: {
      previewSlot: <View testID="native-preview-slot" />,
      accessibilityLabel: 'Preview',
      unavailableLabel: 'Unavailable',
    },
  });

  expect(root.findByProps({ testID: 'pip-expanded' })).toBeTruthy();
  const viewport = root.findByProps({ testID: 'pip-window' });
  expect(viewport.findAllByProps({ testID: 'pip-toolbar' })).toHaveLength(0);
  expect(root.findAllByProps({ testID: 'pip-attention' })).toHaveLength(0);
  expect(root.findAllByProps({ testID: 'pip-label' })).toHaveLength(0);
  const initialStyle = StyleSheet.flatten(root.findByProps({ testID: 'pip-window' }).props.style);

  act(() => {
    pressMenuItem('pip-size-larger');
  });
  const enlargedStyle = StyleSheet.flatten(root.findByProps({ testID: 'pip-window' }).props.style);
  expect(enlargedStyle.width).toBeGreaterThanOrEqual(initialStyle.width);

  act(() => {
    pressMenuItem('pip-size-reset');
  });
  expect(StyleSheet.flatten(root.findByProps({ testID: 'pip-window' }).props.style).width).toBe(
    initialStyle.width,
  );

  root.findByProps({ testID: 'pip-back' }).props.onPress();
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(root.findByProps({ testID: 'pip-drag-handle' }).props.pointerEvents).toBe('auto');

  pressMenuItem('sound');
  expect(onToggleSound).toHaveBeenCalledTimes(1);

  root.findByProps({ testID: 'pip-control-toggle' }).props.onPress();
  expect(onToggleManualControl).toHaveBeenCalledTimes(1);

  root.findByProps({ testID: 'pip-close' }).props.onPress();
  expect(onHide).toHaveBeenCalledTimes(1);

  root.findByProps({ testID: 'pip-scrim' }).props.onPress();
  expect(onCollapse).toHaveBeenCalledTimes(1);
});

it('preserves state when hidden and restores cleanly', () => {
  const baseProps: FloatingPreviewDockProps = {
    variant: 'expanded',
    toolbarLabels,
    closeLabel: 'Collapse',
    onCollapse: jest.fn(),
    testID: 'pip-expanded',
    preview: {
      screenshotBase64: 'c2NyZWVu',
      accessibilityLabel: 'Preview',
      unavailableLabel: 'Unavailable',
    },
  };
  const root = renderDock(baseProps);
  const initialWidth = StyleSheet.flatten(
    root.findByProps({ testID: 'pip-window' }).props.style,
  ).width;

  act(() => {
    pressMenuItem('pip-size-smaller');
  });
  const smallerWidth = StyleSheet.flatten(
    root.findByProps({ testID: 'pip-window' }).props.style,
  ).width;
  expect(smallerWidth).toBeLessThan(initialWidth);

  act(() => {
    renderer.update(<FloatingPreviewDock {...baseProps} hidden />);
  });
  expect(root.findAllByProps({ testID: 'pip-window' })).toHaveLength(0);
  expect(renderer.toJSON()).toBeNull();

  act(() => {
    renderer.update(<FloatingPreviewDock {...baseProps} hidden={false} />);
  });
  expect(StyleSheet.flatten(root.findByProps({ testID: 'pip-window' }).props.style).width).toBe(
    smallerWidth,
  );
});
