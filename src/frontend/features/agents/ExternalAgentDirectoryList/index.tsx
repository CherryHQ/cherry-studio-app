import InfoIcon from '@cherrystudio/app-icons/icons/info';
import { ContentState, IdentityList } from '@cherrystudio/ui/components';
import { PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { type ReactElement, useCallback, useMemo } from 'react';

import { useI18n } from '@/frontend/i18n';

export type ExternalAgentRowPresentation = {
  accessibilityLabel: string;
  avatar: ReactElement;
  title: string;
  mark?: ReactElement;
  description?: string;
  status?: string;
  rowTestID: string;
  detailAction: {
    label: string;
    onPress: () => void;
    testID: string;
  };
};

type ExternalDirectoryExtraData<TContext> = {
  context: TContext;
  lastId: string | undefined;
  onSelectAgent: (agentId: string) => void;
};

function keyExtractor<T extends { id: string }>(item: T) {
  return item.id;
}

/**
 * Shared read-only directory list for external Agents (enterprise Team Agents and paired Desktop
 * Remote Agents), keeping `IdentityList` row geometry, empty/loading/error states, and `extraData`
 * reference stability aligned across sources.
 */
export function ExternalAgentDirectoryList<T extends { id: string }, TContext = undefined>({
  bottomInset,
  context,
  emptyTitle,
  errorTitle,
  hideEmpty = false,
  isError,
  isFiltering,
  isLoading,
  items,
  listHeader,
  loadingAccessibilityLabel,
  onRetry,
  onSelectAgent,
  renderRow,
  testID,
}: {
  bottomInset: number;
  context: TContext;
  emptyTitle: string;
  errorTitle: string;
  hideEmpty?: boolean;
  isError: boolean;
  isFiltering: boolean;
  isLoading: boolean;
  items: readonly T[];
  listHeader?: ReactElement;
  loadingAccessibilityLabel: string;
  onRetry: () => void;
  onSelectAgent: (agentId: string) => void;
  renderRow: (item: T, context: TContext) => ExternalAgentRowPresentation;
  testID: string;
}) {
  const { t } = useI18n();
  const lastId = items.at(-1)?.id;
  const listExtraData = useMemo<ExternalDirectoryExtraData<TContext>>(
    () => ({
      context,
      lastId,
      onSelectAgent,
    }),
    [context, lastId, onSelectAgent],
  );

  const renderItem = useCallback(
    ({ extraData, index, item }: LegendListRenderItemProps<T>) => {
      const {
        context: rowContext,
        lastId: rowLastId,
        onSelectAgent: selectAgent,
      } = extraData as ExternalDirectoryExtraData<TContext>;
      const row = renderRow(item, rowContext);

      return (
        <PageContainer gutter="none" maxWidth="reading">
          <IdentityList.Slice first={index === 0} last={item.id === rowLastId}>
            <IdentityList.Row
              layout="split"
              accessibilityLabel={row.accessibilityLabel}
              onPress={() => selectAgent(item.id)}
              testID={row.rowTestID}
              avatar={row.avatar}
              title={row.title}
              mark={row.mark}
              description={row.description}
              status={row.status}
              action={{
                icon: InfoIcon,
                label: row.detailAction.label,
                onPress: row.detailAction.onPress,
                testID: row.detailAction.testID,
              }}
            />
          </IdentityList.Slice>
        </PageContainer>
      );
    },
    [renderRow],
  );

  const listEmpty =
    isLoading && !items.length ? (
      <StateRegion>
        <ContentState.Loading accessibilityLabel={loadingAccessibilityLabel} />
      </StateRegion>
    ) : isError && !items.length ? (
      <StateRegion>
        <ContentState.Error
          primaryAction={{
            children: t('common.retry'),
            onPress: onRetry,
          }}
          title={errorTitle}
        />
      </StateRegion>
    ) : isFiltering ? (
      <StateRegion>
        <ContentState.Empty title={t('agent.list.noResults')} />
      </StateRegion>
    ) : hideEmpty ? null : (
      <StateRegion>
        <ContentState.Empty title={emptyTitle} />
      </StateRegion>
    );

  return (
    <IdentityList
      bottomInset={bottomInset}
      data={items}
      extraData={listExtraData}
      keyExtractor={keyExtractor}
      ListEmptyComponent={listEmpty}
      ListHeaderComponent={listHeader}
      renderItem={renderItem}
      testID={testID}
    />
  );
}
