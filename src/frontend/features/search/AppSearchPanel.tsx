import { ContentState, RecoveryNotice, SearchPanel } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import { createContext, use, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type AppSearchGroup,
  type AppSearchPanelProps,
  type AppSearchRequest,
  useAppSearchResults,
} from '@/frontend/appShell/search';

const SearchPaginationContext = createContext<
  | (Pick<
      ReturnType<typeof useAppSearchResults>,
      'loadingGroupKey' | 'loadMore' | 'failedGroupKeys'
    > & {
      canLoadMore: boolean;
    })
  | null
>(null);

type StoredSearchRequest = AppSearchRequest<unknown, unknown, unknown>;

type AppSearchListItem =
  | { key: string; title: string; type: 'header' }
  | { item: unknown; key: string; type: 'result' }
  | { groupKey?: string; hasResults: boolean; key: string; type: 'more' };

/**
 * The search view: a result list over a bottom query field and close button. The `/search` route
 * closes after a selection; the wide sidebar keeps the same panel open beside the chat it opens.
 */
export function AppSearchPanel<TItem>({
  isSelected,
  onClose,
  onSelect,
  request: typedRequest,
}: AppSearchPanelProps<TItem>) {
  const request = typedRequest as unknown as StoredSearchRequest;
  const { t } = useTranslation();
  const {
    changeFilters: handleFiltersChange,
    changeQuery: handleQueryChange,
    failedGroupKeys,
    filters,
    groups,
    loadingGroupKey,
    loadMore,
    matchedQuery,
    phase,
    query,
    resultVersion,
    retry,
  } = useAppSearchResults(request);
  const canLoadMore = phase === 'ready';
  const pagination = useMemo(
    () => ({ canLoadMore, failedGroupKeys, loadingGroupKey, loadMore }),
    [canLoadMore, failedGroupKeys, loadingGroupKey, loadMore],
  );
  const pageFailed = failedGroupKeys.includes(null);
  const listItems = useMemo(() => {
    const items = buildListItems(groups, request);
    if (pageFailed) items.push({ type: 'more', key: 'retry', hasResults: true });
    return items;
  }, [groups, pageFailed, request]);
  const isRefreshing = phase === 'loading' && listItems.length > 0;
  const listExtraData = useMemo(
    () => ({ isRefreshing, isSelected, matchedQuery }),
    [isRefreshing, isSelected, matchedQuery],
  );
  const clearQuery = useCallback(() => handleQueryChange(''), [handleQueryChange]);
  const handleEndReached = useCallback(() => loadMore(), [loadMore]);
  const handleSelect = useCallback(
    (item: unknown) => {
      if (isRefreshing || request.isItemDisabled?.(item)) return;
      onSelect(item as TItem);
    },
    [isRefreshing, onSelect, request],
  );
  const renderItem = useCallback(
    ({ item }: LegendListRenderItemProps<AppSearchListItem>) => {
      if (item.type === 'header') {
        return <SearchPanel.Header>{item.title}</SearchPanel.Header>;
      }

      if (item.type === 'more') {
        return <SearchGroupContinuation groupKey={item.groupKey} hasResults={item.hasResults} />;
      }

      const selected = isSelected?.(item.item as TItem) ?? false;
      const itemDisabled = request.isItemDisabled?.(item.item) ?? false;
      const baseAccessibilityState = request.getAccessibilityState?.(item.item);
      const accessibilityState = itemDisabled
        ? { ...baseAccessibilityState, disabled: true }
        : baseAccessibilityState;
      return (
        <SearchPanel.Result
          accessibilityLabel={request.getAccessibilityLabel(item.item)}
          accessibilityState={accessibilityState}
          selected={selected}
          disabled={isRefreshing || itemDisabled || undefined}
          onPress={() => handleSelect(item.item)}
        >
          {request.renderItem(item.item, { query: matchedQuery })}
        </SearchPanel.Result>
      );
    },
    [handleSelect, isRefreshing, isSelected, matchedQuery, request],
  );
  const FilterComponent = request.filter?.component;

  return (
    <SearchPaginationContext value={pagination}>
      <SearchPanel
        placeholder={request.placeholder}
        clearLabel={t('common.clear')}
        closeLabel={t('common.close')}
        onChangeText={handleQueryChange}
        onClear={clearQuery}
        onClose={onClose}
        value={query}
        inputTestID="app-search-input"
        closeTestID="app-search-close"
        filters={
          request.filter && FilterComponent ? (
            <FilterComponent
              context={request.filter.context}
              onChange={handleFiltersChange}
              query={query.trim()}
              value={filters}
            />
          ) : null
        }
      >
        {phase === 'idle' ? (
          <ContentStack size="fill" />
        ) : phase === 'loading' && listItems.length === 0 ? (
          <StateRegion placement="fill" spacing="row">
            <ContentState.Loading title={t('appSearch.loading')} />
          </StateRegion>
        ) : phase === 'error' && listItems.length === 0 ? (
          <StateRegion placement="fill" spacing="row">
            <ContentState.Error
              primaryAction={{ children: t('appSearch.retry'), onPress: retry }}
              title={t('appSearch.loadFailed')}
            />
          </StateRegion>
        ) : (
          <SearchPanel.Results
            identity={resultVersion}
            data={listItems}
            extraData={listExtraData}
            getItemType={getListItemType}
            keyExtractor={listKeyExtractor}
            refreshing={isRefreshing}
            loadingMore={loadingGroupKey === null && !pageFailed}
            loadingLabel={t('appSearch.loading')}
            empty={
              query.trim() ? { description: request.emptyText, icon: request.emptyIcon } : undefined
            }
            onEndReached={pageFailed ? undefined : handleEndReached}
            renderItem={renderItem}
          />
        )}
      </SearchPanel>
    </SearchPaginationContext>
  );
}

