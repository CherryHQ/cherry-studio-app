import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { GestureTargetPreview } from '../gesture-target-preview';

jest.mock('../../image', () => ({ Image: 'Image' }));
jest.mock('../../../utils/use-theme-color', () => ({ useThemeColor: () => ['ink', 'outline'] }));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Path: 'Path',
}));

const start = { x: 90, y: 180, displayWidth: 360, displayHeight: 640 };
const screenshot = { accessibilityLabel: 'Screen', screenshotBase64: 'c2NyZWVu' };

it('marks a tap without a vector and removes the marker when the next screenshot has no target', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<GestureTargetPreview {...screenshot} start={start} />);
  });
  expect(renderer.root.findAllByProps({ cx: start.x, cy: start.y })).not.toHaveLength(0);
  expect(renderer.root.findAll((node) => node.props.d !== undefined)).toHaveLength(0);
  act(() => renderer.update(<GestureTargetPreview {...screenshot} />));
  expect(renderer.root.findAllByProps({ cx: start.x, cy: start.y })).toHaveLength(0);
  expect(
    renderer.root.findByProps({ accessibilityLabel: 'Screen', accessible: true }).props.cachePolicy,
  ).toBe('none');
  act(() => renderer.unmount());
});

it.each([
  [170, 180, 'translate(130 180) rotate(0)'],
  [90, 100, 'translate(90 140) rotate(-90)'],
])('points the midpoint arrow toward (%i, %i) in display coordinates', (x, y, transform) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <GestureTargetPreview {...screenshot} start={start} end={{ ...start, x, y }} />,
    );
  });
  expect(renderer.root.findByProps({ viewBox: '0 0 360 640' })).toBeDefined();
  const arrow = renderer.root.find((node) => typeof node.props.transform === 'string');
  expect(arrow.props.transform).toMatch(transform);
  expect(renderer.root.findByProps({ cx: x, cy: y })).toBeDefined();
  act(() => renderer.unmount());
});
