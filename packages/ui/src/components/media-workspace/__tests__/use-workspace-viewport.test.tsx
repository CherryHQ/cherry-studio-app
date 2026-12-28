import {
  Activity,
  type PropsWithChildren,
  type ReactNode,
  useInsertionEffect,
  useLayoutEffect,
} from 'react';
import { Keyboard, Platform, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { KeyboardProvider } from '../../../layout/keyboard-movement';
import { useWorkspaceViewport } from '../use-workspace-viewport';

type Motion = (event: { height: number; progress: number }) => void;
type Handler = Partial<Record<'onStart' | 'onMove' | 'onInteractive' | 'onEnd', Motion>>;
const mockHandlers = new Set<Handler>();
let mockProviderHeight = 0;
const mockProvider = {
  height: { get: () => -mockProviderHeight },
  progress: { get: () => mockProviderHeight / 312 },
};
const mockChanges = jest.fn();
const commit = jest.fn();

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 48, bottom: 8 }),
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardProvider: ({ children }: PropsWithChildren) => children,
  useReanimatedKeyboardAnimation: () => mockProvider,
  useGenericKeyboardHandler: (events: Handler, deps: unknown[]) => {
    jest.requireActual<typeof import('react')>('react').useLayoutEffect(() => {
      mockHandlers.add(events);
      return () => {
        mockHandlers.delete(events);
      };
    }, deps);
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (read: () => object) => read,
  useDerivedValue: (read: () => unknown) => ({ get: read }),
  useSharedValue: <T,>(initial: T) =>
    jest.requireActual<typeof import('react')>('react').useState(() => ({
      value: initial,
      get() {
        return this.value;
      },
      set(value: T) {
        if (value !== this.value) mockChanges();
        this.value = value;
      },
    }))[0],
}));

let viewport: ReturnType<typeof useWorkspaceViewport>;

function Probe({ beforeLayout }: { beforeLayout?: () => void }) {
  const state = useWorkspaceViewport();
  useInsertionEffect(() => beforeLayout?.(), [beforeLayout]);
  useLayoutEffect(() => {
    commit();
    viewport = state;
    state.onDockHeightChange(200);
  });
  return <Animated.View style={state.canvasStyle} />;
}

function dispatch(event: keyof Handler, height: number, progress = height / 312) {
  // The controller exposes targets on iOS but actual moving frames on Android.
  if (
    event === 'onInteractive' ||
    (Platform.OS === 'ios' ? event === 'onStart' : event !== 'onStart')
  ) {
    mockProviderHeight = height;
  }
  for (const handler of mockHandlers) handler[event]?.({ height, progress });
}

