import { View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { GalleryStrip } from '../strip';

jest.mock('../header', () => ({ GalleryHeader: () => null }));
jest.mock('@ui/components/image', () => ({ Image: 'Image' }));
jest.mock('@ui/components/loading/spinner', () => ({ Spinner: () => null }));
jest.mock('@ui/components/tactile-pressable', () => ({ TactilePressable: 'TactilePressable' }));
jest.mock('@legendapp/list/react-native', () => ({ LegendList: 'LegendList' }));

it.each([
  ['compact', 100],
  ['wide', 132],
] as const)('opens the tapped template at the %s card width', (windowClass, width) => {
  const open = jest.fn();
  let renderer: ReactTestRenderer;
  let card: ReactTestRenderer;
  act(() => {
    renderer = create(
      <GalleryStrip
        title="Examples"
        items={[{ id: 'sunrise', title: 'Sunrise', preview: 1 }]}
        wide={windowClass === 'wide'}
        getTestID={(item) => `painting-template-${item.id}`}
        getLabel={(item) => item.title}
        onOpen={open}
      />,
    );
  });
  const list = renderer!.root.findByType('LegendList' as never);
  expect(list.props).toMatchObject({
    horizontal: true,
    estimatedItemSize: width,
    showsHorizontalScrollIndicator: false,
  });
  const [item] = list.props.data;
  expect(list.props.keyExtractor(item)).toBe(item.id);
  act(() => {
    card = create(list.props.renderItem({ item, index: 0 }));
  });
  const target = card!.root.findByProps({
    testID: 'painting-template-sunrise',
    accessibilityRole: 'button',
    accessibilityLabel: 'Sunrise',
  });
  expect(target.props.style.width).toBe(width);
  const view = View as unknown as { prototype: ViewInstance };
  const measure = jest
    .spyOn(view.prototype, 'measureInWindow')
    .mockImplementation((callback) => callback(16, 50, width, 134));
  try {
    act(() => target.props.onPress());
    expect(open).toHaveBeenCalledWith(item.id, { x: 16, y: 50, width, height: 134 });
  } finally {
    measure.mockRestore();
  }
  act(() => {
    card.unmount();
    renderer.unmount();
  });
});
