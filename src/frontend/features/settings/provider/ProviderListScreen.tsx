import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  ContentState,
  LockedGroupSlice,
  type MenuItem,
  ScrollInteractionBoundary,
  Section,
  Sortable,
  Spinner,
  useSortableScrollController,
  useToast,
} from '@cherrystudio/ui/components';
import { duration, easing } from '@cherrystudio/ui/motion';
import { cn } from '@cherrystudio/ui/utils';
import type { LegendListRef } from '@legendapp/list/react-native';
import { AnimatedLegendList } from '@legendapp/list/reanimated';
import { useQuery as useTanStackQuery } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type AccessibilityProps, StyleSheet, View, type ViewProps } from 'react-native';
import { LinearTransition, ReduceMotion, useReducedMotion } from 'react-native-reanimated';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';
import { withPolicy, withResourcePolicy } from '@/frontend/components/Policy';
import { queryKeys, useBackendModule, useMutation, useQuery, useReorder } from '@/frontend/data';
import { dataApiCollectionFilters } from '@/frontend/data/utils/optimisticQueryUpdate';
import { reorderLocally } from '@/frontend/data/utils/reorder';
import { toSearchKeywords } from '@/frontend/utils/search';
import type { ProviderCatalogEntry } from '@/shared/contracts';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { capabilityPolicy } from '@/shared/data/managedPolicy';
import type { Provider } from '@/shared/data/types/provider';

import { SettingsGroupedSeparator } from '../components/SettingsServiceRow';
import { ProviderCatalogListRow } from './components/ProviderCatalogListRow';
import { buildProviderListModel, type ProviderListItem } from './components/providerListItems';
import { ProviderListRow } from './components/ProviderListRow';
import { ProviderQuickActionsSection } from './components/ProviderQuickActionsSection';
import { useProviderSetup } from './hooks/useProviderSetup';
import { PROVIDER_LIST_STALE_TIME } from './providerListQuery';

const PROVIDER_ROW_ESTIMATED_HEIGHT = 56;
const EMPTY_PROVIDERS: readonly Provider[] = [];
const EMPTY_CATALOG_ENTRIES: readonly ProviderCatalogEntry[] = [];
const providerListTransition = LinearTransition.duration(duration.base)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);

type ProviderListExtraData = {
  canEditProviders: boolean;
  canReorderProviders: boolean;
  onMoveToTop: (groupId: string, fromIndex: number) => void;
};

// Adding or importing providers is not offered when the organization supplies them.
const ProviderListHeader = withPolicy(RouteHeader, (policy) =>
  policy.canEdit('provider') ? {} : { rightActions: undefined },
);

/**
 * One item's share of its card, so the list can stay virtualized. An organization's providers share
 * one locked group instead of a card per section.
 */
function ProviderListSliceView({
  children,
  item,
  managed = false,
}: {
  children: ReactNode;
  item: ProviderListItem;
  managed?: boolean;
}) {
  if (managed) {
    const slice = (
      <LockedGroupSlice
        isFirst={item.kind === 'header' && item.isFirst}
        isLast={item.kind === 'provider' && item.endsList === true}
      >
        {item.kind === 'header' ? <View className="px-4">{children}</View> : children}
      </LockedGroupSlice>
    );
    return item.kind === 'header' ? <View className="mx-4">{slice}</View> : slice;
  }
  return item.kind === 'header' ? (
    // Mirrors a titled `Section`: the title sits 12pt inside the card edge, 4pt above it.
    <View className={cn('px-7 pb-1', item.isFirst ? 'pt-2' : 'pt-6')}>{children}</View>
  ) : (
    <View
      className={cn(
        'overflow-hidden bg-card',
        item.isFirst && 'rounded-t-2xl',
        item.isLast && 'rounded-b-2xl',
      )}
      style={styles.cardSlice}
    >
      {children}
    </View>
  );
}
const ProviderListSlice = withPolicy(ProviderListSliceView, (policy) => ({
  managed: policy.managed,
}));

function ProviderSortableSlice({
  accessibilityActions,
  item,
  onAccessibilityAction,
  onOpen,
  onToggle,
}: {
  accessibilityActions?: AccessibilityProps['accessibilityActions'];
  item: Extract<ProviderListItem, { kind: 'provider' }>;
  onAccessibilityAction?: ViewProps['onAccessibilityAction'];
  onOpen: (provider: Provider) => void;
  onToggle: (provider: Provider, isEnabled: boolean) => void;
}) {
  return (
    <ProviderListSlice item={item}>
      {item.isFirst ? null : <SettingsGroupedSeparator />}
      <ProviderListRow
        accessibilityActions={accessibilityActions}
        isEnabled={item.isEnabled}
        isPending={item.isPending}
        onAccessibilityAction={onAccessibilityAction}
        onOpen={onOpen}
        onToggle={onToggle}
        provider={item.provider}
      />
    </ProviderListSlice>
  );
}

