import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DonutChart } from '../donut-chart';

jest.mock('react-native-svg', () => {
  const React = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props: object) => React.createElement('Svg', props),
    Circle: (props: object) => React.createElement('Circle', props),
    G: (props: object) => React.createElement('G', props),
  };
});
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: (tokens: string[]) => tokens.map((token) => `${token}-test`),
}));
jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('../../../components/typography', () => ({
  Typography: { Caption: 'Caption', Compact: 'Compact', SectionTitle: 'SectionTitle' },
}));
jest.mock('../../../components/section/value-row', () => ({
  ValueRow: 'ValueRow',
}));

it('renders pure-display donut with center total, chromatic sequential palette, empty and fallback states', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <DonutChart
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

  const circles = tree!.root.findAllByType('Circle' as never);
  expect(circles).toHaveLength(4);
  expect(circles[1].props.stroke).toBe('chart-4-test');
  expect(circles[2].props.stroke).toBe('chart-3-test');
  expect(circles[3].props.stroke).toBe('tag-amber-foreground-test');

  act(() => {
    tree!.update(<DonutChart accessibilityLabel="Budget" emptyLabel="No expenses" items={[]} />);
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'No expenses' })).toBeDefined();

  act(() => {
    tree!.update(
      <DonutChart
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
