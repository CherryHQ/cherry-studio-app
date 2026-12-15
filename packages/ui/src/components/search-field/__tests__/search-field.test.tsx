import { Platform, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SearchField } from '../search-field';

function MockIcon() {
  return <View testID="custom-leading-icon" />;
}

jest.mock('heroui-native/search-field', () => {
  const React = require('react');
  const { TextInput, View } = require('react-native');

  function Root(props: object) {
    return React.createElement(View, { ...props, mockComponent: 'hero-search-field' });
  }

  Root.Group = function SearchFieldGroup(props: object) {
    return React.createElement(View, { ...props, testID: 'group' });
  };
  Root.SearchIcon = function SearchFieldIcon(props: object) {
    return React.createElement(View, { ...props, testID: 'icon' });
  };
  Root.Input = function SearchFieldInput(props: object) {
    return React.createElement(TextInput, { ...props, mockComponent: 'hero-search-input' });
  };
  Root.ClearButton = function SearchFieldClearButton(props: object) {
    return React.createElement(View, { ...props, mockComponent: 'hero-clear-button' });
  };

  return { SearchField: Root };
});

describe('SearchField', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders HeroUI search anatomy with search defaults', () => {
    const onChangeText = jest.fn();

    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search providers"
          clearAccessibilityLabel="Clear"
          onChangeText={onChangeText}
          placeholder="Search"
          value="Cherry"
        />,
      );
    });

    const root = renderer!.root.findByProps({ mockComponent: 'hero-search-field' });
    const input = renderer!.root.findByProps({ mockComponent: 'hero-search-input' });

    expect(root.props.isDisabled).toBe(false);
    // Compare picked props: the input's ref holds a fiber tree that floods a failure diff.
    const {
      accessibilityLabel,
      autoCapitalize,
      autoCorrect,
      autoFocus,
      className,
      placeholder,
      returnKeyType,
    } = input.props;
    expect({
      accessibilityLabel,
      autoCapitalize,
      autoCorrect,
      autoFocus,
      className,
      placeholder,
      returnKeyType,
    }).toEqual({
      accessibilityLabel: 'Search providers',
      autoCapitalize: 'none',
      autoCorrect: false,
      autoFocus: false,
      className:
        'min-h-0 border-0 bg-transparent py-0 ps-10 text-(length:--text-base) shadow-none ios:shadow-none ios:focus:outline-transparent android:border-0 android:shadow-none android:[elevation:0] android:focus:border-0',
      placeholder: 'Search',
      returnKeyType: 'search',
    });
    // The group draws the capsule, so its whole surface is the field.
    expect(renderer!.root.findByProps({ testID: 'group' }).props.className).toBe(
      'min-h-11 rounded-full border border-border-strong bg-field dark:border-border',
    );
    expect(input.props.className).not.toContain('text-[16px]');
    expect(input.props.style).toEqual({
      includeFontPadding: false,
      textAlignVertical: 'center',
      verticalAlign: 'middle',
    });
    expect(renderer!.root.findByProps({ testID: 'icon' }).props.className).toBe('start-3.5');

    act(() => root.props.onChange('Studio'));
    expect(onChangeText).toHaveBeenCalledWith('Studio');

    const focus = jest.spyOn(input.props.ref.current, 'focus');
    const surface = renderer!.root.findAll(
      (node) => node.props.focusable === false && typeof node.props.onPress === 'function',
    )[0]!;
    act(() => surface.props.onPress());
    expect(focus).toHaveBeenCalledTimes(1);
    focus.mockRestore();

    act(() => {
      renderer!.update(
        <SearchField
          accessibilityLabel="Search providers"
          clearAccessibilityLabel="Clear"
          onChangeText={onChangeText}
          placeholder="Search"
          value=""
        />,
      );
    });
    expect(input.props.className).not.toContain('ios:pt-');
  });

  test('renders subtle variant as a borderless 44pt capsule matching native search fill', () => {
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

    expect(renderer!.root.findByProps({ testID: 'group' }).props.className).toBe(
      'min-h-11 rounded-full border-0 bg-secondary-active shadow-none dark:bg-secondary',
    );
  });

  test('renders in-field trailing accessory beside an inline clear button without overlapping input text', () => {
    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search models"
          clearAccessibilityLabel="Clear"
          onChangeText={jest.fn()}
          trailing={<View testID="in-field-filter" />}
          value="claude"
          variant="subtle"
        />,
      );
    });

    const input = renderer!.root.findByProps({ mockComponent: 'hero-search-input' });
    const clearButton = renderer!.root.findByProps({ mockComponent: 'hero-clear-button' });

    expect(renderer!.root.findByProps({ testID: 'in-field-filter' })).toBeDefined();
    expect(input.props.className).toContain('pe-2');
    expect(clearButton.props.className).toContain('relative');
    expect(clearButton.props.className).toContain('end-auto');
  });

  test('maps disabled state and owns the accessible clear action', () => {
    const onClear = jest.fn();

    act(() => {
      renderer = create(
        <SearchField
          accessibilityLabel="Search providers"
          clearAccessibilityLabel="Clear"
          disabled
          onChangeText={jest.fn()}
          onClear={onClear}
          value="Cherry"
        />,
      );
    });

    const root = renderer!.root.findByProps({ mockComponent: 'hero-search-field' });
    const clearButton = renderer!.root.findByProps({ mockComponent: 'hero-clear-button' });

    expect(root.props.isDisabled).toBe(true);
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
          value="abc"
        />,
      );
    });

    const root = renderer!.root.findByProps({ mockComponent: 'hero-search-field' });
    const icon = renderer!.root.findByProps({ testID: 'icon' });
    const input = renderer!.root.findByProps({ mockComponent: 'hero-search-input' });
    const clearButton = renderer!.root.findByProps({ mockComponent: 'hero-clear-button' });

    expect(icon.findByProps({ testID: 'custom-leading-icon' })).toBeDefined();
    expect(input.props.maxLength).toBe(4);

    act(() => root.props.onChange('abcdef'));
    expect(onChangeText).toHaveBeenLastCalledWith('abcd');

    onChangeText.mockClear();
    act(() => {
      // Matches heroui-native ClearButton order: searchField.onChange('') runs before onPress.
      root.props.onChange('');
      clearButton.props.onPress();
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

      const input = renderer!.root.findByProps({ mockComponent: 'hero-search-input' });
      expect(input.props.autoFocus).toBe(false);

      const focus = jest.spyOn(input.props.ref.current, 'focus');
      expect(frameCallback).toBeUndefined();
      act(() => {
        input.props.onLayout({ nativeEvent: { layout: { height: 44, width: 320, x: 0, y: 0 } } });
      });
      expect(frameCallback).toBeDefined();
      act(() => frameCallback?.(16));
      expect(focus).toHaveBeenCalledTimes(1);
      focus.mockRestore();
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    }
  });
});
