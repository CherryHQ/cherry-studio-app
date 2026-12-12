import { act, create, type ReactTestRenderer } from 'react-test-renderer';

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

function chart(selectedIndex?: number, data = points) {
  return (
    <BarChart
      accessibilityLabel="Sales"
      accessibilityValueText="Last period"
      formatTick={String}
      height={100}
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
  pan.onTouchesDown({ allTouches: [{ x: 110, y: 0 }] });
  pan.onStart({ x: -10 });
  expect(select).toHaveBeenLastCalledWith(0);
  act(() => renderer.update(chart(0)));
  gestures().pan.onUpdate({ x: 250 });
  expect(select).toHaveBeenLastCalledWith(2);
  gestures().pan.onFinalize({}, false);
  expect(select).toHaveBeenLastCalledWith(1);
});

test('vertical motion yields to scrolling without changing selection', () => {
  const { pan, tap } = gestures();
  const fail = jest.fn();
  pan.onTouchesDown({ allTouches: [{ x: 20, y: 5 }] });
  pan.onTouchesMove({ allTouches: [{ x: 21, y: 30 }] }, { fail });
  pan.onFinalize({}, false);
  tap.onEnd({ x: 21 }, false);
  expect(fail).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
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
