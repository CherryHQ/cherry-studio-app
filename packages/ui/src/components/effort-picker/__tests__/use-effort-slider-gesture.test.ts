import { createElement, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { type EffortSliderGesture, useEffortSliderGesture } from '../use-effort-slider-gesture';

type GestureCallbacks = {
  begin?: (event: { x: number }) => void;
  start?: (event: { x: number }) => void;
  update?: (event: { x: number }) => void;
  end?: (event: { x: number }, success: boolean) => void;
  finalize?: (event: { x: number }, success: boolean) => void;
};

type MockHandler = {
  callbacks: GestureCallbacks;
  enabled: () => MockHandler;
  minDistance: () => MockHandler;
  onBegin: (cb: GestureCallbacks['begin']) => MockHandler;
  onStart: (cb: GestureCallbacks['start']) => MockHandler;
  onUpdate: (cb: GestureCallbacks['update']) => MockHandler;
  onEnd: (cb: GestureCallbacks['end']) => MockHandler;
  onFinalize: (cb: GestureCallbacks['finalize']) => MockHandler;
};

function mockCreateHandler(): MockHandler {
  const callbacks: GestureCallbacks = {};
  const handler: MockHandler = {
    callbacks,
    enabled() {
      return handler;
    },
    minDistance() {
      return handler;
    },
    onBegin(cb) {
      callbacks.begin = cb;
      return handler;
    },
    onStart(cb) {
      callbacks.start = cb;
      return handler;
    },
    onUpdate(cb) {
      callbacks.update = cb;
      return handler;
    },
    onEnd(cb) {
      callbacks.end = cb;
      return handler;
    },
    onFinalize(cb) {
      callbacks.finalize = cb;
      return handler;
    },
  };
  return handler;
}

const mockWithTiming = jest.fn((value: number) => value);

jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => mockCreateHandler(),
    Tap: () => mockCreateHandler(),
    Simultaneous: (pan: MockHandler, tap: MockHandler) => ({ pan, tap }),
  },
}));

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => 'bezier' },
  ReduceMotion: { Never: 'never' },
  useAnimatedReaction: () => {},
  useSharedValue: (initial: unknown) =>
    jest.requireActual('react').useState(() => ({
      value: initial,
      get() {
        return this.value;
      },
      set(next: unknown) {
        this.value = next;
      },
    }))[0],
  withTiming: (value: number) => mockWithTiming(value),
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

let renderer: ReactTestRenderer;
let result: EffortSliderGesture;
const onCommit = jest.fn();
const onCancel = jest.fn();
const onStopChange = jest.fn();

function Probe({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const gestureState = useEffortSliderGesture({
    stopCount: 3,
    initialIndex: 0,
    disabled: false,
    reducedMotion,
    thumbCenterInset: 10,
    onCommit,
    onCancel,
    onStopChange,
  });
  useLayoutEffect(() => {
    gestureState.trackWidth.value = 220;
    result = gestureState;
  }, [gestureState]);
  return null;
}

function pair() {
  return result.gesture as unknown as { pan: MockHandler; tap: MockHandler };
}

beforeEach(() => {
  jest.clearAllMocks();
  act(() => {
    renderer = create(createElement(Probe));
  });
});

afterEach(() => {
  act(() => renderer.unmount());
});

it('commits tapped stop on Android when Pan fails without activating and Tap succeeds', () => {
  const { pan, tap } = pair();

  pan.callbacks.begin?.({ x: 210 });
  pan.callbacks.finalize?.({ x: 210 }, false);
  expect(result.position.value).toBe(0);
  expect(onStopChange).not.toHaveBeenCalled();
  expect(onCancel).not.toHaveBeenCalled();

  tap.callbacks.end?.({ x: 210 }, true);
  tap.callbacks.finalize?.({ x: 210 }, true);

  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledWith(2);
  expect(onStopChange.mock.calls).toEqual([[2, false]]);
  expect(onStopChange.mock.invocationCallOrder[0]).toBeLessThan(
    onCommit.mock.invocationCallOrder[0],
  );
  expect(onCancel).not.toHaveBeenCalled();
  expect(result.position.value).toBe(1);
});

it('uses the latest preference when snapping without changing the committed stop', () => {
  act(() => renderer.update(createElement(Probe, { reducedMotion: true })));
  pair().pan.callbacks.begin?.({ x: 85 });
  pair().tap.callbacks.end?.({ x: 85 }, true);
  pair().tap.callbacks.finalize?.({ x: 85 }, true);
  expect(result.position.value).toBe(0.5);
  expect(onCommit).toHaveBeenCalledWith(1);
  expect(mockWithTiming).not.toHaveBeenCalled();

  act(() => renderer.update(createElement(Probe, { reducedMotion: false })));
  pair().pan.callbacks.begin?.({ x: 85 });
  pair().tap.callbacks.end?.({ x: 85 }, true);
  pair().tap.callbacks.finalize?.({ x: 85 }, true);
  expect(mockWithTiming).toHaveBeenCalledWith(0.5);
  expect(onCommit).toHaveBeenLastCalledWith(1);
  expect(onCommit).toHaveBeenCalledTimes(2);
});

it.each(['pan', 'tap'])(
  'leaves the slider alone when both gestures fail (%s finalizes first)',
  (first) => {
    const { pan, tap } = pair();

    pan.callbacks.begin?.({ x: 210 });
    const failedGestures = first === 'pan' ? [pan, tap] : [tap, pan];
    for (const gesture of failedGestures) gesture.callbacks.finalize?.({ x: 210 }, false);

    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onStopChange).not.toHaveBeenCalled();
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(result.position.value).toBe(0);
  },
);

it('commits once on active Pan drag without double-committing on Tap', () => {
  const { pan, tap } = pair();

  pan.callbacks.begin?.({ x: 210 });
  expect(result.position.value).toBe(0);
  expect(onStopChange).not.toHaveBeenCalled();
  pan.callbacks.start?.({ x: 210 });
  expect(result.position.value).toBe(1);
  expect(onStopChange.mock.calls).toEqual([[2, true]]);
  pan.callbacks.update?.({ x: 110 });
  tap.callbacks.end?.({ x: 110 }, true);
  pan.callbacks.finalize?.({ x: 110 }, true);
  tap.callbacks.finalize?.({ x: 110 }, true);

  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledWith(1);
  expect(onStopChange.mock.calls).toEqual([
    [2, true],
    [1, true],
  ]);
  expect(onCancel).not.toHaveBeenCalled();
});

it('reverts when an active drag is cancelled even before Tap finalizes', () => {
  const { pan } = pair();

  pan.callbacks.begin?.({ x: 10 });
  pan.callbacks.start?.({ x: 10 });
  pan.callbacks.update?.({ x: 210 });
  pan.callbacks.finalize?.({ x: 210 }, false);

  expect(onCommit).not.toHaveBeenCalled();
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onStopChange.mock.calls).toEqual([[2, true]]);
  expect(result.position.value).toBe(0);
});
