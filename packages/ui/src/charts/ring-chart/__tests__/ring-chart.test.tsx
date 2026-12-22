import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RingChart } from '../ring-chart';

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('react-native-svg', () => {
  const React = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props: object) => React.createElement('Svg', props),
    Circle: (props: object) => React.createElement('Circle', props),
    G: (props: object) => React.createElement('G', props),
  };
});
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: () => false,
  useLiveReducedMotion: () => true,
}));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: (tokens: string[]) => tokens.map((token) => `${token}-test`),
}));
jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('../../../components/typography', () => ({
  Typography: {
    Caption: 'Caption',
    Compact: 'Compact',
    SectionTitle: 'SectionTitle',
  },
}));
jest.mock('../../../components/section/value-row', () => ({
  ValueRow: 'ValueRow',
}));

it('renders indeterminate, clamped determinate, and center children in progress mode', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<RingChart accessibilityLabel="Downloading" percent={null} />);
  });
  const chart = () =>
    tree.root.findByProps({ testID: undefined, accessibilityRole: 'progressbar' }).props;
  expect(chart().accessibilityLabel).toBe('Downloading');
  expect(chart().accessibilityValue).toBeUndefined();

  act(() => {
    tree.update(
      <RingChart accessibilityLabel="Downloading" percent={42.4}>
        <Text>42%</Text>
      </RingChart>,
    );
  });
  expect(chart().accessibilityValue).toEqual({ min: 0, max: 100, now: 42 });
  expect(tree!.root.findByType(Text).props.children).toBe('42%');

  act(() => {
    tree.update(<RingChart accessibilityLabel="Clamped high" percent={120} />);
  });
  expect(chart().accessibilityValue.now).toBe(100);

  act(() => {
    tree.update(<RingChart accessibilityLabel="Clamped low" percent={-5} />);
  });
  expect(chart().accessibilityValue.now).toBe(0);

  act(() => tree.unmount());
});

it('renders multi-segment donut arcs using semantic and chart tokens', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <RingChart
        accessibilityLabel="Storage breakdown"
        segments={[
          { key: 'chats', value: 40 },
          { key: 'files', value: 20, tone: 'success' },
          { key: 'ignored', value: 0 },
        ]}
        total={100}
      />,
    );
  });
  const root = tree!.root.findByProps({ accessibilityRole: 'image' });
  expect(root.props.accessibilityLabel).toBe('Storage breakdown');
  // Background track circle + 2 positive slices.
  const circles = tree!.root.findAllByType('Circle' as never);
  expect(circles).toHaveLength(3);
  expect(circles[1].props.stroke).toBe('chart-1-test');
  expect(circles[2].props.stroke).toBe('success-test');
  act(() => tree.unmount());
});

it('renders pure-display breakdown ring with center total, legend shares, empty state, and invalid fallback', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <RingChart
        accessibilityLabel="Kyoto budget"
        totalLabel="Total"
        items={[
          { key: 'lodging', label: 'Lodging', value: 2400 },
          { key: 'transit', label: 'Transit', value: 1600 },
          { key: 'meals', label: 'Meals', value: 1500 },
        ]}
        formatValue={(v) => (v === null ? '—' : `¥${v}`)}
      />,
    );
  });
  const root = tree!.root.findByProps({ accessibilityRole: 'image' });
  expect(root.props.accessibilityLabel).toContain('¥5500');
  expect(root.props.accessibilityLabel).toContain('43.6%');
  expect(tree!.root.findByType('SectionTitle' as never).props.children).toBe('¥5500');
  // Background track + 3 clockwise slices.
  expect(tree!.root.findAllByType('Circle' as never)).toHaveLength(4);

  // Empty state.
  act(() => {
    tree!.update(<RingChart accessibilityLabel="Budget" emptyLabel="No expenses" items={[]} />);
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'No expenses' })).toBeDefined();

  // Negative or zero total falls back to ValueRow without rendering misleading circles.
  act(() => {
    tree!.update(
      <RingChart
        accessibilityLabel="Invalid budget"
        items={[
          { key: 'a', label: 'A', value: 0 },
          { key: 'b', label: 'B', value: 0 },
        ]}
      />,
    );
  });
  expect(tree!.root.findAllByType('Circle' as never)).toHaveLength(0);
  expect(tree!.root.findAllByType('ValueRow' as never)).toHaveLength(2);
  act(() => tree!.unmount());
});
