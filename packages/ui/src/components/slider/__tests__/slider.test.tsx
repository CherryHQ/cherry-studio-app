import type { ReactNode } from 'react';
import { Platform, Text } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { drawerMetrics } from '../../../layout/drawer-metrics';
import { Slider } from '../slider';

jest.mock('../../../haptics', () => ({
  haptics: { selection: jest.fn() },
}));

jest.mock('../slider-control/slider-control', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  return {
    SliderControl: (props: object) =>
      React.createElement(View, { ...props, mockComponent: 'slider-control' }),
  };
});

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => false,
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (read: () => object) => read(),
    useDerivedValue: (read: () => number) => ({ get: read }),
    useSharedValue: <T,>(initial: T) => {
      let current = initial;
      return {
        get: () => current,
        set: (next: T) => {
          current = next;
        },
      };
    },
    withTiming: (target: number) => target,
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));

jest.mock('react-native-gesture-handler', () => {
  function build() {
    const handlers: Record<string, unknown> = {};
    const gesture = new Proxy(
      {},
      {
        get: (_, name: string) =>
          name === 'handlers'
            ? handlers
            : (arg: unknown) => {
                handlers[name] = arg;
                return gesture;
              },
      },
    );
    return gesture;
  }

  return {
    Gesture: {
      Pan: build,
      Race: (pan: object, tap: object) => ({ pan, tap }),
      Tap: build,
    },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
  };
});

const { SliderControl: FallbackSliderControl } = jest.requireActual(
  '../slider-control/slider-control.tsx',
) as {
  SliderControl: (typeof import('../slider-control/slider-control'))['SliderControl'];
};

function getSliderParts(renderer: ReactTestRenderer) {
  const detector = renderer.root.findByType(GestureDetector);
  const track = detector.props.children;
  const gesture = detector.props.gesture as {
    pan: { handlers: Record<string, unknown> };
    tap: { handlers: Record<string, unknown> };
  };
  return {
    detector,
    pan: gesture.pan.handlers,
    tap: gesture.tap.handlers,
    track,
  };
}

