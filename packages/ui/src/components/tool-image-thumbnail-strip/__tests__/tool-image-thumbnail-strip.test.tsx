import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ToolImageThumbnailStrip } from '../tool-image-thumbnail-strip';

jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('../../image', () => ({ Image: 'Image' }));
jest.mock('../../tactile-pressable', () => {
  const React = require('react');
  const { Pressable } = require('react-native');
  return {
    TactilePressable: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(Pressable, props, children),
  };
});

describe('ToolImageThumbnailStrip', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('returns null when there are no images', () => {
    act(() => {
      renderer = create(<ToolImageThumbnailStrip items={[]} onPressItem={jest.fn()} />);
    });
    expect(renderer!.toJSON()).toBeNull();
  });

  test('renders up to 3 rounded thumbnails without an overflow badge', () => {
    const onPressItem = jest.fn();
    const items = [
      { accessibilityLabel: 'Open first', id: 'img-1', uri: 'file:///1.png' },
      { accessibilityLabel: 'Open second', id: 'img-2', uri: 'file:///2.png' },
      { accessibilityLabel: 'Open third', id: 'img-3', uri: 'file:///3.png' },
    ];

    act(() => {
      renderer = create(<ToolImageThumbnailStrip items={items} onPressItem={onPressItem} />);
    });

    expect(renderer!.root.findAllByType('Image' as never)).toHaveLength(3);
    expect(
      renderer!.root.findAllByProps({ testID: 'tool-image-thumbnail-strip-overflow' }),
    ).toHaveLength(0);

    act(() =>
      renderer!.root.findByProps({ testID: 'tool-image-thumbnail-strip-item-1' }).props.onPress(),
    );
    expect(onPressItem).toHaveBeenCalledWith(items[1], 1);
  });

  test('caps visible thumbnails at 3 and renders a +N overflow badge for extra images', () => {
    const onPressItem = jest.fn();
    const items = Array.from({ length: 5 }, (_, index) => ({
      accessibilityLabel: `Open image ${index + 1}`,
      id: `img-${index + 1}`,
      uri: `file:///${index + 1}.png`,
    }));

    act(() => {
      renderer = create(
        <ToolImageThumbnailStrip
          items={items}
          onPressItem={onPressItem}
          overflowAccessibilityLabel={(remaining) => `+${remaining} more images`}
        />,
      );
    });

    expect(renderer!.root.findAllByType('Image' as never)).toHaveLength(3);
    const overflow = renderer!.root.findByProps({ testID: 'tool-image-thumbnail-strip-overflow' });
    expect(overflow.props.accessibilityLabel).toBe('+2 more images');
    expect(overflow.findByType(Text).props.children).toEqual(['+', 2]);

    act(() => overflow.props.onPress());
    expect(onPressItem).toHaveBeenCalledWith(items[3], 3);
  });
});
