import { createRef, type ReactElement } from 'react';
import { Platform, TextInput, type TextInputProps, type TextInputInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Input } from '../input';

const mockNativeInputNode = { blur: jest.fn(), focus: jest.fn() };
let mockTextFieldState: { disabled: boolean; invalid: boolean; required: boolean } | undefined;

jest.mock('@cherrystudio/app-icons/icons/eye', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/eye-off', () => () => null);

jest.mock('heroui-native/hooks', () => ({
  useIsOnSurface: () => false,
}));

jest.mock('heroui-native/utils', () => ({
  cn: jest.requireActual('tailwind-merge').twMerge,
}));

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

jest.mock('heroui-native/input', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');

  return {
    Input: React.forwardRef(function HeroInput(props: object, ref: React.ForwardedRef<unknown>) {
      React.useImperativeHandle(ref, () => mockNativeInputNode, []);
      return React.createElement('hero-input', { ...props, mockComponent: 'hero-input' });
    }),
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

jest.mock('react-native-reanimated', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');

  return {
    default: {
      View: ({ children }: { children?: React.ReactNode }) =>
        React.createElement('animated-view', undefined, children),
    },
    Easing: { bezier: jest.fn(), linear: jest.fn() },
    ReduceMotion: { System: 'system' },
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: number) => ({ get: () => value, set: jest.fn() }),
    withTiming: (value: number) => value,
  };
});

jest.mock('../../button', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');

  return {
    Button: (props: object) => React.createElement('button', props),
  };
});

