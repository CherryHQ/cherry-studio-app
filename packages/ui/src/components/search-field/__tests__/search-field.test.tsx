import { Platform, TextInput, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SearchField } from '../search-field';

jest.mock('uniwind', () => ({
  ...jest.requireActual('uniwind'),
  useCSSVariable: (names: string[]) => names,
}));

function MockIcon() {
  return <View testID="custom-leading-icon" />;
}

describe('SearchField', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  function findGroup(tree: ReactTestRenderer) {
    return tree.root.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('min-h-11') &&
        node.props.className.includes('rounded-full'),
    );
  }

  test('renders pure CherryUI search anatomy with surface defaults and focus border', () => {
    const onChangeText = jest.fn();

    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search providers"
          clearAccessibilityLabel="Clear"
          onChangeText={onChangeText}
          placeholder="Search"
          testID="provider-search"
          value="Cherry"
        />,
      );
    });

    const input = renderer!.root.findByType(TextInput);
    const group = findGroup(renderer!);

    expect(input.props).toMatchObject({
      accessibilityLabel: 'Search providers',
      accessibilityState: { disabled: false },
      autoCapitalize: 'none',
      autoCorrect: false,
      autoFocus: false,
      editable: true,
      placeholder: 'Search',
      returnKeyType: 'search',
      testID: 'provider-search',
      value: 'Cherry',
    });
    expect(input.props.className).not.toContain('text-[16px]');
    expect(input.props.style).toEqual({
      includeFontPadding: false,
      textAlignVertical: 'center',
      verticalAlign: 'middle',
    });

    expect(group.props.className).toContain(
      'min-h-11 rounded-full border border-transparent bg-card shadow-xs dark:border-border-subtle',
    );
    expect(group.props.className).not.toContain('border-border-strong');

    act(() => input.props.onFocus?.({ nativeEvent: { target: 1 } } as never));
    expect(findGroup(renderer!).props.className).toContain('border-border-strong');
    expect(findGroup(renderer!).props.className).not.toContain('dark:border-border-subtle');

    act(() => input.props.onBlur?.({ nativeEvent: { target: 1 } } as never));
    expect(findGroup(renderer!).props.className).not.toContain('border-border-strong');
    expect(findGroup(renderer!).props.className).toContain('dark:border-border-subtle');

    act(() => input.props.onChangeText('Studio'));
    expect(onChangeText).toHaveBeenCalledWith('Studio');

    const focusPressable = renderer!.root
      .findAll(
        (node) =>
          node.props.accessible === false &&
          node.props.focusable === false &&
          typeof node.props.onPress === 'function',
      )
      .at(-1)!;
    const focusSpy = jest.fn();
    input.props.ref.current.focus = focusSpy;
    act(() => focusPressable.props.onPress());
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['android', '--color-selection-highlight'],
    ['ios', '--color-muted-foreground'],
    ['web', '--color-secondary'],
  ] as const)(
    'uses the shared %s selection colors without changing the cursor or handles',
    (platform, selectionColor) => {
      jest.replaceProperty(Platform, 'OS', platform);
      act(() => {
        renderer = create(
          <SearchField
            accessibilityLabel="Search"
            clearAccessibilityLabel="Clear"
            onChangeText={jest.fn()}
            value="Cherry"
          />,
        );
      });
      expect(renderer!.root.findByType(TextInput).props).toMatchObject({
        cursorColor: '--color-muted-foreground',
        placeholderTextColor: '--color-muted-foreground',
        selectionColor,
        selectionHandleColor: '--color-muted-foreground',
      });
    },
  );

  test('renders subtle variant as a 44pt capsule with focus indicator', () => {
    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search models"
          clearAccessibilityLabel="Clear"
          onChangeText={jest.fn()}
          value=""
          variant="subtle"
        />,
      );
    });

    const group = findGroup(renderer!);
    expect(group.props.className).toBe(
      'min-h-11 rounded-full border bg-card shadow-none dark:bg-secondary border-border dark:border-transparent',
    );
    expect(group.props.className).not.toContain('bg-secondary-active');
    expect(group.props.className).not.toContain('border-border-strong');

    const input = renderer!.root.findByType(TextInput);
    act(() => input.props.onFocus?.({ nativeEvent: { target: 1 } } as never));
    const focusedClassName = findGroup(renderer!).props.className;
    expect(focusedClassName).toContain('border-border-strong');
    expect(focusedClassName).not.toContain('dark:border-transparent');
    expect(focusedClassName.split(' ')).not.toContain('border-border');

    act(() => input.props.onBlur?.({ nativeEvent: { target: 1 } } as never));
    const blurredClassName = findGroup(renderer!).props.className;
    expect(blurredClassName).toBe(
      'min-h-11 rounded-full border bg-card shadow-none dark:bg-secondary border-border dark:border-transparent',
    );
  });

  test('renders in-field trailing accessory beside an inline clear button', () => {
    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search models"
          clearAccessibilityLabel="Clear"
          onChangeText={jest.fn()}
          testID="model-search"
          trailing={<View testID="in-field-filter" />}
          value="claude"
          variant="subtle"
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'in-field-filter' })).toBeDefined();
    expect(renderer!.root.findByProps({ testID: 'model-search-clear' })).toBeDefined();
    const inner = renderer!.root.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('overflow-hidden'),
    );
    expect(inner.props.className).toContain('pr-1.5');
  });

  test('maps disabled state to opacity-40 and owns the accessible clear action', () => {
    const onClear = jest.fn();

    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search providers"
          clearAccessibilityLabel="Clear"
          disabled
          onChangeText={jest.fn()}
          onClear={onClear}
          testID="provider-search"
          value="Cherry"
        />,
      );
    });

    const root = renderer!.root.findByProps({ testID: 'provider-search-root' });
    const input = renderer!.root.findByType(TextInput);
    const clearButton = renderer!.root.findByProps({ testID: 'provider-search-clear' });

    expect(root.props.className).toContain('opacity-40');
    expect(input.props.editable).toBe(false);
    expect(clearButton.props.disabled).toBe(true);
    expect(clearButton.props.accessibilityLabel).toBe('Clear');

    act(() => clearButton.props.onPress());
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  test('renders custom leadingIcon, enforces maxLength, and avoids duplicate clear emissions', () => {
    const onChangeText = jest.fn();
    const onClear = jest.fn();

    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search models"
          clearAccessibilityLabel="Clear"
          leadingIcon={<MockIcon />}
          maxLength={4}
          onChangeText={onChangeText}
          onClear={onClear}
          testID="model-search"
          value="abc"
        />,
      );
    });

    const input = renderer!.root.findByType(TextInput);
    const clearButton = renderer!.root.findByProps({ testID: 'model-search-clear' });

    expect(renderer!.root.findByProps({ testID: 'custom-leading-icon' })).toBeDefined();
    expect(input.props.maxLength).toBe(4);

    act(() => input.props.onChangeText('abcdef'));
    expect(onChangeText).toHaveBeenLastCalledWith('abcd');

    onChangeText.mockClear();
    act(() => {
      clearButton.props.onPress();
      input.props.onChangeText('');
    });
    expect(onChangeText).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenCalledWith('');
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  test('defers Android autoFocus off native window attach and focuses on the next frame', () => {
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

    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    try {
      act(() => {
        renderer = create(
          <SearchField
            accessibilityLabel="Search conversations"
            autoFocus
            clearAccessibilityLabel="Clear"
            onChangeText={jest.fn()}
            value=""
          />,
        );
      });

      const input = renderer!.root.findByType(TextInput);
      expect(input.props.autoFocus).toBe(false);

      const focusSpy = jest.fn();
      input.props.ref.current.focus = focusSpy;
      expect(frameCallback).toBeUndefined();
      act(() => {
        input.props.onLayout({ nativeEvent: { layout: { height: 44, width: 320, x: 0, y: 0 } } });
      });
      expect(frameCallback).toBeDefined();
      act(() => frameCallback?.(16));
      expect(focusSpy).toHaveBeenCalledTimes(1);
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    }
  });

  test('renders glass variant with an outer focus border wrapper around Surface', () => {
    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search glass"
          clearAccessibilityLabel="Clear"
          onChangeText={jest.fn()}
          testID="glass-search"
          value="hello"
          variant="glass"
        />,
      );
    });

    const input = renderer!.root.findByType(TextInput);
    const group = findGroup(renderer!);
    expect(group.props.className).toContain('relative overflow-hidden border');
    expect(group.props.className).toContain('border-border/60');

    act(() => input.props.onFocus?.({ nativeEvent: { target: 1 } } as never));
    expect(findGroup(renderer!).props.className).toContain('border-border-strong');
  });
});
