import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AreaChart } from '../index';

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

test('renders gradient area chart split at null gap with key-point labels', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <AreaChart
        accessibilityLabel="Daily orders"
        points={[
          { key: '1', label: 'Jun 1', value: 24 },
          { key: '2', label: 'Jun 2', value: 68 },
          { key: '3', label: 'Jun 3', value: null },
          { key: '4', label: 'Jun 4', value: 10 },
          { key: '5', label: 'Jun 5', value: 52 },
        ]}
      />,
    );
  });
  const container = tree!.root.findAll((n) => typeof n.props.onLayout === 'function')[0];
  act(() => container.props.onLayout({ nativeEvent: { layout: { width: 320 } } }));
  expect(tree!.root.findByProps({ accessibilityRole: 'image' })).toBeDefined();
  const stops = tree!.root.findAllByType('Stop' as never);
  expect(stops.map((s) => s.props.stopOpacity)).toEqual([0.2, 0]);
  expect(tree!.root.findAllByType('Polygon' as never)).toHaveLength(2);
  const captions = tree!.root.findAllByType('Caption' as never).map((c) => c.props.children);
  expect(captions).toContain('68');
  expect(captions).toContain('10');
  expect(captions).toContain('52');
  act(() => tree!.unmount());
});

test('renders empty and single-point states', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<AreaChart accessibilityLabel="Orders" emptyLabel="No orders" points={[]} />);
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'No orders' })).toBeDefined();

  act(() => {
    tree!.update(
      <AreaChart accessibilityLabel="Orders" points={[{ key: '1', label: 'Jun 1', value: 33 }]} />,
    );
  });
  expect(tree!.root.findByType('SectionTitle' as never).props.children).toBe('33');
  act(() => tree!.unmount());
});
