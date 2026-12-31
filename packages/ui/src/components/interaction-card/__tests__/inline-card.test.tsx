import { CardContainer } from '@ui/layout/card-container';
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
jest.mock('@ui/layout/keyboard-spacer', () => ({}));
jest.mock('@ui/layout/sheet-geometry', () => ({}));
jest.mock('@ui/components/background-press', () => ({}));
jest.mock('@ui/components/skeleton', () => ({ Skeleton: 'Skeleton' }));
jest.mock('@ui/components/typography', () => ({
  Typography: { Heading: 'Heading', Description: 'Description' },
}));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

test('only a requested panel uses the shared card surface without adding scrolling', () => {
  act(() => {
    renderer = create(<InlineCard surface="panel">Choices</InlineCard>);
  });
  expect(renderer.root.findAllByType(CardContainer)).toHaveLength(1);
  expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
  act(() => renderer.update(<InlineCard surface="inline">Choices</InlineCard>));
  expect(renderer.root.findAllByType(CardContainer)).toHaveLength(0);
});

test('the transcript keeps its surface, scrolling and accessible controls while siblings load', () => {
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
  const content = renderer.root.findAllByType('View' as never)[0];
  expect(content.children).toContain('Choices');
  expect(content.props.accessibilityState.busy).toBe(true);
  expect(content.props.className).not.toMatch(/bg-|border|p-4/);
  expect(renderer.root.findAllByProps({ pointerEvents: 'none' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ accessibilityElementsHidden: true })).toHaveLength(0);
  expect(renderer.root.findAllByType('Skeleton' as never)).toHaveLength(1);
  act(() => renderer.update(card()));
  expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
  expect(content.props.accessibilityState.busy).toBe(false);
  expect(renderer.root.findAllByType('Skeleton' as never)).toHaveLength(0);
  expect(content.children).toContain('Continue');
});
