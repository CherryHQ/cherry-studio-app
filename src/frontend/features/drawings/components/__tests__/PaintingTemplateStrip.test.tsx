import { View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { takePaintingTemplateOrigin } from '../../utils/paintingTemplateOrigin';
import { PaintingTemplateStrip } from '../PaintingTemplateStrip';

const mockPush = jest.fn();
let mockWindowClass = 'compact';
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => ({
  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  Image: 'Image',
  TactilePressable: 'TactilePressable',
}));
jest.mock('@legendapp/list/react-native', () => ({ LegendList: 'LegendList' }));
jest.mock('@/frontend/appShell/layout', () => ({
  useFoldRegion: () => undefined,
  useWindowClass: () => mockWindowClass,
}));
jest.mock('../../hooks/usePaintingTemplates', () => ({
  usePaintingTemplates: () => ({ data: [{ id: 'sunrise', preview: 1, title: 'Sunrise' }] }),
}));

it.each([
  ['compact', 100],
  ['wide', 132],
] as const)('opens the tapped template at the %s card width', (windowClass, width) => {
  mockWindowClass = windowClass;
  mockPush.mockClear();
  let renderer: ReactTestRenderer;
  let card: ReactTestRenderer;
  act(() => {
    renderer = create(<PaintingTemplateStrip />);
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
  const target = card!.root.findByProps({ testID: 'painting-template-sunrise' });
  expect(target.props.style.width).toBe(width);
  const view = View as unknown as { prototype: ViewInstance };
  const measure = jest
    .spyOn(view.prototype, 'measureInWindow')
    .mockImplementation((callback) => callback(16, 50, width, 134));
  try {
    act(() => target.props.onPress());
    expect(takePaintingTemplateOrigin(item.id)).toEqual({
      x: 16,
      y: 50,
      width,
      height: 134,
      templateId: item.id,
    });
  } finally {
    measure.mockRestore();
  }
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/drawings/templates',
    params: { templateId: item.id },
  });
  act(() => {
    card.unmount();
    renderer.unmount();
  });
});