function SearchGroupContinuation({
  groupKey,
  hasResults,
}: {
  groupKey?: string;
  hasResults: boolean;
}) {
  const { t } = useTranslation();
  const pagination = use(SearchPaginationContext);
  if (!pagination) return null;
  const key = groupKey ?? null;
  const loading = pagination.loadingGroupKey === key;
  const disabled = !pagination.canLoadMore || pagination.loadingGroupKey !== undefined;
  const onPress = () => pagination.loadMore(groupKey);
  if (pagination.failedGroupKeys.includes(key)) {
    return (
      <RecoveryNotice
        variant="inline"
        message={t('appSearch.loadFailed')}
        retry={disabled && !loading ? undefined : { label: t('appSearch.retry'), loading, onPress }}
      />
    );
  }
  return (
    <SearchPanel.More disabled={disabled} loading={loading} onPress={onPress}>
      {t(hasResults ? 'appSearch.loadMore' : 'appSearch.continueSearch')}
    </SearchPanel.More>
  );
}

function buildListItems(
  groups: readonly AppSearchGroup<unknown>[],
  request: StoredSearchRequest,
): AppSearchListItem[] {
  return groups.flatMap((group) => {
    if (group.items.length === 0 && !group.nextCursor) return [];
    return [
      ...(group.title
        ? [{ key: `header:${group.key}`, title: group.title, type: 'header' as const }]
        : []),
      ...group.items.map((item) => ({
        item,
        key: `result:${group.key}:${request.keyExtractor(item)}`,
        type: 'result' as const,
      })),
      ...(group.nextCursor
        ? [
            {
              groupKey: group.key,
              hasResults: group.items.length > 0,
              key: `more:${group.key}`,
              type: 'more' as const,
            },
          ]
        : []),
    ];
  });
}

function listKeyExtractor(item: AppSearchListItem) {
  return item.key;
}

function getListItemType(item: AppSearchListItem) {
  return item.type;
}
