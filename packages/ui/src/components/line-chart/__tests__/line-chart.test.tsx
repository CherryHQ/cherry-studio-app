import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LineChart } from '..';

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Polyline: 'Polyline',
}));
jest.mock('../../../utils/use-theme-color', () => ({ useThemeColor: () => ['red'] }));
jest.mock('../../typography', () => ({ Typography: { Caption: 'Caption' } }));

test('all values are visible and the native path remains finite across extreme ranges', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <LineChart
        accessibilityLabel="Net"
        points={[
          { label: 'A', value: -1e308 },
          { label: 'B', value: 10 },
          { label: 'C', value: 1e308 },
        ]}
      />,
    );
  });
  expect(renderer.root.findByType('Polyline').props.points).toBe('5,105 150,55 295,5');
  expect(renderer.root.findAllByType('Caption').map((item) => item.children.join(''))).toContain(
    'B · 10',
  );
  act(() => renderer.unmount());
});
