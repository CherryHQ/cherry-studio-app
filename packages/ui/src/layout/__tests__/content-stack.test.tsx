import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ContentStack, Inline } from '../content-stack';

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

it('keeps one native container per group and leaves spacing to the parent', () => {
  const onLayout = jest.fn();
  act(() => {
    renderer = create(
      <Inline gap="item" justify="between" testID="row" onLayout={onLayout}>
        <ContentStack gap="detail" size="remaining">
          <Text>Title</Text>
          <Text>Description</Text>
        </ContentStack>
        <Text>Value</Text>
      </Inline>,
    );
  });
  const views = renderer.root.findAllByType(View);
  expect(views).toHaveLength(2);
  expect(views[0].props).toMatchObject({
    className: 'flex-row items-center justify-between gap-3',
    testID: 'row',
    onLayout,
  });
  expect(views[1].props.className).toBe('min-w-0 flex-1 gap-0.5');
  expect(views[1].props).not.toHaveProperty('size');
});

it('keeps unconstrained columns free of defaults and supports wrapping equal-height rows', () => {
  act(() => {
    renderer = create(<ContentStack />);
  });
  expect(renderer.root.findByType(View).props.className).toBe('');
  act(() => {
    renderer.update(<Inline align="stretch" gap="compact" wrap />);
  });
  expect(renderer.root.findByType(View).props.className).toBe('flex-row flex-wrap gap-2');
});
