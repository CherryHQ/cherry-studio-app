import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useQuery as useQueryResource } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';

import { queryKeys, useBackendModule, useQuery } from '@/frontend/data';
import { useProviderEndpointRepair } from '@/frontend/data/providers/useProviderEndpointRepair';
import { useProviderAvatar, useProviderAvatarActions } from '@/frontend/hooks/useProviderAvatar';
import { useI18n } from '@/frontend/i18n';
import type {
  ProviderAddress,
  ProviderConfigurationValue,
} from '@/frontend/types/providerConfiguration';
import { accountAuthenticatesModels } from '@/shared/contracts/providerAccounts';
import type { UpdateProviderInput } from '@/shared/data/api/schemas/providers';
import type { EndpointType } from '@/shared/data/types/model';
import type { ApiKeyEntry, Provider } from '@/shared/data/types/provider';
import { sha256HexOfText } from '@/shared/utils/sha256';
import { isVertexProjectEndpoint } from '@/shared/utils/vertexAuth';

import { useProviderApiServiceQueries } from '../editing/hooks/useProviderApiServiceQueries';
import {
  getApiKeyValidationError,
  normalizeApiKeyEntries,
} from '../editing/utils/providerApiServiceApiKeys';
import { getEffectiveAuthConfig, shouldShowApiKeys } from '../editing/utils/providerApiServiceAuth';
import {
  getPrimaryEndpoint,
  getProviderPrimaryBaseUrl,
  hasConfiguredCustomProviderTextEndpoint,
  isFullyCustomProvider,
} from '../editing/utils/providerApiServiceEndpointRules';
import {
  buildProviderPrimaryBaseUrlUpdates,
  buildProviderTextEndpointUpdates,
  ProviderApiServiceSaveError,
} from '../editing/utils/providerApiServiceSave';
import {
  createProviderConfigurationValues,
  providerDefaultEndpointNeedsRepair,
  resolveProviderConfigurationEndpointTypes,
} from '../utils/providerConfigurationValues';
import { canStartOidcSignIn, getOidcConfig } from '../utils/providerOidc';
import { isVertexAuthConfigured } from '../utils/providerVertexAuth';

