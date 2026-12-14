import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing } from '../../../motion/tokens';
import { DrawerPanel } from '../panel';

let mockReducedMotion = false;
const mockWithTiming = jest.fn(
  (target: number, _config: unknown, _onComplete?: (finished: boolean) => void) => target,
);
const mockScheduleOnRN = jest.fn<void, [() => void]>();

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    Easing: jest.requireActual('react-native').Easing,
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (initial: number) => {
      const [value] = useState(() => {
        let current = initial;
        return {
          get: () => current,
          set: (next: number) => {
            current = next;
          },
        };
      });
      return value;
    },
    withTiming: (...args: Parameters<typeof mockWithTiming>) => mockWithTiming(...args),
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: () => void) => mockScheduleOnRN(callback),
}));

function Search() {
  return null;
}

function panel(searching: boolean, available = true) {
  return (
    <DrawerPanel
      activeSearchWidth={searching ? 360 : undefined}
      foldGap={0}
      hidden={false}
      search={available ? <Search /> : undefined}
    >
      <View />
    </DrawerPanel>
  );
}

describe('DrawerPanel search', () => {
  let renderer: ReactTestRenderer;

  function open() {
    act(() => {
      renderer = create(panel(true));
    });
    expect(renderer.root.findAllByType(Search)).toHaveLength(1);
  }

  function finishFade() {
    const finish = mockWithTiming.mock.lastCall![2]!;
    act(() => finish(true));
    expect(mockScheduleOnRN).toHaveBeenCalledTimes(1);
    return mockScheduleOnRN.mock.lastCall![0];
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockReducedMotion = false;
  });
  afterEach(() => act(() => renderer.unmount()));

  it('releases touches and accessibility during the fade and unmounts only after completion', () => {
    open();
    const overlay = () => renderer.root.findByType(Animated.View);
    expect(overlay().props).toMatchObject({
      pointerEvents: 'auto',
      accessibilityElementsHidden: false,
      importantForAccessibility: 'auto',
    });
    expect(mockWithTiming).toHaveBeenCalledWith(1, {
      duration: duration.fast,
      easing: easing.settle,
      reduceMotion: 'never',
    });

    act(() => renderer.update(panel(false)));
    expect(overlay().props).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
    expect(mockWithTiming).toHaveBeenLastCalledWith(
      0,
      { duration: duration.instant, easing: easing.settle, reduceMotion: 'never' },
      expect.any(Function),
    );
    const close = finishFade();
    expect(renderer.root.findAllByType(Search)).toHaveLength(1);
    act(close);
    expect(renderer.root.findAllByType(Search)).toHaveLength(0);
  });

  it('unmounts immediately with reduced motion', () => {
    mockReducedMotion = true;
    open();
    act(() => renderer.update(panel(false)));
    expect(renderer.root.findAllByType(Search)).toHaveLength(0);
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(mockScheduleOnRN).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'ignores a queued close after reopening (closed again=%s)',
    (closedAgain) => {
      open();
      act(() => renderer.update(panel(false)));
      const staleClose = finishFade();
      act(() => renderer.update(panel(true)));
      expect(mockWithTiming).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ duration: duration.fast }),
      );
      if (closedAgain) act(() => renderer.update(panel(false)));
      act(staleClose);
      expect(renderer.root.findByType(Animated.View).props.pointerEvents).toBe(
        closedAgain ? 'none' : 'auto',
      );
      expect(renderer.root.findAllByType(Search)).toHaveLength(1);
    },
  );

  it('drops the fading overlay when search becomes unavailable and does not resurrect it', () => {
    open();
    act(() => renderer.update(panel(false)));
    expect(renderer.root.findAllByType(Search)).toHaveLength(1);
    act(() => renderer.update(panel(false, false)));
    expect(renderer.root.findAllByType(Animated.View)).toHaveLength(0);
    act(() => renderer.update(panel(false)));
    expect(renderer.root.findAllByType(Search)).toHaveLength(0);
  });
});
