import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useCanvasCamera, type UseCanvasCameraOptions } from '../use-canvas-camera';

type GestureHandlers = {
  onStart?: (event: Record<string, number>) => void;
  onUpdate?: (event: Record<string, number>) => void;
  onEnd?: (event: Record<string, number>, success: boolean) => void;
  onFinalize?: () => void;
};

let mockPanHandlers: GestureHandlers = {};
let mockPinchHandlers: GestureHandlers = {};
const sharedValues: { value: unknown; get: () => unknown; set: (next: unknown) => void }[] = [];
let mockLastAnimatedStyle: (() => unknown) | undefined;

function mockCreateGestureBuilder(target: 'pan' | 'pinch' | 'tap') {
  const handlers: GestureHandlers = {};
  const chain = {
    kind: target,
    minDistance() {
      return chain;
    },
    maxPointers() {
      return chain;
    },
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
  if (target === 'pan') mockPanHandlers = handlers;
  if (target === 'pinch') mockPinchHandlers = handlers;
  return chain;
}

jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => mockCreateGestureBuilder('pan'),
    Pinch: () => mockCreateGestureBuilder('pinch'),
    Tap: () => mockCreateGestureBuilder('tap'),
    Race: (...gestures: unknown[]) => gestures,
    Exclusive: (...gestures: unknown[]) => gestures,
    Simultaneous: (...gestures: unknown[]) => ({ kind: 'simultaneous', gestures }),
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
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (fn: () => unknown) => {
      mockLastAnimatedStyle = fn;
      return fn;
    },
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
        sharedValues.push(created);
        return created;
      });
      return cell;
    },
    withDecay: ({ clamp }: { clamp: [number, number] }) => clamp[0],
    withSpring: (target: number) => target,
    withTiming: (target: number) => target,
  };
});

let latestCamera: ReturnType<typeof useCanvasCamera>;

const baseOptions: UseCanvasCameraOptions = {
  canvasHeight: 400,
  canvasWidth: 200,
  centerX: 150,
  centerY: 300,
  initialScale: 1,
  initialX: 30,
  initialY: 50,
  itemCount: 2,
  maxScale: 2,
  minScale: 0.35,
  viewportHeight: 600,
  viewportWidth: 300,
};

function Probe(props: UseCanvasCameraOptions) {
  const result = useCanvasCamera(props);
  useLayoutEffect(() => {
    latestCamera = result;
  });
  return null;
}

describe('useCanvasCamera', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    sharedValues.length = 0;
    mockLastAnimatedStyle = undefined;
    act(() => {
      renderer = create(<Probe {...baseOptions} />);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    act(() => renderer.unmount());
  });

  it('arbitrates direct edits against camera pan, pinch and cancellation', () => {
    const editing = {
      start: jest.fn(() => true),
      update: jest.fn(),
      finish: jest.fn(),
      tap: jest.fn(),
      zoom: jest.fn(),
    };
    act(() => renderer.update(<Probe {...baseOptions} editing={editing} />));
    const event = { x: 100, y: 200, translationX: 20, translationY: 30 };
    mockPanHandlers.onStart?.(event);
    mockPanHandlers.onUpdate?.(event);
    expect(editing.start).toHaveBeenCalledWith(50, 120, 1);
    expect(editing.update).toHaveBeenCalledWith(70, 150);
    expect(sharedValues[1].get()).toBe(30);
    mockPanHandlers.onEnd?.(event, true);
    mockPanHandlers.onFinalize?.();
    expect(editing.finish.mock.calls).toEqual([[true]]);
    mockPanHandlers.onStart?.(event);
    mockPinchHandlers.onStart?.({ focalX: 50, focalY: 20 });
    mockPanHandlers.onFinalize?.();
    expect(editing.finish.mock.calls).toEqual([[true], [false]]);
    expect(editing.tap).not.toHaveBeenCalled();
  });

  it('keeps gesture identity stable when layout dimensions update', () => {
    const initialGesture = latestCamera.gesture;
    act(() => {
      renderer.update(<Probe {...baseOptions} canvasHeight={440} canvasWidth={260} />);
    });
    expect(latestCamera.gesture).toBe(initialGesture);
  });

  it('ignores pinch updates with fewer than two pointers so lifting one finger never jumps', () => {
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 150, focalY: 200, numberOfPointers: 2, scale: 2 });

    expect(sharedValues[0].get()).toBe(2);
    const txAfterTwoFingers = sharedValues[1].get();
    const tyAfterTwoFingers = sharedValues[2].get();

    mockPinchHandlers.onUpdate?.({ focalX: 20, focalY: 30, numberOfPointers: 1, scale: 3 });

    expect(sharedValues[0].get()).toBe(2);
    expect(sharedValues[1].get()).toBe(txAfterTwoFingers);
    expect(sharedValues[2].get()).toBe(tyAfterTwoFingers);
  });

  it('blocks accidental press callbacks during and right after pinch or pan gestures', () => {
    let now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    expect(latestCamera.shouldIgnorePress()).toBe(false);

    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    expect(latestCamera.shouldIgnorePress()).toBe(true);

    now = 1050;
    mockPinchHandlers.onFinalize?.();
    expect(latestCamera.shouldIgnorePress()).toBe(true);

    now = 1250;
    expect(latestCamera.shouldIgnorePress()).toBe(false);

    mockPanHandlers.onStart?.({});
    expect(latestCamera.shouldIgnorePress()).toBe(true);
    mockPanHandlers.onFinalize?.();
    expect(latestCamera.shouldIgnorePress()).toBe(true);

    now = 1500;
    expect(latestCamera.shouldIgnorePress()).toBe(false);
  });

  it('ignores onFinalize calls from failed pan/pinch touches that never started', () => {
    const initialScale = sharedValues[0].get();
    const initialX = sharedValues[1].get();
    const initialY = sharedValues[2].get();

    mockPanHandlers.onFinalize?.();
    mockPinchHandlers.onFinalize?.();

    expect(latestCamera.shouldIgnorePress()).toBe(false);
    expect(sharedValues[0].get()).toBe(initialScale);
    expect(sharedValues[1].get()).toBe(initialX);
    expect(sharedValues[2].get()).toBe(initialY);
  });

  it('keeps shouldIgnorePress active during post-pinch rebase pan and clears after finalize cooldown', () => {
    let now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 150, focalY: 200, numberOfPointers: 2, scale: 1.5 });
    mockPinchHandlers.onFinalize?.();

    now = 1250;
    expect(latestCamera.shouldIgnorePress()).toBe(false);

    mockPanHandlers.onUpdate?.({ translationX: 10, translationY: 12 });
    expect(latestCamera.shouldIgnorePress()).toBe(true);

    now = 1500;
    expect(latestCamera.shouldIgnorePress()).toBe(true);

    mockPanHandlers.onFinalize?.();
    expect(latestCamera.shouldIgnorePress()).toBe(true);

    now = 1700;
    expect(latestCamera.shouldIgnorePress()).toBe(false);
  });

  it('computes center-origin equivalent transform without relying on transformOrigin', () => {
    sharedValues[0].set(2);
    sharedValues[1].set(30);
    sharedValues[2].set(50);

    expect(mockLastAnimatedStyle?.()).toEqual({
      transform: [{ translateX: 130 }, { translateY: 250 }, { scale: 2 }],
    });
  });
});
