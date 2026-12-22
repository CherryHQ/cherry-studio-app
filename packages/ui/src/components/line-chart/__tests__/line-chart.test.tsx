import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LineChart } from '..';

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Line: 'Line',
  Polygon: 'Polygon',
  Polyline: 'Polyline',
}));
jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 13, lineHeight: 18 }) }));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('../../use-chart-gesture', () => ({ useChartGesture: (handlers: unknown) => handlers }));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: () => ['blue', 'amber', 'green', 'border', 'muted', 'background'],
}));
jest.mock('../../typography', () => ({
  Typography: {
    Caption: 'Caption',
    SectionTitle: 'SectionTitle',
    Body: 'Body',
    Compact: 'Compact',
  },
}));

const select = jest.fn();
let renderer: ReactTestRenderer;
function chart(index = 1) {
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
beforeEach(() => {
  select.mockClear();
  act(() => {
    renderer = create(chart());
  });
  act(() => plot().onLayout({ nativeEvent: { layout: { width: 300 } } }));
});
afterEach(() => act(() => renderer.unmount()));

test('shared scale paths remain finite, with the selected values and difference readable together', () => {
  const paths = renderer.root.findAllByType('Polyline');
  expect(paths).toHaveLength(2);
  for (const path of paths) expect(path.props.points).not.toMatch(/NaN|Infinity/);
  expect(plot().accessibilityValue.text).toBe('10am, Weekday 18, Weekend 35, Weekend − Weekday 17');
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
  act(() => renderer.update(chart(0)));
  plot().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
  plot().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
  expect(select.mock.calls).toEqual([[0], [0], [1]]);
});
