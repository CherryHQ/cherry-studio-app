import { ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { Provider } from '@/shared/data/types/provider';

import { ProviderModelSyncError } from '../../../models/components/ProviderModelSyncError';
import type { useProviderInlineModelSync } from '../../hooks/useProviderInlineModelSync';
import { ProviderModelPullPreviewContent } from '../../modelAdd/components/ProviderModelPullPreviewContent';

export function ProviderDetailInlineSyncView({
  hasConfiguredModels,
  isConfiguredModelsLoading,
  onAddModelManually,
  onConfigure,
  provider,
  searchText,
  sync,
}: {
  hasConfiguredModels: boolean;
  isConfiguredModelsLoading: boolean;
  onAddModelManually: () => void;
  onConfigure: () => void;
  provider: Provider | undefined;
  searchText: string;
  sync: ReturnType<typeof useProviderInlineModelSync>;
}) {
  const { t } = useI18n();
  const {
    close,
    isApplying,
    isPreviewLoading,
    loadSyncPreview,
    preview,
    selectedIds,
    syncLoadResult,
    toggleAll,
    toggleModel,
  } = sync;

  if (preview) {
    return (
      <ProviderModelPullPreviewContent
        isApplying={isApplying}
        preview={preview}
        provider={provider}
        searchText={searchText}
        selectedIds={selectedIds}
        toggleAll={toggleAll}
        toggleModel={toggleModel}
      />
    );
  }

  if (
    isPreviewLoading ||
    syncLoadResult === undefined ||
    (syncLoadResult === 'empty' && isConfiguredModelsLoading)
  ) {
    return (
      <StateRegion spacing="sheet">
        <ContentState.Loading title={t('settings.provider.models.pulling')} />
      </StateRegion>
    );
  }

  const retryAction = { children: t('common.retry'), onPress: loadSyncPreview };
  if (syncLoadResult !== 'empty' && syncLoadResult !== 'ready') {
    return (
      <ProviderModelSyncError
        error={syncLoadResult}
        onAddModelManually={onAddModelManually}
        onConfigure={onConfigure}
        onRetry={loadSyncPreview}
        provider={provider}
      />
    );
  }

  return (
    <StateRegion spacing="sheet">
      {hasConfiguredModels ? (
        <ContentState.Empty
          primaryAction={{ children: t('common.done'), onPress: close }}
          secondaryAction={retryAction}
          title={t('settings.provider.models.pullUpToDate')}
        />
      ) : (
        <ContentState.Empty
          description={t('settings.provider.models.pullEmptyDescription')}
          primaryAction={{
            children: t('settings.provider.models.addTitle'),
            onPress: onAddModelManually,
          }}
          secondaryAction={retryAction}
          title={t('settings.provider.models.pullEmpty')}
        />
      )}
    </StateRegion>
  );
}
