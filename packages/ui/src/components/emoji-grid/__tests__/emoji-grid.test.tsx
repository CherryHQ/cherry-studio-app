import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EmojiGrid, type EmojiGridProps } from '..';

jest.mock('@legendapp/list/react-native', () => ({ LegendList: 'LegendList' }));
jest.mock('../../../motion-preferences', () => ({ useLiveReducedMotion: () => true }));
jest.mock('../../../haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('../../tactile-pressable', () => ({ TactilePressable: 'TactilePressable' }));
jest.mock('../../typography/glyph', () => ({ Glyph: () => null }));
jest.mock('../../typography', () => ({ Typography: { Compact: 'Compact' } }));
jest.mock('../../content-state', () => ({ ContentState: { Empty: 'Empty' } }));
jest.mock('../../search-field', () => ({ SearchField: 'SearchField' }));
jest.mock('../../icon-grid-tile', () => ({ IconGridTile: 'IconGridTile' }));

const sections: EmojiGridProps['sections'] = [
  { id: 'smileys', title: 'Smileys', items: [{ label: 'Smile', value: '😀' }] },
  { id: 'travel', title: 'Travel', items: [{ label: 'Rocket', value: '🚀' }] },
];

it('links category navigation to section headers and resets scrolling when searching', () => {
  const scrollToIndex = jest.fn();
  const scrollToOffset = jest.fn();
  const onSelect = jest.fn();
  const props = {
    sections,
    testID: 'emoji',
    clearLabel: 'Clear',
    searchLabel: 'Search',
    emptyTitle: 'No results',
    onChangeQuery: jest.fn(),
    onSelect,
  };
  const createWithNodeMock = create as (
    element: ReactElement,
    options: { createNodeMock: (element: ReactElement) => unknown },
  ) => ReactTestRenderer;
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = createWithNodeMock(<EmojiGrid {...props} query="" />, {
      createNodeMock: ({ type }) =>
        type === 'LegendList' ? { scrollToIndex, scrollToOffset } : null,
    });
  });
  const get = (testID: string) => renderer.root.findByProps({ testID });
  const list = get('emoji-list');
  act(() => get('emoji-category-travel').props.onPress());
  const target = scrollToIndex.mock.calls[0][0];
  expect(target.viewOffset).toBe(-1);
  expect(list.props.data[target.index]).toMatchObject({ kind: 'header', title: 'Travel' });
  expect(get('emoji-category-travel').props.accessibilityState.selected).toBe(true);
  act(() => list.props.onFirstVisibleItemChanged({ item: list.props.data[1] }));
  expect(get('emoji-category-smileys').props.accessibilityState.selected).toBe(true);
  expect(onSelect).not.toHaveBeenCalled();

  act(() => renderer.update(<EmojiGrid {...props} query="r" sections={[sections[1]]} />));
  expect(scrollToOffset).toHaveBeenCalledWith({ animated: false, offset: 0 });
  expect(renderer.root.findAllByProps({ testID: 'emoji-category-travel' })).toHaveLength(0);
  expect(get('emoji-list').props.data).toMatchObject([{ kind: 'row', items: [{ value: '🚀' }] }]);

  act(() => renderer.update(<EmojiGrid {...props} query="missing" sections={[]} />));
  expect(get('emoji-empty').props.title).toBe('No results');
  expect(onSelect).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});
