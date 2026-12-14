import { CARD_PADDING_CLASSES, CardContainer } from '@cherrystudio/ui/layout';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

it.each([
  ['none', ''],
  ['sm', 'p-3'],
  ['md', 'p-4'],
  ['lg', 'p-5'],
] as const)('keeps the card surface with %s padding', (padding, expected) => {
  act(() => {
    renderer = create(<CardContainer padding={padding} />);
  });

  expect(CARD_PADDING_CLASSES[padding]).toBe(expected);
  expect(renderer.root.findByType(View).props.className).toBe(
    ['bg-card rounded-2xl', expected].filter(Boolean).join(' '),
  );
});

it('defaults to medium padding and adds a subtle border only on request', () => {
  act(() => {
    renderer = create(<CardContainer />);
  });
  expect(renderer.root.findByType(View).props.className).toBe('bg-card rounded-2xl p-4');

  act(() => {
    renderer.update(
      <CardContainer bordered className="gap-3" style={{ opacity: 0.9 }} testID="card">
        <View testID="content" />
      </CardContainer>,
    );
  });
  const card = renderer.root.findAllByType(View)[0];
  expect(card.props).toMatchObject({
    className: 'bg-card rounded-2xl border border-border-subtle p-4 gap-3',
    style: { opacity: 0.9 },
    testID: 'card',
  });
  expect(card.findByProps({ testID: 'content' })).toBeDefined();
});
