import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, ContentState, Typography, CompactList } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { parseProviderRoute } from '@/frontend/appShell/navigation/providerSetupRoute';
import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import { ModelRegistryGate } from '@/frontend/components/ModelRegistry';
import { withCapability } from '@/frontend/components/Policy';
import { useProviderEditGuard } from '@/frontend/components/ProviderConfiguration/editing';
import { SelectionToolbar } from '@/frontend/components/Selection';
import { useQuery } from '@/frontend/data';
import { useProviderActions } from '@/frontend/data/providers/useCatalogActions';
import { useI18n } from '@/frontend/i18n';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { Model } from '@/shared/data/types/model';

import { useProviderDeletion } from '../hooks/useProviderDeletion';
import { ProviderModelPurposeTabs } from '../models/components/ProviderModelPurposeTabs';
import { modelSyncAuthErrorKey } from '../models/components/ProviderModelSyncError';
import { useProviderModelManagement } from '../models/hooks/useProviderModelManagement';
import {
  filterProviderModelsByPurpose,
  getEffectiveProviderModelPurpose,
  getProviderModelPurposeCounts,
  hasMultipleProviderModelPurposes,
  type ProviderModelPurpose,
} from '../models/utils/providerModelPurpose';
import { CloudProviderDetail } from './components/CloudProviderDetail';
import { ManagedProviderDetail } from './components/ManagedProviderDetail';
import { ProviderDetailConfigPanel } from './components/ProviderDetailConfigPanel';
import { ProviderDetailHeaderTitle } from './components/ProviderDetailHeaderTitle';
import { ProviderDetailInlineSyncView } from './components/ProviderDetailInlineSyncView';
import {
  ProviderDetailMoreSheet,
  hasProviderDetailMoreItems,
} from './components/ProviderDetailMoreSheet';
import { ProviderModelList } from './components/ProviderModelList';
import { ProviderStaleModelsBanner } from './components/ProviderStaleModelsBanner';
import { useProviderAutoSync } from './hooks/useProviderAutoSync';
import { useProviderDetailConfiguration } from './hooks/useProviderDetailConfiguration';
import { useProviderDetailSettings } from './hooks/useProviderDetailSettings';
import { useProviderInlineModelSync } from './hooks/useProviderInlineModelSync';

export function ProviderDetailScreen() {
  const { autoEnable, openSync, presetId, providerId, providerName, returnTo } =
    parseProviderRoute(useLocalSearchParams());

  if (!providerId) {
    return <Redirect href="/settings/provider" />;
  }
  if (providerId === CLOUD_PROVIDER_ID) return <CloudProviderDetail />;

  return (
    <ProviderDetail
      autoEnable={autoEnable}
      key={providerId}
      openSync={openSync}
      presetId={presetId}
      providerId={providerId}
      providerName={providerName}
      returnTo={returnTo}
    />
  );
}

type ProviderDetailProps = {
  autoEnable?: boolean;
  openSync?: boolean;
  presetId?: string;
  providerId: string;
  providerName?: string;
  returnTo?: string;
};

/** Organization providers open read-only. */
const ProviderDetail = withCapability<ProviderDetailProps>(
  'providerSettings',
  ProviderDetailSettings,
  ManagedProviderDetail,
);