jest.mock('../../text-field/text-field-context', () => ({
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
    mockNativeInputNode.blur.mockClear();
    mockNativeInputNode.focus.mockClear();
    mockTextFieldState = undefined;
    jest.restoreAllMocks();
  });

  test('lets a compact number field override the outline minimum height', () => {
    renderInput(
      <Input
        accessibilityLabel="Count"
        inputMode="numeric"
        className="h-9 min-h-9 w-16 text-center"
        value="1"
      />,
    );
    const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });
    const classes = input.props.className.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['h-9', 'min-h-9', 'w-16', 'text-center']));
    expect(classes).not.toContain('min-h-10');
    expect(input.props.style).toBeUndefined();
  });

  test('uses the HeroUI outline by default', () => {
    act(() => {
      renderer = create(
        <Input accessibilityLabel="Name" onChangeText={jest.fn()} value="Cherry" />,
      );
    });

    const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });

    expect(input.props.isDisabled).toBe(false);
    expect(input.props.editable).toBe(true);
    expect(input.props.isInvalid).toBeUndefined();
    expect(input.props.autoCapitalize).toBe('sentences');
    expect(input.props.autoCorrect).toBe(true);
    expect(input.props.className).toBe(
      'min-h-10 rounded-lg border border-border py-0 text-(length:--text-base) shadow-none ios:shadow-none ios:focus:outline-transparent android:border-border android:shadow-none android:[elevation:0] android:focus:border-border',
    );
    expect(input.props.className).not.toContain('text-[16px]');

    act(() => {
      renderer!.update(<Input accessibilityLabel="Name" onChangeText={jest.fn()} value="" />);
    });
    expect(input.props.className).not.toContain('ios:pt-');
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
    function findInput() {
      return variant === 'bare'
        ? renderer!.root.findByType(TextInput)
        : renderer!.root.findByProps({ mockComponent: 'hero-input' });
    }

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

      const input = findInput();
      expect(input.props).toMatchObject({ editable: false, autoFocus: false });
      expect(input.props.readOnly).toBeUndefined();
      if (variant === 'outline') {
        expect(input.props.isDisabled).toBe(props.disabled ?? false);
      }
    });

    test('does not schedule Android autofocus after layout when read-only', () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      renderInput(
        <Input accessibilityLabel="Name" autoFocus readOnly value="" variant={variant} />,
      );
      const frame = jest.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);

      act(() => {
        findInput().props.onLayout({
          nativeEvent: { layout: { height: 44, width: 320, x: 0, y: 0 } },
        });
      });
      expect(frame).not.toHaveBeenCalled();
    });
  });

  test('inherits disabled styling and editing restrictions from the enclosing text field', () => {
    mockTextFieldState = { disabled: true, invalid: false, required: false };
    renderInput(<Input accessibilityLabel="Name" editable value="" />);

    expect(renderer!.root.findByProps({ mockComponent: 'hero-input' }).props).toMatchObject({
      editable: false,
      isDisabled: true,
    });
  });

  test('keeps bare selection colors while respecting disabled state and placeholder tint', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockTextFieldState = { disabled: true, invalid: false, required: false };
    const overrides = { cursorColor: 'red', selectionColor: 'blue', selectionHandleColor: 'green' };
    renderInput(
      <Input
        {...overrides}
        accessibilityLabel="Name"
        editable
        placeholderTextColor="gray"
        value=""
        variant="bare"
      />,
    );
    expect(renderer!.root.findByType(TextInput).props).toMatchObject({
      editable: false,
      placeholderTextColor: 'gray',
      cursorColor: 'muted-foreground',
      selectionColor: 'selection-highlight',
      selectionHandleColor: 'muted-foreground',
    });
  });

  test.each([
    ['android', 'selection-highlight'],
    ['ios', 'muted-foreground'],
    ['web', 'secondary'],
  ] as const)('uses %s text selection colors from the theme', (platform, expected) => {
    jest.replaceProperty(Platform, 'OS', platform);
    renderInput(<Input accessibilityLabel="Name" onChangeText={jest.fn()} value="Cherry" />);
    const { cursorColor, selectionColor, selectionHandleColor } = renderer!.root.findByProps({
      mockComponent: 'hero-input',
    }).props;

    expect(selectionColor).toBe(expected);
    expect(selectionHandleColor).toBe('muted-foreground');
    expect(cursorColor).toBe('muted-foreground');
  });

  test('maps shared validation state to HeroUI', () => {
    act(() => {
      renderer = create(
        <Input
          accessibilityLabel="Password"
          disabled
          invalid
          onChangeText={jest.fn()}
          value="secret"
        />,
      );
    });

    const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });

    expect(input.props.isDisabled).toBe(true);
    expect(input.props.isInvalid).toBe(true);
    expect(input.props.className).toContain('border-error');
    expect(input.props.className).toContain('ios:outline-error');
    expect(input.props.className).not.toContain('destructive');
  });

  test('uses a fixed four-line adaptive viewport for multiline input by default', () => {
    act(() => {
      renderer = create(
        <Input
          accessibilityLabel="Description"
          multiline
          onChangeText={jest.fn()}
          value={'First line\nSecond line'}
        />,
      );
    });

    const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });

    expect(input.props.multiline).toBe(true);
    expect(input.props.scrollEnabled).toBe(true);
    expect(input.props.className).toContain('py-2');
    expect(input.props.className).toContain('min-h-10');
    expect(input.props.className).toContain('text-base');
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

  test('starts a password hidden and toggles its visibility action', () => {
    renderInput(
      <Input
        accessibilityLabel="API key"
        onChangeText={jest.fn()}
        type="password"
        value="secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });
    const button = renderer!.root.findByType('button');

    expect(input.props.secureTextEntry).toBe(true);
    expect(button.props.accessibilityLabel).toBe('Show API key');

    act(() => button.props.onPress());

    expect(input.props.secureTextEntry).toBe(false);
    expect(button.props.accessibilityLabel).toBe('Hide API key');
  });

  test('shows the start while a password is blurred and releases selection while focused', () => {
    const onBlur = jest.fn();
    const onFocus = jest.fn();
    const blurEvent = { nativeEvent: { target: 1 } } as Parameters<
      NonNullable<TextInputProps['onBlur']>
    >[0];
    const focusEvent = { nativeEvent: { target: 1 } } as Parameters<
      NonNullable<TextInputProps['onFocus']>
    >[0];

    renderInput(
      <Input
        accessibilityLabel="API key"
        onBlur={onBlur}
        onChangeText={jest.fn()}
        onFocus={onFocus}
        selectTextOnFocus
        type="password"
        value="a-very-long-secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });
    expect(input.props.selection).toEqual({ end: 0, start: 0 });

    act(() => input.props.onFocus(focusEvent));

    expect(onFocus).toHaveBeenCalledWith(focusEvent);
    expect(input.props.selection).toBeUndefined();

    act(() => input.props.onBlur(blurEvent));

    expect(onBlur).toHaveBeenCalledWith(blurEvent);
    expect(input.props.selection).toEqual({ end: 0, start: 0 });
  });

  test('clips password text before the trailing visibility action', () => {
    renderInput(
      <Input
        accessibilityLabel="API key"
        onChangeText={jest.fn()}
        type="password"
        value="a-very-long-secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    const inputClip = renderer!.root.findByProps({
      className: 'min-w-0 flex-1 overflow-hidden',
    });

    expect(inputClip.findAllByProps({ mockComponent: 'hero-input' })).toHaveLength(1);
    expect(inputClip.findAllByType('button')).toHaveLength(0);
  });

  test('disables the password visibility action with the field', () => {
    renderInput(
      <Input
        accessibilityLabel="API key"
        disabled
        onChangeText={jest.fn()}
        type="password"
        value="secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    expect(renderer!.root.findByProps({ mockComponent: 'hero-input' }).props.isDisabled).toBe(true);
    expect(renderer!.root.findByType('button').props.disabled).toBe(true);
  });

  test('inherits neutral password state from the enclosing text field', () => {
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

    expect(renderer!.root.findByProps({ mockComponent: 'hero-input' }).props).toMatchObject({
      isDisabled: true,
      isInvalid: true,
    });
    expect(renderer!.root.findByType('button').props.disabled).toBe(true);
  });

  test('blurs a password before toggling when requested', () => {
    renderInput(
      <Input
        accessibilityLabel="API key"
        blurOnVisibilityToggle
        onChangeText={jest.fn()}
        type="password"
        value="secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    act(() => renderer!.root.findByType('button').props.onPress());

    expect(mockNativeInputNode.blur).toHaveBeenCalledTimes(1);
  });

  test('forwards a password ref to the native input', () => {
    const ref = createRef<TextInputInstance>();

    renderInput(
      <Input
        ref={ref}
        accessibilityLabel="API key"
        onChangeText={jest.fn()}
        type="password"
        value="secret"
        visibilityAccessibilityLabels={{ hide: 'Hide API key', show: 'Show API key' }}
      />,
    );

    expect(ref.current).toBe(mockNativeInputNode);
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

      const input = renderer!.root.findByProps({ mockComponent: 'hero-input' });
      expect(ref.current).toBe(mockNativeInputNode);
      expect(input.props.autoFocus).toBe(false);
      expect(mockNativeInputNode.focus).not.toHaveBeenCalled();

      act(() => {
        input.props.onLayout({ nativeEvent: { layout: { height: 44, width: 320, x: 0, y: 0 } } });
      });
      act(() => frameCallback?.(16));
      expect(mockNativeInputNode.focus).toHaveBeenCalledTimes(1);
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    }
  });
});
