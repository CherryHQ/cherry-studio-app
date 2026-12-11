import { Button, ContentState } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { Provider } from '@/shared/data/types/provider';

import type { useProviderInlineModelSync } from '../hooks/useProviderInlineModelSync';
import { ProviderModelPullPreviewContent } from '../modelAdd/components/ProviderModelPullPreviewContent';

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
  const { t } = useTranslation();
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
        externalSearchText={searchText}
        isApplying={isApplying}
        preview={preview}
        provider={provider}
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
      <View className="px-6 py-10">
        <ContentState.Loading title={t('settings.provider.models.pulling')} />
      </View>
    );
  }

  const retryAction = { children: t('common.retry'), onPress: loadSyncPreview };
  if (syncLoadResult !== 'empty' && syncLoadResult !== 'ready') {
    const isSetupIssue =
      syncLoadResult === 'missing-oauth' || syncLoadResult === 'invalid-service-account';
    const needsConfiguration =
      isSetupIssue ||
      syncLoadResult === 'authentication' ||
      syncLoadResult === 'missing-api-key' ||
      syncLoadResult === 'disabled-api-keys' ||
      syncLoadResult === 'invalid-endpoint';
    const configureAction = {
      children: t('settings.provider.models.syncRecovery.configure'),
      onPress: onConfigure,
    };

    return (
      <View className="gap-4 px-6 py-10">
        <ContentState.Error
          description={t('settings.provider.models.syncRecovery.description')}
          primaryAction={needsConfiguration ? configureAction : retryAction}
          secondaryAction={needsConfiguration ? retryAction : configureAction}
          title={t(
            isSetupIssue
              ? `settings.provider.setup.issues.${syncLoadResult}`
              : `settings.provider.models.syncRecovery.${syncLoadResult}`,
          )}
        />
        <Button onPress={onAddModelManually} variant="ghost">
          {t('settings.provider.models.addTitle')}
        </Button>
      </View>
    );
  }

  return (
    <View className="px-6 py-10">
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
    </View>
  );
}
