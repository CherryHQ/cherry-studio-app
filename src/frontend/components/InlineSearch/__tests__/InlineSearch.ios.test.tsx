import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { InlineSearch } from '../InlineSearch.ios';

const mockSetText = jest.fn();
let mockIsReadingWidthConstrained = false;
let mockPaneChrome: object | null = null;
let mockIsPreview = false;

jest.mock('@cherrystudio/ui/layout', () => ({
  useNativeSearchAppearance:
    jest.requireActual('@cherrystudio/ui/layout').useNativeSearchAppearance,
  useReadingWidthConstrained: () => mockIsReadingWidthConstrained,
}));

jest.mock('@/frontend/appShell/layout', () => ({
  usePaneChrome: () => mockPaneChrome,
}));

jest.mock('uniwind', () => ({
  useCSSVariable: (tokens: string[]) => tokens.map((token) => token.replace('--color-', 'token:')),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
    SearchField: (props: Record<string, unknown>) =>
      React.createElement(View, { ...props, testID: 'content-search' }),
  };
});

jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  const SearchBar = React.forwardRef(function MockSearchBar(
    props: Record<string, unknown>,
    ref: unknown,
  ) {
    React.useImperativeHandle(ref, () => ({ setText: mockSetText }));
    return React.createElement(View, { ...props, testID: 'search-bar' });
  });

  return {
    Stack: { SearchBar },
    useIsPreview: () => mockIsPreview,
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('InlineSearch.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockIsReadingWidthConstrained = false;
    mockPaneChrome = null;
    mockIsPreview = false;
    jest.clearAllMocks();
  });

  it('keeps embedded search in content without adding a native header', () => {
    const onChangeText = jest.fn();
    act(() => {
      renderer = create(<InlineSearch layout="embedded" onChangeText={onChangeText} value="abc" />);
    });

    expect(renderer!.root.findAllByProps({ testID: 'search-bar' })).toHaveLength(0);
    const field = renderer!.root.findByProps({ testID: 'content-search' });
    expect(field.props.value).toBe('abc');
    act(() => field.props.onChangeText('typed'));
    expect(onChangeText).toHaveBeenLastCalledWith('typed');
    act(() => field.props.onClear());
    expect(onChangeText).toHaveBeenLastCalledWith('');
    expect(mockSetText).not.toHaveBeenCalled();
  });

  it('falls back to content search in constrained windows and inline panes, and skips preview', () => {
    mockIsReadingWidthConstrained = true;
    act(() => {
      renderer = create(<InlineSearch onChangeText={jest.fn()} value="" />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'search-bar' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'content-search' })).toBeDefined();

    mockIsReadingWidthConstrained = false;
    mockPaneChrome = { headerAction: {} };
    act(() => {
      renderer!.update(<InlineSearch onChangeText={jest.fn()} value="" />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'search-bar' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'content-search' })).toBeDefined();

    mockPaneChrome = null;
    mockIsPreview = true;
    act(() => {
      renderer!.update(<InlineSearch onChangeText={jest.fn()} value="" />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'search-bar' })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: 'content-search' })).toHaveLength(0);
  });

  it('applies an initial non-empty value and later controlled updates', () => {
    const onChangeText = jest.fn();

    act(() => {
      renderer = create(<InlineSearch onChangeText={onChangeText} value="abc" />);
    });
    expect(mockSetText).toHaveBeenLastCalledWith('abc');

    act(() => {
      renderer?.update(<InlineSearch onChangeText={onChangeText} value="" />);
    });
    expect(mockSetText).toHaveBeenLastCalledWith('');

    act(() => {
      renderer?.update(<InlineSearch onChangeText={onChangeText} value="abc" />);
    });
    expect(mockSetText).toHaveBeenLastCalledWith('abc');
    expect(mockSetText).toHaveBeenCalledTimes(3);
  });

  it('forwards hideNavigationBar, maxLength clamping, onSubmit, onClear, and onCancel', () => {
    const onChangeText = jest.fn();
    const onClear = jest.fn();
    const onCancel = jest.fn();
    const onSubmit = jest.fn();

    act(() => {
      renderer = create(
        <InlineSearch
          hideNavigationBar={false}
          maxLength={4}
          onCancel={onCancel}
          onChangeText={onChangeText}
          onClear={onClear}
          onSubmit={onSubmit}
          value="abc"
        />,
      );
    });
    mockSetText.mockClear();

    const searchBar = renderer!.root.findByProps({ testID: 'search-bar' });
    expect(searchBar.props.hideNavigationBar).toBe(false);
    expect(searchBar.props.barTintColor).toBe('token:secondary-active');
    expect(searchBar.props.tintColor).toBe('token:foreground');

    act(() => searchBar.props.onChangeText({ nativeEvent: { text: 'abcdef' } }));
    expect(onChangeText).toHaveBeenLastCalledWith('abcd');
    expect(mockSetText).toHaveBeenLastCalledWith('abcd');

    mockSetText.mockClear();
    act(() => searchBar.props.onSearchButtonPress({ nativeEvent: { text: 'abcdef' } }));
    expect(onSubmit).toHaveBeenCalledWith('abcd');

    act(() => searchBar.props.onChangeText({ nativeEvent: { text: '' } }));
    expect(onChangeText).toHaveBeenLastCalledWith('');
    expect(onClear).toHaveBeenCalledTimes(1);

    act(() => searchBar.props.onCancelButtonPress());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenLastCalledWith('');
  });

  it('avoids duplicate empty emissions when native cancel emits onCancelButtonPress before onChangeText', () => {
    const onChangeText = jest.fn();
    const onClear = jest.fn();
    const onCancel = jest.fn();

    act(() => {
      renderer = create(
        <InlineSearch
          onCancel={onCancel}
          onChangeText={onChangeText}
          onClear={onClear}
          value="abc"
        />,
      );
    });

    const searchBar = renderer!.root.findByProps({ testID: 'search-bar' });
    act(() => {
      // Matches RNSSearchBar.mm searchBarCancelButtonClicked event order.
      searchBar.props.onCancelButtonPress();
      searchBar.props.onChangeText({ nativeEvent: { text: '' } });
    });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenCalledWith('');
    expect(onClear).not.toHaveBeenCalled();
  });

  it('reports native edits without sending the same value back as a command', () => {
    const onChangeText = jest.fn();

    act(() => {
      renderer = create(<InlineSearch onChangeText={onChangeText} value="abc" />);
    });
    mockSetText.mockClear();

    const searchBar = renderer!.root.findByProps({ testID: 'search-bar' });
    act(() => searchBar.props.onChangeText({ nativeEvent: { text: 'typed' } }));
    expect(onChangeText).toHaveBeenLastCalledWith('typed');

    act(() => {
      renderer?.update(<InlineSearch onChangeText={onChangeText} value="typed" />);
    });
    expect(mockSetText).not.toHaveBeenCalled();

    act(() => searchBar.props.onCancelButtonPress());
    expect(onChangeText).toHaveBeenLastCalledWith('');
    act(() => {
      renderer?.update(<InlineSearch onChangeText={onChangeText} value="" />);
    });
    expect(mockSetText).not.toHaveBeenCalled();
  });
});
