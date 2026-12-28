import { Analytics, BottomSheet, ContentState, Picker } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { Keyboard } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useQuery } from '@/frontend/data';

import { AiUsageFilters, type UsageFilterScopes } from '../AiUsageFilters';

const mockProvider = {
  groupBy: 'provider' as const,
  providerId: 'historical',
  providerName: 'Archived',
};
const initialSearch = {
  buckets: [mockProvider],
  isLoading: false,
  isPlaceholderData: false,
  isError: false,
  refetch: jest.fn(),
};
let mockSearch = initialSearch;

jest.mock('@/frontend/data', () => ({
  useQuery: jest.fn(() => ({
    ...mockSearch,
    data:
      mockSearch.isLoading || mockSearch.isError
        ? undefined
        : { stats: { buckets: mockSearch.buckets, other: { recordCount: 0 } } },
  })),
}));
jest.mock('@/frontend/components/Avatar', () => ({
  ModelAvatar: () => null,
  ProviderAvatar: () => null,
}));
jest.mock('@/frontend/components/ModelPicker', () => ({ ModelPickerDrawer: () => null }));
jest.mock('@/frontend/components/InlineSearch/SearchRow', () => ({ SearchRow: 'SearchRow' }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@cherrystudio/ui/layout', () => ({
  Inline: 'Inline',
  ContentStack: 'ContentStack',
  avatarMetrics: { directory: 32, option: 20 },
}));
jest.mock('@cherrystudio/ui/components', () => ({
  Analytics: { Filter: 'Filter', FilterNotice: 'FilterNotice' },
  ContentState: { Loading: 'Loading', Error: 'Error' },
  BottomSheet: 'BottomSheet',
  Picker: { Choice: 'Choice', InsetList: 'InsetList', Notice: 'Notice' },
  useSearchablePickerSheet: jest.requireActual('@cherrystudio/ui/components')
    .useSearchablePickerSheet,
}));

it('reopens the provider filter at medium with an empty search after selection or interactive dismissal', () => {
  const onChange = jest.fn();
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  function Filters() {
    const [scopes, setScopes] = useState<UsageFilterScopes>({
      model: { groupBy: 'model', providerId: 'other', providerName: 'Other', modelId: 'model' },
    });
    return (
      <AiUsageFilters
        range={{ from: 1, to: 10, period: 'custom' }}
        scopes={scopes}
        onChange={(next) => {
          onChange(next);
          setScopes(next);
        }}
      />
    );
  }

  let tree!: ReactTestRenderer;
  const sheet = () => tree.root.findByType(BottomSheet).props;
  const search = () => tree.root.findByProps({ testID: 'provider-picker-search' }).props;
  const open = () => {
    act(() => tree.root.findByProps({ testID: 'ai-usage-filter-provider' }).props.onPress());
    expect(sheet()).toMatchObject({ size: 'medium', testID: 'provider-picker' });
    expect(search().value).toBe('');
  };
  try {
    act(() => {
      tree = create(<Filters />);
    });
    open();
    act(() => {
      search().onFocus();
      search().onChangeText('  Archived ');
    });
    expect(sheet().size).toBe('full');
    expect(useQuery).toHaveBeenLastCalledWith('/ai-usage-records/analytics', {
      keepPreviousData: true,
      query: expect.objectContaining({ from: 1, to: 10, groupBy: 'provider', search: 'Archived' }),
    });
    act(() => search().onSubmit());
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(sheet().open).toBe(true);
    act(() => tree.root.findByType(Picker.Choice).props.onPress());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ provider: mockProvider });
    expect(tree.root.findAllByType(BottomSheet)).toHaveLength(0);

    open();
    expect(tree.root.findByType(Picker.Choice).props.selected).toBe(true);
    act(() => {
      search().onFocus();
      search().onChangeText('x'.repeat(201));
    });
    expect(search().value).toHaveLength(200);
    act(() => sheet().onClose());
    expect(onChange).toHaveBeenCalledTimes(1);
    open();
    act(() => tree.root.findByType(Picker.Choice).props.onPress());
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith({});
  } finally {
    act(() => tree?.unmount());
    dismiss.mockRestore();
  }
});

it('keeps matching choices mounted, but only enables the pinned choice while a query is pending', () => {
  const other = { groupBy: 'provider', providerId: 'a', providerName: 'Archive A' } as const;
  const onChange = jest.fn();
  let tree!: ReactTestRenderer;
  const search = (value: string) => {
    act(() =>
      tree.root.findByProps({ testID: 'provider-picker-search' }).props.onChangeText(value),
    );
  };
  const rows = () => tree.root.findAllByType(Picker.Choice);
  try {
    mockSearch = { ...initialSearch, isLoading: true };
    act(() => {
      tree = create(
        <AiUsageFilters
          range={{ from: 1, to: 10, period: 'custom' }}
          scopes={{ provider: mockProvider }}
          onChange={onChange}
        />,
      );
    });
    act(() => tree.root.findByProps({ testID: 'ai-usage-filter-provider' }).props.onPress());
    expect(tree.root.findAllByType(ContentState.Loading)).toHaveLength(1);
    expect(tree.root.findAllByType(Analytics.FilterNotice)).toHaveLength(0);
    mockSearch.isLoading = false;
    mockSearch.buckets = [other, mockProvider];
    search('A');
    const [pinned, match] = rows();
    mockSearch.isPlaceholderData = true;
    search('Ar');
    expect(rows()[0]).toBe(pinned);
    expect(rows()[1]).toBe(match);
    expect(pinned.props.disabled).toBeFalsy();
    expect(match.props.disabled).toBe(true);
    mockSearch.isPlaceholderData = false;
    search('Arc');
    expect(rows()[1]).toBe(match);
    expect(match.props.disabled).toBeFalsy();
    mockSearch.buckets = [];
    search('x');
    expect(tree.root.findAllByType(Analytics.FilterNotice)).toHaveLength(1);
    mockSearch.isError = true;
    search('xy');
    expect(tree.root.findAllByType(Analytics.FilterNotice)).toHaveLength(0);
    act(() => tree.root.findByType(ContentState.Error).props.primaryAction.onPress());
    expect(mockSearch.refetch).toHaveBeenCalledTimes(1);
    act(() => pinned.props.onPress());
    expect(onChange).toHaveBeenCalledWith({});
  } finally {
    act(() => tree?.unmount());
    mockSearch = initialSearch;
  }
});
