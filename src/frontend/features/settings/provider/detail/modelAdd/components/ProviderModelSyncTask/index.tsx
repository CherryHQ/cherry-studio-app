import { ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { formatApiHost, getBaseUrl } from '@cherrystudio/universal/utils/url';
import { useState } from 'react';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';
import { ProviderRequestUrl } from '@/frontend/components/ProviderConfiguration/fields';
import { useProviderModelPull } from '@/frontend/data/providers/useProviderModelPull';
import { useI18n } from '@/frontend/i18n';

import { ProviderModelSyncError } from '../../../../models/components/ProviderModelSyncError';
import { useConfirmModelSyncRemoval } from '../../../../models/hooks/useConfirmModelSyncRemoval';
import { useProviderModelPullSelection } from '../../../../models/hooks/useProviderModelPullSelection';
import type { ProviderModelPullPreview } from '../../../../models/utils/providerModelPullPreview';
import { useProviderModelTask } from '../../hooks/useProviderModelTask';
import type { ProviderModelTaskProps } from '../../types';
import { ProviderModelPullPreviewContent } from '../ProviderModelPullPreviewContent';
import { ProviderModelSetupCompletion } from '../ProviderModelSetupCompletion';

const EMPTY_PULL_PREVIEW: ProviderModelPullPreview = { added: [], missing: [] };

export function ProviderModelSyncTask({
  provider,
  returnTo,
  shouldEnableProvider,
  hasConfiguredModels,
  isConfiguredModelsLoading,
}: ProviderModelTaskProps & { hasConfiguredModels: boolean; isConfiguredModelsLoading: boolean }) {
  const { t } = useI18n();
  const [searchText, setSearchText] = useState('');
  const confirmRemoval = useConfirmModelSyncRemoval();
  const modelListUrl =
    provider.presetProviderId == null &&
    provider.modelListSource !== 'registry' &&
    (provider.defaultChatEndpoint === 'openai-chat-completions' ||
      provider.defaultChatEndpoint === 'openai-responses')
      ? `${formatApiHost(getBaseUrl(provider))}/models`
      : null;
  const {
    applyModelChange,
    cancelPull,
    isPreviewLoading,
    loadSyncPreview,
    preview,
    syncLoadResult,
  } = useProviderModelPull({ providerId: provider.id, preload: true });
  const {
    applySelection,
    isApplying,
    selectedIds,
    toggleAll: toggleAllSyncModels,
    toggleModel: toggleSyncModel,
  } = useProviderModelPullSelection({
    applyModelChange,
    preview: preview ?? EMPTY_PULL_PREVIEW,
  });
  const {
    completeAfterSave,
    completeFlow,
    hasSavedModels,
    isEnabling,
    openConfiguration,
    openManualAdd,
    requestClose,
  } = useProviderModelTask({
    provider,
    returnTo,
    shouldEnableProvider,
    isSaving: isApplying,
    beforeNavigate: cancelPull,
  });
  const syncSubmitLabel = shouldEnableProvider
    ? t('settings.provider.models.completeSetup')
    : selectedIds.size === 0
      ? t('settings.provider.models.pullApply')
      : t('settings.provider.models.pullApplySelected', { count: selectedIds.size });
  async function applySyncSelection() {
    if (await applySelection()) {
      setSearchText('');
      await completeAfterSave();
    }
  }
  function handleSyncSubmit() {
    if (selectedIds.size === 0 || isApplying || isEnabling) return;
    confirmRemoval({
      confirmLabel: syncSubmitLabel,
      missing: preview?.missing,
      onConfirm: applySyncSelection,
      selectedIds,
    });
  }
  const rightActions: HeaderToolbarAction[] =
    hasSavedModels || !preview
      ? []
      : [
          {
            accessibilityLabel: syncSubmitLabel,
            disabled: selectedIds.size === 0 || isApplying || isEnabling,
            key: 'apply-model-changes',
            label: isApplying ? t('common.saving') : syncSubmitLabel,
            onPress: handleSyncSubmit,
            type: 'label',
          },
        ];

  const showSetupCompletion = hasSavedModels && shouldEnableProvider;

  return (
    <>
      <RouteHeader
        onBack={requestClose}
        rightActions={rightActions}
        title={t('settings.provider.models.syncTitle')}
      />
      {showSetupCompletion ? null : (
        <InlineSearch
          hideNavigationBar={false}
          onChangeText={setSearchText}
          placeholder={t('modelPicker.searchPlaceholder')}
          value={searchText}
        />
      )}
      <ContentStack size="fill">
        {modelListUrl && !hasSavedModels ? (
          <StateRegion spacing="progress" gap="compact">
            <ProviderRequestUrl
              label={t('settings.provider.apiService.modelListUrl')}
              url={modelListUrl}
            />
            <Typography.Caption>
              {t('settings.provider.apiService.modelListHint')}
            </Typography.Caption>
          </StateRegion>
        ) : null}
        {showSetupCompletion ? (
          <ProviderModelSetupCompletion
            isEnabling={isEnabling}
            onComplete={completeFlow}
            onConfigure={openConfiguration}
            onAddModel={openManualAdd}
          />
        ) : preview ? (
          <ProviderModelPullPreviewContent
            isApplying={isApplying}
            preview={preview}
            provider={provider}
            searchText={searchText}
            selectedIds={selectedIds}
            toggleAll={toggleAllSyncModels}
            toggleModel={toggleSyncModel}
          />
        ) : isPreviewLoading ||
          syncLoadResult === undefined ||
          (syncLoadResult === 'empty' && isConfiguredModelsLoading) ? (
          <StateRegion spacing="sheet">
            <ContentState.Loading title={t('settings.provider.models.pulling')} />
          </StateRegion>
        ) : syncLoadResult !== 'empty' && syncLoadResult !== 'ready' ? (
          <ProviderModelSyncError
            error={syncLoadResult}
            onAddModelManually={openManualAdd}
            onConfigure={openConfiguration}
            onRetry={loadSyncPreview}
            provider={provider}
            showDescription
          />
        ) : hasConfiguredModels ? (
          <StateRegion spacing="sheet">
            <ContentState.Empty
              primaryAction={{
                children: t(
                  shouldEnableProvider ? 'settings.provider.models.completeSetup' : 'common.done',
                ),
                onPress: () => void completeFlow(),
                disabled: isEnabling,
              }}
              secondaryAction={{ children: t('common.retry'), onPress: loadSyncPreview }}
              title={t('settings.provider.models.pullUpToDate')}
            />
          </StateRegion>
        ) : (
          <StateRegion spacing="sheet">
            <ContentState.Empty
              description={t('settings.provider.models.pullEmptyDescription')}
              primaryAction={{
                children: t('settings.provider.models.addTitle'),
                onPress: openManualAdd,
              }}
              secondaryAction={{ children: t('common.retry'), onPress: loadSyncPreview }}
              title={t('settings.provider.models.pullEmpty')}
            />
          </StateRegion>
        )}
      </ContentStack>
    </>
  );
}
