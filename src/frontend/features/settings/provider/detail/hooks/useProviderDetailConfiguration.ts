import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useRef, useState } from 'react';

import { useSavedProviderConfiguration } from '@/frontend/components/ProviderConfiguration';
import {
  canStartOidcSignIn,
  getOidcConfig,
  normalizeApiKeyEntries,
  getEffectiveAuthConfig,
  shouldShowApiKeys,
  getPrimaryEndpoint,
  getProviderPrimaryBaseUrl,
  buildProviderPrimaryBaseUrlUpdates,
} from '@/frontend/components/ProviderConfiguration/editing';
import { resolveProviderConfigurationEndpointTypes } from '@/frontend/components/ProviderConfiguration/validation';
import { useBackendModule } from '@/frontend/data';
import { useProviderActions } from '@/frontend/data/providers/useCatalogActions';
import { useUpdateProvider } from '@/frontend/data/providers/useCatalogMutations';
import { useI18n } from '@/frontend/i18n';
import type {
  ProviderAddress,
  ProviderConfigurationValue,
} from '@/frontend/types/providerConfiguration';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import type { UpdateProviderInput } from '@/shared/data/api/schemas/providers';
import type { ApiKeyEntry, AuthConfig, Provider } from '@/shared/data/types/provider';

import { isProviderConfigurationReady } from '../utils/providerDetailAutoSync';

/** Preview an uninstalled preset without writing until the first setup action. */
export function useProviderDetailConfiguration({
  presetId,
  providerId,
}: {
  presetId?: string;
  providerId: string;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { importPreset } = useProviderActions();
  const providersModule = useBackendModule('providers');
  const saved = useSavedProviderConfiguration(providerId);
  const updateProvider = useUpdateProvider();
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

  const ensurePresetImported = useCallback(async (): Promise<Provider | null> => {
    if (saved.provider) return saved.provider;
    if (importedProvider) return importedProvider;
    if (!presetId) return null;

    setIsImporting(true);
    try {
      importPromiseRef.current ??= importPreset(presetId);
      const created = await importPromiseRef.current;
      setImportedProvider(created);
      return created;
    } catch {
      toast.show({ label: t('settings.provider.catalog.importFailed'), variant: 'danger' });
      return null;
    } finally {
      importPromiseRef.current = null;
      setIsImporting(false);
    }
  }, [importedProvider, importPreset, presetId, saved.provider, t, toast]);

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
        await updateProvider(created.id, updates);
        return true;
      } catch {
        toast.show({ label: t('settings.provider.apiService.saveFailed'), variant: 'danger' });
        return false;
      } finally {
        setIsImporting(false);
      }
    },
    [ensurePresetImported, updateProvider, t, toast],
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
    const oidcConfig = getOidcConfig(virtualPreset);

    return {
      account: capabilities.signIn
        ? {
            capabilities,
            // Login starts before import and can outlive the first saved credentials.
            onBusyChange: saved.onAccountBusyChange,
            signedIn: false,
            signInHint:
              oidcConfig && !canStartOidcSignIn(oidcConfig, address)
                ? t('settings.provider.oidc.incomplete')
                : undefined,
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
      oidc: oidcConfig
        ? {
            config: oidcConfig,
            save: (oidc) => importAndPatch(() => ({ providerSettings: { oidc } })),
          }
        : undefined,
      vertexAuth: vertexConfig
        ? {
            config: vertexConfig,
            save: (authConfig: AuthConfig) => importAndPatch(() => ({ authConfig })),
          }
        : undefined,
    };
  }, [
    importAndPatch,
    isImporting,
    isVirtualPreset,
    providersModule.accounts,
    saved.onAccountBusyChange,
    t,
    virtualPreset,
  ]);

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
