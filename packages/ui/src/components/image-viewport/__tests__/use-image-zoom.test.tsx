import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useImageZoom } from '../use-image-zoom';

type GestureHandlers = {
  onStart?: (event: Record<string, number>) => void;
  onUpdate?: (event: Record<string, number>) => void;
  onEnd?: (event: Record<string, number>) => void;
  onFinalize?: () => void;
};

let mockPinchHandlers: GestureHandlers = {};
let mockDoubleTapHandlers: GestureHandlers = {};
const timingCallbacks: ((finished: boolean) => void)[] = [];
const mockCancelAnimation = jest.fn();

function mockCreateGestureBuilder(target: 'pinch' | 'tap') {
  const handlers: GestureHandlers = {};
  const chain = {
    kind: target,
    numberOfTaps() {
      return chain;
    },
    onStart(fn: (event: Record<string, number>) => void) {
      handlers.onStart = fn;
      return chain;
    },
    onUpdate(fn: (event: Record<string, number>) => void) {
      handlers.onUpdate = fn;
      return chain;
    },
    onEnd(fn: (event: Record<string, number>) => void) {
      handlers.onEnd = fn;
      return chain;
    },
    onFinalize(fn: () => void) {
      handlers.onFinalize = fn;
      return chain;
    },
  };
  if (target === 'pinch') mockPinchHandlers = handlers;
  if (target === 'tap') mockDoubleTapHandlers = handlers;
  return chain;
}

jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pinch: () => mockCreateGestureBuilder('pinch'),
    Tap: () => mockCreateGestureBuilder('tap'),
  },
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  return {
    Easing: { bezier: jest.fn(), linear: jest.fn() },
    ReduceMotion: { System: 'system' },
    cancelAnimation: (...args: unknown[]) => mockCancelAnimation(...args),
    useAnimatedStyle: (fn: () => unknown) => fn,
    useSharedValue: (initial: unknown) => {
      const [cell] = useState(() => {
        const created = {
          value: initial,
          get() {
            return created.value;
          },
          set(next: unknown) {
            created.value = next;
          },
        };
        return created;
      });
      return cell;
    },
    withSpring: (target: number) => target,
    withTiming: (target: number, _config: unknown, callback?: (finished: boolean) => void) => {
      if (callback) timingCallbacks.push(callback);
      return target;
    },
  };
});

let latestZoom: ReturnType<typeof useImageZoom>;

function Probe({
  onZoomChange,
  resetNotification = 'animation-end',
}: {
  onZoomChange: (zoomed: boolean) => void;
  resetNotification?: 'immediate' | 'animation-end';
}) {
  const result = useImageZoom({
    height: 400,
    width: 300,
    onZoomChange,
    resetNotification,
  });
  useLayoutEffect(() => {
    latestZoom = result;
  });
  return null;
}

describe('useImageZoom', () => {
  let renderer: ReactTestRenderer;
  let onZoomChange: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    timingCallbacks.length = 0;
    onZoomChange = jest.fn();
    act(() => {
      renderer = create(<Probe onZoomChange={onZoomChange} />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('keeps wasZoomed armed when an animation-end reset is interrupted so a subsequent reset notifies', () => {
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange).toHaveBeenLastCalledWith(true);

    // Double-tap again to start resetting back to 1, then cancel it before completion.
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    expect(timingCallbacks).toHaveLength(1);
    timingCallbacks[0]?.(false);
    expect(onZoomChange).toHaveBeenCalledTimes(1);

    // Re-zoom via pinch or mid-flight state and reset to completion.
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 150, focalY: 200, numberOfPointers: 2, scale: 2 });
    mockPinchHandlers.onFinalize?.();
    expect(onZoomChange).toHaveBeenCalledTimes(1);

    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    expect(timingCallbacks).toHaveLength(2);
    timingCallbacks[1]?.(true);
    expect(onZoomChange).toHaveBeenCalledTimes(2);
    expect(onZoomChange).toHaveBeenLastCalledWith(false);
  });

  it('cancels scale on beginPan, rebases post-pinch pan without jumping, and resets at <= 1.01 on settlePan', () => {
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 170, focalY: 215, numberOfPointers: 2, scale: 2 });
    mockPinchHandlers.onFinalize?.();

    const txAfterPinch = latestZoom.translateX.get();
    const tyAfterPinch = latestZoom.translateY.get();

    // Remaining single finger continues dragging with non-zero cumulative pan translation.
    latestZoom.panBy(40, 25);
    expect(latestZoom.translateX.get()).toBe(txAfterPinch);
    expect(latestZoom.translateY.get()).toBe(tyAfterPinch);

    latestZoom.panBy(55, 35);
    expect(latestZoom.translateX.get()).toBe(txAfterPinch + 15);
    expect(latestZoom.translateY.get()).toBe(tyAfterPinch + 10);

    latestZoom.beginPan();
    expect(mockCancelAnimation).toHaveBeenCalledWith(latestZoom.scale);
    expect(mockCancelAnimation).toHaveBeenCalledWith(latestZoom.translateX);
    expect(mockCancelAnimation).toHaveBeenCalledWith(latestZoom.translateY);

    latestZoom.scale.set(1.005);
    latestZoom.settlePan();
    expect(latestZoom.scale.get()).toBe(1);
    expect(latestZoom.translateX.get()).toBe(0);
    expect(latestZoom.translateY.get()).toBe(0);
  });
});
