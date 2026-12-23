import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SparklineChart } from '../index';

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Polyline: 'Polyline',
}));
jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: (tokens: string[]) => tokens.map((t) => `${t}-color`),
}));
jest.mock('../../../components/typography', () => ({
  Typography: { Caption: 'Caption', Compact: 'Compact' },
}));

test('renders inline sparkline with start and end values and flat line for constant data', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <SparklineChart
        accessibilityLabel="Uptime"
        label="Uptime"
        values={[99, 99, 99, 99]}
        height={28}
      />,
    );
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'Uptime, 99 → 99' })).toBeDefined();
  const poly = tree!.root.findByType('Polyline' as never);
  // Constant series stays centered vertically at height / 2 = 14.
  expect(poly.props.points).toContain(',14 ');
  expect(tree!.root.findAllByType('Circle' as never)).toHaveLength(2);
  act(() => tree!.unmount());
});

test('handles empty and single-value states', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <SparklineChart accessibilityLabel="Latency" label="Latency" emptyLabel="N/A" values={[]} />,
    );
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'Latency, N/A' })).toBeDefined();

  act(() => {
    tree!.update(
      <SparklineChart accessibilityLabel="Latency" label="Latency" values={[null, 42, null]} />,
    );
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'Latency, 42' })).toBeDefined();
  act(() => tree!.unmount());
});
