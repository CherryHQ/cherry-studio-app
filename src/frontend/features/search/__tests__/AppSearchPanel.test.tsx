import { ContentStack } from '@cherrystudio/ui/layout';
import {
  LegendList,
  type LegendListRenderItemProps as MockRenderItemProps,
} from '@legendapp/list/react-native';
import { StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type AppSearchGroup,
  type AppSearchRequest,
  useAppSearchResults,
} from '@/frontend/appShell/search';

import { AppSearchPanel } from '../AppSearchPanel';

const mockScrollToOffset = jest.fn();

jest.mock('@/frontend/appShell/search', () => ({ useAppSearchResults: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);
jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);
jest.mock('@test/cherry-ui/search-field', () =>
  jest.requireActual('@test/cherry-ui').forward('SearchField'),
);
jest.mock('@test/cherry-ui/content-state', () =>
  jest.requireActual('@test/cherry-ui').forward('ContentState'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { Text: MockText, View: MockView } = jest.requireActual('react-native');
  return {
    SearchPanel: jest.requireActual('@cherrystudio/ui/components').SearchPanel,
    RecoveryNotice: () => null,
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
type RenderResult = AppSearchRequest<string>['renderItem'];
const renderResult = jest.fn<ReturnType<RenderResult>, Parameters<RenderResult>>((item) => (
  <Text>{item}</Text>
));
const request: AppSearchRequest<string> = {
  emptyText: 'No matches',
  getAccessibilityLabel: (item) => item,
  keyExtractor: (item) => item,
  placeholder: 'Search',
  renderItem: renderResult,
  search: () => ({ groups }),
};

describe('AppSearchPanel', () => {
  let renderer: ReactTestRenderer | undefined;
  const onSelect = jest.fn();
  const onClose = jest.fn();
  const loadMore = jest.fn();

  function render(
    phase: 'loading' | 'ready',
    results: AppSearchGroup<string>[] = groups,
    resultVersion = 1,
    {
      query = 'plan',
      matchedQuery = 'plan',
      failedGroupKeys = [],
      request: panelRequest = request,
    }: {
      query?: string;
      matchedQuery?: string;
      failedGroupKeys?: (string | null)[];
      request?: AppSearchRequest<string>;
    } = {},
  ) {
    jest.mocked(useAppSearchResults).mockReturnValue({
      changeFilters: jest.fn(),
      changeQuery: jest.fn(),
      filters: undefined,
      groups: results,
      loadingGroupKey: undefined,
      loadMore,
      failedGroupKeys,
      matchedQuery,
      phase,
      query,
      resultVersion,
      retry: jest.fn(),
    });
    const panel = <AppSearchPanel onClose={onClose} onSelect={onSelect} request={panelRequest} />;
    act(() => {
      if (renderer) renderer.update(panel);
      else renderer = create(panel);
    });
    return renderer!.root;
  }

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    loadMore.mockClear();
    onSelect.mockClear();
    mockScrollToOffset.mockClear();
    renderResult.mockClear();
  });

  test('keeps a continuation for an empty page but skips exhausted groups', () => {
    const panel = render('ready', [
      { key: 'empty', title: 'Hidden', items: [] },
      { key: 'paged', title: 'More results', items: [], nextCursor: 'next' },
      ...groups,
    ]);
    expect(panel.findByType(LegendList).props.data).toEqual([
      expect.objectContaining({ type: 'header', title: 'More results' }),
      expect.objectContaining({ type: 'more', groupKey: 'paged', hasResults: false }),
      expect.objectContaining({ type: 'result', item: result }),
    ]);
  });

  test.each([null, 'paged'])('retries only the failed continuation %s', (groupKey) => {
    const panel = render('ready', [...groups, { key: 'paged', items: [], nextCursor: 'next' }], 1, {
      failedGroupKeys: [groupKey],
    });
    const list = panel.findByType(LegendList);
    if (groupKey === null) expect(list.props.onEndReached).toBeUndefined();
    const retry = panel.findByProps({ message: 'appSearch.loadFailed' }).props.retry;
    expect(retry.label).toBe('appSearch.retry');
    act(() => retry.onPress());
    expect(loadMore).toHaveBeenCalledWith(groupKey ?? undefined);
  });

  test('dims mounted stale rows and blocks selection until the results are ready', () => {
    const panel = render('ready');
    const list = panel.findByType(LegendList);
    act(() => list.props.onReady());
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
    expect(panel.findByType(ContentStack).props).toMatchObject({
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
    expect(panel.findByType(ContentStack).props).toMatchObject({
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

  test('keeps one progress indicator until the first result cells have been measured', () => {
    const panel = render('loading', [], 0);
    const indicator = panel.findByType(Text);
    render('ready');
    const list = panel.findByType(LegendList);
    expect(panel.findAllByType(Text).includes(indicator)).toBe(true);
    expect(list.props.accessibilityElementsHidden).toBe(true);
    expect(panel.findByType(ContentStack).props.pointerEvents).toBe('none');
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    act(() => list.props.onReady());
    expect(panel.findAllByProps({ children: 'appSearch.loading' })).toHaveLength(0);
    expect(panel.findByType(LegendList)).toBe(list);
    expect(list.props.accessibilityElementsHidden).toBe(false);
    expect(panel.findByType(ContentStack).props.pointerEvents).toBe('auto');
  });

  test('holds progress for new rows after an empty result without replacing the list', () => {
    const panel = render('ready');
    const list = panel.findByType(LegendList);
    act(() => list.props.onReady());
    render('ready', [], 2);
    expect(panel.findAllByProps({ children: 'appSearch.loading' })).toHaveLength(0);
    render('loading', [], 2);
    const indicator = panel.findByType(Text);
    render('ready', [{ key: 'matches', items: ['A different result'] }], 3);
    expect(panel.findByType(LegendList)).toBe(list);
    expect(panel.findAllByType(Text).includes(indicator)).toBe(true);
    expect(list.props.accessibilityElementsHidden).toBe(true);
    act(() => list.props.onReady());
    expect(panel.findAllByProps({ children: 'appSearch.loading' })).toHaveLength(0);
    expect(list.props.accessibilityElementsHidden).toBe(false);
  });

  test('does not wait for a row measurement when there is no recent history', () => {
    const panel = render('loading', [], 0, { query: '' });
    render('ready', [], 1, { query: '' });
    expect(panel.findAllByProps({ children: 'appSearch.loading' })).toHaveLength(0);
    expect(panel.findByType(LegendList).props.accessibilityElementsHidden).toBe(false);
  });

  test('draws recycled rows with the settled query while input changes', () => {
    const panel = render('loading', groups, 1, { query: 'pro' });
    const list = panel.findByType(LegendList);
    const previousExtraData = list.props.extraData;
    expect(renderResult).toHaveBeenLastCalledWith(result, { query: 'plan' });

    render('loading', groups, 1, { query: 'project' });
    expect(list.props.extraData).toBe(previousExtraData);
    expect(renderResult).toHaveBeenLastCalledWith(result, { query: 'plan' });

    // A result source can reuse the same item data for more than one query.
    render('loading', groups, 2, { query: 'project plan', matchedQuery: 'project' });
    expect(list.props.extraData).not.toBe(previousExtraData);
    expect(renderResult).toHaveBeenLastCalledWith(result, { query: 'project' });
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

  test('disables selection and syncs accessibility state for unavailable results', () => {
    const panel = render(
      'ready',
      [{ key: 'results', items: ['Unavailable.pdf', 'Ready.pdf'] }],
      1,
      {
        query: 'pdf',
        matchedQuery: 'pdf',
        request: { ...request, isItemDisabled: (item) => item === 'Unavailable.pdf' },
      },
    );

    const unavailableRow = panel.find(
      (node) =>
        node.props.accessibilityLabel === 'Unavailable.pdf' &&
        node.props.accessibilityRole === 'button',
    );
    const readyRow = panel.find(
      (node) =>
        node.props.accessibilityLabel === 'Ready.pdf' && node.props.accessibilityRole === 'button',
    );

    expect(unavailableRow.props.disabled).toBe(true);
    expect(unavailableRow.props.accessibilityState).toEqual({ disabled: true, selected: false });
    act(() => unavailableRow.props.onPress());
    expect(onSelect).not.toHaveBeenCalled();

    expect(readyRow.props.disabled).toBeFalsy();
    expect(readyRow.props.accessibilityState).toEqual({ disabled: false, selected: false });
    act(() => readyRow.props.onPress());
    expect(onSelect).toHaveBeenCalledWith('Ready.pdf');
  });
});
