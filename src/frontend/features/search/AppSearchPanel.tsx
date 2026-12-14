import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  Button,
  ContentState,
  SearchField,
  Spinner,
  Surface,
  Typography,
} from '@cherrystudio/ui/components';
import { layoutSpacing, ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { cn } from '@cherrystudio/ui/utils';
import {
  LegendList,
  type LegendListRef,
  type LegendListRenderItemProps,
} from '@legendapp/list/react-native';
import { createContext, use, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  type AppSearchGroup,
  type AppSearchPanelProps,
  type AppSearchRequest,
  useAppSearchResults,
} from '@/frontend/appShell/search';
import { useResetScrollOnChange } from '@/frontend/hooks/useResetScrollOnChange';

const SEARCH_RESULT_ESTIMATED_HEIGHT = 72;

const SearchPaginationContext = createContext<
  | (Pick<ReturnType<typeof useAppSearchResults>, 'loadingGroupKey' | 'loadMore'> & {
      canLoadMore: boolean;
    })
  | null
>(null);

type StoredSearchRequest = AppSearchRequest<unknown, unknown, unknown>;

type AppSearchListItem =
  | { key: string; title: string; type: 'header' }
  | { item: unknown; key: string; type: 'result' }
  | { groupKey: string; hasResults: boolean; key: string; type: 'more' };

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
  const insets = useSafeAreaInsets();
  const {
    changeFilters: handleFiltersChange,
    changeQuery: handleQueryChange,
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
  const listRef = useResetScrollOnChange<LegendListRef>(resultVersion);
  const canLoadMore = phase === 'ready';
  const pagination = useMemo(
    () => ({ canLoadMore, loadingGroupKey, loadMore }),
    [canLoadMore, loadingGroupKey, loadMore],
  );
  const listItems = useMemo(() => buildListItems(groups, request), [groups, request]);
  const isRefreshing = phase === 'loading' && listItems.length > 0;
  const listExtraData = useMemo(
    () => ({ isRefreshing, isSelected, matchedQuery }),
    [isRefreshing, isSelected, matchedQuery],
  );
  const clearQuery = useCallback(() => handleQueryChange(''), [handleQueryChange]);
  const handleEndReached = useCallback(() => loadMore(), [loadMore]);
  const handleSelect = useCallback(
    (item: unknown) => {
      if (isRefreshing) return;
      onSelect(item as TItem);
    },
    [isRefreshing, onSelect],
  );
  const renderItem = useCallback(
    ({ item }: LegendListRenderItemProps<AppSearchListItem>) => {
      if (item.type === 'header') {
        return (
          <View className="px-5 pt-4 pb-2">
            <Typography.Body accessibilityRole="header" emphasis="medium">
              {item.title}
            </Typography.Body>
          </View>
        );
      }

      if (item.type === 'more') {
        return <SearchGroupContinuation groupKey={item.groupKey} hasResults={item.hasResults} />;
      }

      const selected = isSelected?.(item.item as TItem) ?? false;
      return (
        <Pressable
          accessibilityLabel={request.getAccessibilityLabel(item.item)}
          accessibilityRole="button"
          accessibilityState={{ ...request.getAccessibilityState?.(item.item), selected }}
          className="min-h-12 justify-center px-2"
          disabled={isRefreshing || undefined}
          onPress={() => handleSelect(item.item)}
        >
          {({ pressed }) => (
            <View
              className={cn(
                'rounded-xl px-3',
                selected && 'bg-secondary/70',
                pressed && 'bg-foreground/5',
              )}
            >
              {request.renderItem(item.item, { query: matchedQuery })}
            </View>
          )}
        </Pressable>
      );
    },
    [handleSelect, isRefreshing, isSelected, matchedQuery, request],
  );
  const FilterComponent = request.filter?.component;

  return (
    <SearchPaginationContext value={pagination}>
      <KeyboardAvoidingView
        behavior="padding"
        // The dock already includes this inset; keep its 12px gap when the keyboard replaces it.
        keyboardVerticalOffset={-insets.bottom}
        style={styles.page}
      >
        <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
          {request.filter && FilterComponent ? (
            <View className="px-5 pt-4 pb-3">
              <FilterComponent
                context={request.filter.context}
                onChange={handleFiltersChange}
                query={query.trim()}
                value={filters}
              />
            </View>
          ) : null}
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
            <ContentStack
              accessibilityState={{ busy: isRefreshing }}
              size="fill"
              pointerEvents={isRefreshing ? 'none' : 'auto'}
            >
              <LegendList
                accessibilityElementsHidden={isRefreshing}
                contentContainerStyle={styles.listContent}
                data={listItems}
                estimatedItemSize={SEARCH_RESULT_ESTIMATED_HEIGHT}
                extraData={listExtraData}
                getItemType={getListItemType}
                importantForAccessibility={isRefreshing ? 'no-hide-descendants' : 'auto'}
                ref={listRef}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                keyExtractor={listKeyExtractor}
                ListEmptyComponent={
                  query.trim() ? (
                    <View className={cn('px-6', request.emptyIcon ? 'py-6' : 'py-12')}>
                      <ContentState.Empty
                        description={request.emptyText}
                        icon={request.emptyIcon}
                      />
                    </View>
                  ) : null
                }
                ListFooterComponent={
                  loadingGroupKey === null ? (
                    <View className="items-center py-4">
                      <Spinner accessibilityLabel={t('appSearch.loading')} />
                    </View>
                  ) : null
                }
                maintainVisibleContentPosition
                onEndReached={handleEndReached}
                onEndReachedThreshold={0.7}
                recycleItems
                renderItem={renderItem}
                showsVerticalScrollIndicator={false}
                style={[styles.list, isRefreshing && styles.dimmedList]}
              />
              {isRefreshing ? (
                <Spinner
                  accessible
                  accessibilityLabel={t('appSearch.loading')}
                  accessibilityLiveRegion="polite"
                  accessibilityRole="progressbar"
                  accessibilityState={{ busy: true }}
                  className="absolute right-5 bottom-4"
                  size="sm"
                />
              ) : null}
            </ContentStack>
          )}
          <View
            className="flex-row items-center gap-3 px-4 pt-3"
            style={{ paddingBottom: insets.bottom + 12 }}
          >
            <SearchField
              accessibilityLabel={request.placeholder}
              autoFocus
              clearAccessibilityLabel={t('common.clear')}
              onChangeText={handleQueryChange}
              onClear={clearQuery}
              placeholder={request.placeholder}
              style={styles.searchField}
              testID="app-search-input"
              value={query}
              variant="filled"
            />
            <Surface interactive shape="circle">
              <Button
                accessibilityLabel={t('common.close')}
                icon={<XIcon />}
                onPress={onClose}
                shape="pill"
                size="lg"
                testID="app-search-close"
                variant="ghost"
              />
            </Surface>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SearchPaginationContext>
  );
}

