import { useLayoutEffect } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useWorkspaceViewport } from '../use-workspace-viewport';

type Motion = (event: { height: number; progress: number }) => void;
let mockEvents: { onStart?: Motion; onMove: Motion; onInteractive: Motion; onEnd: Motion };
let mockVisible = false;
let mockProviderHeight = 0;
let mockAtRegistration: (() => void) | undefined;
const mockProvider = {
  height: { get: () => -mockProviderHeight },
  progress: { get: () => mockProviderHeight / 312 },
};
const mockTasks: (() => void)[] = [];

function flushUI() {
  for (const task of mockTasks.splice(0)) task();
}

jest.mock('react-native-worklets', () => ({
  scheduleOnUI: (task: () => void) => mockTasks.push(task),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 48, bottom: 8 }),
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { isVisible: () => mockVisible, state: () => ({ height: 312 }) },
  useReanimatedKeyboardAnimation: () => mockProvider,
  useGenericKeyboardHandler: (events: typeof mockEvents) => {
    jest.requireActual<typeof import('react')>('react').useLayoutEffect(() => {
      mockAtRegistration?.();
      mockEvents = events;
    }, [events]);
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (read: () => object) => read,
  useDerivedValue: (read: () => unknown) => ({ get: read }),
  useSharedValue: <T,>(initial: T | (() => T)) =>
    jest.requireActual<typeof import('react')>('react').useState(() => ({
      value: typeof initial === 'function' ? (initial as () => T)() : initial,
      get() {
        return this.value;
      },
      set(value: T) {
        this.value = value;
      },
    }))[0],
}));

let viewport: ReturnType<typeof useWorkspaceViewport>;

function Probe() {
  const state = useWorkspaceViewport();
  useLayoutEffect(() => {
    viewport = state;
    state.onDockHeightChange(200);
  });
  return <Animated.View style={state.canvasStyle} />;
}

describe('painting workspace keyboard motion', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => {
    act(() => renderer.unmount());
    mockVisible = false;
    mockProviderHeight = 0;
    mockAtRegistration = undefined;
    mockTasks.length = 0;
  });

  it('moves and fits the image from the same frame without resizing the gesture host', () => {
    act(() => {
      renderer = create(<Probe />);
    });
    flushUI();
    const read = renderer.root.findByType(View).props.style;
    // The iOS provider publishes the target before the first actual movement frame.
    mockProviderHeight = 312;
    expect(read()).toEqual({ transform: [{ translateY: 0 }] });
    expect(viewport.canvasInset.get()).toBe(0);
    mockEvents.onMove({ height: 156, progress: 0.5 });
    expect(read()).toEqual({ transform: [{ translateY: -116 }] });
    expect(viewport.canvasInset.get()).toBe(336);
    mockEvents.onEnd({ height: 312, progress: 1 });
    expect(read()).toEqual({ transform: [{ translateY: -232 }] });
    expect(viewport.canvasInset.get()).toBe(672);
  });

  it('starts open when already typing and follows an interactive dismissal', () => {
    mockVisible = true;
    mockProviderHeight = 312;
    act(() => {
      renderer = create(<Probe />);
    });
    flushUI();
    const read = renderer.root.findByType(View).props.style;
    expect(read()).toEqual({ transform: [{ translateY: -232 }] });
    mockEvents.onInteractive({ height: 78, progress: 0.25 });
    expect(read()).toEqual({ transform: [{ translateY: -58 }] });
    expect(viewport.canvasInset.get()).toBe(168);
    mockEvents.onEnd({ height: 0, progress: 0 });
    expect(read()).toEqual({ transform: [{ translateY: 0 }] });
    expect(viewport.canvasInset.get()).toBe(0);
  });

  it.each([
    { previous: 312, current: 0, inset: 0, translateY: 0 },
    { previous: 0, current: 312, inset: 672, translateY: -232 },
    { previous: 312, current: 156, inset: 336, translateY: -116 },
  ])(
    'picks up a missed frame from $previous to $current on registration',
    ({ previous, current, inset, translateY }) => {
      mockVisible = previous > 0;
      mockProviderHeight = previous;
      mockAtRegistration = () => {
        mockProviderHeight = current;
      };
      act(() => {
        renderer = create(<Probe />);
      });
      flushUI();
      expect(viewport.canvasInset.get()).toBe(inset);
      expect(renderer.root.findByType(View).props.style()).toEqual({
        transform: [{ translateY }],
      });
    },
  );

  it.each([
    { previous: 0, target: 312, inset: 0 },
    { previous: 312, target: 0, inset: 672 },
  ])(
    'holds the origin when iOS announces $target before initialization',
    ({ previous, target, inset }) => {
      mockVisible = previous > 0;
      mockProviderHeight = previous;
      act(() => {
        renderer = create(<Probe />);
      });
      mockProviderHeight = target;
      mockEvents.onStart?.({ height: target, progress: target / 312 });
      flushUI();
      expect(viewport.canvasInset.get()).toBe(inset);
      mockEvents.onMove({ height: 156, progress: 0.5 });
      expect(viewport.canvasInset.get()).toBe(336);
    },
  );

  it.each([
    { event: 'onMove', height: 156, inset: 336, translateY: -116 },
    { event: 'onInteractive', height: 78, inset: 168, translateY: -58 },
    { event: 'onEnd', height: 0, inset: 0, translateY: 0 },
  ] as const)(
    'keeps $event when initialization and JS visibility lag',
    ({ event, height, inset, translateY }) => {
      act(() => {
        renderer = create(<Probe />);
      });
      mockProviderHeight = 312;
      mockEvents[event]({ height, progress: height / 312 });
      mockVisible = true;
      act(() => renderer.update(<Probe />));
      flushUI();
      expect(viewport.canvasInset.get()).toBe(inset);
      expect(renderer.root.findByType(View).props.style()).toEqual({ transform: [{ translateY }] });
    },
  );
});
