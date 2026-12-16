import { ScrollView, StyleSheet } from 'react-native';
import { type SharedValue, useAnimatedReaction, useAnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { composerContentGap } from '../../composer/utils/composer-dock-layout';
import { FloatingPreviewDock, type FloatingPreviewDockProps } from '../floating-preview-dock';

jest.mock('../../background-press', () => ({ BackgroundPressExclusion: 'Exclusion' }));
jest.mock('../../button', () => ({ Button: 'Button' }));
jest.mock('../../surface', () => ({ Surface: 'Surface' }));
jest.mock('../../tactile-pressable', () => ({ TactilePressable: 'Target' }));
jest.mock('../../image', () => ({ Image: 'Image' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
let mockKeyboardProgress = 0;
jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({ progress: { get: () => mockKeyboardProgress } }),
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Anchor' },
  useAnimatedStyle: jest.fn((calculate: () => object) => calculate()),
  useAnimatedReaction: jest.fn(),
  useDerivedValue: (get: () => number) => ({ get }),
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
  mockKeyboardProgress = 0;
  jest.clearAllMocks();
});

it.each([
  [undefined, 34],
  [height(12), 34 + 80],
  [height(110), 110 + 80],
] as const)(
  'clears the safe area and follows lift only with a composer (%#)',
  (composerHeight, inset) => {
    const root = renderDock({
      variant: 'pill',
      label: 'Show',
      onPress: jest.fn(),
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

it('tracks live editor and keyboard movement but resizes the expanded card only at rest', () => {
  let morphing = true;
  let measured = 110;
  renderDock({
    variant: 'expanded',
    title: 'Display',
    countLabel: '1/5',
    status: 'Active',
    actions: null,
    closeLabel: 'Hide',
    onClose: jest.fn(),
    onCollapse: jest.fn(),
    preview: { accessibilityLabel: 'Preview', unavailableLabel: 'Unavailable' },
    composerHeight: { get: () => measured } as SharedValue<number>,
    dockLift: { get: () => 200 * mockKeyboardProgress } as SharedValue<number>,
    editorMorphing: { get: () => morphing } as SharedValue<boolean>,
  });
  const [prepare, react] = jest.mocked(useAnimatedReaction).mock.calls[0]!;
  const [style] = jest.mocked(useAnimatedStyle).mock.calls[0]!;
  let previous: unknown = null;
  function frame(expectedHeight: number) {
    const next = prepare();
    react(next, previous);
    previous = next;
    expect(style()).toMatchObject({
      transform: [{ translateY: -(expectedHeight + composerContentGap) }],
    });
  }
  frame(110);
  measured = 150;
  frame(150);
  morphing = false;
  mockKeyboardProgress = 0.5;
  frame(250);
  expect(scheduleOnRN).not.toHaveBeenCalled();
  mockKeyboardProgress = 1;
  frame(350);
  frame(350);
  expect(scheduleOnRN).toHaveBeenCalledTimes(1);
  expect(scheduleOnRN).toHaveBeenCalledWith(expect.any(Function), 350 + composerContentGap);
});

it('consumes a drag or momentum stop without activating the preview, then allows a fresh tap', () => {
  const onPress = jest.fn();
  const root = renderDock({
    variant: 'expanded',
    title: 'Display',
    countLabel: '1/5',
    status: 'Active',
    actions: null,
    closeLabel: 'Hide',
    onClose: jest.fn(),
    onCollapse: jest.fn(),
    preview: {
      screenshotBase64: 'c2NyZWVu',
      accessibilityLabel: 'Preview',
      unavailableLabel: 'Unavailable',
      action: { label: 'Take over', onPress },
    },
  });
  const scroll = root.findByType(ScrollView).props;
  const tap = root.findByProps({ accessibilityLabel: 'Take over' }).props.onPress;
  scroll.onTouchStart();
  scroll.onScrollBeginDrag();
  scroll.onScrollEndDrag();
  tap();
  scroll.onMomentumScrollBegin();
  scroll.onTouchStart();
  scroll.onMomentumScrollEnd();
  tap();
  expect(onPress).not.toHaveBeenCalled();

  scroll.onTouchStart();
  tap();
  expect(onPress).toHaveBeenCalledTimes(1);
});