describe('painting workspace keyboard motion', () => {
  let renderer: ReactTestRenderer;
  const platform = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'ios';
    jest.spyOn(Keyboard, 'metrics').mockReturnValue(undefined);
    commit.mockClear();
  });

  afterEach(() => {
    act(() => renderer.unmount());
    expect(mockHandlers.size).toBe(0);
    jest.restoreAllMocks();
    Platform.OS = platform;
    mockProviderHeight = 0;
  });

  function mount(children?: ReactNode) {
    act(() => {
      renderer = create(<KeyboardProvider>{children}</KeyboardProvider>);
    });
  }

  function update(children: ReactNode) {
    act(() => renderer.update(<KeyboardProvider>{children}</KeyboardProvider>));
  }

  function expectFrame(inset: number, translateY: number) {
    expect(viewport.canvasInset.get()).toBe(inset);
    expect(renderer.root.findByType(View).props.style()).toEqual({ transform: [{ translateY }] });
  }

  it('moves and fits the image from the same frame without another page commit', () => {
    mount(<Probe />);
    mockChanges.mockClear();
    act(() => dispatch('onStart', 312));
    expectFrame(0, 0);
    expect(mockChanges).not.toHaveBeenCalled();
    act(() => dispatch('onMove', 156));
    expectFrame(336, -116);
    mockChanges.mockClear();
    act(() => dispatch('onMove', 156));
    expect(mockChanges).not.toHaveBeenCalled();
    act(() => dispatch('onEnd', 312));
    expectFrame(672, -232);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('starts open when already typing and follows an interactive dismissal', () => {
    jest
      .mocked(Keyboard.metrics)
      .mockReturnValue({ height: 312, width: 320, screenX: 0, screenY: 420 });
    mount(<Probe />);
    expectFrame(672, -232);
    dispatch('onInteractive', 78);
    expectFrame(168, -58);
    dispatch('onEnd', 0);
    expectFrame(0, 0);
  });

  it.each([
    { previous: 312, current: 0, inset: 0, translateY: 0 },
    { previous: 0, current: 312, inset: 672, translateY: -232 },
    { previous: 312, current: 156, inset: 336, translateY: -116 },
  ])(
    'keeps the frame from $previous to $current between render and layout',
    ({ previous, current, inset, translateY }) => {
      mount();
      dispatch('onEnd', previous);
      update(
        <Probe beforeLayout={() => dispatch(current === 156 ? 'onMove' : 'onEnd', current)} />,
      );
      expectFrame(inset, translateY);
    },
  );

  it.each([
    { previous: 0, target: 312, inset: 0, translateY: 0 },
    { previous: 312, target: 0, inset: 672, translateY: -232 },
  ])(
    'holds the origin when iOS announces $target before mounting',
    ({ previous, target, inset, translateY }) => {
      mount();
      dispatch('onEnd', previous);
      dispatch('onStart', target);
      update(<Probe />);
      expectFrame(inset, translateY);
      dispatch('onMove', 156);
      expectFrame(336, -116);
    },
  );

  it.each([0, 312])('mounts mid-transition toward %i at the current iOS position', (target) => {
    mount();
    dispatch('onEnd', 312 - target);
    dispatch('onStart', target);
    dispatch('onMove', 78);
    update(<Probe />);
    expectFrame(168, -58);
    dispatch('onEnd', target);
    expectFrame(target ? 672 : 0, target ? -232 : 0);
  });

  it.each([
    { event: 'onMove', height: 156, inset: 336, translateY: -116 },
    { event: 'onInteractive', height: 78, inset: 168, translateY: -58 },
    { event: 'onEnd', height: 0, inset: 0, translateY: 0 },
  ] as const)('keeps $event when JS visibility lags', ({ event, height, inset, translateY }) => {
    mount(<Probe />);
    dispatch('onStart', 312);
    dispatch(event, height);
    jest
      .mocked(Keyboard.metrics)
      .mockReturnValue({ height: 312, width: 320, screenX: 0, screenY: 420 });
    update(<Probe />);
    expectFrame(inset, translateY);
  });

  it.each(['ios', 'android'] as const)(
    'recovers the last frame when %s effects reconnect',
    (os) => {
      Platform.OS = os;
      const screen = (mode: 'hidden' | 'visible') => (
        <Activity mode={mode}>
          <Probe />
        </Activity>
      );
      mount(screen('visible'));
      dispatch('onEnd', 312);
      expectFrame(672, -232);
      update(screen('hidden'));
      dispatch('onEnd', 0);
      update(screen('visible'));
      expectFrame(0, 0);
      expect(mockHandlers.size).toBe(os === 'ios' ? 1 : 0);
    },
  );

  it('uses the Android movement value even when JS and the announced target are ahead', () => {
    Platform.OS = 'android';
    jest
      .mocked(Keyboard.metrics)
      .mockReturnValue({ height: 312, width: 320, screenX: 0, screenY: 420 });
    mount();
    dispatch('onStart', 312);
    update(<Probe />);
    expectFrame(0, 0);
    dispatch('onMove', 78);
    expectFrame(168, -58);
    expect(mockHandlers.size).toBe(0);
  });

  it.each([
    { event: 'onMove', height: 78, progress: Infinity, inset: 336, shift: -116 },
    { event: 'onEnd', height: 0, progress: NaN, inset: 0, shift: 0 },
  ] as const)(
    'handles a zero denominator on iOS $event before mounting',
    ({ event, height, progress, inset, shift }) => {
      mount();
      dispatch('onMove', 156);
      dispatch(event, height, progress);
      update(<Probe />);
      expectFrame(inset, shift);
      dispatch('onMove', 78);
      expectFrame(168, -58);
    },
  );

  it.each(['ios', 'android'] as const)(
    'keeps the in-flight frame when an interactive dismissal reverses on %s',
    (os) => {
      Platform.OS = os;
      mount(<Probe />);
      dispatch('onEnd', 312);
      dispatch('onInteractive', 78);
      expectFrame(168, -58);
      dispatch('onStart', 312);
      expectFrame(168, -58);
      dispatch('onMove', 156);
      expectFrame(336, -116);
      dispatch('onEnd', 312);
      expectFrame(672, -232);
      expect(commit).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps a standalone workspace at rest without a keyboard host', () => {
    act(() => {
      renderer = create(<Probe />);
    });
    expectFrame(0, 0);
    expect(mockHandlers.size).toBe(0);
  });
});