export function useSavedProviderConfiguration(providerId: string) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const accounts = useBackendModule('providers').accounts;
  const avatarUri = useProviderAvatar(providerId) ?? null;
  const providerAvatars = useProviderAvatarActions();
  const { apiKeysQuery, authConfigQuery, providerQuery, saveProvider } =
    useProviderApiServiceQueries(providerId);
  const provider = providerQuery.data;
  const capabilities = provider ? accounts.getCapabilities(provider) : undefined;
  const accountModels = accountAuthenticatesModels(capabilities);
  const accountQuery = useQueryResource({
    queryKey: queryKeys.providers.account(providerId),
    queryFn: () => accounts.getStatus(providerId),
    enabled: accountModels,
    staleTime: Infinity,
    retry: false,
  });
  const oauthSignedIn = accountModels && accountQuery.data?.signedIn === true;
  const modelsQuery = useQuery('/models', { enabled: Boolean(providerId), query: { providerId } });
  const models = useMemo(() => modelsQuery.data ?? [], [modelsQuery.data]);
  const [pendingCount, setPendingCount] = useState(0);
  const [isAccountBusy, setIsAccountBusy] = useState(false);
  // Keys the user just changed, shown until the saved list catches up so a switch never flickers.
  const [optimisticApiKeys, setOptimisticApiKeys] = useState<ApiKeyEntry[] | null>(null);
  const queuedApiKeys = useRef<ApiKeyEntry[] | null>(null);
  const apiKeyWrite = useRef<Promise<boolean> | null>(null);
  const avatarOpStateRef = useRef<{ logoKey: string | null; pending: number; providerId: string }>({
    logoKey: null,
    pending: 0,
    providerId: '',
  });
  const avatarOpQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  function enqueueAvatarOp<T>(
    initialLogoKey: string | null,
    work: (state: { logoKey: string | null }) => Promise<T>,
  ): Promise<T> {
    const state = avatarOpStateRef.current;
    if (state.pending === 0 || state.providerId !== providerId) {
      state.providerId = providerId;
      state.logoKey = initialLogoKey;
    }
    state.pending += 1;
    const run = avatarOpQueueRef.current
      .then(() => work(state))
      .finally(() => {
        state.pending -= 1;
      });
    avatarOpQueueRef.current = run.catch(() => undefined);
    return run;
  }
  const reads = [providerQuery, apiKeysQuery, authConfigQuery, modelsQuery];
  const required = accountModels ? [...reads, accountQuery] : reads;
  const isLoading = required.some((query) => query.isPending);
  const failed = required.filter((query) => query.isError);
  const isError = failed.length > 0;
  const apiKeys = optimisticApiKeys ?? apiKeysQuery.data;
  const isCustomProvider = isFullyCustomProvider(provider);
  const effectiveAuth = getEffectiveAuthConfig(authConfigQuery.data, provider);
  const showApiKeys = !oauthSignedIn && shouldShowApiKeys(effectiveAuth.type, provider);
  const requiresApiKey = showApiKeys && !provider?.authOptional;
  const vertexConfig = effectiveAuth.type === 'iam-gcp' ? effectiveAuth : undefined;

  async function track<T>(work: () => Promise<T>): Promise<T> {
    setPendingCount((count) => count + 1);
    try {
      return await work();
    } finally {
      setPendingCount((count) => count - 1);
    }
  }

  async function save(updates: UpdateProviderInput): Promise<boolean> {
    try {
      await track(() => saveProvider(updates));
      return true;
    } catch {
      toast.show({ label: t('settings.provider.apiService.saveFailed'), variant: 'danger' });
      return false;
    }
  }

  // Each change derives from the optimistic list, so a change made while a write is in flight
  // only replaces the queued list. One failure drops the queue and shows the saved list again.
  function saveApiKeys(next: ApiKeyEntry[]): Promise<boolean> {
    if (next.some((entry) => getApiKeyValidationError(entry, next))) {
      return Promise.resolve(false);
    }
    const normalized = normalizeApiKeyEntries(next);
    // Adding the first or removing the last key would unmount the editor before a failed save.
    if (next.length === apiKeysQuery.data?.length) setOptimisticApiKeys(normalized);
    queuedApiKeys.current = normalized;
    apiKeyWrite.current ??= (async () => {
      try {
        let saved = true;
        while (saved && queuedApiKeys.current) {
          const apiKeys = queuedApiKeys.current;
          queuedApiKeys.current = null;
          saved = await save({ apiKeys });
        }
        return saved;
      } finally {
        queuedApiKeys.current = null;
        apiKeyWrite.current = null;
        setOptimisticApiKeys(null);
      }
    })();
    return apiKeyWrite.current;
  }

  function showAddressError(error: unknown) {
    const missingEndpoint =
      error instanceof ProviderApiServiceSaveError && error.code === 'missing-text-endpoint';
    alert.show({
      description: t(
        missingEndpoint
          ? 'settings.provider.apiService.textEndpointRequired'
          : 'settings.provider.apiService.invalidBaseUrlMessage',
      ),
      title: t(
        missingEndpoint
          ? 'settings.provider.apiService.textEndpointsTitle'
          : 'settings.provider.apiService.invalidBaseUrlTitle',
      ),
    });
  }

  /** Writes custom endpoints after the checks that protect models already using them. */
  async function saveCustomEndpoints(
    current: Provider,
    endpointUrls: Partial<Record<EndpointType, string>>,
    defaultChatEndpoint: EndpointType,
  ): Promise<boolean> {
    let updates: ReturnType<typeof buildProviderTextEndpointUpdates>;
    try {
      updates = buildProviderTextEndpointUpdates({
        defaultChatEndpoint,
        endpointUrls,
        provider: current,
      });
    } catch (error) {
      showAddressError(error);
      return false;
    }
    const removedEndpoints = new Set(
      Object.keys(current.endpointConfigs ?? {}).filter(
        (type) =>
          current.endpointConfigs?.[type as EndpointType]?.baseUrl?.trim() &&
          !updates.endpointConfigs[type as EndpointType]?.baseUrl?.trim() &&
          (type !== updates.defaultChatEndpoint ||
            !isVertexProjectEndpoint(current.authType, type)),
      ),
    );
    const referencedCount = models.filter((model) =>
      removedEndpoints.has(model.endpointTypes?.[0] ?? ''),
    ).length;
    if (referencedCount > 0) {
      alert.show({
        description: t('settings.provider.apiService.endpointInUseMessage', {
          count: referencedCount,
        }),
        title: t('settings.provider.apiService.endpointInUseTitle'),
      });
      return false;
    }
    const followingModelCount = models.filter((model) => !model.endpointTypes?.[0]).length;
    if (current.defaultChatEndpoint !== updates.defaultChatEndpoint && followingModelCount > 0) {
      const confirmed = await new Promise<boolean>((resolve) => {
        alert.confirm({
          confirmLabel: t('common.save'),
          description: t('settings.provider.apiService.defaultEndpointChangeMessage', {
            count: followingModelCount,
          }),
          onCancel: () => resolve(false),
          onConfirm: () => resolve(true),
          title: t('settings.provider.apiService.defaultEndpointChangeTitle'),
        });
      });
      if (!confirmed) return false;
    }
    return save(updates);
  }

  const customEndpointUrls =
    provider && isCustomProvider
      ? createProviderConfigurationValues({ avatarUri, provider }).endpointUrls
      : {};

  const repairKey =
    provider && providerDefaultEndpointNeedsRepair(provider) && !isLoading && !isError
      ? provider.id
      : null;
  const prepareEndpointRepair = () => {
    if (!provider || !repairKey) return undefined;
    const { defaultChatEndpoint, endpointUrls } = createProviderConfigurationValues({
      avatarUri: null,
      provider,
    });
    return hasConfiguredCustomProviderTextEndpoint(endpointUrls)
      ? buildProviderTextEndpointUpdates({ defaultChatEndpoint, endpointUrls, provider })
      : undefined;
  };
  useProviderEndpointRepair(repairKey, prepareEndpointRepair, saveProvider);

  const address: ProviderAddress =
    !provider || oauthSignedIn
      ? { kind: 'none' }
      : isCustomProvider
        ? {
            defaultChatEndpoint: createProviderConfigurationValues({ avatarUri, provider })
              .defaultChatEndpoint,
            endpointUrls: customEndpointUrls,
            kind: 'custom',
          }
        : resolveProviderConfigurationEndpointTypes(provider).length > 0
          ? {
              baseUrl: getProviderPrimaryBaseUrl(provider),
              endpoint: getPrimaryEndpoint(provider),
              kind: 'primary',
            }
          : { kind: 'none' };

  const oidcConfig = provider ? getOidcConfig(provider) : undefined;

  // Every key edit replaces the complete list. Only a successful read can establish an empty one.
  const isReady = !!provider && !!apiKeys && !isLoading && !isError;
  const value: ProviderConfigurationValue | undefined = isReady
    ? {
        connectionKey: sha256HexOfText(
          JSON.stringify([
            provider.defaultChatEndpoint,
            provider.endpointConfigs,
            provider.settings.extraHeaders,
            provider.settings.oidc,
            effectiveAuth,
            apiKeys,
            oauthSignedIn,
          ]),
        ),
        vertexAuth: vertexConfig
          ? { config: vertexConfig, save: (authConfig) => save({ authConfig }) }
          : undefined,
        oidc: oidcConfig
          ? { config: oidcConfig, save: (oidc) => save({ providerSettings: { oidc } }) }
          : undefined,
        account: capabilities?.signIn
          ? {
              capabilities,
              signedIn: oauthSignedIn,
              signInHint:
                oidcConfig && !oauthSignedIn && !canStartOidcSignIn(oidcConfig, address)
                  ? t('settings.provider.oidc.incomplete')
                  : undefined,
              onBusyChange: setIsAccountBusy,
            }
          : undefined,
        actions: {
          addApiKey: (entry) => saveApiKeys([...apiKeys, entry]),
          removeApiKey: (id) => saveApiKeys(apiKeys.filter((entry) => entry.id !== id)),
          reorderApiKeys: (next) => saveApiKeys(next),
          rename: async (name) => {
            const trimmed = name.trim();
            if (!trimmed || trimmed === provider.name) return Boolean(trimmed);
            return save({ name: trimmed });
          },
          setAvatar: (uri) =>
            enqueueAvatarOp(provider.logoKey ?? null, async (state) => {
              try {
                await track(async () => {
                  if (uri) {
                    await providerAvatars.persist(providerId, uri);
                    if (state.logoKey !== null) {
                      await saveProvider({ logoKey: null });
                      state.logoKey = null;
                    }
                  } else {
                    providerAvatars.remove(providerId);
                  }
                });
                return true;
              } catch {
                toast.show({
                  label: t('settings.provider.apiService.saveFailed'),
                  variant: 'danger',
                });
                return false;
              }
            }),
          setLogoKey: (logoKey) =>
            enqueueAvatarOp(provider.logoKey ?? null, async (state) => {
              if (logoKey === null && state.logoKey === null) {
                providerAvatars.remove(providerId);
                return true;
              }
              const saved = await save({ logoKey });
              if (saved) {
                state.logoKey = logoKey;
                providerAvatars.remove(providerId);
              }
              return saved;
            }),
          setBaseUrl: async (baseUrl) => {
            try {
              return await save(buildProviderPrimaryBaseUrlUpdates({ baseUrl, provider }));
            } catch (error) {
              showAddressError(error);
              return false;
            }
          },
          setDefaultEndpoint: (endpoint, baseUrl) =>
            saveCustomEndpoints(provider, { ...customEndpointUrls, [endpoint]: baseUrl }, endpoint),
          setEndpointUrl: (endpoint, baseUrl) =>
            saveCustomEndpoints(
              provider,
              { ...customEndpointUrls, [endpoint]: baseUrl },
              address.kind === 'custom'
                ? address.defaultChatEndpoint
                : getPrimaryEndpoint(provider),
            ),
          updateApiKey: (id, updates) =>
            saveApiKeys(
              apiKeys.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry)),
            ),
        },
        address,
        apiKeys: showApiKeys ? apiKeys : null,
        apiKeyUrl: provider.websites?.apiKey ?? provider.websites?.official,
        avatarUri,
        isBusy: pendingCount > 0 || isAccountBusy,
        logoKey: provider.logoKey ?? null,
        models,
        name: provider.name,
        presetProviderId: provider.presetProviderId,
        provider,
        providerId,
      }
    : undefined;

  const hasUsableKey = apiKeys?.some((entry) => entry.isEnabled && entry.key.trim());
  const hasAddress = vertexConfig
    ? true
    : address.kind === 'custom'
      ? hasConfiguredCustomProviderTextEndpoint(address.endpointUrls)
      : address.kind === 'primary'
        ? address.baseUrl.trim().length > 0
        : true;
  const allKeysDisabled =
    apiKeys && apiKeys.length > 0 && !apiKeys.some((entry) => entry.isEnabled);
  const continueHint = !isReady
    ? undefined
    : vertexConfig && !isVertexAuthConfigured(vertexConfig)
      ? t('settings.provider.setup.issues.invalid-service-account')
      : accountModels && !oauthSignedIn && !showApiKeys
        ? t('settings.provider.setup.issues.missing-oauth')
        : requiresApiKey && allKeysDisabled
          ? t('settings.provider.setup.issues.disabled-api-keys')
          : requiresApiKey && !hasUsableKey
            ? t('settings.provider.setup.issues.missing-api-key')
            : !hasAddress
              ? t('settings.provider.setup.issues.invalid-endpoint')
              : undefined;

  return {
    canContinue: isReady && continueHint === undefined,
    continueHint,
    isError,
    isLoading,
    // Only writes hold the screen. An account sign-in can wait on a browser or device code
    // indefinitely, and leaving the screen cancels it.
    isSaving: pendingCount > 0,
    onAccountBusyChange: setIsAccountBusy,
    provider,
    providerQuery,
    retry: () => {
      for (const query of failed) void query.refetch();
    },
    value,
  };
}
