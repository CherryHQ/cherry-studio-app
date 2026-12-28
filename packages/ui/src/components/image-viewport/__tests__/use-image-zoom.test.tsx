import { useLayoutEffect } from 'react';
import { withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { fitImageViewport } from '../image-coordinates';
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
const mockReactions: (() => void)[] = [];

function mockResize() {
  for (const run of mockReactions) run();
}
let mockProgress = 1;

function mockAnimation(target: number, complete?: (finished: boolean) => void) {
  return (start: number) =>
    mockProgress === 1
      ? target
      : Object.assign(() => start + (target - start) * mockProgress, { complete });
}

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
  const { useLayoutEffect, useRef, useState } = jest.requireActual<typeof import('react')>('react');
  return {
    Easing: { bezier: jest.fn(), linear: jest.fn() },
    ReduceMotion: { System: 'system' },
    cancelAnimation: (cell: {
      value: { complete?: (finished: boolean) => void };
      get(): number;
      set(value: number): void;
    }) => {
      mockCancelAnimation(cell);
      cell.value.complete?.(false);
      cell.set(cell.get());
    },
    useAnimatedStyle: (fn: () => unknown) => fn,
    useDerivedValue: (get: () => unknown) => ({ get }),
    useAnimatedReaction: (read: () => unknown, react: (next: unknown, old: unknown) => void) => {
      const previous = useRef<unknown>(null);
      const run = () => {
        const next = read();
        react(next, previous.current);
        previous.current = next;
      };
      mockReactions.push(run);
      useLayoutEffect(run);
    },
    useSharedValue: (initial: unknown) => {
      const [cell] = useState(() => {
        const created = {
          value: initial,
          get(): unknown {
            return typeof created.value === 'function' ? created.value() : created.value;
          },
          set(next: unknown) {
            created.value = typeof next === 'function' ? next(created.get()) : next;
          },
        };
        return created;
      });
      return cell;
    },
    withSpring: (target: number) => mockAnimation(target),
    withTiming: jest.fn(
      (target: number, _config: unknown, callback?: (finished: boolean) => void) => {
        const complete = callback && jest.fn(callback);
        if (complete) timingCallbacks.push(complete);
        return mockAnimation(target, complete);
      },
    ),
  };
});

let latestZoom: ReturnType<typeof useImageZoom>;

type ZoomViewport = NonNullable<Parameters<typeof useImageZoom>[0]['viewport']>;

