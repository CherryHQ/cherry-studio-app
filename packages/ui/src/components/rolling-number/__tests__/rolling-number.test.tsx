import { StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RollingNumber, type RollingNumberProps } from '..';
import { duration, easing, spring } from '../../../motion/tokens';

let mockReducedMotion = false;
const mockWithSpring = jest.fn((target: number, _config: object) => target);
const mockWithTiming = jest.fn(
  (target: number, _config: object, _finish?: (finished: boolean) => void) => target,
);

jest.mock('../../../motion-preferences', () => ({ useLiveReducedMotion: () => mockReducedMotion }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (callback: () => void) => callback() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  useAnimatedStyle: (readStyle: () => object) => readStyle,
  useSharedValue: (initial: unknown) =>
    jest.requireActual('react').useRef({
      value: initial,
      get() {
        return this.value;
      },
      set(next: unknown) {
        this.value = next;
      },
    }).current,
  withSpring: (...args: Parameters<typeof mockWithSpring>) => mockWithSpring(...args),
  withTiming: (...args: Parameters<typeof mockWithTiming>) => mockWithTiming(...args),
}));

describe('RollingNumber', () => {
  let renderer: ReactTestRenderer | undefined;

  function renderNumber(props: RollingNumberProps) {
    const number = <RollingNumber testID="number" {...props} />;
    act(() => {
      if (renderer) renderer.update(number);
      else renderer = create(number);
    });
  }

  const labels = () => renderer!.root.findAllByType(Text).map((node) => node.props.children);
  const finishExit = () => mockWithTiming.mock.calls.findLast(([target]) => target === 0)![2]!;
  const accessibleValue = () =>
    renderer!.root.findAllByType(View).find((node) => node.props.testID === 'number')!.props
      .accessibilityLabel;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  it('starts settled and applies tabular digits even over a caller font variant', () => {
    renderNumber({ value: '007', style: { fontSize: 24, fontVariant: ['proportional-nums'] } });
    expect(labels()).toEqual(['007']);
    expect(accessibleValue()).toBe('007');
    expect(StyleSheet.flatten(renderer!.root.findByType(Text).props.style)).toMatchObject({
      fontSize: 24,
      fontVariant: ['tabular-nums'],
    });
    expect(mockWithSpring).not.toHaveBeenCalled();
    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it.each([
    [9, '10.5', -8],
    [12, '-2', 8],
  ])('rolls %s to %s with the outgoing line moving to %s', (from, to, outgoingY) => {
    renderNumber({ value: from });
    renderNumber({ value: to });
    expect(labels()).toEqual([String(from), to]);
    expect(accessibleValue()).toBe(to);
    const config = { ...spring.tactile, reduceMotion: 'never' };
    expect(mockWithSpring).toHaveBeenCalledWith(outgoingY, config);
    expect(mockWithSpring).toHaveBeenCalledWith(0, config);
    expect(mockWithTiming).toHaveBeenCalledWith(1, {
      duration: duration.fast,
      easing: easing.settle,
      reduceMotion: 'never',
    });
  });

  it('unmounts the outgoing line after its fade without restarting the current line', () => {
    renderNumber({ value: 10 });
    renderNumber({ value: 11 });
    expect(labels()).toEqual(['10', '11']);
    const finish = finishExit();
    jest.clearAllMocks();
    act(() => finish(true));
    expect(labels()).toEqual(['11']);
    expect(mockWithSpring).not.toHaveBeenCalled();
    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it('ignores a stale fade completion even when the same numbers roll again', () => {
    renderNumber({ value: 10 });
    renderNumber({ value: 11 });
    const stale = finishExit();
    renderNumber({ value: 10 });
    renderNumber({ value: 11 });
    const latest = finishExit();

    act(() => stale(true));
    expect(labels()).toEqual(['10', '11']);
    act(() => latest(true));
    expect(labels()).toEqual(['11']);
  });

  it('snaps outstanding transitions and future values when Reduce Motion becomes active', () => {
    renderNumber({ value: 10 });
    renderNumber({ value: 11 });
    expect(labels()).toEqual(['10', '11']);
    jest.clearAllMocks();

    mockReducedMotion = true;
    renderNumber({ value: 11 });
    expect(labels()).toEqual(['11']);
    renderNumber({ value: 3 });
    expect(labels()).toEqual(['3']);
    expect(mockWithSpring).not.toHaveBeenCalled();
    expect(mockWithTiming).not.toHaveBeenCalled();
  });

  it('preserves formatted strings without inferring a numeric direction', () => {
    renderNumber({ value: '980' });
    renderNumber({ value: '1,000' });
    expect(labels()).toEqual(['1,000']);
    expect(mockWithSpring).not.toHaveBeenCalled();
  });
});
