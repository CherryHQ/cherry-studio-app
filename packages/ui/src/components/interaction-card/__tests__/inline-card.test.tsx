import { ScrollView, useWindowDimensions } from 'react-native';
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
jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));
jest.mock('../../../layout/keyboard-spacer', () => ({}));
jest.mock('../../../layout/sheet-geometry', () => ({}));
jest.mock('../../background-press', () => ({}));
jest.mock('../../skeleton', () => ({ Skeleton: 'Skeleton' }));
jest.mock('../../typography', () => ({
  Typography: { Heading: 'Heading', Description: 'Description' },
}));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

test('bounds only the body to the safe viewport and leaves the action outside the scroll area', () => {
  const card = (busy = false) => (
    <InlineCard busy={busy} title="Title" footer={<>Continue</>}>
      Choices
    </InlineCard>
  );
  const resize = (height: number) =>
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ height, width: 380, scale: 2, fontScale: 1 });
  resize(840);
  act(() => {
    renderer = create(<InlineCard loadingLabel="Loading" />);
  });
  expect(
    renderer.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel,
  ).toBe('Loading');
  expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
  act(() => renderer.update(card(true)));
  const body = () => renderer.root.findByType(ScrollView);
  expect(body().props.style).toMatchObject({ maxHeight: 390, marginHorizontal: -12 });
  expect(body().props.contentContainerStyle?.paddingHorizontal).toBe(12);
  const content = body().findByProps({ pointerEvents: 'none' });
  expect(content.children).toEqual(['Choices']);
  expect(content.props.importantForAccessibility).toBe('no-hide-descendants');
  act(() => renderer.update(card()));
  expect(content.props.pointerEvents).toBe('auto');
  expect(body().props.nestedScrollEnabled).toBe(true);
  expect(body().props.showsVerticalScrollIndicator).toBe(true);
  expect(body().parent?.children).toContain('Continue');
  resize(400);
  act(() => renderer.update(card()));
  expect(body().props.style).toMatchObject({ maxHeight: 170, marginHorizontal: -12 });
});
