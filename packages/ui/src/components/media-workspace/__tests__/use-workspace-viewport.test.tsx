import { useLayoutEffect } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useWorkspaceViewport } from '../use-workspace-viewport';

type Motion = (event: { height: number; progress: number }) => void;
let mockEvents: { onMove: Motion; onInteractive: Motion; onEnd: Motion };
let mockVisible = false;

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 48, bottom: 8 }),
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { isVisible: () => mockVisible, state: () => ({ height: 312 }) },
  // On iOS the provider can already report the final frame when movement begins.
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => -312 },
    progress: { get: () => 1 },
  }),
  useGenericKeyboardHandler: (events: typeof mockEvents) => {
    mockEvents = events;
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (read: () => object) => read,
  useDerivedValue: (read: () => unknown) => ({ get: read }),
  useSharedValue: <T,>(initial: T) => ({
    value: initial,
    get() {
      return this.value;
    },
    set(value: T) {
      this.value = value;
    },
  }),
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
  });

  it('moves and fits the image from the same frame without resizing the gesture host', () => {
    act(() => {
      renderer = create(<Probe />);
    });
    const read = renderer.root.findByType(View).props.style;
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
    act(() => {
      renderer = create(<Probe />);
    });
    const read = renderer.root.findByType(View).props.style;
    expect(read()).toEqual({ transform: [{ translateY: -232 }] });
    mockEvents.onInteractive({ height: 78, progress: 0.25 });
    expect(read()).toEqual({ transform: [{ translateY: -58 }] });
    expect(viewport.canvasInset.get()).toBe(168);
    mockEvents.onEnd({ height: 0, progress: 0 });
    expect(read()).toEqual({ transform: [{ translateY: 0 }] });
    expect(viewport.canvasInset.get()).toBe(0);
  });
});
