import { createElement } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { ReduceMotion } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useBreathingOpacity } from '../useBreathingOpacity';

const RESTING_OPACITY = 0.8;
const mockRemoveListener = jest.fn();
const mockRead = jest.fn<Promise<boolean>, []>();
const mockSubscribe = jest.fn((_event: string, _listener: (enabled: boolean) => void) => ({
  remove: mockRemoveListener,
}));
const mockRemoveAppState = jest.fn();
const mockSubscribeAppState = jest.fn(
  (_event: string, _listener: (state: AppStateStatus) => void) => ({
    remove: mockRemoveAppState,
  }),
);
const mockOpacity = { set: jest.fn() };
const mockCancelAnimation = jest.fn();
const mockWithRepeat = jest.fn(
  (
    target: number,
    _count: number,
    _reverse: boolean,
    _callback?: unknown,
    _reduceMotion?: ReduceMotion,
  ) => target,
);
let mockInitialReducedMotion: boolean;
let mockAccessibilityInfo: {
  isReduceMotionEnabled?: typeof mockRead;
  addEventListener?: typeof mockSubscribe;
};

jest.mock('react-native', () => ({
  get AccessibilityInfo() {
    return mockAccessibilityInfo;
  },
  AppState: {
    currentState: 'active',
    addEventListener: (...args: Parameters<typeof mockSubscribeAppState>) =>
      mockSubscribeAppState(...args),
  },
}));
jest.mock('@cherrystudio/ui/motion', () => ({
  duration: { fast: 200 },
  easing: { inOut: 'inOut' },
}));
jest.mock('react-native-reanimated', () => ({
  ReduceMotion: { Never: 'never' },
  useReducedMotion: () => mockInitialReducedMotion,
  useSharedValue: () => mockOpacity,
  cancelAnimation: (value: unknown) => mockCancelAnimation(value),
  withTiming: (target: number) => target,
  withRepeat: (...args: Parameters<typeof mockWithRepeat>) => mockWithRepeat(...args),
}));

function BreathingOpacity({ active }: { active: boolean }) {
  useBreathingOpacity({ active, restingOpacity: RESTING_OPACITY });
  return null;
}

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockInitialReducedMotion = false;
  AppState.currentState = 'active';
  mockRead.mockResolvedValue(false);
  mockAccessibilityInfo = { isReduceMotionEnabled: mockRead, addEventListener: mockSubscribe };
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function render(active = true) {
  act(() => {
    renderer = create(createElement(BreathingOpacity, { active }));
  });
}

function changeReduceMotion(enabled: boolean) {
  const [event, listener] = mockSubscribe.mock.calls[0];
  expect(event).toBe('reduceMotionChanged');
  act(() => listener(enabled));
}

it.each([false, true])(
  'stays static until the native read reports Reduce Motion is %p',
  async (enabled) => {
    const read = Promise.withResolvers<boolean>();
    mockRead.mockReturnValueOnce(read.promise);

    render();
    expect(mockOpacity.set.mock.calls).toEqual([[RESTING_OPACITY]]);
    expect(mockWithRepeat).not.toHaveBeenCalled();

    await act(async () => read.resolve(enabled));
    if (enabled) {
      expect(mockOpacity.set).toHaveBeenLastCalledWith(RESTING_OPACITY);
      expect(mockWithRepeat).not.toHaveBeenCalled();
    } else {
      expect(mockOpacity.set.mock.calls).toEqual([[RESTING_OPACITY], [0.28], [0.65]]);
      expect(mockWithRepeat).toHaveBeenCalledWith(0.65, -1, true, undefined, ReduceMotion.Never);
    }
  },
);

it('uses live changes even if the initial native read is still pending', async () => {
  const read = Promise.withResolvers<boolean>();
  mockRead.mockReturnValueOnce(read.promise);

  render();
  expect(mockWithRepeat).not.toHaveBeenCalled();

  changeReduceMotion(false);
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);

  changeReduceMotion(true);
  expect(mockCancelAnimation).toHaveBeenCalledWith(mockOpacity);
  expect(mockOpacity.set).toHaveBeenLastCalledWith(RESTING_OPACITY);
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);

  changeReduceMotion(false);
  expect(mockWithRepeat).toHaveBeenCalledTimes(2);
  await act(async () => read.resolve(true));
  expect(mockOpacity.set).toHaveBeenLastCalledWith(0.65);
  expect(mockWithRepeat).toHaveBeenCalledTimes(2);

  act(() => renderer!.unmount());
  renderer = undefined;
  expect(mockRemoveListener).toHaveBeenCalledTimes(1);
  expect(mockRemoveAppState).toHaveBeenCalledTimes(1);
});

it('rests in the background and only resumes in the foreground while the owner is active', async () => {
  AppState.currentState = 'background';
  await act(async () => render());
  expect(mockWithRepeat).not.toHaveBeenCalled();
  const [event, listener] = mockSubscribeAppState.mock.calls[0];
  expect(event).toBe('change');
  const changeAppState = (state: AppStateStatus) =>
    act(() => {
      AppState.currentState = state;
      listener(state);
    });
  changeAppState('active');
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);
  changeAppState('inactive');
  expect(mockCancelAnimation).toHaveBeenCalledWith(mockOpacity);
  expect(mockOpacity.set).toHaveBeenLastCalledWith(RESTING_OPACITY);
  act(() => renderer!.update(createElement(BreathingOpacity, { active: false })));
  changeAppState('active');
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);
});

it('honors the native initial read and only restarts while active', async () => {
  mockRead.mockResolvedValue(true);
  await act(async () => {
    renderer = create(createElement(BreathingOpacity, { active: false }));
  });

  act(() => renderer!.update(createElement(BreathingOpacity, { active: true })));
  expect(mockWithRepeat).not.toHaveBeenCalled();
  expect(mockOpacity.set).toHaveBeenLastCalledWith(RESTING_OPACITY);

  act(() => renderer!.update(createElement(BreathingOpacity, { active: false })));
  changeReduceMotion(false);
  expect(mockWithRepeat).not.toHaveBeenCalled();
});

it.each([false, true])(
  'uses the startup setting (%p) immediately when the native read is unavailable',
  (enabled) => {
    mockInitialReducedMotion = enabled;
    mockAccessibilityInfo = { addEventListener: mockSubscribe };

    render();
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockOpacity.set).toHaveBeenLastCalledWith(enabled ? RESTING_OPACITY : 0.65);
    expect(mockWithRepeat).toHaveBeenCalledTimes(enabled ? 0 : 1);
  },
);

it('falls back to startup Reduce Motion if the native read rejects', async () => {
  mockInitialReducedMotion = false;
  const read = Promise.withResolvers<boolean>();
  mockRead.mockReturnValueOnce(read.promise);

  render();
  expect(mockWithRepeat).not.toHaveBeenCalled();

  await act(async () => read.reject(new Error('native read failed')));
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);
});
