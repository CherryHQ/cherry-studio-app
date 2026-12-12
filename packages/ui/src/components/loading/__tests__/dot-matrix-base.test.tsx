import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DOT_MATRIX_CELL_COUNT, DotMatrixBase } from '../dot-matrix-base';

let mockReducedMotion = false;

jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: (active: boolean) => active && !mockReducedMotion,
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: () => null },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  cancelAnimation: jest.fn(),
  useAnimatedStyle: jest.fn(),
  useDerivedValue: jest.fn(),
  useSharedValue: jest.fn(() => ({ set: jest.fn() })),
  withRepeat: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
}));

describe('DotMatrixBase', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it('starts the loop when Reduce Motion turns off and cancels it when it turns back on', () => {
    const dots = () => (
      <DotMatrixBase cycleDurationMs={500} frameOpacities={[]} idleOpacities={[0.75]} />
    );
    mockReducedMotion = true;
    act(() => {
      renderer = create(dots());
    });
    expect(withRepeat).not.toHaveBeenCalled();

    mockReducedMotion = false;
    act(() => renderer!.update(dots()));
    expect(withTiming).toHaveBeenCalledWith(1, {
      duration: 500,
      easing: 'linear',
      reduceMotion: ReduceMotion.Never,
    });
    expect(withRepeat).toHaveBeenCalledWith(1, -1, false, undefined, ReduceMotion.Never);
    expect(renderer!.root.findAllByType(Animated.View)).toHaveLength(DOT_MATRIX_CELL_COUNT);

    mockReducedMotion = true;
    act(() => renderer!.update(dots()));
    expect(cancelAnimation).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByType(Animated.View)).toHaveLength(0);
  });

  it.each([
    ['inactive', false, false],
    ['Reduce Motion enabled', true, true],
  ])('renders static dots when %s', (_state, active, reducedMotion) => {
    mockReducedMotion = reducedMotion;

    act(() => {
      renderer = create(
        <DotMatrixBase
          active={active}
          cycleDurationMs={500}
          dotClassName="bg-primary"
          frameOpacities={[]}
          idleOpacities={[0.75, 0.5]}
        />,
      );
    });

    const progressbar = renderer!.root
      .findAllByType(View)
      .find((node) => node.props.accessibilityRole === 'progressbar')!;
    const dots = progressbar
      .findAllByType(View)
      .filter((dot) => dot.props.className === 'bg-primary');
    expect(progressbar.props.accessibilityRole).toBe('progressbar');
    expect(dots).toHaveLength(DOT_MATRIX_CELL_COUNT);
    expect(dots.map((dot) => StyleSheet.flatten(dot.props.style).opacity)).toEqual([
      0.75,
      0.5,
      ...Array<number>(DOT_MATRIX_CELL_COUNT - 2).fill(0),
    ]);
    expect(renderer!.root.findAllByType(Animated.View)).toHaveLength(0);
    expect(useSharedValue).not.toHaveBeenCalled();
    expect(useDerivedValue).not.toHaveBeenCalled();
    expect(useAnimatedStyle).not.toHaveBeenCalled();
  });
});