describe('Slider', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('resolves pan ownership by dominant axis before the drawer threshold and commits scrub, lift-off, and tap coordinates', () => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <FallbackSliderControl
          accessibilityLabel="Volume"
          max={20}
          min={1}
          onValueChange={onValueChange}
          step={1}
          testID="volume-slider"
          value={2}
        />,
      );
    });

    const { detector, pan, tap, track } = getSliderParts(renderer!);
    const stateManager = { activate: jest.fn(), fail: jest.fn() };
    const onTouchesDown = pan.onTouchesDown as (
      event: {
        allTouches: { absoluteX: number; absoluteY: number; x: number }[];
        changedTouches: { absoluteX: number; absoluteY: number; x: number }[];
        numberOfTouches: number;
      },
      manager: typeof stateManager,
    ) => void;
    const onTouchesMove = pan.onTouchesMove as typeof onTouchesDown;
    const onTouchesUp = pan.onTouchesUp as (event: {
      changedTouches: { x: number }[];
      numberOfTouches: number;
    }) => void;
    const onStart = pan.onStart as (event: { x: number }) => void;
    const onUpdate = pan.onUpdate as (event: { x: number }) => void;
    const onEnd = pan.onEnd as (event: { x: number }, success: boolean) => void;
    const onFinalize = pan.onFinalize as () => void;

    expect(detector.props.touchAction).toBe('pan-y');
    expect(pan).toMatchObject({
      enabled: true,
      manualActivation: true,
      maxPointers: 1,
    });
    expect(tap).toMatchObject({
      enabled: true,
      maxDistance: 7,
    });
    expect(tap.maxDistance as number).toBeLessThan(8);
    expect(tap.maxDistance as number).toBeLessThan(drawerMetrics.swipeActivationDistance);
    const tapFail = { activate: jest.fn(), fail: jest.fn() };
    (tap.onTouchesDown as (event: { numberOfTouches: number }, manager: typeof tapFail) => void)(
      { numberOfTouches: 2 },
      tapFail,
    );
    (tap.onTouchesUp as (event: { numberOfTouches: number }, manager: typeof tapFail) => void)(
      { numberOfTouches: 1 },
      tapFail,
    );
    (tap.onTouchesUp as (event: { numberOfTouches: number }, manager: typeof tapFail) => void)(
      { numberOfTouches: 0 },
      tapFail,
    );
    expect(tapFail.fail).toHaveBeenCalledTimes(2);
    expect(track.props).toMatchObject({
      accessibilityActions: [{ name: 'decrement' }, { name: 'increment' }],
      accessibilityLabel: 'Volume',
      accessibilityRole: 'adjustable',
      accessibilityState: { disabled: false },
      accessibilityValue: { max: 100, min: 0, now: 5, text: '2' },
      accessible: true,
      'aria-disabled': false,
      'aria-valuemax': 100,
      'aria-valuemin': 0,
      'aria-valuenow': 5,
      'aria-valuetext': '2',
      testID: 'volume-slider',
    });

    // Width 214dp -> effective travel 190dp (10dp per step over 1..20).
    act(() => track.props.onLayout({ nativeEvent: { layout: { width: 214 } } }));

    // Vertical-dominant diagonal (dx=9, dy=14) fails immediately and yields to scrolling.
    const touch = (absoluteX: number, absoluteY: number, x = absoluteX) => ({
      allTouches: [{ absoluteX, absoluteY, x }],
      changedTouches: [{ absoluteX, absoluteY, x }],
      numberOfTouches: 1,
    });
    act(() => {
      onTouchesDown(touch(100, 100), stateManager);
      onTouchesMove(touch(104, 102), stateManager); // below 8dp slop
      expect(stateManager.activate).not.toHaveBeenCalled();
      expect(stateManager.fail).not.toHaveBeenCalled();
      onTouchesMove(touch(109, 114), stateManager); // dx=9, dy=14 -> vertical wins
      onFinalize();
    });
    expect(stateManager.activate).not.toHaveBeenCalled();
    expect(stateManager.fail).toHaveBeenCalledTimes(1);
    expect(onValueChange).not.toHaveBeenCalled();

    // Horizontal-dominant diagonal below the 16dp drawer threshold (dx=12, dy=8) activates
    // using the fresh touch.x (112 -> 11) even when Android onStart carries the prior down x (92).
    stateManager.activate.mockClear();
    stateManager.fail.mockClear();
    act(() => {
      onTouchesDown(touch(100, 100, 92), stateManager);
      onTouchesMove(touch(112, 108, 112), stateManager); // dx=12, dy=8 -> horizontal wins
      expect(stateManager.activate).toHaveBeenCalledTimes(1);
      expect(stateManager.fail).not.toHaveBeenCalled();
      onStart({ x: 92 }); // stale down coordinate overridden by activationX (112 -> 11)
      onUpdate({ x: 112 }); // deduplicated
      onUpdate({ x: 192 }); // (192 - 12) / 190 * 19 + 1 = 19
      // Web PanGestureHandler.onEnd may pass the cached pre-up coordinate (192) while
      // onTouchesUp carries the fresh pointerup coordinate (202 -> max 20).
      onTouchesUp({ changedTouches: [{ x: 202 }], numberOfTouches: 0 });
      onEnd({ x: 192 }, true);
      onFinalize();
    });
    expect(onValueChange.mock.calls).toEqual([[11], [19], [20]]);

    // A cancelled gesture ignores its final coordinate even when it maps to a different step.
    act(() => {
      onStart({ x: 112 }); // 11
      onEnd({ x: 12 }, false); // would be 1 if mistakenly committed
      onFinalize();
    });
    expect(onValueChange.mock.calls).toEqual([[11], [19], [20], [11]]);

    // Tap-to-seek snaps cleanly and ignores unsuccessful taps.
    const onTapEnd = tap.onEnd as (event: { x: number }, success: boolean) => void;
    act(() => {
      onTapEnd({ x: 62 }, false);
      onTapEnd({ x: 62 }, true); // (62 - 12) / 190 * 19 + 1 = 6
      onTapEnd({ x: 0 }, true); // clamped to min 1
    });
    expect(onValueChange.mock.calls).toEqual([[11], [19], [20], [11], [6], [1]]);
  });

  test('uses directional offsets and exact aria bounds on web so edge drags still activate', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    try {
      act(() => {
        renderer = create(
          <FallbackSliderControl
            accessibilityLabel="Opacity"
            disabled
            max={1}
            min={0.1}
            onValueChange={jest.fn()}
            step={0.1}
            value={0.5}
          />,
        );
      });

      const { pan, track } = getSliderParts(renderer!);
      expect(pan.manualActivation).toBeUndefined();
      expect(pan.activeOffsetX).toEqual([-8, 8]);
      expect(pan.failOffsetY).toEqual([-8, 8]);
      expect(track.props).toMatchObject({
        'aria-disabled': true,
        'aria-valuemax': 1,
        'aria-valuemin': 0.1,
        'aria-valuenow': 0.5,
        'aria-valuetext': '0.5',
      });
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  test('steps through accessibility actions without floating-point drift', () => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <FallbackSliderControl
          accessibilityLabel="Opacity"
          max={1}
          min={0}
          onValueChange={onValueChange}
          step={0.1}
          value={0.3}
        />,
      );
    });

    const { track } = getSliderParts(renderer!);

    act(() => track.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    act(() => track.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    act(() => track.props.onAccessibilityAction({ nativeEvent: { actionName: 'escape' } }));

    expect(onValueChange).toHaveBeenNthCalledWith(1, 0.4);
    expect(onValueChange).toHaveBeenNthCalledWith(2, 0.2);
    expect(onValueChange).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['increment', 1],
    ['decrement', 0],
  ] as const)('clamps %s actions at the range boundary', (actionName, value) => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <FallbackSliderControl
          accessibilityLabel="Opacity"
          max={1}
          min={0}
          onValueChange={onValueChange}
          step={0.1}
          value={value}
        />,
      );
    });

    const { track } = getSliderParts(renderer!);
    act(() => track.props.onAccessibilityAction({ nativeEvent: { actionName } }));

    expect(onValueChange).not.toHaveBeenCalled();
  });

  test('maps custom bounds and disabled state to the shared control', () => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <FallbackSliderControl
          accessibilityLabel="Opacity"
          disabled
          max={1}
          min={0.1}
          onValueChange={onValueChange}
          step={0.1}
          value={0.5}
        />,
      );
    });

    const { pan, tap, track } = getSliderParts(renderer!);

    expect(pan.enabled).toBe(false);
    expect(tap.enabled).toBe(false);
    expect(track.props.accessibilityState).toEqual({ disabled: true });
    expect(track.props.accessibilityActions).toBeUndefined();
    expect(track.props.onAccessibilityAction).toBeUndefined();

    act(() => track.props.onLayout({ nativeEvent: { layout: { width: 204 } } }));
    act(() => {
      (pan.onStart as (event: { x: number }) => void)({ x: 100 });
      (tap.onEnd as (event: { x: number }, success: boolean) => void)({ x: 150 }, true);
    });
    expect(onValueChange).not.toHaveBeenCalled();
  });

  test('renders endpoint labels around a flexible slider', () => {
    const style = { marginTop: 8 };

    act(() => {
      renderer = create(
        <Slider
          accessibilityLabel="Text size"
          maximumValueLabel="Extra large"
          minimumValueLabel="Standard"
          onValueChange={jest.fn()}
          style={style}
          value={1}
        />,
      );
    });

    const root = renderer!.root.findByProps({ mockComponent: 'slider-control' });
    const labels = renderer!.root.findAllByType(Text);

    expect(root.props.style).toEqual({ flex: 1, minWidth: 0 });
    expect(labels.map((label) => label.props.children)).toEqual(['Standard', 'Extra large']);
    expect(labels.every((label) => label.props.allowFontScaling !== false)).toBe(true);
  });

  test('fires continuous selection haptics only when the slider commits a changed value', () => {
    jest.mocked(haptics.selection).mockClear();
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <Slider
          accessibilityLabel="Text size"
          max={2}
          min={0}
          onValueChange={onValueChange}
          value={1}
        />,
      );
    });

    const control = renderer!.root.findByProps({ mockComponent: 'slider-control' });
    act(() => control.props.onValueChange(1));
    expect(haptics.selection).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();

    act(() => control.props.onValueChange(2));
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(haptics.selection).toHaveBeenLastCalledWith({ continuous: true });
    expect(onValueChange).toHaveBeenCalledWith(2);

    act(() => {
      renderer!.update(
        <Slider
          accessibilityLabel="Text size"
          disabled
          max={2}
          min={0}
          onValueChange={onValueChange}
          value={2}
        />,
      );
    });
    const disabledControl = renderer!.root.findByProps({ mockComponent: 'slider-control' });
    act(() => disabledControl.props.onValueChange(0));
    expect(haptics.selection).toHaveBeenCalledTimes(1);
  });
});