const keyExtractor = (item: ProviderListItem) => `${item.kind}:${item.id}`;
const getItemType = (item: ProviderListItem) => item.kind;

function ProviderListView({ canEditProviders = true }: { canEditProviders?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const providersModule = useBackendModule('providers');
  const { isPreparing, openSetup } = useProviderSetup();
  const reducedMotion = useReducedMotion();
  const scroll = useSortableScrollController<LegendListRef>();
  const isNavigatingRef = useRef(false);
  const hasFocusedOnceRef = useRef(false);
  const pendingProviderIdsRef = useRef(new Set<string>());
  const [query, setQuery] = useState('');
  const [pendingProviderStates, setPendingProviderStates] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const keywords = useMemo(() => toSearchKeywords(query), [query]);
  const isFiltering = keywords.length > 0;
  const hasPendingProviderUpdate = pendingProviderStates.size > 0;
  const canReorderProviders = canEditProviders && !isFiltering && !hasPendingProviderUpdate;
  const showQuickActions = canEditProviders && !isFiltering;

  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedOnceRef.current) {
        hasFocusedOnceRef.current = true;
        return;
      }
      isNavigatingRef.current = false;
    }, []),
  );

  const { reorder: reorderProviders } = useReorder<Provider>({
    getId: (provider) => provider.id,
    onError: () => toast.show({ label: t('common.reorderFailed'), variant: 'danger' }),
    queryFilters: [
      dataApiCollectionFilters('/providers'),
      dataApiCollectionFilters('/providers/page'),
    ],
    resource: '/providers',
  });

  const updateProviderEnabledMutation = useMutation('PATCH', '/providers/:id', {
    refresh: ({ args }) =>
      args
        ? ['/providers', '/providers/page', `/providers/${args.params.id}`]
        : ['/providers', '/providers/page'],
  });
  const updateProviderEnabled = updateProviderEnabledMutation.trigger;
  const toggleProviderEnabled = useCallback(
    (provider: Provider, isEnabled: boolean) => {
      const needsSetup = isEnabled && provider.id !== CLOUD_PROVIDER_ID;
      if (
        provider.isEnabled === isEnabled ||
        pendingProviderIdsRef.current.has(provider.id) ||
        (needsSetup && isPreparing)
      ) {
        return;
      }

      pendingProviderIdsRef.current.add(provider.id);
      setPendingProviderStates((current) => new Map(current).set(provider.id, isEnabled));

      const update = needsSetup
        ? openSetup(provider.id, '/settings/provider')
        : updateProviderEnabled({
            body: { isEnabled },
            params: { id: provider.id },
          }).catch(() => {
            toast.show({ label: t('settings.provider.toast.toggleFailed'), variant: 'danger' });
          });

      void update.finally(() => {
        pendingProviderIdsRef.current.delete(provider.id);
        setPendingProviderStates((current) => {
          const next = new Map(current);
          next.delete(provider.id);
          return next;
        });
      });
    },
    [isPreparing, openSetup, t, toast, updateProviderEnabled],
  );

  const allProvidersQuery = useQuery('/providers', {
    staleTime: PROVIDER_LIST_STALE_TIME,
  });
  const catalogQuery = useTanStackQuery({
    enabled: canEditProviders,
    queryFn: providersModule.listCatalog,
    queryKey: queryKeys.providers.catalog(),
    staleTime: PROVIDER_LIST_STALE_TIME,
  });
  const savedProviders = allProvidersQuery.data ?? EMPTY_PROVIDERS;
  const catalogEntries = canEditProviders
    ? (catalogQuery.data ?? EMPTY_CATALOG_ENTRIES)
    : EMPTY_CATALOG_ENTRIES;

  const openProvider = useCallback(
    (provider: Provider) => {
      if (isNavigatingRef.current) {
        return;
      }

      isNavigatingRef.current = true;
      router.push({
        pathname: '/settings/provider/[providerId]',
        params: { providerId: provider.id, providerName: provider.name },
      });
    },
    [router],
  );
  const openCatalogPreset = useCallback(
    (entry: ProviderCatalogEntry) => {
      if (isNavigatingRef.current) {
        return;
      }

      isNavigatingRef.current = true;
      router.push({
        pathname: '/settings/provider/[providerId]',
        params: {
          autoEnable: 'true',
          presetId: entry.id,
          providerId: entry.id,
          providerName: entry.name,
        },
      });
    },
    [router],
  );
  const openCustomProvider = useCallback(() => {
    if (isNavigatingRef.current) {
      return;
    }

    isNavigatingRef.current = true;
    router.push('/settings/provider/new');
  }, [router]);
  const openDesktopSync = useCallback(() => {
    if (isNavigatingRef.current) {
      return;
    }

    isNavigatingRef.current = true;
    router.push({
      pathname: '/settings/provider/desktop-sync',
      params: { returnTo: '/settings/provider' },
    });
  }, [router]);

  const { disabledMovable, disabledMovableIds, enabledMovable, enabledMovableIds, providerItems } =
    useMemo(
      () =>
        buildProviderListModel({
          canEditProviders,
          catalogEntries,
          disabledTitle: (count) => t('settings.provider.section.disabled', { count }),
          enabledTitle: (count) => t('settings.provider.section.enabled', { count }),
          isEnterprise: isEnterpriseProfile(),
          keywords,
          pendingProviderStates,
          savedProviders,
        }),
      [canEditProviders, catalogEntries, keywords, pendingProviderStates, savedProviders, t],
    );

  const handleReorderProviderGroup = useCallback(
    (groupId: string, fromIndex: number, toIndex: number) => {
      if (!canReorderProviders) return;
      const group = groupId === 'enabled' ? enabledMovable : disabledMovable;
      if (group.length <= 1) return;
      void reorderProviders(group, reorderLocally(group, fromIndex, toIndex));
    },
    [canReorderProviders, disabledMovable, enabledMovable, reorderProviders],
  );

  const handleMoveToTop = useCallback(
    (groupId: string, fromIndex: number) => {
      handleReorderProviderGroup(groupId, fromIndex, 0);
    },
    [handleReorderProviderGroup],
  );

  const listExtraData = useMemo<ProviderListExtraData>(
    () => ({
      canEditProviders,
      canReorderProviders,
      onMoveToTop: handleMoveToTop,
    }),
    [canEditProviders, canReorderProviders, handleMoveToTop],
  );

  const renderProviderItem = useCallback(
    ({ extraData, item }: { extraData?: ProviderListExtraData; item: ProviderListItem }) => {
      if (item.kind === 'header') {
        return (
          <Sortable.Chrome>
            <ProviderListSlice item={item}>
              <Section.Header accessibilityRole="header" title={item.title} />
            </ProviderListSlice>
          </Sortable.Chrome>
        );
      }

      if (item.kind === 'catalog') {
        return (
          <Sortable.Chrome className="mx-4">
            <ProviderListSlice item={item}>
              {item.isFirst ? null : <SettingsGroupedSeparator />}
              <ProviderCatalogListRow entry={item.entry} onOpen={openCatalogPreset} />
            </ProviderListSlice>
          </Sortable.Chrome>
        );
      }

      const canEdit = extraData?.canEditProviders ?? canEditProviders;
      const canReorder = extraData?.canReorderProviders ?? canReorderProviders;
      const canMove = !item.isPinned && canReorder && item.groupSize > 1;
      const menuItems: MenuItem[] = canEdit
        ? [
            {
              id: 'details',
              label: t('settings.provider.actions.details'),
              onPress: () => openProvider(item.provider),
            },
            ...(canMove && item.groupIndex > 0
              ? [
                  {
                    id: 'move-to-top',
                    label: t('common.moveToTop'),
                    onPress: () => extraData?.onMoveToTop(item.groupId, item.groupIndex),
                  },
                ]
              : []),
            {
              id: 'toggle-enabled',
              label: t(
                item.isEnabled
                  ? 'settings.provider.disableProvider'
                  : 'settings.provider.enableProvider',
              ),
              onPress: () => toggleProviderEnabled(item.provider, !item.isEnabled),
            },
          ]
        : [];

      return (
        <View className="mx-4">
          <Sortable.Item
            accessibilityLabels={{
              moveDown: t('common.moveDown', { name: item.provider.name }),
              moveToTop: t('common.moveToTop'),
              moveUp: t('common.moveUp', { name: item.provider.name }),
            }}
            disabled={!canEdit || item.isPending}
            estimatedHeight={PROVIDER_ROW_ESTIMATED_HEIGHT}
            groupId={item.groupId}
            groupSize={item.groupSize}
            id={item.provider.id}
            index={item.groupIndex}
            menuItems={menuItems}
            movable={canMove}
            renderOverlay={() => (
              <ProviderListRow
                isEnabled={item.isEnabled}
                isPending={item.isPending}
                onOpen={openProvider}
                onToggle={toggleProviderEnabled}
                provider={item.provider}
              />
            )}
          >
            <ProviderSortableSlice
              item={item}
              onOpen={openProvider}
              onToggle={toggleProviderEnabled}
            />
          </Sortable.Item>
        </View>
      );
    },
    [
      canEditProviders,
      canReorderProviders,
      openCatalogPreset,
      openProvider,
      t,
      toggleProviderEnabled,
    ],
  );

  const isLoading = allProvidersQuery.isPending || (canEditProviders && catalogQuery.isPending);
  const hasCatalogError = canEditProviders && catalogQuery.isError;
  const loadError =
    allProvidersQuery.isError || hasCatalogError ? (
      <ContentState.Error
        primaryAction={{
          children: t('common.retry'),
          onPress: () => {
            if (allProvidersQuery.isError) void allProvidersQuery.refetch();
            if (hasCatalogError) void catalogQuery.refetch();
          },
        }}
        title={t('settings.provider.catalog.loadFailed')}
      />
    ) : null;
  const loadingIndicator = isLoading ? (
    <View className="h-16 items-center justify-center">
      <Spinner accessibilityLabel={t('settings.provider.loading')} />
    </View>
  ) : null;
  const quickActions = showQuickActions ? (
    <ProviderQuickActionsSection onOpenDesktopSync={openDesktopSync} />
  ) : null;
  const listHeader =
    quickActions || loadError ? (
      <Sortable.Chrome className="gap-4 px-4 pt-2 pb-4">
        {quickActions}
        {loadError}
      </Sortable.Chrome>
    ) : null;
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('settings.provider.add.title'),
        icon: PlusIcon,
        key: 'provider-add-custom',
        nativeIcon: require('@/assets/header-toolbar/plus.png'),
        onPress: openCustomProvider,
        testID: 'provider-add-custom',
        type: 'icon',
      },
    ],
    [openCustomProvider, t],
  );

  return (
    <>
      <ProviderListHeader rightActions={rightActions} title={t('settings.pages.provider.title')} />
      <InlineSearch onChangeText={setQuery} value={query} />
      <View className="min-h-0 flex-1 pb-5">
        {providerItems.length > 0 ? (
          <Sortable.Root scrollController={scroll.controller} testID="provider-list-sortable">
            {({ isDragging }) => (
              <ScrollInteractionBoundary>
                {(scrollHandlers) => (
                  <>
                    {canReorderProviders && enabledMovable.length > 0 ? (
                      <Sortable.Group
                        estimatedItemHeight={PROVIDER_ROW_ESTIMATED_HEIGHT}
                        groupId="enabled"
                        itemIds={enabledMovableIds}
                        onReorder={({ fromIndex, toIndex }) =>
                          handleReorderProviderGroup('enabled', fromIndex, toIndex)
                        }
                      />
                    ) : null}
                    {canReorderProviders && disabledMovable.length > 0 ? (
                      <Sortable.Group
                        estimatedItemHeight={PROVIDER_ROW_ESTIMATED_HEIGHT}
                        groupId="disabled"
                        itemIds={disabledMovableIds}
                        onReorder={({ fromIndex, toIndex }) =>
                          handleReorderProviderGroup('disabled', fromIndex, toIndex)
                        }
                      />
                    ) : null}
                    <AnimatedLegendList
                      {...scrollHandlers}
                      alwaysBounceVertical={false}
                      data={providerItems}
                      estimatedItemSize={PROVIDER_ROW_ESTIMATED_HEIGHT}
                      extraData={listExtraData}
                      getItemType={getItemType}
                      itemLayoutAnimation={
                        reducedMotion || isDragging ? undefined : providerListTransition
                      }
                      keyboardDismissMode="on-drag"
                      keyboardShouldPersistTaps="handled"
                      keyExtractor={keyExtractor}
                      ListFooterComponent={loadingIndicator}
                      ListHeaderComponent={listHeader}
                      maintainVisibleContentPosition={false}
                      onScroll={scroll.onScroll}
                      recycleItems
                      ref={scroll.setRef}
                      renderItem={renderProviderItem}
                      scrollEnabled={!isDragging}
                      showsVerticalScrollIndicator={false}
                      style={styles.list}
                      testID="provider-list"
                    />
                  </>
                )}
              </ScrollInteractionBoundary>
            )}
          </Sortable.Root>
        ) : (
          <View className="gap-4 px-4 pt-2">
            {quickActions}
            {loadError ?? loadingIndicator ?? (
              <Section>
                <Section.Item label={t('settings.provider.search.empty')} />
              </Section>
            )}
          </View>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  cardSlice: {
    borderCurve: 'continuous',
  },
  list: {
    flex: 1,
  },
});

const PolicyAwareProviderListView = withPolicy(ProviderListView, (policy) => ({
  canEditProviders: policy.canEdit('provider'),
}));

/** The organization configures every provider of an enterprise profile; rows still open details. */
export default withResourcePolicy(PolicyAwareProviderListView, () =>
  capabilityPolicy('providerSettings'),
);
