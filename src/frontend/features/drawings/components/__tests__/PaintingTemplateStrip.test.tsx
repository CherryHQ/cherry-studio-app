import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { takePaintingTemplateOrigin } from '../../utils/paintingTemplateOrigin';
import { PaintingTemplateStrip } from '../PaintingTemplateStrip';

const mockPush = jest.fn();
let mockWindowClass = 'compact';
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => ({
  Gallery: { Strip: 'Strip' },
  ContentState: { Error: () => null },
}));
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

  act(() => {
    renderer = create(<PaintingTemplateStrip />);
  });
  const strip = renderer!.root.findByType('Strip' as never);
  const [item] = strip.props.items;
  expect(strip.props.wide).toBe(windowClass === 'wide');
  expect(strip.props.getTestID(item)).toBe('painting-template-sunrise');
  const origin = { x: 16, y: 50, width, height: 134 };
  act(() => strip.props.onOpen(item.id, origin));
  expect(takePaintingTemplateOrigin(item.id)).toEqual({ ...origin, templateId: item.id });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/drawings/templates',
    params: { templateId: item.id },
  });
  act(() => {
    renderer.unmount();
  });
});
