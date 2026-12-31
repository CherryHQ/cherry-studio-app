import { findPressTarget } from '@ui/components/__tests__/_press-target';
import { haptics } from '@ui/haptics';
import { duration, easing } from '@ui/motion';
import { Profiler, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { EffortPicker } from '..';
import { EffortBackdrop } from '../effort-backdrop';
import { EffortSliderTrack } from '../effort-slider-track';

type TestProgress = { value: number; get: () => number; set: (value: number) => void };
type TestAnimation = {
  startedAt: number;
  from: number;
  to: number;
  delay: number;
  duration: number;
  easing: (progress: number) => number;
  done?: (finished: boolean) => void;
};

let mockProgress: TestProgress;
let mockAnimation: TestAnimation | undefined;
let mockReducedMotion = false;
let mockKeyboardVisible = false;
let mockKeyboardHeight = 300;
let mockViewportWidth = 820;
let mockTime = 0;
let mockBackHandler: { enabled: boolean; onBack: () => void } | null = null;
const mockAnimatedStyles = new WeakMap<object, () => ViewStyle>();
const mockKeyboardListeners = new Set<() => void>();

jest.mock('@ui/haptics', () => ({ haptics: { selection: jest.fn() } }));

jest.mock('react-native', () => {
  const { createElement, forwardRef } = jest.requireActual<typeof import('react')>('react');
  const actual = jest.requireActual<typeof import('react-native')>('react-native');
  const View = forwardRef<unknown, Record<string, unknown>>((props, ref) =>
    createElement('View', { ...props, ref }),
  );
  return Object.defineProperties(Object.create(actual), {
    View: { value: View },
    useWindowDimensions: {
      value: () => ({ fontScale: 1, height: 1180, scale: 2, width: mockViewportWidth }),
    },
  });
});

jest.mock('@ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('react-native-reanimated', () => {
  const { useLayoutEffect, useRef } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const interpolation = jest.requireActual('react-native-reanimated/src/interpolation');
  const { Easing } = jest.requireActual('react-native-reanimated/src/Easing');
  return {
    __esModule: true,
    default: { View },
    ...interpolation,
    Easing,
    ReduceMotion: { Never: 'never' },
    useAnimatedReaction: (
      prepare: () => { index: number; stopCount: number },
      react: (
        next: ReturnType<typeof prepare>,
        previous: ReturnType<typeof prepare> | null,
      ) => void,
    ) => {
      const previous = useRef<ReturnType<typeof prepare> | null>(null);
      const reactRef = useRef(react);
      reactRef.current = react;
      const next = prepare();
      useLayoutEffect(() => {
        reactRef.current(next, previous.current);
        previous.current = next;
      }, [next]);
    },
    useDerivedValue: (updater: () => unknown) => ({ get: updater }),
    useSharedValue: (initial: unknown) => {
      const ref = useRef({
        value: initial,
        get: () => ref.current.value,
        set: (value: unknown) => {
          ref.current.value = value;
        },
      });
      return ref.current;
    },
    // Keep callbacks attached to the rendered style objects so assertions evaluate the
    // component's current styles, without depending on Hook order or a React rerender.
    useAnimatedStyle: (updater: () => ViewStyle) => {
      const style = {};
      mockAnimatedStyles.set(style, updater);
      return style;
    },
    withTiming: (
      to: number,
      config: {
        duration: number;
        easing: TestAnimation['easing'] | { factory: () => TestAnimation['easing'] };
      },
      done?: (finished: boolean) => void,
    ) => {
      if (to === mockProgress.value) {
        mockAnimation = undefined;
        done?.(true);
        return to;
      }
      mockAnimation = {
        ...config,
        delay: 0,
        done,
        easing: typeof config.easing === 'function' ? config.easing : config.easing.factory(),
        from: mockProgress.value,
        startedAt: mockTime,
        to,
      };
      return mockProgress.value;
    },
    withDelay: (delay: number, value: number) => {
      mockAnimation!.delay = delay;
      return value;
    },
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
  scheduleOnUI: (callback: () => void) => callback(),
}));

