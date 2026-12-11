import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BottomSheet } from '../../bottom-sheet';
import { IconPickerBottomSheet } from '../icon-picker-bottom-sheet';
import type { IconPickerGridRowItem } from '../icon-picker-filter';

const mockSelectionHaptic = jest.fn();

jest.mock('heroui-native/utils', () => {
  const { twMerge } = require('tailwind-merge');
  return {
    cn: (...values: unknown[]) => twMerge(values.filter(Boolean).join(' ')),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 20, left: 0, right: 0, top: 0 }),
}));

jest.mock('../../../haptics', () => ({
  haptics: {
    selection: () => mockSelectionHaptic(),
  },
}));

jest.mock('../../button/use-tactile-press', () => ({
  useTactilePress: () => ({
    animatedStyle: {},
    handlePressIn: jest.fn(),
    handlePressOut: jest.fn(),
  }),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Always: 'always', Never: 'never', System: 'system' },
  };
});

jest.mock('../../content-state', () => {
  const React = require('react');
  const { Text, View } = require('react-native');
  return {
    ContentState: {
      Empty: function MockContentStateEmpty({
        description,
        testID,
        title,
      }: {
        description?: string;
        testID?: string;
        title?: string;
      }) {
        return React.createElement(
          View,
          { testID },
          title ? React.createElement(Text, null, title) : null,
          description ? React.createElement(Text, null, description) : null,
        );
      },
    },
  };
});

jest.mock('../../bottom-sheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    BottomSheet: function MockBottomSheet({
      children,
      headerAction,
      ...props
    }: {
      children: ReactNode;
      headerAction?: ReactNode;
    }) {
      return React.createElement(
        View,
        { ...props, testID: 'icon-picker-sheet' },
        headerAction,
        children,
      );
    },
  };
});

jest.mock('../../search-field', () => {
  const React = require('react');
  const { TextInput } = require('react-native');
  return {
    SearchField: function MockSearchField(props: Record<string, unknown>) {
      return React.createElement(TextInput, props);
    },
  };
});

jest.mock('@legendapp/list/react-native', () => {
  const { View } = jest.requireActual('react-native');
  return {
    LegendList: function MockLegendList({
      data,
      keyExtractor,
      renderItem,
      ...props
    }: {
      data: IconPickerGridRowItem<string>[];
      keyExtractor: (item: IconPickerGridRowItem<string>, index: number) => string;
      renderItem: (info: LegendListRenderItemProps<IconPickerGridRowItem<string>>) => ReactNode;
    }) {
      return (
        <View {...props}>
          {data.map((item, index) => (
            <View key={keyExtractor(item, index)}>
              {renderItem({ index, item } as LegendListRenderItemProps<
                IconPickerGridRowItem<string>
              >)}
            </View>
          ))}
        </View>
      );
    },
  };
});

describe('IconPickerBottomSheet', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockSelectionHaptic.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders grouped icons, notifies selection and closes on press', () => {
    const onClose = jest.fn();
    const onSelect = jest.fn();
    const { View } = require('react-native');

    act(() => {
      renderer = create(
        <IconPickerBottomSheet
          onClose={onClose}
          onSelect={onSelect}
          open
          sections={[
            {
              id: 'rec',
              items: [
                {
                  label: 'OpenAI',
                  renderIcon: ({ size }) => <View testID={`glyph-openai-${size}`} />,
                  value: 'openai',
                },
                {
                  label: 'DeepSeek',
                  renderIcon: ({ size }) => <View testID={`glyph-deepseek-${size}`} />,
                  value: 'deepseek',
                },
              ],
              title: 'Recommended',
            },
          ]}
          selectedValue="openai"
          testID="icon-picker"
          title="Built-in icons"
        />,
      );
    });

    const openAiTile = renderer!.root.findByProps({ testID: 'icon-picker-item-openai' });
    const deepSeekTile = renderer!.root.findByProps({ testID: 'icon-picker-item-deepseek' });

    expect(openAiTile.props.accessibilityState).toEqual({ selected: true });
    expect(deepSeekTile.props.accessibilityState).toEqual({ selected: false });
    expect(renderer!.root.findByProps({ testID: 'glyph-openai-44' })).toBeDefined();

    // Selecting a new value fires onSelect and closes
    act(() => deepSeekTile.props.onPress());
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('deepseek');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Tapping the already-selected icon closes without emitting a duplicate change
    onSelect.mockClear();
    act(() => openAiTile.props.onPress());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('filters via search, displays empty state, and resets query onClosed', () => {
    const onClose = jest.fn();
    const onClosed = jest.fn();
    const onSelect = jest.fn();
    const { View } = require('react-native');

    act(() => {
      renderer = create(
        <IconPickerBottomSheet
          onClose={onClose}
          onClosed={onClosed}
          onSelect={onSelect}
          open
          search={{
            clearAccessibilityLabel: 'Clear',
            emptyTitle: 'No matching icons',
            placeholder: 'Search icons',
          }}
          items={[
            {
              keywords: ['claude'],
              label: 'Anthropic',
              renderIcon: () => <View />,
              value: 'anthropic',
            },
            {
              label: 'OpenAI',
              renderIcon: () => <View />,
              value: 'openai',
            },
          ]}
          selectedValue={null}
          testID="icon-picker"
          title="Built-in icons"
        />,
      );
    });

    const searchInput = renderer!.root.findByProps({ testID: 'icon-picker-search' });
    act(() => searchInput.props.onFocus());
    expect(renderer!.root.findByType(BottomSheet).props.size).toBe('full');

    act(() => searchInput.props.onChangeText('claude'));
    expect(renderer!.root.findByProps({ testID: 'icon-picker-item-anthropic' })).toBeDefined();
    expect(renderer!.root.findAllByProps({ testID: 'icon-picker-item-openai' })).toHaveLength(0);

    act(() => searchInput.props.onChangeText('unknown-provider'));
    expect(renderer!.root.findByProps({ testID: 'icon-picker-empty' })).toBeDefined();

    act(() => renderer!.root.findByType(BottomSheet).props.onClosed());
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findByProps({ testID: 'icon-picker-search' }).props.value).toBe('');
    expect(renderer!.root.findByType(BottomSheet).props.size).toBe('medium');
  });

  test('invokes updated onSelect and onClose handlers without re-keying rendered rows', () => {
    const firstOnClose = jest.fn();
    const firstOnSelect = jest.fn();
    const nextOnClose = jest.fn();
    const nextOnSelect = jest.fn();
    const { View } = require('react-native');
    const items = [{ label: 'OpenAI', renderIcon: () => <View />, value: 'openai' }];

    act(() => {
      renderer = create(
        <IconPickerBottomSheet
          items={items}
          onClose={firstOnClose}
          onSelect={firstOnSelect}
          open
          selectedValue={null}
          testID="icon-picker"
          title="Built-in icons"
        />,
      );
    });

    act(() => {
      renderer!.update(
        <IconPickerBottomSheet
          items={items}
          onClose={nextOnClose}
          onSelect={nextOnSelect}
          open
          selectedValue={null}
          testID="icon-picker"
          title="Built-in icons"
        />,
      );
    });

    const tile = renderer!.root.findByProps({ testID: 'icon-picker-item-openai' });
    act(() => tile.props.onPress());
    expect(firstOnSelect).not.toHaveBeenCalled();
    expect(firstOnClose).not.toHaveBeenCalled();
    expect(nextOnSelect).toHaveBeenCalledWith('openai');
    expect(nextOnClose).toHaveBeenCalledTimes(1);
  });
});
