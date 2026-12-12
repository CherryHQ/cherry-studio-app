import { CONTENT_WIDTH_CLASSES } from '@cherrystudio/ui/layout';
import { ScrollView, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FormPage, type FormPageProps } from '../FormPage';

let mockBottom = 0;
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 52 }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: mockBottom }),
}));
jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

describe('FormPage', () => {
  let renderer: ReactTestRenderer;

  afterEach(() => {
    act(() => renderer.unmount());
  });

  function renderPage(bottom: number, props: Omit<FormPageProps, 'children'>) {
    mockBottom = bottom;
    act(() => {
      renderer = create(
        <FormPage {...props}>
          <Text>Field</Text>
        </FormPage>,
      );
    });
    return renderer.root;
  }

  it('leaves room for both the safe area and the dock inside the page background', () => {
    const root = renderPage(34, {
      background: 'page',
      bottomClearance: 60,
      contentContainerClassName: `mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-8 px-6 py-6`,
      scrollProps: { testID: 'plugin-form' },
    });
    const keyboard = root.findByProps({ behavior: 'padding' });
    expect(keyboard.props.keyboardVerticalOffset).toBe(52);
    const page = keyboard.findByProps({ className: 'flex-1 bg-background' });
    const scroll = page.findByType(ScrollView);
    expect(scroll.props).toMatchObject({
      className: 'flex-1',
      contentContainerClassName: 'mx-auto w-full max-w-180 gap-8 px-6 py-6',
      contentContainerStyle: { paddingBottom: 118 },
      keyboardDismissMode: 'on-drag',
      keyboardShouldPersistTaps: 'handled',
      testID: 'plugin-form',
    });
    expect(scroll.props.contentInsetAdjustmentBehavior).toBeUndefined();
  });

  it('keeps the header outside keyboard avoidance and applies the safe area once', () => {
    const root = renderPage(34, {
      header: <Text>Header</Text>,
      contentContainerClassName: 'flex-grow gap-6 px-6 py-6',
      scrollProps: { contentInsetAdjustmentBehavior: 'never', testID: 'skill-form' },
    });
    const keyboard = root.findByProps({ behavior: 'padding' });
    expect(root.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Header',
      'Field',
    ]);
    expect(keyboard.findByType(Text).props.children).toBe('Field');
    expect(keyboard.findByType(ScrollView).props).toMatchObject({
      className: 'flex-1 bg-background',
      contentContainerClassName: 'flex-grow gap-6 px-6 py-6',
      contentContainerStyle: { paddingBottom: 58 },
      contentInsetAdjustmentBehavior: 'never',
      testID: 'skill-form',
    });
  });

  it.each([
    [0, 16],
    [34, 34],
  ])('moves bottom spacing to the fixed actions for a safe area of %i', (bottom, paddingBottom) => {
    const root = renderPage(bottom, {
      bottomClearance: 60,
      contentContainerClassName: 'px-6 py-6',
      footer: <Text>Save</Text>,
    });
    const keyboard = root.findByProps({ behavior: 'padding' });
    const scroll = keyboard.findByType(ScrollView);
    expect(scroll.props.contentContainerStyle).toBeUndefined();
    expect(scroll.findByType(Text).props.children).toBe('Field');
    const footer = keyboard.findByProps({
      className: 'gap-3 border-t border-border-subtle bg-background px-6 pt-4',
    });
    expect(footer.props.style).toEqual({ paddingBottom });
    expect(footer.findByType(Text).props.children).toBe('Save');
  });
});
