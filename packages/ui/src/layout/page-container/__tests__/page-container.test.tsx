import { PAGE_GUTTER_CLASSES, PageContainer } from '@cherrystudio/ui/layout';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

it.each([
  ['none', ''],
  ['compact', 'px-3'],
  ['default', 'px-4'],
  ['wide', 'px-6'],
] as const)('applies the %s gutter without changing vertical spacing', (gutter, expected) => {
  act(() => {
    renderer = create(<PageContainer gutter={gutter} />);
  });

  expect(PAGE_GUTTER_CLASSES[gutter]).toBe(expected);
  expect(renderer.root.findByType(View).props.className).toBe(expected);
});

it('centers a bounded column independently of its gutter and vertical fill', () => {
  act(() => {
    renderer = create(<PageContainer flex gutter="none" maxWidth="gallery" />);
  });
  expect(renderer.root.findByType(View).props.className).toBe('flex-1 mx-auto w-full max-w-220');
});

it('uses the default gutter and only fills the available space when requested', () => {
  act(() => {
    renderer = create(<PageContainer />);
  });
  expect(renderer.root.findByType(View).props.className).toBe('px-4');

  act(() => {
    renderer.update(
      <PageContainer className="gap-2" flex style={{ maxWidth: 480 }} testID="page">
        <View testID="content" />
      </PageContainer>,
    );
  });
  const page = renderer.root.findAllByType(View)[0];
  expect(page.props).toMatchObject({
    className: 'px-4 flex-1 gap-2',
    style: { maxWidth: 480 },
    testID: 'page',
  });
  expect(page.findByProps({ testID: 'content' })).toBeDefined();
});
