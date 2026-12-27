import { Platform, ScrollView, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FormPage, type FormPageProps } from '../FormPage';

let mockBottom = 0;
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 52 }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: mockBottom }),
}));
describe('FormPage', () => {
  let renderer: ReactTestRenderer;
  const platform = Platform.OS;

  afterEach(() => {
    Platform.OS = platform;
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
      layout: 'column',
      bottomClearance: 60,
      testID: 'plugin-form',
    });
    const page = root.findByProps({ className: 'flex-1 bg-background' });
    const scroll = page.findByType(ScrollView);
    expect(scroll.props).toMatchObject({
      className: 'flex-1',
      contentContainerClassName: 'mx-auto w-full max-w-180 gap-8 px-6 py-6',
      contentContainerStyle: { paddingBottom: 118 },
      bottomOffset: 16,
      keyboardDismissMode: 'on-drag',
      keyboardShouldPersistTaps: 'handled',
      testID: 'plugin-form',
    });
    expect(scroll.props.contentInsetAdjustmentBehavior).toBeUndefined();
  });

  it('keeps the header outside keyboard avoidance and applies the safe area once', () => {
    const root = renderPage(34, {
      header: <Text>Header</Text>,
      testID: 'skill-form',
    });
    const scroll = root.findByType(ScrollView);
    expect(root.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Header',
      'Field',
    ]);
    expect(scroll.findByType(Text).props.children).toBe('Field');
    expect(scroll.props).toMatchObject({
      className: 'flex-1 bg-background',
      contentContainerClassName: 'flex-grow gap-6 px-6 py-6',
      contentContainerStyle: { paddingBottom: 58 },
      bottomOffset: 16,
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
      footer: <Text>Save</Text>,
    });
    const scroll = root.findByType(ScrollView);
    expect(scroll.props.contentContainerStyle).toBeUndefined();
    expect(scroll.findByType(Text).props.children).toBe('Field');
    const footer = root.findByProps({
      className: 'gap-3 border-t border-border-subtle bg-background px-6 pt-4',
    });
    expect(footer.props.style).toEqual({ paddingBottom });
    expect(footer.findByType(Text).props.children).toBe('Save');
    expect(root.findAllByProps({ behavior: 'padding' })).toHaveLength(0);
    for (const height of [99, 132]) {
      act(() => footer.parent!.props.onLayout({ nativeEvent: { layout: { height } } }));
      expect(scroll.props.bottomOffset).toBe(height + 16);
    }
  });

  it('preserves the Android resized viewport and its native header offset', () => {
    Platform.OS = 'android';
    const root = renderPage(24, { footer: <Text>Save</Text> });
    const keyboard = root.findByProps({ behavior: 'padding' });
    expect(keyboard.props.keyboardVerticalOffset).toBe(52);
    expect(keyboard.findByType(ScrollView).props.bottomOffset).toBeUndefined();
    expect(keyboard.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Field',
      'Save',
    ]);
  });
});
