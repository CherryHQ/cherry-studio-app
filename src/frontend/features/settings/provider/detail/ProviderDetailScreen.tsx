import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, ContentState } from '@cherrystudio/ui/components';
import { duration } from '@cherrystudio/ui/motion';
import { useQueryClient } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { readProviderSetupReturnTo } from '@/frontend/appShell/navigation';
import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import { ModelRegistryGate } from '@/frontend/components/ModelRegistry';
import { withCapability } from '@/frontend/components/Policy';
import { SelectionToolbar } from '@/frontend/components/Selection';
import { queryKeys, useBackendModule, useQuery } from '@/frontend/data';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { Model } from '@/shared/data/types/model';

import { useProviderApiServiceSheetClose } from '../apiService';
import { useProviderDeletion } from '../hooks/useProviderDeletion';
import { ProviderModelPurposeTabs } from '../models/components/ProviderModelPurposeTabs';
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

const modelListEntering = FadeIn.duration(duration.fast).reduceMotion(ReduceMotion.System);

export default function ProviderDetailSettingsScreen() {
  const { autoEnable, openSync, presetId, providerId, providerName, returnTo } =
    useLocalSearchParams<{
      autoEnable?: string;
      openSync?: string;
      presetId?: string;
      providerId?: string;
      providerName?: string;
      returnTo?: string;
    }>();

  if (!providerId) {
    return <Redirect href="/settings/provider" />;
  }
  if (providerId === CLOUD_PROVIDER_ID) return <CloudProviderDetail />;

  return (
    <ProviderDetail
      autoEnable={autoEnable === 'true'}
      key={providerId}
      openSync={openSync === 'true'}
      presetId={presetId}
      providerId={providerId}
      providerName={providerName}
      returnTo={readProviderSetupReturnTo(returnTo)}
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
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const providersModule = useBackendModule('providers');
  const [autoEnable, setAutoEnable] = useState(initialAutoEnable);
  const [modelPurpose, setModelPurpose] = useState<ProviderModelPurpose>('all');
  const [isConfigPanelOpen, setIsConfigPanelOpen] = useState(false);
  const [isMoreSheetOpen, setIsMoreSheetOpen] = useState(false);
  const [configInlineError, setConfigInlineError] = useState<string | null>(null);
  const [lastHandledAuthErrorKey, setLastHandledAuthErrorKey] = useState<string | null>(null);

  const configuration = useProviderDetailConfiguration({ presetId, providerId });
  const {
    ensurePresetImported,
    isConfigured,
    isLoadError,
    isVirtualPreset,
    provider,
    providerQuery,
  } = configuration;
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
  const management = useProviderModelManagement(providerId, managedModels, listedModels);
  const isModelListFiltered = isModelSearchActive || effectiveModelPurpose !== 'all';
  const showsModelPurposeTabs = hasMultipleProviderModelPurposes(modelPurposeCounts);
  const isConfigurationBusy = configuration.value?.isBusy ?? false;
  const handleInlineSyncApplied = useCallback(async () => {
    if (!autoEnable || provider?.isEnabled) return;
    try {
      await providersModule.enable(providerId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.detail(providerId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.list() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.page() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.list() }),
      ]);
    } catch {
      // Leave provider disabled silently if preconditions remain unmet.
    }
  }, [autoEnable, provider?.isEnabled, providerId, providersModule, queryClient]);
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
    setConfigInlineError(t('settings.provider.models.syncRecovery.authentication'));
  }

  const { allowNavigation, requestClose } = useProviderApiServiceSheetClose({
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
    if (sync.syncLoadResult === 'authentication') {
      setConfigInlineError(t('settings.provider.models.syncRecovery.authentication'));
    }
  };

  function openModelAddSettings(shouldEnable = false) {
    const detailReturnTo = `/settings/provider/${encodeURIComponent(providerId)}`;
    router.push({
      params: {
        mode: 'manual',
        returnTo: shouldEnable ? (returnTo ?? detailReturnTo) : detailReturnTo,
        ...(shouldEnable ? { enableProvider: 'true' } : {}),
        ...(configuredProviderName ? { providerName: configuredProviderName } : {}),
        providerId,
      },
      pathname: '/settings/provider/[providerId]/model-add',
    });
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

  if (isLoadError && !isSyncMode) {
    return (
      <>
        <RouteHeader
          onBack={requestClose}
          title={providerName ?? t('settings.provider.tabs.configuration')}
        />
        <View className="flex-1 justify-center px-6">
          <ContentState.Error
            description={t('settings.provider.detail.loadFailedDescription')}
            primaryAction={{
              children: t('common.retry'),
              onPress: () => void providerQuery.refetch(),
            }}
            title={t('settings.provider.detail.loadFailed')}
          />
        </View>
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
          onChangeText={setModelSearchText}
          placeholder={t('modelPicker.searchPlaceholder')}
          value={modelSearchText}
        />
      )}
      {management.isSelecting || (isSyncMode && !isConfigured) ? null : (
        <ProviderDetailConfigPanel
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
        <Animated.View
          className="flex-1"
          entering={modelListEntering}
          key={isSyncMode ? 'sync' : 'models'}
        >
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
                  provider={provider}
                  staleModels={autoSync.staleModels}
                />
              ) : null}
              {!management.isSelecting &&
              !isVirtualPreset &&
              (managedModels.length > 0 || isConfigured) ? (
                <View className="flex-row items-center justify-between px-4 py-2">
                  <Text className="text-sm text-muted-foreground">
                    {t('settings.provider.models.management.listTitle', {
                      count: managedModels.length,
                    })}
                  </Text>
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
                </View>
              ) : null}
              {management.isSelecting ||
              managedModels.length === 0 ? null : showsModelPurposeTabs ? (
                <View className="px-4 pb-3">
                  <ProviderModelPurposeTabs
                    onChange={setModelPurpose}
                    value={effectiveModelPurpose}
                  />
                </View>
              ) : null}
              {!isVirtualPreset && allProviderModelsQuery.isError ? (
                <View className="px-6 py-10">
                  <ContentState.Error
                    primaryAction={{
                      children: t('common.retry'),
                      onPress: () => void allProviderModelsQuery.refetch(),
                    }}
                    title={t('settings.provider.models.management.loadFailed')}
                  />
                </View>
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
        </Animated.View>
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