function BackHandler({ onBack, enabled }: { onBack: () => void; enabled: boolean }) {
  mockBackHandler = { enabled, onBack };
  return null;
}
const options = [
  { value: 'low', label: 'Low' },
  { value: 'high', label: 'High' },
] as const;
jest.mock('@ui/components/composer', () => ({
  Composer: { Action: jest.requireActual('react-native').Pressable },
}));
jest.mock('@ui/components/portal', () => ({
  Portal: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@ui/components/surface', () => ({ Surface: jest.requireActual('react-native').View }));
jest.mock('@ui/components/text-animation', () => ({ TextAnimation: { Rotating: () => null } }));
jest.mock('@ui/utils/use-theme-color', () => ({
  useThemeColor: (tokens: string | string[]) =>
    Array.isArray(tokens) ? ['#00aa00', '#ffffff', '#111111', '#eeeeee', '#000000'] : '#000000',
}));
jest.mock('react-native-keyboard-controller', () => ({
  useKeyboardState: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    const height = useSyncExternalStore(
      (listener) => {
        mockKeyboardListeners.add(listener);
        return () => mockKeyboardListeners.delete(listener);
      },
      () => (mockKeyboardVisible ? mockKeyboardHeight : null),
    );
    return { appearance: 'light', height: height ?? 0, isVisible: height !== null };
  },
  OverKeyboardView: ({ children, visible }: { children: ReactNode; visible: boolean }) =>
    visible ? children : null,
}));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => ({
      enabled() {
        return this;
      },
      minDistance() {
        return this;
      },
      onBegin(callback: unknown) {
        return Object.assign(this, { begin: callback });
      },
      onStart(callback: unknown) {
        return Object.assign(this, { start: callback });
      },
      onUpdate(callback: unknown) {
        return Object.assign(this, { update: callback });
      },
      onFinalize(callback: unknown) {
        return Object.assign(this, { finalize: callback });
      },
    }),
    Tap: () => ({
      enabled() {
        return this;
      },
      onEnd(callback: unknown) {
        return Object.assign(this, { end: callback });
      },
      onFinalize(callback: unknown) {
        return Object.assign(this, { finalize: callback });
      },
    }),
    Simultaneous: (
      pan: {
        begin?: (event: unknown) => void;
        start?: (event: unknown) => void;
        update?: (event: unknown) => void;
        finalize?: (event: unknown, success: boolean) => void;
      },
      tap?: {
        finalize?: (event: unknown, success: boolean) => void;
      },
    ) => ({
      begin: (event: unknown) => pan.begin?.(event),
      start: (event: unknown) => pan.start?.(event),
      update: (event: unknown) => pan.update?.(event),
      finalize: (event: unknown, success: boolean) => {
        pan.finalize?.(event, success);
        tap?.finalize?.(event, success);
      },
    }),
  },
  GestureDetector: ({ children }: { children: ReactNode }) => children,
  GestureHandlerRootView: (props: object) => {
    const { createElement } = jest.requireActual<typeof import('react')>('react');
    const { View } = jest.requireActual<typeof import('react-native')>('react-native');
    return createElement(View, props);
  },
}));
jest.mock('../effort-backdrop', () => ({
  EffortBackdrop: () => null,
}));

type Measure = (
  callback: (left: number, top: number, width: number, height: number) => void,
) => void;
const measureRoot: Measure = (callback) => callback(16, 1040, 788, 100);
const measureGauge: Measure = (callback) => callback(728, 1096, 32, 32);

function createMeasuredOverlay(
  element: ReactElement,
  measureInRoot = measureRoot,
  measureInGauge = measureGauge,
) {
  const createWithNodeMock = create as unknown as (
    element: ReactElement,
    options: { createNodeMock: (node: { props: { testID?: string } }) => unknown },
  ) => ReactTestRenderer;
  return createWithNodeMock(element, {
    createNodeMock: ({ props }) => ({
      measureInWindow: props.testID === 'chat-input-effort-morph' ? measureInRoot : measureInGauge,
    }),
  });
}

