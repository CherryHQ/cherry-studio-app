import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RankingBarChart } from '..';

jest.mock('../../../layout/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('../../../components/typography', () => ({
  Typography: { Caption: 'Caption', Compact: 'Compact' },
}));

test('renders read-only ranking bars scaled to the maximum positive value', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <RankingBarChart
        accessibilityLabel="Expenses"
        items={[
          { key: 'lodging', label: 'Lodging', value: 2400 },
          { key: 'meals', label: 'Meals', value: 1500 },
          { key: 'refund', label: 'Refund', value: -200 },
          { key: 'unknown', label: 'Other', value: null },
        ]}
        formatValue={(v) => (v === null ? 'Missing' : `¥${v}`)}
      />,
    );
  });
  const root = tree!.root.findByProps({ accessibilityRole: 'image' });
  expect(root.props.accessibilityLabel).toBe(
    'Expenses, Lodging ¥2400, Meals ¥1500, Refund ¥-200, Other Missing',
  );
  // Zero interactive button roles.
  expect(tree!.root.findAll((node) => node.props.accessibilityRole === 'button')).toHaveLength(0);
  const widths = tree!.root
    .findAll((node) => typeof node.type === 'string' && typeof node.props.style?.width === 'string')
    .map((node) => node.props.style.width);
  expect(widths).toEqual(['100%', '62.5%']);
  act(() => tree!.unmount());
});

test('signed amounts share a proportional origin and keep zero and missing labels', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <RankingBarChart
        accessibilityLabel="Net"
        signed
        items={[
          { key: 'a', label: 'A', value: 3 },
          { key: 'b', label: 'B', value: 0 },
          { key: 'c', label: 'C', value: -1 },
          { key: 'd', label: 'D', value: null },
        ]}
      />,
    );
  });
  const bars = tree!.root.findAll(
    (node) => typeof node.type === 'string' && typeof node.props.style?.width === 'string',
  );
  expect(bars.map((bar) => bar.props.style)).toEqual([
    { left: '25%', width: '75%' },
    { left: '0%', width: '25%' },
  ]);
  expect(tree!.root.findByProps({ accessibilityRole: 'image' }).props.accessibilityLabel).toBe(
    'Net, A 3, B 0, C -1, D —',
  );
  act(() => tree!.unmount());
});

test('renders empty state when there are no items', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <RankingBarChart accessibilityLabel="Expenses" emptyLabel="No expenses" items={[]} />,
    );
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'No expenses' })).toBeDefined();
  act(() => tree!.unmount());
});
