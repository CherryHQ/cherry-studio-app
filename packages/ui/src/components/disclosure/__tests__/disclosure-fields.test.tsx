import type { ReactNode } from 'react';
import { ScrollView, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DisclosureFields } from '../disclosure-fields';

jest.mock('../../../materials/edge-scrim', () => ({
  EdgeScrim: (props: object) => jest.requireActual('react').createElement('EdgeScrim', props),
}));
jest.mock('../../sortable', () => ({
  Sortable: {},
  useSortableScrollController: () => ({}),
}));
jest.mock('../../scroll-interaction', () => ({
  ScrollInteractionBoundary: ({ children }: { children: (handlers: object) => ReactNode }) =>
    children({}),
}));

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

it('marks the edge that hides more fields until it is scrolled into view', () => {
  act(() => {
    renderer = create(
      <DisclosureFields maxHeight={400}>
        <Text>Fields</Text>
      </DisclosureFields>,
    );
  });
  const scroll = renderer.root.findByType(ScrollView);
  const edges = () =>
    renderer.root.findAllByType('EdgeScrim' as never).map((edge) => edge.props.direction);
  const layout = (height: number) =>
    act(() => {
      scroll.props.onLayout({ nativeEvent: { layout: { height } } });
      scroll.props.onContentSizeChange(320, 600);
    });

  layout(600);
  expect(edges()).toEqual([]);
  layout(400);
  expect(edges()).toEqual(['bottom-to-top']);
  act(() =>
    scroll.props.onScroll({
      nativeEvent: {
        contentOffset: { y: 200 },
        contentSize: { height: 600 },
        layoutMeasurement: { height: 400 },
      },
    }),
  );
  expect(edges()).toEqual(['top-to-bottom']);
});
