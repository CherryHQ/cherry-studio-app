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