function ProviderDetailSettings({
  autoEnable: initialAutoEnable = false,
  openSync = false,
  presetId,
  providerId,
  providerName,
  returnTo,
}: ProviderDetailProps) {
  const { t } = useI18n();
  const router = useRouter();
  const { enableProvider } = useProviderActions();
  const [autoEnable, setAutoEnable] = useState(initialAutoEnable);
  const [modelPurpose, setModelPurpose] = useState<ProviderModelPurpose>('all');
  const [isConfigPanelOpen, setIsConfigPanelOpen] = useState(false);
  const [isMoreSheetOpen, setIsMoreSheetOpen] = useState(false);
  const [configInlineError, setConfigInlineError] = useState<string | null>(null);
  const [lastHandledAuthErrorKey, setLastHandledAuthErrorKey] = useState<string | null>(null);

  const configuration = useProviderDetailConfiguration({ presetId, providerId });
  const { ensurePresetImported, isConfigured, isError, isVirtualPreset, provider } = configuration;
  const connectionKey = configuration.value?.connectionKey;
  const [lastConnectionKey, setLastConnectionKey] = useState(connectionKey);
  if (lastConnectionKey !== connectionKey) {
    setLastConnectionKey(connectionKey);
    if (configInlineError !== null) {
      setConfigInlineError(null);
    }
  }

  const { models, modelsQuery } = useProviderDetailSettings(isVirtualPreset ? '' : providerId);
  const allProviderModelsQuery = useQuery('/models', {
    enabled: Boolean(providerId) && !isVirtualPreset,
    query: { providerId },
  });
  const allProviderModels = useMemo(
    () => (isVirtualPreset ? [] : (allProviderModelsQuery.data ?? [])),
    [allProviderModelsQuery.data, isVirtualPreset],
  );
  const managedModels = allProviderModels;

  const supportedModelIds = useMemo(
    () => (modelsQuery.data ? new Set(models.map((model) => model.id)) : undefined),
    [models, modelsQuery.data],
  );
  const {
    isFiltering: isModelSearchActive,
    query: modelSearchText,
    results: searchedModels,
    setQuery: setModelSearchText,
  } = useInlineSearch({
    fields: (model: Model) => [model.id, model.modelId, model.name, model.group, model.description],
    items: managedModels,
  });
  const modelPurposeCounts = useMemo(
    () => getProviderModelPurposeCounts(managedModels),
    [managedModels],
  );
  const effectiveModelPurpose = getEffectiveProviderModelPurpose(modelPurpose, modelPurposeCounts);
  const listedModels = useMemo(
    () => filterProviderModelsByPurpose(searchedModels, effectiveModelPurpose),
    [effectiveModelPurpose, searchedModels],
  );
  const management = useProviderModelManagement(managedModels, listedModels);
  const isModelListFiltered = isModelSearchActive || effectiveModelPurpose !== 'all';
  const showsModelPurposeTabs = hasMultipleProviderModelPurposes(modelPurposeCounts);
  const isConfigurationBusy = configuration.value?.isBusy ?? false;
  const handleInlineSyncApplied = useCallback(async () => {
    if (!autoEnable || provider?.isEnabled) return;
    try {
      await enableProvider(providerId);
    } catch {
      // Leave provider disabled silently if preconditions remain unmet.
    }
  }, [autoEnable, provider?.isEnabled, providerId, enableProvider]);
  const sync = useProviderInlineModelSync({
    initialOpen: openSync,
    onApplied: handleInlineSyncApplied,
    onExit: () => {
      setAutoEnable(false);
      setModelSearchText('');
    },
    providerId,
  });
  const { isSyncMode } = sync;

  const autoSync = useProviderAutoSync({
    autoEnable,
    connectionKey,
    currentModels: managedModels,
    isConfigured: isConfigured && !isConfigurationBusy && !isSyncMode,
    isModelsLoaded: !isVirtualPreset && allProviderModelsQuery.isSuccess,
    isVirtualPreset,
    provider,
    providerId,
  });

  const isInitialAutoSyncing = autoSync.isSyncing && managedModels.length === 0;

  if (!isSyncMode && autoSync.authErrorKey && lastHandledAuthErrorKey !== autoSync.authErrorKey) {
    setLastHandledAuthErrorKey(autoSync.authErrorKey);
    setIsConfigPanelOpen(true);
    setConfigInlineError(
      t(
        autoSync.accessFailure === 'permission'
          ? 'onboarding.model.error.permission'
          : modelSyncAuthErrorKey(provider),
      ),
    );
  }

  const { allowNavigation, requestClose } = useProviderEditGuard({
    hasUnsavedChanges: false,
    isSaving: configuration.isSaving || management.isDeleting,
  });
  const { isDeleting, requestDelete } = useProviderDeletion({ onBeforeDismiss: allowNavigation });

  const handleDelete = useCallback(() => {
    if (provider && !isVirtualPreset) {
      requestDelete(provider);
    }
  }, [isVirtualPreset, provider, requestDelete]);

  const configuredProviderName = provider?.name;
  const resolvedProviderName =
    configuredProviderName ?? providerName ?? t('settings.provider.tabs.configuration');

  const startModelSync = () => {
    if (!isConfigured || isVirtualPreset) {
      setIsConfigPanelOpen(true);
      return;
    }
    setIsConfigPanelOpen(false);
    setModelSearchText('');
    sync.open();
  };

  const configureAfterSync = () => {
    sync.close();
    setIsConfigPanelOpen(true);
    const failure = sync.syncLoadResult;
    if (typeof failure !== 'object') return;
    if (failure.reasonCode === 'permission') {
      setConfigInlineError(t('onboarding.model.error.permission'));
    } else if (failure.reasonCode === 'auth') {
      setConfigInlineError(t(modelSyncAuthErrorKey(provider)));
    }
  };

  function openModelAddSettings(shouldEnable = false) {
    const detailReturnTo = destinations.provider.returnTo(providerId);
    router.push(
      destinations.provider.addModels({
        mode: 'manual',
        returnTo: shouldEnable ? (returnTo ?? detailReturnTo) : detailReturnTo,
        enableProvider: shouldEnable,
        ...(configuredProviderName ? { providerName: configuredProviderName } : {}),
        providerId,
      }),
    );
  }
  const openManualAdd = () => openModelAddSettings();

  const handleToggleConfigPanel = useCallback(() => {
    if (!isConfigured || management.isSelecting || isSyncMode) return;
    setIsConfigPanelOpen((open) => !open);
  }, [isConfigured, isSyncMode, management.isSelecting]);

  const handleCloseConfigPanel = useCallback(() => {
    setIsConfigPanelOpen(false);
  }, []);

  const handleCredentialsCommitted = useCallback(() => {
    setIsConfigPanelOpen(false);
    setConfigInlineError(null);
    autoSync.triggerPostConfigureSync();
  }, [autoSync]);

  const handleOpenMoreSheet = useCallback(() => {
    setIsMoreSheetOpen(true);
  }, []);

  const handleCloseMoreSheet = useCallback(() => {
    setIsMoreSheetOpen(false);
  }, []);

  const showMoreAction = hasProviderDetailMoreItems(configuration.value, isVirtualPreset);
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () =>
      showMoreAction
        ? [
            {
              accessibilityLabel: t('common.more'),
              disabled: !configuration.value || isConfigurationBusy || management.isDeleting,
              icon: EllipsisIcon,
              key: 'provider-detail-more',
              nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
              onPress: handleOpenMoreSheet,
              type: 'icon',
            },
          ]
        : [],
    [
      configuration.value,
      handleOpenMoreSheet,
      isConfigurationBusy,
      management.isDeleting,
      showMoreAction,
      t,
    ],
  );

  if (isError && !isSyncMode) {
    return (
      <>
        <RouteHeader
          onBack={requestClose}
          title={providerName ?? t('settings.provider.tabs.configuration')}
        />
        <StateRegion placement="fill" spacing="row">
          <ContentState.Error
            description={t('settings.provider.detail.loadFailedDescription')}
            primaryAction={{
              children: t('common.retry'),
              onPress: configuration.retry,
            }}
            title={t('settings.provider.detail.loadFailed')}
          />
        </StateRegion>
      </>
    );
  }

  return (
    <>
      <RouteHeader
        onBack={isSyncMode ? sync.close : requestClose}
        rightActions={isSyncMode ? (sync.applyAction ? [sync.applyAction] : []) : rightActions}
        selection={
          management.isSelecting
            ? { onExit: management.finishSelection, selectedCount: management.selectedIds.size }
            : undefined
        }
        title={resolvedProviderName}
        titleElement={
          <ProviderDetailHeaderTitle
            isConfigOpen={isConfigPanelOpen}
            isConfigured={isConfigured}
            isSyncMode={isSyncMode}
            isSyncing={autoSync.isSyncing && !isInitialAutoSyncing}
            logoKey={provider?.logoKey}
            onToggleConfig={handleToggleConfigPanel}
            presetProviderId={provider?.presetProviderId ?? presetId}
            providerId={providerId}
            providerName={resolvedProviderName}
          />
        }
      />
      {/* Search mounts with the header, not with the models: letting a finished load add the
          native search bar leaves it detached from the navigation bar. Multi-select is a
          deliberate mode change, so it still unmounts the field. */}
      {management.isSelecting ? null : (
        <InlineSearch
          hideNavigationBar={!isSyncMode}
          onChangeText={setModelSearchText}
          placeholder={t('modelPicker.searchPlaceholder')}
          value={modelSearchText}
        />
      )}
      {management.isSelecting || (isSyncMode && !isConfigured) ? null : (
        <ProviderDetailConfigPanel
          hasModels={managedModels.length > 0}
          inlineError={configInlineError}
          isConfigured={isConfigured}
          isOpen={!isSyncMode && isConfigPanelOpen}
          isVirtualPreset={isVirtualPreset}
          onClose={handleCloseConfigPanel}
          onCredentialsCommitted={handleCredentialsCommitted}
          onEnsurePresetImported={ensurePresetImported}
          value={configuration.value}
        />
      )}
      <ModelRegistryGate>
        <CompactList.Pane key={isSyncMode ? 'sync' : 'models'}>
          {isSyncMode ? (
            <ProviderDetailInlineSyncView
              hasConfiguredModels={managedModels.length > 0}
              isConfiguredModelsLoading={allProviderModelsQuery.isPending}
              onAddModelManually={() => {
                sync.close();
                openModelAddSettings(autoEnable && !provider?.isEnabled);
              }}
              onConfigure={configureAfterSync}
              provider={provider}
              searchText={modelSearchText}
              sync={sync}
            />
          ) : (
            <>
              {!management.isSelecting && autoSync.staleModels.length > 0 ? (
                <ProviderStaleModelsBanner
                  isCleaning={autoSync.isCleaningStale}
                  onCleanup={autoSync.cleanupStaleModels}
                  staleModels={autoSync.staleModels}
                />
              ) : null}
              {!management.isSelecting &&
              !isVirtualPreset &&
              (managedModels.length > 0 || isConfigured) ? (
                <CompactList.Actions>
                  <Typography.Description>
                    {t('settings.provider.models.management.listTitle', {
                      count: managedModels.length,
                    })}
                  </Typography.Description>
                  <Button
                    disabled={!provider || isConfigurationBusy || management.isDeleting}
                    icon={<RefreshCwIcon />}
                    onPress={startModelSync}
                    size="xs"
                    testID="provider-detail-sync-models"
                    variant="ghost"
                  >
                    {t('settings.provider.models.syncTitle')}
                  </Button>
                </CompactList.Actions>
              ) : null}
              {management.isSelecting ||
              managedModels.length === 0 ? null : showsModelPurposeTabs ? (
                <CompactList.Filters>
                  <ProviderModelPurposeTabs
                    onChange={setModelPurpose}
                    value={effectiveModelPurpose}
                  />
                </CompactList.Filters>
              ) : null}
              {!isVirtualPreset && allProviderModelsQuery.isError ? (
                <StateRegion spacing="sheet">
                  <ContentState.Error
                    primaryAction={{
                      children: t('common.retry'),
                      onPress: () => void allProviderModelsQuery.refetch(),
                    }}
                    title={t('settings.provider.models.management.loadFailed')}
                  />
                </StateRegion>
              ) : isConfigured || managedModels.length > 0 ? (
                <ProviderModelList
                  groupByPurpose={effectiveModelPurpose === 'all'}
                  isEndpointSelectionDisabled={management.isDeleting}
                  isFiltered={isModelListFiltered}
                  isLoading={
                    (!isVirtualPreset && allProviderModelsQuery.isPending) || isInitialAutoSyncing
                  }
                  isSearchActive={isModelSearchActive}
                  loadingTitle={
                    isInitialAutoSyncing ? t('settings.provider.models.pulling') : undefined
                  }
                  management={management}
                  models={allProviderModels}
                  onAddModelManually={isVirtualPreset ? undefined : openManualAdd}
                  onPullModels={startModelSync}
                  provider={provider}
                  supportedModelIds={supportedModelIds}
                  visibleModels={listedModels}
                />
              ) : null}
            </>
          )}
        </CompactList.Pane>
      </ModelRegistryGate>
      {management.isSelecting ? (
        <SelectionToolbar
          allSelected={management.allSelected}
          isPending={management.isDeleting}
          onDelete={() => management.requestDelete()}
          onToggleAll={management.toggleAll}
          selectableCount={management.selectableCount}
          selectedCount={management.selectedIds.size}
        />
      ) : null}
      <ProviderDetailMoreSheet
        isDeleting={isDeleting}
        isVirtualPreset={isVirtualPreset}
        onAddModelManually={openManualAdd}
        onClose={handleCloseMoreSheet}
        onDelete={handleDelete}
        open={isMoreSheetOpen}
        value={configuration.value}
      />
    </>
  );
}

export { useProviderDetailSettings } from './hooks/useProviderDetailSettings';
