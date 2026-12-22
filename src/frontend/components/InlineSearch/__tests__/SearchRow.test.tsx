import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SearchRow } from '../SearchRow';

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
    SearchField: (props: Record<string, unknown>) =>
      React.createElement(MockView, { ...props, mockSearchField: true }),
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('SearchRow', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('composes Picker.Search with SearchField, leadingIcon, trailing slot, maxLength, and submit', () => {
    const onChangeText = jest.fn();
    const onClear = jest.fn();
    const onSubmit = jest.fn();

    act(() => {
      renderer = create(
        <SearchRow
          fieldTrailing={<Text testID="in-field-filter">Filter</Text>}
          leadingIcon={<View testID="custom-icon" />}
          maxLength={5}
          onChangeText={onChangeText}
          onClear={onClear}
          onSubmit={onSubmit}
          placeholder="Search models"
          placement="toolbar"
          testID="model-search"
          trailing={<Text testID="trailing-action">Multi-select</Text>}
          value="abc"
          variant="subtle"
        />,
      );
    });

    const field = renderer!.root.findByProps({ mockSearchField: true });
    expect(field.props.variant).toBe('subtle');
    expect(field.props.maxLength).toBe(5);
    expect(field.props.placeholder).toBe('Search models');
    expect(field.props.testID).toBe('model-search');
    expect(field.props.trailing).toBeDefined();
    expect(renderer!.root.findByProps({ testID: 'trailing-action' })).toBeDefined();

    act(() => field.props.onChangeText('abcdefg'));
    expect(onChangeText).toHaveBeenLastCalledWith('abcde');

    act(() => field.props.onSubmitEditing());
    expect(onSubmit).toHaveBeenCalledWith('abcde');

    onChangeText.mockClear();
    act(() => {
      field.props.onChangeText('');
      field.props.onClear();
    });
    expect(onChangeText).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenCalledWith('');
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
