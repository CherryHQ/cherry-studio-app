import { createRef, type ReactElement } from 'react';
import {
  Platform,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Input } from '../control';

let mockTextFieldState: { disabled: boolean; invalid: boolean; required: boolean } | undefined;

jest.mock('@cherrystudio/app-icons/icons/eye', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/eye-off', () => () => null);

jest.mock('uniwind', () => {
  const variables: Record<string, number | string> = {
    '--color-muted-foreground': 'muted-foreground',
    '--color-selection-highlight': 'selection-highlight',
    '--color-secondary': 'secondary',
    '--ui-text-base--line-height': 24,
  };

  return {
    useCSSVariable: (names: string | string[]) =>
      Array.isArray(names) ? names.map((name) => variables[name]) : variables[names],
  };
});

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  default: () => ({ fontScale: 1, height: 800, scale: 2, width: 400 }),
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: jest.fn(), linear: jest.fn() },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    useSharedValue: (value: number) => ({ get: () => value, set: jest.fn() }),
    withTiming: (value: number) => value,
  };
});

jest.mock('@ui/components/text-field/text-field-context', () => ({
  useTextFieldState: () => mockTextFieldState,
}));

describe('Input', () => {
  let renderer: ReactTestRenderer | undefined;

  function renderInput(element: ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockTextFieldState = undefined;
    jest.restoreAllMocks();
  });

  test('lets a compact number field override the outline minimum height', () => {
    renderInput(
      <Input
        accessibilityLabel="Count"
        className="h-9 min-h-9 w-16 text-center"
        inputMode="numeric"
        value="1"
      />,
    );
    const input = renderer!.root.findByType(TextInput);
    const classes = (input.props.className as string).split(' ');
    expect(classes).toEqual(expect.arrayContaining(['h-9', 'min-h-9', 'w-16', 'text-center']));
    expect(classes).not.toContain('min-h-11');
    expect(input.props.style).toBeUndefined();
  });

  test('uses 44pt rounded-xl outline styling with focus and error rings by default', () => {
    renderInput(<Input accessibilityLabel="Name" onChangeText={jest.fn()} value="Cherry" />);

    const input = renderer!.root.findByType(TextInput);
    expect(input.props.editable).toBe(true);
    expect(input.props.autoCapitalize).toBe('sentences');
    expect(input.props.autoCorrect).toBe(true);
    expect(input.props.className).toBe(
      'min-h-11 rounded-xl border-continuous border bg-card px-3.5 text-(length:--text-base) text-foreground py-0 border-border',
    );
    expect(input.props.className).not.toContain('text-[16px]');

    act(() => input.props.onFocus?.({ nativeEvent: { target: 1 } } as never));
    expect(renderer!.root.findByType(TextInput).props.className).toContain('border-border-strong');

    act(() => input.props.onBlur?.({ nativeEvent: { target: 1 } } as never));
    expect(renderer!.root.findByType(TextInput).props.className).toContain('border-border');
  });

  test('keeps bare fields unframed and forwards the native ref and theme colors', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const ref = createRef<TextInputInstance>();
    renderInput(
      <Input
        ref={ref}
        accessibilityLabel="Name"
        className="border-b text-center"
        invalid
        value=""
        variant="bare"
      />,
    );

    expect(renderer!.root.findByType(TextInput).props).toMatchObject({
      className: 'border-b text-center',
      cursorColor: 'muted-foreground',
      editable: true,
      placeholderTextColor: 'muted-foreground',
      selectionColor: 'selection-highlight',
      selectionHandleColor: 'muted-foreground',
    });
    expect(ref.current?.focus).toEqual(expect.any(Function));
  });

  describe.each(['outline', 'bare'] as const)('%s input', (variant) => {
    test.each([
      { disabled: true, readOnly: false },
      { disabled: true, editable: true },
      { readOnly: true },
      { editable: false },
      { editable: false, readOnly: false },
    ])('prevents editing and native autofocus with %j', (props) => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      renderInput(
        <Input {...props} accessibilityLabel="Name" autoFocus value="" variant={variant} />,
      );

      const input = renderer!.root.findByType(TextInput);
      expect(input.props).toMatchObject({ editable: false, autoFocus: false });
      expect(input.props.readOnly).toBeUndefined();
    });

    test('does not schedule Android autofocus after layout when read-only', () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      renderInput(
        <Input accessibilityLabel="Name" autoFocus readOnly value="" variant={variant} />,
      );
      const frame = jest.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);

      act(() => {
        renderer!.root.findByType(TextInput).props.onLayout({
          nativeEvent: { layout: { height: 44, width: 320, x: 0, y: 0 } },
        });
      });
      expect(frame).not.toHaveBeenCalled();
    });
  });

  test('inherits disabled opacity-40 and editing restrictions from enclosing TextField', () => {
    mockTextFieldState = { disabled: true, invalid: true, required: false };
    renderInput(<Input accessibilityLabel="Password" editable value="secret" />);

    const input = renderer!.root.findByType(TextInput);
    expect(input.props.editable).toBe(false);
    expect(input.props.accessibilityState).toEqual({ disabled: true });
    expect(input.props.className).toContain('opacity-40');
    expect(input.props.className).toContain('border-error');
  });

  test.each([
    ['android', 'selection-highlight'],
    ['ios', 'muted-foreground'],
    ['web', 'secondary'],
  ] as const)('uses %s text selection colors from the theme', (platform, expected) => {
    jest.replaceProperty(Platform, 'OS', platform);
    renderInput(<Input accessibilityLabel="Name" onChangeText={jest.fn()} value="Cherry" />);
    const { cursorColor, selectionColor, selectionHandleColor } =
      renderer!.root.findByType(TextInput).props;

    expect(selectionColor).toBe(expected);
    expect(selectionHandleColor).toBe('muted-foreground');
    expect(cursorColor).toBe('muted-foreground');
  });

  test('uses a fixed four-line adaptive viewport for multiline input by default', () => {
    renderInput(
      <Input
        accessibilityLabel="Description"
        multiline
        onChangeText={jest.fn()}
        value={'First line\nSecond line'}
      />,
    );

    const input = renderer!.root.findByType(TextInput);
    expect(input.props.multiline).toBe(true);
    expect(input.props.scrollEnabled).toBe(true);
    expect(input.props.className).toContain('py-2.5');
    expect(input.props.className).toContain('min-h-11');
    expect(input.props.style).toEqual([{ height: 112 }, undefined]);
  });

  test.each([
    ['autoGrow', false],
    ['fill', true],
  ] as const)('lets layout set multiline height in %s mode', (mode, scrollEnabled) => {
    const style = { minHeight: 48 };
    renderInput(
      <Input
        accessibilityLabel="Description"
        multiline
        multilineMode={mode}
        style={style}
        value=""
        variant="bare"
      />,
    );
    const input = renderer!.root.findByType(TextInput);
    expect(input.props.style).toEqual(style);
    expect(input.props.scrollEnabled).toBe(scrollEnabled);
    expect(input.props.textAlignVertical).toBe('top');
  });

  test('starts a password hidden, clips input, toggles visibility, and blurs when requested', () => {
    const onBlur = jest.fn();
    const onFocus = jest.fn();
    const blurEvent = { nativeEvent: { target: 1 } } as Parameters<
      NonNullable<TextInputProps['onBlur']>
    >[0];
    const focusEvent = { nativeEvent: { target: 1 } } as Parameters<
      NonNullable<TextInputProps['onFocus']>
    >[0];
    const ref = createRef<TextInputInstance>();

    renderInput(
      <Input
        ref={ref}
        accessibilityLabel="API key"
        blurOnVisibilityToggle
        onBlur={onBlur}
        onChangeText={jest.fn()}
        onFocus={onFocus}
        type="password"
        value="a-very-long-secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    const input = renderer!.root.findByType(TextInput);
    const toggle = renderer!.root.findByProps({ accessibilityRole: 'button' });
    const inputClip = renderer!.root.findByProps({
      className: 'min-w-0 flex-1 overflow-hidden',
    });

    expect(ref.current).not.toBeNull();
    expect(inputClip.findAllByType(TextInput)).toHaveLength(1);
    expect(input.props.secureTextEntry).toBe(true);
    expect(input.props.selection).toEqual({ end: 0, start: 0 });
    expect(toggle.props.accessibilityLabel).toBe('Show API key');

    act(() => input.props.onFocus?.(focusEvent));
    expect(onFocus).toHaveBeenCalledWith(focusEvent);
    expect(renderer!.root.findByType(TextInput).props.selection).toBeUndefined();

    act(() => input.props.onBlur?.(blurEvent));
    expect(onBlur).toHaveBeenCalledWith(blurEvent);
    expect(renderer!.root.findByType(TextInput).props.selection).toEqual({ end: 0, start: 0 });

    const blurSpy = jest.spyOn(ref.current!, 'blur');
    act(() => toggle.props.onPress());
    expect(blurSpy).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findByType(TextInput).props.secureTextEntry).toBe(false);
    expect(
      renderer!.root.findByProps({ accessibilityRole: 'button' }).props.accessibilityLabel,
    ).toBe('Hide API key');
  });

  test('inherits password disabled/invalid state from enclosing TextField', () => {
    mockTextFieldState = { disabled: true, invalid: true, required: false };

    renderInput(
      <Input
        accessibilityLabel="API key"
        onChangeText={jest.fn()}
        type="password"
        value="secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    const wrapper = renderer!.root
      .findAllByType(View)
      .find(
        (node) =>
          typeof node.props.className === 'string' && node.props.className.includes('min-h-11'),
      )!;
    expect(wrapper.props.className).toContain('border-error');
    expect(wrapper.props.className).toContain('opacity-40');
    expect(renderer!.root.findByType(TextInput).props.editable).toBe(false);
    const toggle = renderer!.root.findByProps({ accessibilityRole: 'button' });
    expect(toggle.props.disabled).toBe(true);
    expect(toggle.props.className).not.toContain('opacity-40');
  });

  test('defers Android autoFocus off native attach while keeping ref forwarding intact', () => {
    const originalPlatformOS = Platform.OS;
    let frameCallback: FrameRequestCallback | undefined;
    const rafSpy = jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        frameCallback = callback;
        return 1;
      });
    const cancelRafSpy = jest
      .spyOn(globalThis, 'cancelAnimationFrame')
      .mockImplementation(() => {});
    const ref = createRef<TextInputInstance>();

    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    try {
      renderInput(
        <Input
          ref={ref}
          accessibilityLabel="API key"
          autoFocus
          onChangeText={jest.fn()}
          value=""
        />,
      );

      const input = renderer!.root.findByType(TextInput);
      const focusSpy = jest.fn();
      ref.current!.focus = focusSpy;
      expect(ref.current).not.toBeNull();
      expect(input.props.autoFocus).toBe(false);
      expect(focusSpy).not.toHaveBeenCalled();

      act(() => {
        input.props.onLayout({ nativeEvent: { layout: { height: 44, width: 320, x: 0, y: 0 } } });
      });
      act(() => frameCallback?.(16));
      expect(focusSpy).toHaveBeenCalledTimes(1);
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    }
  });
});