function SearchGroupContinuation({
  groupKey,
  hasResults,
}: {
  groupKey: string;
  hasResults: boolean;
}) {
  const { t } = useTranslation();
  const pagination = use(SearchPaginationContext);
  if (!pagination) return null;
  return (
    <View className="items-start px-5 py-3">
      <Button
        disabled={!pagination.canLoadMore || pagination.loadingGroupKey !== undefined}
        loading={pagination.loadingGroupKey === groupKey}
        onPress={() => pagination.loadMore(groupKey)}
        variant="ghost"
      >
        {t(hasResults ? 'appSearch.loadMore' : 'appSearch.continueSearch')}
      </Button>
    </View>
  );
}

function buildListItems(
  groups: readonly AppSearchGroup<unknown>[],
  request: StoredSearchRequest,
): AppSearchListItem[] {
  return groups
    .filter((group) => group.items.length > 0 || group.nextCursor)
    .flatMap((group) => [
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
    ]);
}

function listKeyExtractor(item: AppSearchListItem) {
  return item.key;
}

function getListItemType(item: AppSearchListItem) {
  return item.type;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { flex: 1 },
  dimmedList: { opacity: 0.6 },
  listContent: { flexGrow: 1, paddingBottom: layoutSpacing.itemGap },
  searchField: { flex: 1 },
});
