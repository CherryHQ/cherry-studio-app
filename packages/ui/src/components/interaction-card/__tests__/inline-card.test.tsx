import { ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { InlineCard } from '../frame';

jest.mock('react-native', () => ({
  ScrollView: 'ScrollView',
  View: 'View',
  useWindowDimensions: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 40, bottom: 20 }),
}));
jest.mock('../../../layout/keyboard-spacer', () => ({}));
jest.mock('../../../layout/sheet-geometry', () => ({}));
jest.mock('../../background-press', () => ({}));
jest.mock('../../skeleton', () => ({ Skeleton: 'Skeleton' }));
jest.mock('../../typography', () => ({
  Typography: { Heading: 'Heading', Description: 'Description' },
}));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

test('renders inline content without nested scrolling while gating busy interactions', () => {
  const card = (busy = false) => (
    <InlineCard busy={busy} title="Title" footer={<>Continue</>}>
      Choices
    </InlineCard>
  );
  act(() => {
    renderer = create(<InlineCard loadingLabel="Loading" />);
  });
  expect(
    renderer.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel,
  ).toBe('Loading');
  expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
  act(() => renderer.update(card(true)));
  expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
  const content = renderer.root.findByProps({ pointerEvents: 'none' });
  expect(content.children).toEqual(['Choices']);
  expect(content.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(renderer.root.findAllByType('Skeleton' as never)).toHaveLength(1);
  act(() => renderer.update(card()));
  expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
  expect(content.props.pointerEvents).toBe('auto');
  expect(content.props.importantForAccessibility).toBe('auto');
  expect(renderer.root.findAllByType('Skeleton' as never)).toHaveLength(0);
  expect(content.parent?.children).toContain('Continue');
});
