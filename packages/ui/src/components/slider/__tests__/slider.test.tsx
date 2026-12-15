import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { drawerMetrics } from '../../../layout/drawer-metrics';
import { Slider } from '../slider';

jest.mock('../slider-control/slider-control', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  return {
    SliderControl: (props: object) =>
      React.createElement(View, { ...props, mockComponent: 'slider-control' }),
  };
});

jest.mock('heroui-native/utils', () => ({
  cn: (...values: (string | false | null | undefined)[]) => values.filter(Boolean).join(' '),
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

  test('claims horizontal track drags before the drawer threshold and maps scrub and tap coordinates', () => {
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

    const { pan, tap, track } = getSliderParts(renderer!);
    const activeOffsetX = pan.activeOffsetX as [number, number];
    const failOffsetY = pan.failOffsetY as [number, number];

    expect(pan).toMatchObject({
      enabled: true,
      maxPointers: 1,
      runOnJS: true,
    });
    expect(Math.abs(activeOffsetX[0])).toBeLessThan(drawerMetrics.swipeActivationDistance);
    expect(activeOffsetX[1]).toBeLessThan(drawerMetrics.swipeActivationDistance);
    expect(failOffsetY[0]).toBeLessThan(0);
    expect(failOffsetY[1]).toBeGreaterThan(0);
    expect(tap).toMatchObject({
      enabled: true,
      maxDistance: activeOffsetX[1],
      runOnJS: true,
    });
    expect(track.props).toMatchObject({
      accessibilityActions: [{ name: 'decrement' }, { name: 'increment' }],
      accessibilityLabel: 'Volume',
      accessibilityRole: 'adjustable',
      accessibilityState: { disabled: false },
      accessibilityValue: { max: 100, min: 0, now: 5, text: '2' },
      accessible: true,
      testID: 'volume-slider',
    });

    // Width 214dp -> effective travel 190dp (10dp per step over 1..20).
    act(() => track.props.onLayout({ nativeEvent: { layout: { width: 214 } } }));

    // Drag starting on the track maps directly to snapped values and deduplicates within a step.
    const onStart = pan.onStart as (event: { x: number }) => void;
    const onUpdate = pan.onUpdate as (event: { x: number }) => void;
    const onFinalize = pan.onFinalize as () => void;
    act(() => {
      onStart({ x: 112 }); // (112 - 12) / 190 * 19 + 1 = 11
      onUpdate({ x: 114 }); // still snaps to 11 -> deduplicated
      onUpdate({ x: 162 }); // (162 - 12) / 190 * 19 + 1 = 16
      onUpdate({ x: 300 }); // clamped to max 20
      onFinalize();
    });
    expect(onValueChange.mock.calls).toEqual([[11], [16], [20]]);

    // Tap-to-seek snaps cleanly and ignores unsuccessful taps.
    const onTapEnd = tap.onEnd as (event: { x: number }, success: boolean) => void;
    act(() => {
      onTapEnd({ x: 62 }, false);
      onTapEnd({ x: 62 }, true); // (62 - 12) / 190 * 19 + 1 = 6
      onTapEnd({ x: 0 }, true); // clamped to min 1
    });
    expect(onValueChange.mock.calls).toEqual([[11], [16], [20], [6], [1]]);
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
});