function Probe({
  onZoomChange,
  resetNotification = 'animation-end',
  viewport,
  width = 300,
  height = 400,
}: {
  onZoomChange: (zoomed: boolean) => void;
  resetNotification?: 'immediate' | 'animation-end';
  viewport?: Pick<ZoomViewport, 'get'>;
  width?: number;
  height?: number;
}) {
  mockReactions.length = 0;
  const result = useImageZoom({
    height,
    width,
    viewport: viewport as ZoomViewport | undefined,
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
    mockProgress = 1;
    onZoomChange = jest.fn();
    act(() => {
      renderer = create(<Probe onZoomChange={onZoomChange} />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  function fitViewport(imageWidth: number, imageHeight: number) {
    let height = 400;
    const image = { width: imageWidth, height: imageHeight };
    const viewport = {
      get: () => ({
        ...fitImageViewport(400, image, 400 - height),
        frame: { width: 300, height: 400 },
      }),
    };
    act(() => renderer.update(<Probe onZoomChange={onZoomChange} viewport={viewport} />));
    return (available: number) => {
      height = available;
      mockResize();
    };
  }

  it.each([-1, 1])('limits the %i edge to the scaled image on pinch, pan and resize', (sign) => {
    const resize = fitViewport(200, 400);
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({
      focalX: 150 + sign * 300,
      focalY: 200,
      numberOfPointers: 2,
      scale: 3,
    });
    mockPinchHandlers.onFinalize?.();
    expect(latestZoom.translateX.get()).toBe(sign * 150);

    latestZoom.beginPan();
    latestZoom.panBy(sign * 20, 0);
    resize(300);
    expect(latestZoom.translateX.get()).toBe(sign * 75);
    latestZoom.panBy(sign * 19, 0);
    expect(latestZoom.translateX.get()).toBe(sign * 74);
    latestZoom.panBy(sign * -600, 0);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBe(sign * -75);
    resize(180);
    // At 270 points wide the whole picture fits, leaving 15 points on either side.
    expect(latestZoom.translateX.get()).toBe(sign * -15);
    latestZoom.beginPan();
    latestZoom.panBy(sign * 600, 0);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBe(sign * 15);
    resize(190);
    expect(latestZoom.translateX.get()).toBe(sign * 7.5);
    resize(200);
    expect(latestZoom.translateX.get()).toBe(0);
  });

  it.each([
    [170, -30],
    [185, -37.5],
  ])('preserves the double tap at x=%i up to the image edge', (x, expected) => {
    fitViewport(200, 400)(180);
    mockDoubleTapHandlers.onEnd?.({ x, y: 170 });
    expect(latestZoom.translateX.get()).toBe(expected);
    expect(latestZoom.translateY.get()).toBe(45);
    mockDoubleTapHandlers.onEnd?.({ x, y: 170 });
    expect(latestZoom.translateX.get()).toBe(0);
    expect(latestZoom.scale.get()).toBe(1);
  });

  it.each([
    [100, 400],
    [300, 100],
  ])('keeps the original pan limits at 1.1x for a %i by %i image', (width, height) => {
    const resize = fitViewport(width, height);
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 150, focalY: 200, numberOfPointers: 2, scale: 1.1 });
    mockPinchHandlers.onFinalize?.();
    latestZoom.beginPan();
    latestZoom.panBy(100, -100);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBeCloseTo(15);
    expect(latestZoom.translateY.get()).toBeCloseTo(-20);
    resize(200);
    expect(latestZoom.translateX.get()).toBeCloseTo(15);
    expect(latestZoom.translateY.get()).toBeCloseTo(-10);
  });

  it('uses the original frame bounds without an annotation viewport', () => {
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    latestZoom.beginPan();
    latestZoom.panBy(1000, -1000);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBe(225);
    expect(latestZoom.translateY.get()).toBe(-300);
  });

  it.each([-1, 1])(
    'keeps the %i vertical edge visible during zoom and keyboard recovery',
    (sign) => {
      const resize = fitViewport(300, 100);
      mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
      mockPinchHandlers.onUpdate?.({
        focalX: 150,
        focalY: 200 + sign * 500,
        numberOfPointers: 2,
        scale: 3,
      });
      mockPinchHandlers.onFinalize?.();
      // A 300-point image in a 400-point frame may move only within the 50-point margins.
      expect(latestZoom.translateY.get()).toBe(sign * 50);
      resize(80);
      latestZoom.beginPan();
      latestZoom.panBy(0, sign * 500);
      latestZoom.settlePan();
      expect(latestZoom.translateY.get()).toBe(sign * 80);
      resize(200);
      expect(latestZoom.translateY.get()).toBe(sign * 50);
      resize(400);
      expect(latestZoom.translateY.get()).toBe(sign * 50);
      latestZoom.beginPan();
      latestZoom.panBy(0, -sign * 600);
      latestZoom.settlePan();
      expect(latestZoom.translateY.get()).toBe(-sign * 50);
    },
  );

  it('keeps an overdrag and its origin when a same-sized viewport is reported again', () => {
    const resize = fitViewport(300, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    latestZoom.beginPan();
    latestZoom.panBy(300, 375);
    resize(400);
    expect(latestZoom.translateX.get()).toBe(300);
    expect(latestZoom.translateY.get()).toBe(375);
    latestZoom.panBy(290, 365);
    expect(latestZoom.translateX.get()).toBe(290);
    expect(latestZoom.translateY.get()).toBe(365);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBe(225);
    expect(latestZoom.translateY.get()).toBe(300);
  });

  it.each([
    [0.88, 1],
    [4.4, 4],
  ])('recovers an interrupted pinch during a rebound from %f at %f', (start, expected) => {
    const resize = fitViewport(300, 400);
    latestZoom.scale.set(start);
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    resize(0);
    resize(400);
    mockPinchHandlers.onFinalize?.();
    expect(latestZoom.scale.get()).toBe(expected);
  });

  it.each([
    { available: 40, progress: 0, expected: 30 },
    { available: 300, progress: 1 / 3, expected: 0 },
  ])(
    'constrains the double-tap destination when the viewport changes to $available mid-animation',
    ({ available, progress, expected }) => {
      const resize = fitViewport(300, 120);
      mockProgress = progress;
      mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
      expect(latestZoom.translateY.get()).toBeCloseTo(50 * progress);
      resize(available);
      mockProgress = 1;
      expect(latestZoom.translateY.get()).toBe(expected);
    },
  );

  it('keeps the original animation clock as the keyboard moves and resumes from the visible edge', () => {
    const resize = fitViewport(300, 400);
    mockProgress = 0.5;
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 60 });
    const started = jest.mocked(withTiming).mock.calls.length;
    resize(270);
    resize(250);
    // At 1.75x the live limit is 93.75, before the 2.5x destination at 187.5.
    expect(latestZoom.translateY.get()).toBe(93.75);
    expect(withTiming).toHaveBeenCalledTimes(started);
    mockProgress = 1;
    expect(latestZoom.translateY.get()).toBe(187.5);
    resize(400);
    latestZoom.beginPan();
    latestZoom.panBy(0, -3);
    expect(latestZoom.translateY.get()).toBe(184.5);
  });

  it.each(['pan', 'pinch'] as const)(
    'hands a resized double tap to a %s at the current scale',
    (gesture) => {
      const resize = fitViewport(300, 400);
      mockProgress = 0.25;
      mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
      expect(latestZoom.translateY.get()).toBe(75);
      resize(100);
      expect(latestZoom.translateY.get()).toBe(18.75);
      if (gesture === 'pan') {
        latestZoom.beginPan();
        latestZoom.panBy(0, -3);
      } else {
        mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
        mockPinchHandlers.onUpdate?.({ focalX: 150, focalY: 197, numberOfPointers: 2, scale: 1 });
      }
      mockProgress = 1;
      expect(latestZoom.scale.get()).toBe(1.375);
      expect(latestZoom.translateY.get()).toBe(15.75);
    },
  );

  it('tracks a side edge even when the double-tap destination still fits', () => {
    const resize = fitViewport(300, 400);
    mockProgress = 2 / 3;
    mockDoubleTapHandlers.onEnd?.({ x: 130, y: 200 });
    expect(latestZoom.translateX.get()).toBe(20);
    resize(200);
    // At 2x the drawing is exactly as wide as its frame.
    expect(latestZoom.translateX.get()).toBe(0);
    mockProgress = 1;
    expect(latestZoom.translateX.get()).toBe(30);
  });

  it('hands a horizontal rebound to the next drag at the resized image edge', () => {
    const resize = fitViewport(300, 400);
    resize(200);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    latestZoom.beginPan();
    latestZoom.panBy(160, 0);
    mockProgress = (160 - 140) / (160 - 37.5);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBe(140);

    // The destination at 37.5 still fits, but the current offset exceeds the new edge.
    resize(240);
    expect(latestZoom.translateX.get()).toBe(75);
    latestZoom.beginPan();
    latestZoom.panBy(-3, 0);
    mockProgress = 1;
    expect(latestZoom.translateX.get()).toBe(72);
  });

  it('keeps a vertical rebound moving to its original destination after a resize', () => {
    const resize = fitViewport(300, 400);
    resize(200);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    latestZoom.beginPan();
    latestZoom.panBy(0, -250);
    mockProgress = 0.5;
    latestZoom.settlePan();
    expect(latestZoom.translateY.get()).toBe(-200);

    resize(240);
    expect(latestZoom.translateY.get()).toBe(-180);
    mockProgress = 0.9;
    expect(latestZoom.translateY.get()).toBe(-160);
    mockProgress = 1;
    expect(latestZoom.translateY.get()).toBe(-150);
  });

  it('allows the next swipe after an interrupted reset collapses near 1x', () => {
    const resize = fitViewport(300, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    mockProgress = 1 - 0.005 / 1.5;
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    latestZoom.beginPan();
    expect(latestZoom.scale.get()).toBeCloseTo(1.005);
    resize(0);
    resize(400);
    latestZoom.settlePan();
    expect(latestZoom.scale.get()).toBe(1);
    latestZoom.beginPan();
    latestZoom.panBy(80, 0);
    expect(latestZoom.settlePan()).toBe('swipe');
  });

  it('keeps the pinch destination if the last finger lifts without dragging', () => {
    const resize = fitViewport(300, 90);
    latestZoom.beginPan();
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 150, focalY: 250, numberOfPointers: 2, scale: 4.4 });
    mockProgress = 0;
    mockPinchHandlers.onFinalize?.();
    expect(latestZoom.translateY.get()).toBe(50);
    latestZoom.settlePan();
    mockProgress = 1;
    expect(latestZoom.translateY.get()).toBe(20);
    resize(360);
    expect(latestZoom.translateY.get()).toBe(0);
  });

  it('finishes the rebound if a drag takes over before maximum zoom settles', () => {
    fitViewport(300, 400);
    latestZoom.scale.set(4.4);
    latestZoom.beginPan();
    latestZoom.panBy(500, -700);
    latestZoom.settlePan();
    expect(latestZoom.scale.get()).toBe(4);
    expect(latestZoom.translateX.get()).toBe(450);
    expect(latestZoom.translateY.get()).toBe(-600);
  });

  it('keeps the pan when the host commits before the rotated image fit', () => {
    let frame = { width: 300, height: 400 };
    const viewport = {
      get: () => ({
        ...fitImageViewport(frame.height, { width: frame.width, height: frame.width / 2 }, 0),
        frame,
      }),
    };
    act(() =>
      renderer.update(<Probe {...frame} onZoomChange={onZoomChange} viewport={viewport} />),
    );
    latestZoom.scale.set(1.5);
    latestZoom.beginPan();
    latestZoom.panBy(60, 0);
    latestZoom.settlePan();
    expect(latestZoom.translateX.get()).toBe(60);
    const rotated = { width: 450, height: 300 };
    act(() =>
      renderer.update(<Probe {...rotated} onZoomChange={onZoomChange} viewport={viewport} />),
    );
    mockResize();
    expect(latestZoom.translateX.get()).toBe(60);
    frame = rotated;
    mockResize();
    expect(latestZoom.translateX.get()).toBe(60);
  });

  it('keeps a reset inside a shrinking viewport and starts the next drag at the visible offset', () => {
    const resize = fitViewport(300, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    expect(latestZoom.translateY.get()).toBe(300);
    mockProgress = 0.2;
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    expect(latestZoom.translateY.get()).toBeCloseTo(240);
    const started = jest.mocked(withTiming).mock.calls.length;
    resize(100);
    expect(latestZoom.translateY.get()).toBeCloseTo(60);
    mockProgress = 0.6;
    mockResize();
    expect(latestZoom.translateY.get()).toBeCloseTo(30);
    expect(withTiming).toHaveBeenCalledTimes(started);
    latestZoom.beginPan();
    mockProgress = 1;
    expect(latestZoom.scale.get()).toBeCloseTo(1.6);
    latestZoom.panBy(0, -3);
    expect(latestZoom.translateY.get()).toBeCloseTo(27);
  });

  it('keeps moving toward the center when the viewport widens during reset', () => {
    const resize = fitViewport(300, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    mockProgress = 0.5;
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    resize(100);
    expect(latestZoom.translateY.get()).toBeCloseTo(37.5);
    resize(400);
    expect(latestZoom.translateY.get()).toBeCloseTo(37.5);
    mockProgress = 1;
    mockResize();
    expect(latestZoom.translateY.get()).toBe(0);
  });

  it('stays centered once a returning narrow image fits the frame exactly', () => {
    const resize = fitViewport(200, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 0, y: 200 });
    mockProgress = 0.2;
    mockDoubleTapHandlers.onEnd?.({ x: 0, y: 200 });
    resize(300);
    expect(latestZoom.translateX.get()).toBeCloseTo(15);
    mockProgress = 1 / 3;
    mockResize();
    expect(latestZoom.translateX.get()).toBe(0);
    mockProgress = 0.7;
    mockResize();
    expect(latestZoom.translateX.get()).toBe(0);
  });

  it('resets from the clipped edge without exposing the old double-tap target', () => {
    const resize = fitViewport(300, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    resize(100);
    expect(latestZoom.translateY.get()).toBe(75);
    mockProgress = 0;
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    expect(latestZoom.translateY.get()).toBe(75);
    mockProgress = 1;
    expect(latestZoom.translateY.get()).toBe(0);
  });

  it('restores a legal zoom when a drag takes over a rebound before the viewport collapses', () => {
    const resize = fitViewport(300, 400);
    latestZoom.scale.set(4.4);
    latestZoom.beginPan();
    latestZoom.panBy(20, 30);
    resize(0);
    resize(400);
    expect(latestZoom.scale.get()).toBe(4);
    expect(latestZoom.translateX.get()).toBe(0);
    expect(latestZoom.translateY.get()).toBe(0);
  });

  it('rechecks the host edges when the window changes width but the image stays height-limited', () => {
    let frame = { height: 400, width: 400 };
    const viewport = {
      get: () => ({ frame, height: 100, imageHeight: 100, imageWidth: 100, scale: 0.25 }),
    };
    function resize(width: number) {
      act(() =>
        renderer.update(<Probe width={width} onZoomChange={onZoomChange} viewport={viewport} />),
      );
      frame = { ...frame, width };
      mockResize();
    }
    resize(400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    expect(latestZoom.translateX.get()).toBe(75);
    resize(300);
    expect(latestZoom.translateX.get()).toBe(25);
    resize(250);
    expect(latestZoom.translateX.get()).toBe(0);
  });

  it('drops hidden movement and rebases the remaining finger when the image returns', () => {
    const resize = fitViewport(300, 400);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    latestZoom.beginPan();
    latestZoom.panBy(500, 450);
    resize(0);
    expect(latestZoom.translateX.get()).toBe(0);
    expect(latestZoom.translateY.get()).toBe(0);
    resize(400);
    latestZoom.panBy(650, 590);
    expect(latestZoom.translateX.get()).toBe(0);
    expect(latestZoom.translateY.get()).toBe(0);
    latestZoom.panBy(645, 584);
    expect(latestZoom.translateX.get()).toBe(-5);
    expect(latestZoom.translateY.get()).toBe(-6);
  });

  it('rejects swipes that start or pass through a hidden canvas until the next gesture', () => {
    const resize = fitViewport(300, 400);
    latestZoom.beginPan();
    latestZoom.panBy(80, 0);
    resize(0);
    resize(400);
    expect(latestZoom.settlePan()).not.toBe('swipe');
    resize(0);
    latestZoom.beginPan();
    resize(400);
    latestZoom.panBy(80, 0);
    expect(latestZoom.settlePan()).not.toBe('swipe');
    expect(latestZoom.translateX.get()).toBe(0);
    latestZoom.beginPan();
    latestZoom.panBy(80, 0);
    expect(latestZoom.settlePan()).toBe('swipe');
  });

  it('cancels a pinch interrupted by zero height without committing hidden movement', () => {
    const resize = fitViewport(300, 400);
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ focalX: 210, focalY: 220, numberOfPointers: 2, scale: 3 });
    resize(0);
    mockPinchHandlers.onUpdate?.({ focalX: 250, focalY: 240, numberOfPointers: 2, scale: 4 });
    resize(400);
    mockPinchHandlers.onFinalize?.();
    expect(latestZoom.scale.get()).toBe(1);
    expect(latestZoom.translateX.get()).toBe(0);
    expect(latestZoom.translateY.get()).toBe(0);
    expect(onZoomChange).not.toHaveBeenCalled();
  });

  it('keeps zoom and pan limits relative to the current keyboard viewport', () => {
    const resize = fitViewport(300, 400);
    resize(80);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 0 });
    expect(latestZoom.scale.get()).toBe(2.5);
    expect(latestZoom.translateY.get()).toBe(60);
    latestZoom.beginPan();
    latestZoom.panBy(0, -8);
    resize(40);
    expect(latestZoom.translateY.get()).toBe(30);
    latestZoom.panBy(0, -9);
    expect(latestZoom.translateY.get()).toBe(29);
    latestZoom.panBy(0, -400);
    latestZoom.settlePan();
    expect(latestZoom.translateY.get()).toBe(-30);
  });

  it('ignores double taps and pinches when no image area is visible', () => {
    fitViewport(300, 400)(0);
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    mockPinchHandlers.onUpdate?.({ numberOfPointers: 2, focalX: 150, focalY: 200, scale: 3 });
    mockPinchHandlers.onFinalize?.();
    expect(latestZoom.scale.get()).toBe(1);
    expect(onZoomChange).not.toHaveBeenCalled();
  });

  it('keeps wasZoomed armed when an animation-end reset is interrupted so a subsequent reset notifies', () => {
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange).toHaveBeenLastCalledWith(true);

    // A new pinch cancels the reset while the picture is still zoomed.
    mockProgress = 0.5;
    mockDoubleTapHandlers.onEnd?.({ x: 150, y: 200 });
    expect(timingCallbacks).toHaveLength(1);
    mockPinchHandlers.onStart?.({ focalX: 150, focalY: 200 });
    expect(timingCallbacks[0]).toHaveBeenCalledWith(false);
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    mockProgress = 1;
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
