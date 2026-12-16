import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import {
  ArchiveList,
  ContentState,
  EmptyIllustration,
  FileCollection,
} from '@cherrystudio/ui/components';
import { StateRegion, useHeaderInset } from '@cherrystudio/ui/layout';
import { supportsLiquidGlass } from '@cherrystudio/ui/materials';
import { useFocusEffect, useIsFocused } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { useInfiniteQuery, useQuery } from '@/frontend/data/hooks';
import { TRASH_RETENTION_MS, type TrashFilter } from '@/shared/data/api/schemas/trash';

import { TrashEntryRow } from './components/TrashEntryRow';
import { useTrashActions } from './hooks/useTrashActions';

const DAY_MS = 24 * 60 * 60 * 1000;
const filterOrder: readonly TrashFilter[] = ['all', 'session', 'agent', 'files'];
const filterLabelKeys = {
  all: 'trash.filter.all',
  session: 'trash.filter.sessions',
  agent: 'trash.filter.agents',
  files: 'trash.filter.files',
} as const satisfies Record<TrashFilter, string>;
const emptyTitleKeys = {
  all: 'trash.empty',
  session: 'trash.emptySessions',
  agent: 'trash.emptyAgents',
  files: 'trash.emptyFiles',
} as const satisfies Record<TrashFilter, string>;

export function TrashScreen({
  applyHorizontalInsets = true,
  headerTransparent = true,
}: {
  applyHorizontalInsets?: boolean;
  headerTransparent?: boolean;
} = {}) {
  const { t, i18n } = useTranslation();
  const focused = useIsFocused();
  const [filter, setFilter] = useState<TrashFilter>('all');
  const [now, setNow] = useState(Date.now);
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') setNow(Date.now());
      });
      return () => subscription.remove();
    }, []),
  );

  const list = useInfiniteQuery('/trash', {
    enabled: focused,
    limit: 30,
    query: filter === 'all' ? undefined : { filter },
  });
  const summary = useQuery('/trash/summary', { enabled: focused });
  const actions = useTrashActions();
  const entries = useMemo(() => list.pages.flatMap((page) => page.items), [list.pages]);
  const filterItems = useMemo(
    () =>
      filterOrder.map((value) => ({
        label: t(filterLabelKeys[value]),
        testID: `trash-filter-${value}`,
        value,
      })),
    [t],
  );
  const size = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 }).format(
    (summary.data?.fileBytes ?? 0) / 1_000_000,
  );
  const refresh = () => Promise.all([list.refresh(), summary.refetch()]);
  const error = list.error ?? summary.error;
  const rightActions: HeaderToolbarAction[] = [
    {
      accessibilityLabel: t('common.more'),
      icon: EllipsisIcon,
      key: 'trash-menu',
      nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
      type: 'menu',
      items: [
        {
          destructive: true,
          disabled: actions.isPending || !summary.data?.total || Boolean(summary.error),
          id: 'trash-empty',
          label: t('trash.emptyAll'),
          onPress: () => actions.requestEmpty(),
        },
      ],
    },
  ];

  const reportedTopInset = useHeaderInset(useHeaderHeight());
  const topInset = headerTransparent && supportsLiquidGlass() ? reportedTopInset : 0;

  return (
    <>
      <RouteHeader rightActions={rightActions} title={t('trash.title')} />
      <ArchiveList
        applyHorizontalInsets={applyHorizontalInsets}
        filters={
          <FileCollection.Filters
            accessibilityLabel={t('trash.filter.label')}
            items={filterItems}
            onValueChange={setFilter}
            value={filter}
          />
        }
        notice={t('trash.retention')}
        summary={summary.data?.files ? t('trash.fileBytes', { size }) : undefined}
        topInset={topInset}
        data={entries}
        keyExtractor={(item) => `${item.kind}:${item.id}`}
        extraData={{ actions, now }}
        renderItem={({ item }) => (
          <TrashEntryRow
            daysLeft={t('trash.daysLeft', {
              count: Math.max(1, Math.ceil((item.deletedAt + TRASH_RETENTION_MS - now) / DAY_MS)),
            })}
            isPending={actions.isPending}
            item={item}
            onDelete={actions.requestDelete}
            onRestore={actions.restore}
          />
        )}
        ListEmptyComponent={
          <StateRegion placement="flow" spacing="section">
            {list.isLoading ? (
              <ContentState.Loading />
            ) : error ? (
              <ContentState.Error
                title={t('trash.loadFailed')}
                primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
              />
            ) : (
              <ContentState.Empty
                icon={<EmptyIllustration scene="trash" />}
                prominence="prominent"
                title={t(emptyTitleKeys[filter])}
              />
            )}
          </StateRegion>
        }
        ListFooterComponent={
          entries.length > 0 && error ? (
            <ContentState.Error
              title={t('trash.loadFailed')}
              primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
            />
          ) : list.isLoadingMore ? (
            <ContentState.Loading />
          ) : null
        }
        onEndReached={() => {
          if (!list.error) void list.loadNext();
        }}
        onRefresh={() => void refresh()}
        refreshing={list.isRefreshing && !list.isLoadingMore}
      />
    </>
  );
}
