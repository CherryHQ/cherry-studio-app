import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BarChart, type BarChartPoint } from '../index';

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 13, lineHeight: 18 }) }));
jest.mock('../../../components/typography', () => ({
  Typography: { Caption: 'Caption' },
}));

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

function chart(
  selectedIndex?: number,
  data = points,
  isEmpty = false,
  preview?: (index?: number) => void,
) {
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
      onPreviewIndex={preview}
    />
  );
}

function plot() {
  return renderer.root.findByProps({ accessibilityLabel: 'Sales', accessible: true }).props;
}

function gestures() {
  return renderer.root.findByType('GestureDetector').props.gesture;
}

describe('interactive compatibility mode', () => {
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

  test('a linked chart previews during a drag and commits only a successful release', () => {
    const preview = jest.fn();
    act(() => renderer.update(chart(1, points, false, preview)));
    const { pan } = gestures();
    pan.onBegin();
    pan.onStart({ x: 0 });
    expect(preview).toHaveBeenLastCalledWith(0);
    pan.onUpdate({ x: 230 });
    expect(preview).toHaveBeenLastCalledWith(2);
    pan.onEnd({}, false);
    expect(preview).toHaveBeenLastCalledWith(undefined);
    expect(select).not.toHaveBeenCalled();
    pan.onBegin();
    pan.onStart({ x: 60 });
    pan.onEnd({ x: 220 }, true);
    expect(preview).toHaveBeenLastCalledWith(undefined);
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith(2);
  });

  test('the native recognizer waits for horizontal travel and yields vertical drags to scrolling', () => {
    const { pan, tap } = gestures();
    expect(tap.maxDistance).toBeGreaterThan(0);
    expect(pan.activeOffsetX).toEqual([-tap.maxDistance, tap.maxDistance]);
    expect(pan.failOffsetY).toEqual([-tap.maxDistance, tap.maxDistance]);
  });

  test('a vertical drag rejects the tap even without a parent scroll view', () => {
    const { tap } = gestures();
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
  });

  test('accessibility steps start at the last bar and empty data disables gestures', () => {
    expect(plot().accessibilityValue).toEqual({ min: 0, max: 2, now: 2, text: 'Last period' });
    plot().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
    expect(select).toHaveBeenCalledWith(1);
    act(() => renderer.update(chart(undefined, [])));
    expect(plot().accessibilityRole).toBe('image');
    expect(plot().accessibilityActions).toBeUndefined();
    expect(renderer.root.findAllByType('GestureDetector')).toHaveLength(0);
  });
});

describe('pure-display mode', () => {
  test('omits GestureDetector and displays concrete values above bars', () => {
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <BarChart
          accessibilityLabel="Visitors"
          formatTick={String}
          points={[
            { key: 'mon', label: 'Mon', value: 96 },
            { key: 'tue', label: 'Tue', value: 184 },
            { key: 'wed', label: 'Wed', value: 120 },
          ]}
        />,
      );
    });
    const node = tree!.root.findByProps({ accessible: true });
    act(() => node.props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
    expect(tree!.root.findAllByType('GestureDetector')).toHaveLength(0);
    expect(node.props.accessibilityRole).toBe('image');
    expect(node.props.accessibilityLabel).toBe('Visitors, Mon 96, Tue 184, Wed 120');
    const labels = tree!.root.findAllByType('Caption' as never).map((c) => c.props.children);
    expect(labels).toEqual(['96', '184', '120']);
    act(() => tree!.unmount());
  });

  test('supports grouped, stacked, and signed values while hiding incomplete stack totals', () => {
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <BarChart
          accessibilityLabel="Stores"
          mode="stacked"
          series={['Store A', 'Store B']}
          formatTick={String}
          points={[
            { key: 'may', label: 'May', value: null, values: [40, 60] },
            { key: 'jun', label: 'Jun', value: null, values: [0, null] },
            { key: 'jul', label: 'Jul', value: null, values: [30, -10] },
          ]}
        />,
      );
    });
    const node = tree!.root.findByProps({ accessible: true });
    act(() => node.props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
    expect(tree!.root.findAllByType('GestureDetector')).toHaveLength(0);
    // Stacked labels: May=100, Jun omitted (incomplete due to null), Jul net=20.
    const captions = tree!.root.findAllByType('Caption' as never).map((c) => c.props.children);
    expect(captions).toContain('100');
    expect(captions).toContain('20');
    expect(captions).not.toContain('0');
    // Zero baseline line rendered for signed mixed values.
    expect(
      tree!.root.findAll((el) => el.props.className?.includes('border-border-strong')).length,
    ).toBeGreaterThan(0);
    act(() => tree!.unmount());
  });
});