describe('EffortPicker motion', () => {
  let renderer: ReactTestRenderer;
  const onChange = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockAnimation = undefined;
    mockReducedMotion = false;
    mockKeyboardVisible = false;
    mockKeyboardHeight = 300;
    mockViewportWidth = 820;
    mockTime = 0;
    mockBackHandler = null;
  });
  afterEach(() => act(() => renderer?.unmount()));

  function node(testID: string) {
    return renderer.root.find(
      (entry) => typeof entry.type === 'string' && entry.props.testID === testID,
    );
  }

  function style(entry: ReactTestInstance): ViewStyle {
    const resolve = (value: StyleProp<ViewStyle>): StyleProp<ViewStyle> => {
      if (Array.isArray(value)) return value.map(resolve);
      if (value && typeof value === 'object') return mockAnimatedStyles.get(value)?.() ?? value;
      return value;
    };
    return StyleSheet.flatten(resolve(entry.props.style)) ?? {};
  }

  // Include only native ancestors: composite View wrappers repeat their host's props.
  function effectiveOpacity(entry: ReactTestInstance): number {
    const own = typeof entry.type === 'string' ? (style(entry).opacity ?? 1) : 1;
    return own * (entry.parent ? effectiveOpacity(entry.parent) : 1);
  }

  function seek(milliseconds: number) {
    advanceTo(mockAnimation!.startedAt + milliseconds);
  }

  function advanceTo(milliseconds: number) {
    mockTime = milliseconds;
    const animation = mockAnimation!;
    const fraction = Math.max(
      0,
      Math.min(1, (milliseconds - animation.startedAt - animation.delay) / animation.duration),
    );
    mockProgress.value =
      animation.from + (animation.to - animation.from) * animation.easing(fraction);
    if (fraction === 1) act(() => animation.done?.(true));
  }

  function pressGauge() {
    act(() => findPressTarget(renderer, 'chat-input-effort-gauge').props.onPress());
  }

  function reopen() {
    act(() => findPressTarget(renderer, 'chat-input-effort-reopen').props.onPress());
  }

  function open() {
    pressGauge();
    const backdrop = renderer.root.findByType(EffortBackdrop);
    mockProgress = backdrop.props.progress;
    act(() =>
      node('chat-input-effort-slider-control').props.onLayout({
        nativeEvent: { layout: { width: 740 } },
      }),
    );
    act(() => backdrop.parent!.props.onLayout());
  }

  function mount(reasoningEffort: 'low' | 'high' = 'high') {
    act(() => {
      renderer = createMeasuredOverlay(
        <EffortPicker
          title="Effort"
          testID="chat-input-effort"
          BackHandler={BackHandler}
          onChange={jest.fn()}
          value={reasoningEffort}
          options={options}
          selectionScope="model"
        >
          <EffortPicker.Trigger testID="chat-input-effort-gauge" />
        </EffortPicker>,
      );
    });
    open();
  }

  function close() {
    act(() =>
      renderer.root
        .findByProps({
          testID: mockKeyboardVisible
            ? 'chat-input-effort-keyboard-backdrop'
            : 'chat-input-effort-backdrop',
        })
        .props.onPress(),
    );
  }

  const shell = () => {
    const computed = style(node('chat-input-effort-slider'));
    return { ...computed, opacity: computed.opacity ?? 1 };
  };
  const contentOpacity = () => effectiveOpacity(node('chat-input-effort-slider-control'));

  function nativeParent(entry: ReactTestInstance): ReactTestInstance {
    let parent = entry.parent;
    while (parent && typeof parent.type !== 'string') parent = parent.parent;
    if (!parent) throw new Error('Expected a native ancestor');
    return parent;
  }

  const contentStyle = () => style(nativeParent(node('chat-input-effort-slider-control')));
  const labelStyle = () => style(nativeParent(node('chat-input-effort-label')));

  // Use the real measured track background (absolute inset-0) and its host height.
  // Intersect the straight rectangles inscribed in both rounded capsules. This is a
  // conservative geometric witness, independent of opacity and endpoint-thumb clipping.
  function foregroundIntersection() {
    const track = renderer.root.findByType(EffortSliderTrack);
    const background = track.find(
      (entry) => typeof entry.type === 'string' && style(entry).backgroundColor === '#111111',
    );
    expect(background.props.className).toContain('inset-0');
    const trackHeight = Number(style(nativeParent(background)).height);
    const trackWidth = Number(track.props.measuredWidth);
    const content = contentStyle();
    const shellStyle = shell();
    const width = Number(shellStyle.width);
    const height = Number(shellStyle.height);
    const left = (width - Number(content.width)) / 2;
    const top = (height - Number(content.height)) / 2;
    return {
      width: Math.max(
        0,
        Math.min(width - height / 2, left + trackWidth - trackHeight / 2) -
          Math.max(height / 2, left + trackHeight / 2),
      ),
      height: Math.max(0, Math.min(height, top + trackHeight) - Math.max(0, top)),
    };
  }

  function visualState() {
    return { shell: shell(), content: contentStyle(), label: labelStyle() };
  }

  function overlay(
    value: 'low' | 'high',
    selectionScope = 'model',
    children: ReactNode = <EffortPicker.Trigger testID="chat-input-effort-gauge" />,
  ) {
    return (
      <EffortPicker
        title="Effort"
        testID="chat-input-effort"
        BackHandler={BackHandler}
        onChange={onChange}
        value={value}
        options={options}
        selectionScope={selectionScope}
      >
        {children}
      </EffortPicker>
    );
  }

  test('restores composer accessibility when the open effort overlay loses all options', () => {
    mount();
    const morph = () => renderer.root.findByProps({ testID: 'chat-input-effort-morph' });
    expect(morph().props.accessibilityElementsHidden).toBe(true);
    expect(mockKeyboardListeners.size).toBe(1);

    act(() => {
      renderer.update(
        <EffortPicker
          title="Effort"
          testID="chat-input-effort"
          BackHandler={BackHandler}
          onChange={onChange}
          value="high"
          options={[]}
          selectionScope="model"
        >
          <EffortPicker.Trigger testID="chat-input-effort-gauge" />
        </EffortPicker>,
      );
    });

    expect(morph().props.accessibilityElementsHidden).toBe(false);
    expect(morph().props.importantForAccessibility).toBe('auto');
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
    expect(mockKeyboardListeners.size).toBe(0);
  });

  test('disabling effort dismisses an open slider and ignores a stale selection or gauge tap', () => {
    act(() => {
      renderer = createMeasuredOverlay(overlay('high'));
    });
    open();
    const { onAccessibilityAction } = node('chat-input-effort-slider-control').props;
    const { onPress } = findPressTarget(renderer, 'chat-input-effort-gauge').props;
    act(() =>
      renderer.update(
        <EffortPicker
          title="Effort"
          testID="chat-input-effort"
          BackHandler={BackHandler}
          enabled={false}
          onChange={onChange}
          value="high"
          options={options}
          selectionScope="model"
        >
          <EffortPicker.Trigger testID="chat-input-effort-gauge" />
        </EffortPicker>,
      ),
    );

    expect(node('chat-input-effort-gauge').props.accessibilityState.disabled).toBe(true);
    expect(node('chat-input-effort-morph').props.accessibilityElementsHidden).toBe(false);
    act(() => {
      onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
      onPress();
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-reopen' })).toHaveLength(0);

    act(() => renderer.update(overlay('high')));
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
    pressGauge();
    expect(node('chat-input-effort-slider')).toBeDefined();
  });

  test('measures both anchors before either result arrives and keeps the composer stable', () => {
    mockReducedMotion = true;
    const measureInRoot = jest.fn<ReturnType<Measure>, Parameters<Measure>>();
    const measureInGauge = jest.fn<ReturnType<Measure>, Parameters<Measure>>();
    const renderComposer = jest.fn();
    function ComposerProbe() {
      renderComposer();
      return <EffortPicker.Trigger testID="chat-input-effort-gauge" />;
    }
    act(() => {
      renderer = createMeasuredOverlay(
        overlay('high', 'model', <ComposerProbe />),
        measureInRoot,
        measureInGauge,
      );
    });
    pressGauge();
    expect(measureInRoot).toHaveBeenCalledTimes(1);
    expect(measureInGauge).toHaveBeenCalledTimes(1);
    act(() => measureGauge(measureInGauge.mock.calls[0][0]));
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
    act(() => measureRoot(measureInRoot.mock.calls[0][0]));
    expect(node('chat-input-effort-slider')).toBeDefined();

    act(() => {
      mockKeyboardVisible = true;
      mockKeyboardListeners.forEach((listener) => listener());
    });
    expect(renderComposer).toHaveBeenCalledTimes(1);
  });

  test('keyboard visibility and height updates do not re-render the composer subtree', () => {
    mockReducedMotion = true;
    jest.useFakeTimers();
    try {
      const renderComposer = jest.fn();
      act(() => {
        renderer = createMeasuredOverlay(
          overlay(
            'high',
            'model',
            <Profiler id="composer" onRender={renderComposer}>
              <EffortPicker.Trigger testID="chat-input-effort-gauge" />
            </Profiler>,
          ),
        );
      });
      const initialComposerRenders = renderComposer.mock.calls.length;
      expect(initialComposerRenders).toBeGreaterThan(0);

      act(() => {
        mockKeyboardVisible = true;
        mockKeyboardListeners.forEach((listener) => listener());
      });
      expect(renderComposer).toHaveBeenCalledTimes(initialComposerRenders);
      pressGauge();
      expect(node('chat-input-effort-keyboard-backdrop')).toBeDefined();

      act(() => {
        mockKeyboardHeight = 350;
        mockKeyboardListeners.forEach((listener) => listener());
      });
      act(() => jest.runOnlyPendingTimers());
      expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
      expect(renderComposer).toHaveBeenCalledTimes(initialComposerRenders);
    } finally {
      jest.useRealTimers();
    }
  });

  test('previews and ticks at each crossed stop, rolls back on cancel, and commits once on release', () => {
    mockReducedMotion = true;
    act(() => {
      renderer = createMeasuredOverlay(overlay('high'));
    });
    open();
    const gesture = renderer.root.findByType(GestureDetector).props.gesture;
    const position = renderer.root.findByType(EffortSliderTrack).props.position;
    const gaugeLabel = () => node('chat-input-effort-gauge').props.accessibilityLabel;
    const committedLabel = gaugeLabel();

    act(() => gesture.begin({ x: 0 }));
    expect(position.get()).toBe(1);
    expect(gaugeLabel()).toBe(committedLabel);
    expect(haptics.selection).not.toHaveBeenCalled();
    act(() => gesture.finalize({ x: 0 }, false));
    expect(position.get()).toBe(1);
    expect(gaugeLabel()).toBe(committedLabel);
    expect(haptics.selection).not.toHaveBeenCalled();

    act(() => gesture.begin({ x: 0 }));
    act(() => gesture.start({ x: 0 }));
    expect(position.get()).toBe(0);
    expect(gaugeLabel()).not.toBe(committedLabel);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByType(GestureDetector).props.gesture).toBe(gesture);
    act(() => gesture.update({ x: 740 }));
    act(() => gesture.update({ x: 0 }));
    expect(haptics.selection).toHaveBeenCalledTimes(3);
    expect(haptics.selection).toHaveBeenLastCalledWith({ continuous: true });
    expect(onChange).not.toHaveBeenCalled();

    act(() => gesture.finalize({}, false));
    expect(position.get()).toBe(1);
    expect(gaugeLabel()).toBe(committedLabel);
    expect(onChange).not.toHaveBeenCalled();

    act(() => gesture.begin({ x: 0 }));
    act(() => gesture.start({ x: 0 }));
    act(() => gesture.finalize({}, true));
    act(() => gesture.finalize({}, true));
    expect(onChange.mock.calls).toEqual([['low']]);

    act(() => renderer.update(overlay('low')));
    expect(renderer.root.findByType(GestureDetector).props.gesture).toBe(gesture);
    act(() =>
      node('chat-input-effort-slider-control').props.onAccessibilityAction({
        nativeEvent: { actionName: 'increment' },
      }),
    );
    expect(onChange.mock.calls).toEqual([['low'], ['high']]);
  });

  test('cancelling after an external value change restores that committed value', () => {
    mockReducedMotion = true;
    act(() => {
      renderer = createMeasuredOverlay(overlay('high'));
    });
    open();
    const gesture = renderer.root.findByType(GestureDetector).props.gesture;
    const position = renderer.root.findByType(EffortSliderTrack).props.position;
    act(() => gesture.begin({ x: 500 }));
    act(() => gesture.start({ x: 500 }));
    const draggedPosition = position.get();
    act(() => renderer.update(overlay('low')));
    expect(position.get()).toBe(draggedPosition);
    act(() => gesture.finalize({}, false));
    expect(position.get()).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  test.each(['a model switch', 'dismissal'])('ignores a stale release after %s', (event) => {
    mockReducedMotion = true;
    act(() => {
      renderer = createMeasuredOverlay(overlay('high'));
    });
    open();
    const gesture = renderer.root.findByType(GestureDetector).props.gesture;
    act(() => gesture.begin({ x: 0 }));
    act(() => gesture.start({ x: 0 }));
    if (event === 'a model switch') act(() => renderer.update(overlay('high', 'next-model')));
    else close();
    act(() => gesture.finalize({}, true));
    expect(onChange).not.toHaveBeenCalled();
  });

  test('opening keeps the opaque shell, mount delay, morph and content/label reveal windows', () => {
    mount();
    seek(34);
    expect(mockProgress.value).toBe(0);
    expect(shell()).toMatchObject({ height: 32, opacity: 1, width: 32 });
    expect(contentOpacity()).toBe(0);
    seek(109);
    expect(mockProgress.value).toBeCloseTo(easing.settle.factory()(0.5));
    expect(shell().width).toBeGreaterThan(32);

    for (const [progress, content, label] of [
      [0.25, 0, 0],
      [0.5, 0, 0],
      [0.58, 0.16, 0],
      [0.75, 0.5, 17 / 42],
      [1, 1, 1],
    ] as const) {
      mockProgress.value = progress;
      expect(shell().opacity).toBe(1);
      expect(contentOpacity()).toBeCloseTo(content);
      expect(effectiveOpacity(node('chat-input-effort-label'))).toBeCloseTo(label);
      expect(contentStyle().transform).toBeUndefined();
    }
    seek(184);
    expect(mockProgress.value).toBe(1);
    expect(contentOpacity()).toBe(1);
    expect(shell().opacity).toBe(1);
  });

  test.each(
    [1, 0.8, 0.51, 0.5, 0.49].flatMap((start) =>
      [false, true].map((keyboard) => ({ start, keyboard })),
    ),
  )(
    'closing at $start fades continuously from the current frame (keyboard=$keyboard)',
    ({ start, keyboard }) => {
      mockKeyboardVisible = keyboard;
      mount();
      mockProgress.value = start;
      const before = visualState();
      const beforeContent = contentOpacity();
      const backdropID = keyboard
        ? 'chat-input-effort-keyboard-backdrop'
        : 'chat-input-effort-backdrop';

      close();

      expect(visualState()).toEqual(before);
      expect(mockAnimation!.duration).toBeCloseTo(duration.fast * start);
      mockProgress.value = start / 2;
      expect(shell().opacity).toBeCloseTo(0.5);
      expect(contentOpacity()).toBeCloseTo(beforeContent * 0.5);
      expect(labelStyle().opacity).toBeCloseTo(Number(before.label.opacity) * 0.5);

      seek(mockAnimation!.duration - 16);
      expect(shell().opacity).toBeGreaterThan(0);
      expect(node(backdropID)).toBeDefined();
      expect(node('chat-input-effort-morph').props.accessibilityElementsHidden).toBe(true);

      seek(mockAnimation!.duration);
      expect(mockProgress.value).toBe(0);
      expect(renderer.root.findAllByProps({ testID: backdropID })).toHaveLength(0);
      expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
      expect(node('chat-input-effort-morph').props.accessibilityElementsHidden).toBe(false);
    },
  );

  test.each(
    (['low', 'high'] as const).flatMap((value) =>
      [false, true].map((keyboard) => ({ value, keyboard })),
    ),
  )(
    'fully open close retains real $value track geometry while shell opacity exceeds 0.02 (keyboard=$keyboard)',
    ({ value, keyboard }) => {
      mockKeyboardVisible = keyboard;
      mount(value);
      seek(184);
      close();
      let checkedFrames = 0;
      for (let milliseconds = 0; milliseconds < mockAnimation!.duration; milliseconds += 1) {
        seek(milliseconds);
        if (shell().opacity > 0.02) {
          expect(contentOpacity()).toBeGreaterThan(0);
          expect(contentStyle().transform).toBeUndefined();
          const intersection = foregroundIntersection();
          expect(intersection.width).toBeGreaterThan(0);
          expect(intersection.height).toBeGreaterThan(0);
          checkedFrames += 1;
        }
      }
      expect(checkedFrames).toBeGreaterThan(1);

      // Negative control: removing the real measurement must remove this witness.
      mockProgress.value = 0.55;
      expect(foregroundIntersection().width).toBeGreaterThan(0);
      act(() =>
        node('chat-input-effort-slider-control').props.onLayout({
          nativeEvent: { layout: { width: 0 } },
        }),
      );
      expect(foregroundIntersection().width).toBe(0);
    },
  );

  test('repeated closes keep the first exit and its completion', () => {
    mount();
    mockProgress.value = 0.8;
    close();
    const exit = mockAnimation!;
    seek(exit.duration / 2);
    const current = visualState();

    close();

    expect(mockAnimation).toBe(exit);
    expect(visualState()).toEqual(current);
    seek(exit.duration);
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
  });

  test.each([false, true])(
    'reopens from the exiting frame and ignores its old completion (keyboard=%p)',
    (keyboard) => {
      mockKeyboardVisible = keyboard;
      mount();
      mockProgress.value = 0.8;
      close();
      const exit = mockAnimation!;
      mockProgress.value = 0.4;
      const frame = visualState();
      const trigger = node('chat-input-effort-reopen');
      expect(trigger.props.accessibilityRole).toBe('button');
      expect(style(trigger)).toMatchObject({ height: 32, left: 728, top: 1096, width: 32 });
      const backdrop = node(
        keyboard ? 'chat-input-effort-keyboard-backdrop' : 'chat-input-effort-backdrop',
      );
      expect(backdrop.props.pointerEvents).toBe('auto');
      expect(backdrop.props.className).toContain('z-1');
      expect(trigger.props.className).toContain('z-3');
      close();
      expect(mockAnimation).toBe(exit);
      expect(visualState()).toEqual(frame);
      expect(node('chat-input-effort-slider').props.pointerEvents).toBe('none');

      reopen();
      expect(mockAnimation).toMatchObject({ from: 0.4, to: 1, delay: 0 });
      expect(visualState()).toEqual(frame);
      act(() => exit.done?.(true));
      expect(visualState()).toEqual(frame);

      seek(20);
      expect(shell().opacity).toBeGreaterThan(frame.shell.opacity);
      const reversedFrame = visualState();
      close();
      expect(visualState()).toEqual(reversedFrame);
      reopen();
      seek(mockAnimation!.duration);
      expect(shell().opacity).toBe(1);
      expect(contentOpacity()).toBe(1);
      expect(node('chat-input-effort-slider').props.pointerEvents).toBe('auto');
    },
  );

  test.each(['keyboard', 'window', 'model'])(
    'remeasures both anchors when the %s changes during exit',
    (environment) => {
      const measureInRoot = jest.fn(measureRoot);
      const measureInGauge = jest.fn(measureGauge);
      act(() => {
        renderer = createMeasuredOverlay(overlay('high'), measureInRoot, measureInGauge);
      });
      open();
      mockProgress.value = 0.8;
      close();
      mockProgress.value = 0.4;
      const opacity = shell().opacity;
      if (environment === 'keyboard') {
        act(() => {
          mockKeyboardVisible = true;
          mockKeyboardListeners.forEach((listener) => listener());
        });
      } else if (environment === 'window') {
        mockViewportWidth = 900;
        act(() => renderer.update(overlay('high')));
      } else {
        act(() => renderer.update(overlay('high', 'next-model')));
      }

      reopen();
      expect(measureInRoot).toHaveBeenCalledTimes(2);
      expect(measureInGauge).toHaveBeenCalledTimes(2);
      expect(mockAnimation).toMatchObject({ from: 0.4, to: 1 });
      expect(shell().opacity).toBe(opacity);
      if (environment === 'keyboard')
        expect(node('chat-input-effort-keyboard-backdrop')).toBeDefined();
    },
  );

  test('closing during the reveal delay dismisses immediately', () => {
    mount();
    expect(mockProgress.value).toBe(0);

    close();

    expect(mockAnimation).toBeUndefined();
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-backdrop' })).toHaveLength(0);
    expect(node('chat-input-effort-morph').props.accessibilityElementsHidden).toBe(false);
  });

  test('a new open resets the close origin and restores the opaque shell and reveal', () => {
    mount();
    seek(184);
    close();
    seek(mockAnimation!.duration);
    open();
    expect(shell().opacity).toBe(1);
    expect(contentOpacity()).toBe(0);
    mockProgress.value = 0.8;
    expect(shell().opacity).toBe(1);
    expect(contentOpacity()).toBeCloseTo(0.6);
    close();
    expect(mockAnimation!.from).toBe(0.8);
    expect(shell().opacity).toBe(1);
    mockProgress.value = 0.4;
    expect(shell().opacity).toBeCloseTo(0.5);
  });

  test('reduced motion opens and dismisses immediately', () => {
    mockReducedMotion = true;
    mount();
    expect(shell().opacity).toBe(1);
    expect(contentOpacity()).toBe(1);
    close();
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
    expect(mockAnimation).toBeUndefined();
  });

  test('registers focused Android back press only while open and dismisses the overlay', () => {
    mockReducedMotion = true;
    act(() => {
      renderer = createMeasuredOverlay(
        <EffortPicker
          title="Effort"
          testID="chat-input-effort"
          BackHandler={BackHandler}
          onChange={jest.fn()}
          value="high"
          options={options}
          selectionScope="model"
        >
          <EffortPicker.Trigger testID="chat-input-effort-gauge" />
        </EffortPicker>,
      );
    });

    expect(mockBackHandler?.enabled).toBe(false);

    open();
    expect(mockBackHandler?.enabled).toBe(true);
    expect(node('chat-input-effort-slider')).toBeDefined();

    act(() => mockBackHandler!.onBack());
    expect(renderer.root.findAllByProps({ testID: 'chat-input-effort-slider' })).toHaveLength(0);
    expect(mockBackHandler?.enabled).toBe(false);
  });
});
