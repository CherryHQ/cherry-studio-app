import {
  LegendList,
  type LegendListRenderItemProps as MockRenderItemProps,
} from '@legendapp/list/react-native';
import { StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { type AppSearchRequest, useAppSearchResults } from '@/frontend/appShell/search';

import { AppSearchPanel } from '../AppSearchPanel';

const mockScrollToOffset = jest.fn();

jest.mock('@/frontend/appShell/search', () => ({ useAppSearchResults: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@cherrystudio/ui/utils', () => ({ cn: (...classes: unknown[]) => classes.join(' ') }));
jest.mock('@cherrystudio/ui/components', () => {
  const { Text: MockText, View: MockView } = jest.requireActual('react-native');
  return {
    Button: () => null,
    ContentState: { Loading: ({ title }: { title: string }) => <MockText>{title}</MockText> },
    SearchField: () => null,
    Spinner: MockView,
    Surface: MockView,
  };
});

jest.mock('@legendapp/list/react-native', () => {
  const { memo, useImperativeHandle } = jest.requireActual<typeof import('react')>('react');
  const { View: MockView } = jest.requireActual('react-native');
  type MockItem = { key: string };
  type MockListProps = {
    data: readonly MockItem[];
    extraData: unknown;
    renderItem: (props: MockRenderItemProps<MockItem>) => React.ReactNode;
  };

  // Mounted LegendList cells redraw when their data or extraData changes.
  const Rows = memo(
    ({ data, extraData, renderItem }: MockListProps) =>
      data.map((item, index) => (
        <MockView key={item.key}>{renderItem({ data, extraData, index, item, type: '' })}</MockView>
      )),
    (previous, next) => previous.data === next.data && previous.extraData === next.extraData,
  );

  return {
    LegendList: ({ ref, ...props }: MockListProps & { ref: React.Ref<unknown> }) => {
      useImperativeHandle(ref, () => ({ scrollToOffset: mockScrollToOffset }), []);
      return <Rows {...props} />;
    },
  };
});

const result = 'Project plan';
const groups = [{ key: 'results', items: [result] }];
const request: AppSearchRequest<string> = {
  emptyText: 'No matches',
  getAccessibilityLabel: (item) => item,
  keyExtractor: (item) => item,
  placeholder: 'Search',
  renderItem: (item) => <Text>{item}</Text>,
  search: () => ({ groups }),
};

describe('AppSearchPanel', () => {
  let renderer: ReactTestRenderer | undefined;
  const onSelect = jest.fn();
  const onClose = jest.fn();

  function render(phase: 'loading' | 'ready', results = groups, resultVersion = 1) {
    jest.mocked(useAppSearchResults).mockReturnValue({
      changeFilters: jest.fn(),
      changeQuery: jest.fn(),
      filters: undefined,
      groups: results,
      loadingGroupKey: undefined,
      loadMore: jest.fn(),
      phase,
      query: 'plan',
      resultVersion,
      retry: jest.fn(),
    });
    const panel = <AppSearchPanel onClose={onClose} onSelect={onSelect} request={request} />;
    act(() => {
      if (renderer) renderer.update(panel);
      else renderer = create(panel);
    });
    return renderer!.root;
  }

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    onSelect.mockClear();
    mockScrollToOffset.mockClear();
  });

  test('dims mounted stale rows and blocks selection until the results are ready', () => {
    const panel = render('ready');
    const list = panel.findByType(LegendList);
    const findResultRow = () =>
      panel.find(
        (node) =>
          node.props.accessibilityLabel === result && typeof node.props.onPress === 'function',
      );
    const row = findResultRow();

    render('loading');

    expect(panel.findByType(LegendList)).toBe(list);
    expect(findResultRow()).toBe(row);
    act(() => row.props.onPress());
    expect(onSelect).not.toHaveBeenCalled();
    expect(StyleSheet.flatten(list.props.style).opacity).toBe(0.6);
    expect(list.parent?.props).toMatchObject({
      accessibilityState: { busy: true },
      pointerEvents: 'none',
    });
    expect(list.props.accessibilityElementsHidden).toBe(true);
    expect(list.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(
      panel.findAllByProps({
        accessibilityLabel: 'appSearch.loading',
        accessibilityLiveRegion: 'polite',
        accessibilityRole: 'progressbar',
        accessible: true,
      }),
    ).not.toHaveLength(0);
    expect(row.props.disabled).toBe(true);

    render('ready');

    expect(StyleSheet.flatten(list.props.style).opacity).toBeUndefined();
    expect(list.parent?.props).toMatchObject({
      accessibilityState: { busy: false },
      pointerEvents: 'auto',
    });
    expect(list.props.accessibilityElementsHidden).toBe(false);
    expect(list.props.importantForAccessibility).toBe('auto');
    expect(panel.findAllByProps({ accessibilityLabel: 'appSearch.loading' })).toHaveLength(0);
    expect(row.props.disabled).toBeFalsy();
    act(() => row.props.onPress());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(result);
  });

  test('shows the existing loading state before any results are available', () => {
    const panel = render('loading', []);

    expect(panel.findAllByType(LegendList)).toHaveLength(0);
    expect(panel.findAllByProps({ children: 'appSearch.loading' })).not.toHaveLength(0);
  });

  test('resets scroll on a settled result version without remounting the list', () => {
    const panel = render('ready', groups, 1);
    const firstList = panel.findByType(LegendList);

    render('loading', groups, 1);
    expect(panel.findByType(LegendList)).toBe(firstList);
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    render('ready', [{ key: 'results', items: ['Refined plan'] }], 2);
    expect(panel.findByType(LegendList)).toBe(firstList);
    expect(mockScrollToOffset).toHaveBeenCalledTimes(1);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  });
});
