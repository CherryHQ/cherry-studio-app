import { Gesture } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ZoomGestureContext } from '../../fullscreen-content-viewer/zoom-gesture-context';
import { BarChart, type BarChartPoint } from '../index';

jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  return {
    useSharedValue: (initial: unknown) =>
      useState(() => {
        let value = initial;
        return {
          get: () => value,
          set: (next: unknown) => {
            value = next;
          },
        };
      })[0],
  };
});

jest.mock('react-native-gesture-handler', () => {
  function gesture() {
    const handlers = {};
    const chain: object = new Proxy(
      { handlers },
      {
        get: (target, name) =>
          name === 'handlers'
            ? target.handlers
            : (value: unknown) => {
                Object.assign(handlers, { [name]: value });
                return chain;
              },
      },
    );
    return chain;
  }

  return {
    Gesture: {
      Tap: gesture,
      Pan: gesture,
      Race: (pan: { handlers: object }, tap: { handlers: object }) => ({
        pan: pan.handlers,
        tap: tap.handlers,
      }),
    },
    GestureDetector: 'GestureDetector',
  };
});

const points: BarChartPoint[] = [
  { key: 'a', label: 'A', value: null },
  { key: 'b', label: 'B', value: 0 },
  {
    key: 'c',
    label: 'C',
    value: 10,
    segments: [
      { color: 1, value: 4 },
      { color: 2, value: 6 },
    ],
  },
];
const select = jest.fn();
let renderer: ReactTestRenderer;

function chart(selectedIndex?: number, data = points, isEmpty = false) {
  return (
    <BarChart
      accessibilityLabel="Sales"
      accessibilityValueText="Last period"
      formatTick={String}
      height={100}
      isEmpty={isEmpty}
      points={data}
      selectedIndex={selectedIndex}
      onSelectIndex={select}
    />
  );
}

function plot() {
  return renderer.root.findByProps({ accessibilityLabel: 'Sales', accessible: true }).props;
}

function gestures() {
  return renderer.root.findByType('GestureDetector').props.gesture;
}

beforeEach(() => {
  select.mockClear();
  act(() => {
    renderer = create(chart());
  });
  act(() => plot().onLayout({ nativeEvent: { layout: { width: 300 } } }));
});

afterEach(() => act(() => renderer.unmount()));

test('taps clamp to the chart and a cancelled drag restores the externally selected point', () => {
  gestures().tap.onEnd({ x: 300 }, true);
  expect(select).toHaveBeenLastCalledWith(2);
  act(() => renderer.update(chart(1)));
  const { pan } = gestures();
  pan.onBegin();
  pan.onStart({ x: -10 });
  expect(select).toHaveBeenLastCalledWith(0);
  act(() => renderer.update(chart(0)));
  gestures().pan.onUpdate({ x: 250 });
  expect(select).toHaveBeenLastCalledWith(2);
  gestures().pan.onEnd({}, false);
  expect(select).toHaveBeenLastCalledWith(1);
});

test('the native recognizer waits for horizontal travel and yields vertical drags to scrolling', () => {
  const { pan, tap } = gestures();
  expect(tap.maxDistance).toBeGreaterThan(0);
  expect(pan.activeOffsetX).toEqual([-tap.maxDistance, tap.maxDistance]);
  expect(pan.failOffsetY).toEqual([-tap.maxDistance, tap.maxDistance]);
});

test('defers single taps to fullscreen zoom and only scrubs at the original scale', () => {
  expect(gestures().tap.requireExternalGestureToFail).toBeUndefined();
  const doubleTap = Gesture.Tap();
  const pan = Gesture.Pan();
  const fullscreen = (isZoomed: boolean) => (
    <ZoomGestureContext value={{ doubleTap, isZoomed, pan }}>{chart()}</ZoomGestureContext>
  );
  act(() => renderer.update(fullscreen(false)));
  expect(gestures().tap.requireExternalGestureToFail).toBe(doubleTap);
  expect(gestures().pan.enabled).toBe(true);
  expect(gestures().pan.blocksExternalGesture).toBe(pan);
  expect(gestures().pan.maxPointers).toBe(1);
  act(() => renderer.update(fullscreen(true)));
  expect(gestures().tap.requireExternalGestureToFail).toBe(doubleTap);
  expect(gestures().pan.enabled).toBe(false);
  expect(gestures().pan.blocksExternalGesture).toBeUndefined();
  act(() => renderer.update(fullscreen(false)));
  expect(gestures().pan.enabled).toBe(true);
});

test('a vertical drag rejects the tap even without a parent scroll view', () => {
  const { tap } = gestures();
  // A failed pan leaves the tap eligible until its own travel limit is crossed.
  const canTap = (distance: number) => distance <= (tap.maxDistance ?? Infinity);
  tap.onEnd({ x: 21 }, canTap(25));
  expect(select).not.toHaveBeenCalled();
  tap.onEnd({ x: 21 }, canTap(1));
  expect(select).toHaveBeenCalledWith(0);
});

test('fractional segments fill the entire bar in proportion to their values', () => {
  act(() =>
    renderer.update(
      chart(undefined, [
        {
          key: 'a',
          label: 'A',
          value: 0.5,
          segments: [
            { color: 1, value: 0.2 },
            { color: 2, value: 0.3 },
          ],
        },
      ]),
    ),
  );
  const weights = renderer.root
    .findAll((node) => typeof node.type === 'string' && node.props.style?.flex != null)
    .map((node) => node.props.style.flex);
  expect(weights).toEqual([0.4, 0.6]);
});

test('an empty state hides retained values, selection and scale', () => {
  act(() => renderer.update(chart(2, points, true)));
  expect(plot().accessibilityValue).toBeUndefined();
  expect(renderer.root.findAllByProps({ children: '10' })).toHaveLength(0);
  expect(renderer.root.findAll((node) => node.props.style?.flex != null)).toHaveLength(0);
  expect(renderer.root.findAll((node) => node.props.className?.includes('border-x'))).toHaveLength(
    0,
  );
});

test('accessibility steps start at the last bar and empty data disables selection', () => {
  expect(plot().accessibilityValue).toEqual({ min: 0, max: 2, now: 2, text: 'Last period' });
  plot().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
  expect(select).toHaveBeenCalledWith(1);
  act(() => renderer.update(chart(undefined, [])));
  expect(plot().accessibilityRole).toBe('image');
  expect(plot().accessibilityActions).toBeUndefined();
  expect(gestures().tap.enabled).toBe(false);
  expect(gestures().pan.enabled).toBe(false);
});
