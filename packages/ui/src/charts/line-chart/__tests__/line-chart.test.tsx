import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LineChart } from '..';

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Defs: 'Defs',
  Line: 'Line',
  LinearGradient: 'LinearGradient',
  Polygon: 'Polygon',
  Polyline: 'Polyline',
  Stop: 'Stop',
}));
jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 13, lineHeight: 18 }) }));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('../../shared/use-chart-gesture', () => ({
  useChartGesture: (handlers: unknown) => handlers,
}));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: (tokens: string[]) => tokens.map((t) => `${t}-color`),
}));
jest.mock('../../../components/typography', () => ({
  Typography: {
    Caption: 'Caption',
    SectionTitle: 'SectionTitle',
    Body: 'Body',
    Compact: 'Compact',
    Description: 'Description',
  },
}));

const select = jest.fn();
let renderer: ReactTestRenderer;

function interactiveChart(index = 1) {
  return (
    <LineChart
      accessibilityLabel="Arrivals"
      series={['Weekday', 'Weekend']}
      points={[
        { key: 'A', label: '8am', values: [-1e308, null] },
        { key: 'B', label: '10am', values: [18, 35] },
        { key: 'C', label: '12pm', values: [1e308, 0] },
      ]}
      selectedIndex={index}
      formatTick={String}
      formatValue={(n) => (n == null ? 'Missing' : String(n))}
      onSelectIndex={select}
    />
  );
}

function plot() {
  return renderer.root.findByProps({ accessibilityLabel: 'Arrivals', accessible: true }).props;
}

function handlers() {
  return renderer.root.findByType('GestureDetector').props.gesture;
}

describe('interactive compatibility mode', () => {
  beforeEach(() => {
    select.mockClear();
    act(() => {
      renderer = create(interactiveChart());
    });
    act(() => plot().onLayout({ nativeEvent: { layout: { width: 300 } } }));
  });
  afterEach(() => act(() => renderer.unmount()));

  test('shared scale paths remain finite, with the selected values and difference readable together', () => {
    const paths = renderer.root.findAllByType('Polyline');
    expect(paths).toHaveLength(2);
    for (const path of paths) expect(path.props.points).not.toMatch(/NaN|Infinity/);
    expect(plot().accessibilityValue.text).toBe(
      '10am, Weekday 18, Weekend 35, Weekend − Weekday 17',
    );
    expect(renderer.root.findAllByType('SectionTitle').map((item) => item.props.children)).toEqual([
      '18',
      '35',
      '17',
    ]);
  });

  test('drag previews do not commit and cancellation restores the selected key', () => {
    act(() => handlers().onPreview(1));
    expect(plot().accessibilityValue.text).toContain('Weekend Missing');
    expect(select).not.toHaveBeenCalled();
    act(() => handlers().onCancel());
    expect(plot().accessibilityValue.now).toBe(1);
    act(() => handlers().onPreview(295));
    expect(plot().accessibilityValue.text).toContain('Weekend 0');
    act(() => handlers().onRelease(295));
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith(2);
  });

  test('tap and assistive navigation address the same point and stop at either end', () => {
    act(() => handlers().onSelect(0));
    plot().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
    expect(select.mock.calls).toEqual([[0], [0]]);
    act(() => renderer.update(interactiveChart(0)));
    plot().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
    plot().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
    expect(select.mock.calls).toEqual([[0], [0], [1]]);
  });
});

describe('pure-display mode', () => {
  test('renders key-point values without GestureDetector, keeps non-key points quiet, and uses area gradient', () => {
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <LineChart
          accessibilityLabel="Orders"
          series={['Orders']}
          mode="area"
          points={[
            { key: '1', label: 'Jun 1', value: undefined, values: [24] } as never,
            { key: '2', label: 'Jun 2', values: [95] },
            { key: '3', label: 'Jun 3', values: [null] },
            { key: '4', label: 'Jun 4', values: [0] },
            { key: '5', label: 'Jun 5', values: [68] },
          ]}
          formatTick={String}
          formatValue={(n) => (n == null ? 'Missing' : String(n))}
        />,
      );
    });
    const container = tree!.root.findAll((n) => typeof n.props.onLayout === 'function')[0];
    act(() => container.props.onLayout({ nativeEvent: { layout: { width: 320 } } }));
    expect(tree!.root.findAllByType('GestureDetector')).toHaveLength(0);
    expect(tree!.root.findAllByType('LinearGradient' as never)).toHaveLength(1);
    // Two separate continuous runs split by the null gap.
    expect(tree!.root.findAllByType('Polygon' as never)).toHaveLength(2);
    const captions = tree!.root.findAllByType('Caption' as never).map((c) => c.props.children);
    expect(captions).toContain('95');
    expect(captions).toContain('0');
    expect(captions).toContain('68');
    act(() => tree!.unmount());
  });

  test('renders empty state, single-point state, and delegates compact mode to SparklineChart', () => {
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <LineChart
          accessibilityLabel="Empty series"
          emptyLabel="No readings"
          series={['Orders']}
          points={[]}
          formatTick={String}
          formatValue={(n) => (n == null ? '—' : String(n))}
        />,
      );
    });
    expect(tree!.root.findByProps({ accessibilityLabel: 'No readings' })).toBeDefined();

    act(() => {
      tree!.update(
        <LineChart
          accessibilityLabel="Single reading"
          series={['Orders']}
          points={[{ key: '1', label: 'Jun 1', values: [42] }]}
          formatTick={String}
          formatValue={(n) => (n == null ? '—' : String(n))}
        />,
      );
    });
    expect(tree!.root.findByType('SectionTitle' as never).props.children).toBe('Orders 42');

    act(() => {
      tree!.update(
        <LineChart
          accessibilityLabel="Compact trend"
          mode="compact"
          series={['Orders']}
          points={[
            { key: '1', label: 'Mon', values: [10] },
            { key: '2', label: 'Tue', values: [25] },
          ]}
          formatTick={String}
          formatValue={(n) => (n == null ? '—' : String(n))}
        />,
      );
    });
    expect(tree!.root.findAllByType('GestureDetector')).toHaveLength(0);
    expect(tree!.root.findByProps({ accessibilityLabel: 'Compact trend, 10 → 25' })).toBeDefined();
    act(() => tree!.unmount());
  });
});
