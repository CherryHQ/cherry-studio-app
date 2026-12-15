import { useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule, useMutation } from '@/frontend/data';
import type {
  ProviderAddress,
  ProviderConfigurationValue,
} from '@/frontend/types/providerConfiguration';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import type { UpdateProviderInput } from '@/shared/data/api/schemas/providers';
import type { ApiKeyEntry, AuthConfig, Provider } from '@/shared/data/types/provider';

import { normalizeApiKeyEntries } from '../../apiService/utils/providerApiServiceApiKeys';
import {
  getEffectiveAuthConfig,
  shouldShowApiKeys,
} from '../../apiService/utils/providerApiServiceAuth';
import {
  getPrimaryEndpoint,
  getProviderPrimaryBaseUrl,
} from '../../apiService/utils/providerApiServiceEndpointRules';
import { buildProviderPrimaryBaseUrlUpdates } from '../../apiService/utils/providerApiServiceSave';
import { useSavedProviderConfiguration } from '../../components/ProviderConfiguration';
import { resolveProviderConfigurationEndpointTypes } from '../../components/ProviderConfiguration/utils/providerConfigurationValues';
import { isProviderConfigurationReady } from '../utils/providerDetailAutoSync';

/**
 * Wraps `useSavedProviderConfiguration` with zero-DB-write lazy preset preview support:
 * when navigating to an un-installed catalog preset (`presetId` param present and no SQLite
 * row exists yet), renders the setup form from bundled preset metadata and calls
 * `providers.importPreset(presetId)` ONLY when the user commits credentials.
 */
export function useProviderDetailConfiguration({
  presetId,
  providerId,
}: {
  presetId?: string;
  providerId: string;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const providersModule = useBackendModule('providers');
  const saved = useSavedProviderConfiguration(providerId);
  const patchProviderMutation = useMutation('PATCH', '/providers/:id');
  const [isImporting, setIsImporting] = useState(false);
  const [importedProvider, setImportedProvider] = useState<Provider | null>(null);
  const importPromiseRef = useRef<Promise<Provider> | null>(null);

  const virtualPreset = useMemo(
    () => (presetId ? providersModule.getPresetPreview(presetId) : null),
    [presetId, providersModule],
  );

  const lookupError = saved.providerQuery.error;
  const isVirtualPreset = Boolean(
    virtualPreset &&
    !saved.provider &&
    isDataApiError(lookupError) &&
    lookupError.code === ErrorCode.NOT_FOUND,
  );

  const invalidateProviderQueries = useCallback(
    async (id: string) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.list() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.page() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.detail(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.apiKeys(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers.authConfig(id) }),
      ]);
      await saved.providerQuery.refetch();
    },
    [queryClient, saved.providerQuery],
  );

  const ensurePresetImported = useCallback(async (): Promise<Provider | null> => {
    if (saved.provider) return saved.provider;
    if (importedProvider) return importedProvider;
    if (!presetId) return null;

    setIsImporting(true);
    try {
      importPromiseRef.current ??= providersModule.importPreset(presetId);
      const created = await importPromiseRef.current;
      setImportedProvider(created);
      await invalidateProviderQueries(created.id);
      return created;
    } catch {
      toast.show({ label: t('settings.provider.catalog.importFailed'), variant: 'danger' });
      return null;
    } finally {
      importPromiseRef.current = null;
      setIsImporting(false);
    }
  }, [
    importedProvider,
    invalidateProviderQueries,
    presetId,
    providersModule,
    saved.provider,
    t,
    toast,
  ]);

  const importAndPatch = useCallback(
    async (buildUpdates: (provider: Provider) => UpdateProviderInput | null): Promise<boolean> => {
      const created = await ensurePresetImported();
      if (!created) return false;
      setIsImporting(true);
      try {
        const updates = buildUpdates(created);
        if (!updates) {
          toast.show({ label: t('settings.provider.apiService.saveFailed'), variant: 'danger' });
          return false;
        }
        await patchProviderMutation.trigger({ body: updates, params: { id: created.id } });
        await invalidateProviderQueries(created.id);
        return true;
      } catch {
        toast.show({ label: t('settings.provider.apiService.saveFailed'), variant: 'danger' });
        return false;
      } finally {
        setIsImporting(false);
      }
    },
    [ensurePresetImported, invalidateProviderQueries, patchProviderMutation, t, toast],
  );

  const virtualValue = useMemo<ProviderConfigurationValue | undefined>(() => {
    if (!isVirtualPreset || !virtualPreset) return undefined;
    const effectiveAuth = getEffectiveAuthConfig(null, virtualPreset);
    const vertexConfig = effectiveAuth.type === 'iam-gcp' ? effectiveAuth : undefined;
    const showApiKeys = shouldShowApiKeys(effectiveAuth.type, virtualPreset);
    const capabilities = providersModule.accounts.getCapabilities(virtualPreset);
    const address: ProviderAddress =
      resolveProviderConfigurationEndpointTypes(virtualPreset).length > 0
        ? {
            baseUrl: getProviderPrimaryBaseUrl(virtualPreset),
            endpoint: getPrimaryEndpoint(virtualPreset),
            kind: 'primary',
          }
        : { kind: 'none' };

    return {
      account: capabilities.signIn
        ? {
            capabilities,
            onBusyChange: () => {},
            onKeysChanged: async () => {},
            signedIn: false,
          }
        : undefined,
      actions: {
        addApiKey: (entry: ApiKeyEntry) =>
          importAndPatch((created) => {
            // importPreset can return a row installed by another caller since preview.
            if (created.apiKeys.length) return null;
            return { apiKeys: normalizeApiKeyEntries([entry]) };
          }),
        removeApiKey: async () => false,
        rename: async () => false,
        reorderApiKeys: async () => false,
        setAvatar: async () => false,
        setBaseUrl: (baseUrl: string) =>
          importAndPatch((provider) => buildProviderPrimaryBaseUrlUpdates({ baseUrl, provider })),
        setDefaultEndpoint: async () => false,
        setEndpointUrl: async () => false,
        setLogoKey: async () => false,
        updateApiKey: async () => false,
      },
      address,
      apiKeys: showApiKeys ? [] : null,
      apiKeyUrl: virtualPreset.websites?.apiKey ?? virtualPreset.websites?.official,
      avatarUri: null,
      isBusy: isImporting,
      logoKey: null,
      models: [],
      name: virtualPreset.name,
      presetProviderId: virtualPreset.presetProviderId,
      provider: virtualPreset,
      providerId: virtualPreset.id,
      vertexAuth: vertexConfig
        ? {
            config: vertexConfig,
            save: (authConfig: AuthConfig) => importAndPatch(() => ({ authConfig })),
          }
        : undefined,
    };
  }, [importAndPatch, isImporting, isVirtualPreset, providersModule.accounts, virtualPreset]);

  const effectiveProvider =
    saved.provider ??
    importedProvider ??
    (isVirtualPreset ? (virtualPreset ?? undefined) : undefined);
  const effectiveValue = saved.value ?? virtualValue;
  const isConfigured =
    !isVirtualPreset && isProviderConfigurationReady(saved.value, saved.continueHint);

  return {
    ...saved,
    ensurePresetImported,
    isConfigured,
    isError: isVirtualPreset ? false : saved.isError,
    isImporting,
    isLoading: isVirtualPreset ? false : saved.isLoading,
    isSaving: saved.isSaving || isImporting,
    isVirtualPreset,
    provider: effectiveProvider,
    value: effectiveValue,
  };
}
