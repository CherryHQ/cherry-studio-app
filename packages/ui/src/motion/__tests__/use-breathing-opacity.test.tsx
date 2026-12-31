import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { cancelAnimation, ReduceMotion, withRepeat, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing } from '../tokens';
import { useBreathingOpacity } from '../use-breathing-opacity';

const mockOpacity = { set: jest.fn() };

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  useReducedMotion: () => false,
  useSharedValue: () => mockOpacity,
  cancelAnimation: jest.fn(),
  withTiming: jest.fn((value: number) => value),
  withRepeat: jest.fn((value: number) => value),
}));

function Indicator(props: Parameters<typeof useBreathingOpacity>[0]) {
  useBreathingOpacity(props);
  return null;
}

let renderer: ReactTestRenderer;
const initialState = AppState.currentState;

beforeEach(() => {
  jest.clearAllMocks();
  AppState.currentState = 'active';
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  act(() => renderer.unmount());
  AppState.currentState = initialState;
  jest.restoreAllMocks();
});

it('waits for the live preference and never pulses under reduced motion', async () => {
  const read = Promise.withResolvers<boolean>();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(read.promise);
  act(() => {
    renderer = create(<Indicator active restingOpacity={0.8} />);
  });
  expect(mockOpacity.set.mock.calls).toEqual([[0.8]]);
  await act(async () => read.resolve(true));
  expect(withTiming).not.toHaveBeenCalled();
  expect(withRepeat).not.toHaveBeenCalled();
});

it('reverses the default pulse and cancels it when the owner settles', async () => {
  await act(async () => {
    renderer = create(<Indicator active />);
  });
  expect(mockOpacity.set.mock.calls).toEqual([[0.28], [0.28], [0.65]]);
  expect(withTiming).toHaveBeenCalledWith(0.65, {
    duration: 1300,
    easing: easing.inOut,
  });
  expect(withRepeat).toHaveBeenCalledWith(0.65, -1, true, undefined, ReduceMotion.Never);

  jest.clearAllMocks();
  act(() => renderer.update(<Indicator active={false} />));
  expect(cancelAnimation).toHaveBeenCalledWith(mockOpacity);
  expect(withTiming).toHaveBeenCalledWith(0.28, {
    duration: duration.fast,
    reduceMotion: ReduceMotion.Never,
  });
  expect(withRepeat).not.toHaveBeenCalled();
});

it('begins at the maximum without dipping and rests immediately in the background', async () => {
  let changeState: (state: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    changeState = listener;
    return { remove: jest.fn() };
  });
  await act(async () => {
    renderer = create(
      <Indicator active durationMs={700} maxOpacity={1} minOpacity={0.45} restingOpacity={1} />,
    );
  });
  expect(mockOpacity.set.mock.calls).toEqual([[1], [1], [0.45]]);
  expect(withTiming).toHaveBeenCalledWith(0.45, expect.objectContaining({ duration: 700 }));

  jest.clearAllMocks();
  act(() => {
    AppState.currentState = 'background';
    changeState('background');
  });
  expect(cancelAnimation).toHaveBeenCalledWith(mockOpacity);
  expect(mockOpacity.set).toHaveBeenLastCalledWith(1);
  expect(withTiming).not.toHaveBeenCalled();
  expect(withRepeat).not.toHaveBeenCalled();
});
