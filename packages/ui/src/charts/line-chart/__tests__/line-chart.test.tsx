import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LineChart } from '..';

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Line: 'Line',
  Polyline: 'Polyline',
}));
jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 13, lineHeight: 18 }) }));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: (tokens: string[]) => tokens.map((t) => `${t}-color`),
}));
jest.mock('../../../components/typography', () => ({
  Typography: {
    Caption: 'Caption',
    SectionTitle: 'SectionTitle',
    Body: 'Body',
    Description: 'Description',
  },
}));

test('labels the global peak across all series and keeps paths finite', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <LineChart
        accessibilityLabel="Café traffic"
        series={['Weekday', 'Weekend']}
        points={[
          { key: '08', label: '08:00', values: [42, 12] },
          { key: '10', label: '10:00', values: [18, 35] },
          { key: '12', label: '12:00', values: [51, 58] },
          { key: '14', label: '14:00', values: [33, 73] },
          { key: '16', label: '16:00', values: [26, 62] },
          { key: '18', label: '18:00', values: [39, 44] },
        ]}
      />,
    );
  });
  const container = tree!.root.findAll((n) => typeof n.props.onLayout === 'function')[0];
  act(() => container.props.onLayout({ nativeEvent: { layout: { width: 320 } } }));
  const paths = tree!.root.findAllByType('Polyline' as never);
  expect(paths).toHaveLength(2);
  for (const path of paths) expect(path.props.points).not.toMatch(/NaN|Infinity/);
  const captions = tree!.root.findAllByType('Caption' as never).map((c) => c.props.children);
  expect(captions).toContain('73');
  act(() => tree!.unmount());
});

test('breaks line across null gap and handles empty / single-point states', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <LineChart
        accessibilityLabel="Orders"
        series={['Orders']}
        points={[
          { key: '1', label: 'Jun 1', values: [24] },
          { key: '2', label: 'Jun 2', values: [68] },
          { key: '3', label: 'Jun 3', values: [null] },
          { key: '4', label: 'Jun 4', values: [10] },
          { key: '5', label: 'Jun 5', values: [52] },
        ]}
      />,
    );
  });
  const container = tree!.root.findAll((n) => typeof n.props.onLayout === 'function')[0];
  act(() => container.props.onLayout({ nativeEvent: { layout: { width: 320 } } }));
  expect(tree!.root.findAllByType('Polyline' as never)).toHaveLength(2);

  act(() => {
    tree!.update(
      <LineChart
        accessibilityLabel="Empty series"
        emptyLabel="No readings"
        series={['Orders']}
        points={[]}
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
      />,
    );
  });
  expect(tree!.root.findByType('SectionTitle' as never).props.children).toBe('Orders 42');
  act(() => tree!.unmount());
});
