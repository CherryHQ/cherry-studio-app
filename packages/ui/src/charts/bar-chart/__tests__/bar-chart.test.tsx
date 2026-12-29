import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BarChart } from '..';

jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 13, lineHeight: 18 }) }));
jest.mock('../../../components/typography', () => ({
  Typography: { Caption: 'Caption' },
}));

test('renders pure-display bars with capped width, peak emphasis, direct values, and no redundant Y-axis', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <BarChart
        accessibilityLabel="Visitors"
        points={[
          { key: 'mon', label: 'Mon', value: 96 },
          { key: 'tue', label: 'Tue', value: 184 },
          { key: 'wed', label: 'Wed', value: 120 },
        ]}
      />,
    );
  });
  const container = tree!.root.findAll((node) => typeof node.props.onLayout === 'function')[0];
  act(() => container.props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
  const root = tree!.root.findByProps({ accessibilityRole: 'image' });
  expect(root.props.accessibilityLabel).toBe('Visitors, Mon 96, Tue 184, Wed 120');

  // Bar widths are capped at 24pt and non-peak bars are softened.
  const barWrappers = tree!.root.findAll(
    (node) => typeof node.type === 'string' && node.props.style?.maxWidth === 24,
  );
  expect(barWrappers).toHaveLength(3);
  expect(barWrappers[0].props.className).toContain('opacity-45');
  expect(barWrappers[1].props.className).not.toContain('opacity-45');

  // Values directly shown above bars; no redundant Y-axis ticks.
  const captions = tree!.root.findAllByType('Caption' as never).map((c) => c.props.children);
  expect(captions).toEqual(['96', '184', '120']);
  act(() => tree!.unmount());
});

test('supports signed zero baseline and stacked segments with left Y-axis', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <BarChart
        accessibilityLabel="Net change"
        points={[
          { key: 'a', label: 'A', value: 40 },
          { key: 'b', label: 'B', value: 0 },
          { key: 'c', label: 'C', value: -10 },
          { key: 'd', label: 'D', value: null },
        ]}
      />,
    );
  });
  expect(
    tree!.root.findAll((el) => el.props.className?.includes('border-border-strong')).length,
  ).toBeGreaterThan(0);

  act(() => {
    tree!.update(
      <BarChart
        accessibilityLabel="Tokens"
        points={[
          {
            key: 'a',
            label: 'A',
            value: 0.5,
            segments: [
              { color: 1, value: 0.2 },
              { color: 2, value: 0.3 },
            ],
          },
        ]}
      />,
    );
  });
  const weights = tree!.root
    .findAll((node) => typeof node.type === 'string' && node.props.style?.flex != null)
    .map((node) => node.props.style.flex);
  expect(weights).toEqual([0.4, 0.6]);
  // Stacked segments omit bar-top captions and show Y-axis ticks.
  expect(tree!.root.findAllByType('Caption' as never)).toHaveLength(0);
  act(() => tree!.unmount());
});

test('grouped columns share the same zero and preserve zero versus a missing observation', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <BarChart
        mode="grouped"
        series={['Shop', 'Web']}
        accessibilityLabel="Net"
        height={120}
        points={[
          { key: 'a', label: 'A', values: [20, -10] },
          { key: 'b', label: 'B', values: [0, null] },
        ]}
      />,
    );
  });
  expect(tree!.root.findByProps({ accessibilityRole: 'image' }).props.accessibilityLabel).toBe(
    'Net, A Shop 20, Web -10, B Shop 0, Web —',
  );
  const columns = tree!.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      node.props.className?.includes('bg-chart-') &&
      node.props.style?.height !== undefined,
  );
  expect(columns.map((column) => column.props.style)).toEqual([
    { top: 0, height: 80 },
    { top: 80, height: 40 },
    { top: 80, height: 2 },
  ]);
  act(() => tree!.unmount());
});

test('named stacks use the category total and leave incomplete categories unfilled', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <BarChart
        mode="stacked"
        series={['Shop', 'Web']}
        accessibilityLabel="Orders"
        points={[
          { key: 'a', label: 'A', values: [3, 1] },
          { key: 'b', label: 'B', values: [3, null] },
        ]}
      />,
    );
  });
  const segments = tree!.root.findAll(
    (node) => typeof node.type === 'string' && node.props.style?.flex != null,
  );
  expect(segments.map((node) => node.props.style.flex)).toEqual([0.75, 0.25]);
  expect(tree!.root.findByProps({ accessibilityRole: 'image' }).props.accessibilityLabel).toContain(
    'B Shop 3, Web —',
  );
  act(() => tree!.unmount());
});

test('renders empty state cleanly', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<BarChart accessibilityLabel="No data" isEmpty points={[]} />);
  });
  expect(tree!.root.findByProps({ accessibilityLabel: 'No data' })).toBeDefined();
  act(() => tree!.unmount());
});
