import { Platform, ScrollView, Text } from 'react-native';
import {
  type FocusedInputHandler,
  KeyboardAwareScrollView,
  type KeyboardHandler,
} from 'react-native-keyboard-controller';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FormPage, type FormPageProps } from '../FormPage';

let mockBottom = 0;
let mockKeyboard: KeyboardHandler;
let mockFocus: FocusedInputHandler;
const mockOffset = { value: 0 };
const mockSize = { value: { height: 1600 } };
const mockScrollTo = jest.fn();

// Exercise the installed controller's scroll decisions, supplying just the native measurements
// and keyboard events. Its default Jest adapter replaces the entire controller with ScrollView.
jest.mock('react-native-keyboard-controller', () => ({
  ...jest.requireActual('react-native-keyboard-controller/jest'),
  KeyboardAwareScrollView: jest.requireActual(
    'react-native-keyboard-controller/src/components/KeyboardAwareScrollView',
  ).default,
}));
jest.mock('react-native-keyboard-controller/src/hooks', () => ({
  useWindowDimensions: () => ({ height: 800 }),
  useKeyboardHandler: (handlers: KeyboardHandler) => {
    mockKeyboard = handlers;
  },
  useFocusedInputHandler: (handlers: FocusedInputHandler) => {
    mockFocus = handlers;
  },
  useReanimatedFocusedInput: () => ({
    input: {
      value: { target: 7, parentScrollViewTarget: 3, layout: { absoluteY: 480, height: 112 } },
    },
    update: jest.fn(),
  }),
}));
jest.mock('react-native-keyboard-controller/src/utils/findNodeHandle', () => ({
  findNodeHandle: () => 3,
}));
jest.mock('react-native-keyboard-controller/src/components/hooks/useScrollState', () => () => ({
  offset: mockOffset,
  layout: { value: { height: 600 } },
  size: mockSize,
}));
jest.mock(
  'react-native-keyboard-controller/src/components/ScrollViewWithBottomPadding',
  () => jest.requireActual('react-native').View,
);
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  scrollTo: (_ref: unknown, _x: number, y: number) => mockScrollTo(y),
}));

jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 52 }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: mockBottom }),
}));
describe('FormPage', () => {
  let renderer: ReactTestRenderer;
  const platform = Platform.OS;

  beforeAll(() => {
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  afterEach(() => {
    mockOffset.value = 0;
    mockScrollTo.mockClear();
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

  function fixedActions() {
    return renderer.root.findByProps({
      className: 'gap-3 border-t border-border-subtle bg-background px-6 pt-4',
    });
  }

  it('leaves room for both the safe area and the dock inside the page background', () => {
    const root = renderPage(34, {
      layout: 'column',
      bottomClearance: 60,
      testID: 'plugin-form',
    });
    const page = root.findByProps({ className: 'flex-1 bg-background' });
    const scroll = page.findByType(KeyboardAwareScrollView);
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
    const scroll = root.findByType(KeyboardAwareScrollView);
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
    const scroll = root.findByType(KeyboardAwareScrollView);
    expect(scroll.props.contentContainerStyle).toBeUndefined();
    expect(scroll.findByType(Text).props.children).toBe('Field');
    const footer = fixedActions();
    expect(footer.props.style).toEqual({ paddingBottom });
    expect(footer.findByType(Text).props.children).toBe('Save');
    expect(root.findAllByProps({ behavior: 'padding' })).toHaveLength(0);
    for (const height of [99, 132]) {
      act(() => footer.parent!.props.onLayout({ nativeEvent: { layout: { height } } }));
      expect(scroll.props.bottomOffset).toBe(height + 16);
    }
  });

  function dragToDismiss(contentHeight: number, footerHeight: number) {
    mockSize.value.height = contentHeight;
    renderPage(34, { footer: footerHeight ? <Text>Save</Text> : null });
    if (footerHeight) {
      const actions = fixedActions();
      act(() =>
        actions.parent!.props.onLayout({ nativeEvent: { layout: { height: footerHeight } } }),
      );
    }
    const caret = { x: 0, y: 72, position: 9 };
    const open = { target: 7, height: 300, duration: 250, progress: 1 };
    mockFocus.onSelectionChange!({ target: 7, selection: { start: caret, end: caret } });
    mockKeyboard.onStart!(open);
    mockKeyboard.onMove!(open);
    mockKeyboard.onEnd!(open);
    // The caret clears both the measured footer and the keyboard by 16 points.
    const shifted = 480 + caret.y - (800 - open.height - footerHeight - 16);
    expect(mockScrollTo).toHaveBeenLastCalledWith(shifted);

    mockOffset.value = shifted + 40;
    mockScrollTo.mockClear();
    const close = { ...open, target: -1, height: 0, progress: 0 };
    mockKeyboard.onStart!(close);
    mockKeyboard.onMove!({ ...close, height: 150, progress: 0.5 });
    mockKeyboard.onMove!(close);
    mockKeyboard.onEnd!(close);
  }

  it.each([0, 100])('respects the drag while hiding the keyboard with a %i pt footer', (height) => {
    dragToDismiss(1600, height);
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  it('still retracts the extra keyboard space on a short form', () => {
    dragToDismiss(640, 100);
    expect(mockScrollTo).toHaveBeenLastCalledWith(640 - 600);
  });

  it('preserves the Android resized viewport and its native header offset', () => {
    Platform.OS = 'android';
    const root = renderPage(24, { footer: <Text>Save</Text> });
    const keyboard = root.findByProps({ behavior: 'padding' });
    expect(keyboard.props.keyboardVerticalOffset).toBe(52);
    expect(keyboard.findByType(ScrollView).props.bottomOffset).toBeUndefined();
    expect(keyboard.findAllByType(KeyboardAwareScrollView)).toHaveLength(0);
    expect(keyboard.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Field',
      'Save',
    ]);
  });
});
