import { useToast } from '@cherrystudio/ui/components';
import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { Keyboard } from 'react-native';

import { useCreateProvider } from '@/frontend/data/providers/useCatalogMutations';
import { useProviderAvatarActions } from '@/frontend/hooks/useProviderAvatar';
import { useI18n } from '@/frontend/i18n';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import {
  normalizeProviderExtraHeaders,
  validateProviderExtraHeaders,
} from '@/shared/utils/providerExtraHeaders';

import {
  getApiKeyValidationError,
  normalizeApiKeyEntries,
} from '../editing/utils/providerApiServiceApiKeys';
import {
  buildCustomProviderCreationPayload,
  findInvalidCustomProviderEndpointUrl,
  hasConfiguredCustomProviderTextEndpoint,
} from '../editing/utils/providerApiServiceEndpointRules';
import {
  createEmptyProviderConfigurationValues,
  NEW_PROVIDER_ENDPOINT_TYPES,
} from '../utils/providerConfigurationValues';
import { useProviderConfigurationDraft } from './useProviderConfigurationDraft';

// The draft has no record yet; the id is only a stable key for its avatar and rows.
const NEW_PROVIDER_KEY = 'new-provider';

/**
 * A custom provider that does not exist until the user continues. It exposes the same
 * value as a saved provider, so the configuration screen cannot tell them apart.
 */
export function useNewProviderConfiguration() {
  const { t } = useI18n();
  const { toast } = useToast();
  const providerAvatars = useProviderAvatarActions();
  const createProvider = useCreateProvider();
  const [isCreating, setIsCreating] = useState(false);
  const draft = useProviderConfigurationDraft({
    createInitialValues: createEmptyProviderConfigurationValues,
    endpointTypes: NEW_PROVIDER_ENDPOINT_TYPES,
    isSubmitting: isCreating,
    normalizeCustomEndpoints: true,
    sourceKey: NEW_PROVIDER_KEY,
  });
  const { actions, meta, state } = draft;

  const value: ProviderConfigurationValue = {
    actions: {
      addApiKey: async (entry) => {
        const next = [...state.apiKeys, entry];
        if (getApiKeyValidationError(entry, next)) return false;
        actions.addApiKey(entry);
        return true;
      },
      removeApiKey: async (id) => {
        actions.removeApiKey(id);
        return true;
      },
      reorderApiKeys: async (apiKeys) => {
        actions.reorderApiKeys(apiKeys);
        return true;
      },
      setNameDraft: actions.setName,
      rename: async (name) => {
        actions.setName(name.trim());
        return true;
      },
      setAvatar: async (uri) => {
        actions.setAvatarUri(uri);
        if (uri) actions.setLogoKey(null);
        return true;
      },
      // A custom provider always edits protocol addresses, never a single base URL.
      setBaseUrl: async () => false,
      setDefaultEndpoint: async (endpoint, baseUrl) => {
        actions.setEndpointUrl(endpoint, baseUrl.trim());
        actions.setDefaultChatEndpoint(endpoint);
        return true;
      },
      setEndpointUrl: async (endpoint, baseUrl) => {
        actions.setEndpointUrl(endpoint, baseUrl.trim());
        return true;
      },
      setExtraHeaders: async (headers) => {
        const validated = validateProviderExtraHeaders(headers);
        if (!validated.ok) return false;
        actions.setExtraHeaders(validated.value);
        return true;
      },
      setLogoKey: async (logoKey) => {
        actions.setLogoKey(logoKey);
        actions.setAvatarUri(null);
        return true;
      },
      updateApiKey: async (id, updates) => {
        actions.updateApiKey(id, updates);
        return true;
      },
    },
    address: {
      defaultChatEndpoint: state.defaultChatEndpoint,
      endpointUrls: state.endpointUrls,
      kind: 'custom',
    },
    apiKeys: state.apiKeys,
    avatarUri: state.avatarUri,
    extraHeaders: state.extraHeaders,
    isBusy: isCreating,
    logoKey: state.logoKey,
    name: state.name,
    providerId: NEW_PROVIDER_KEY,
  };

  const hasName = state.name.trim().length > 0;
  const hasUsableKey = state.apiKeys.some((entry) => entry.isEnabled && entry.key.trim());
  const hasAddress =
    hasConfiguredCustomProviderTextEndpoint(state.endpointUrls) &&
    !findInvalidCustomProviderEndpointUrl(state.endpointUrls);
  const continueHint = !hasName
    ? t('settings.provider.config.nameRequired')
    : !hasUsableKey
      ? t('settings.provider.setup.issues.missing-api-key')
      : !hasAddress
        ? t('settings.provider.apiService.textEndpointRequired')
        : undefined;

  async function create(): Promise<{ providerId: string; providerName: string } | undefined> {
    if (continueHint !== undefined || isCreating || !meta.canSubmit) return undefined;
    Keyboard.dismiss();
    setIsCreating(true);
    const providerId = Crypto.randomUUID();
    const providerName = state.name.trim();
    try {
      const { defaultChatEndpoint, endpointConfigs } = buildCustomProviderCreationPayload({
        endpointUrls: state.endpointUrls,
        preferredChatEndpoint: state.defaultChatEndpoint,
      });
      const apiKeys = normalizeApiKeyEntries(state.apiKeys);
      const extraHeaders = normalizeProviderExtraHeaders(state.extraHeaders);
      await createProvider({
        apiKeys: apiKeys.length > 0 ? apiKeys : undefined,
        authConfig: { type: 'api-key' },
        defaultChatEndpoint,
        endpointConfigs,
        ...(state.logoKey ? { logoKey: state.logoKey } : {}),
        name: providerName,
        providerId,
        ...(Object.keys(extraHeaders).length > 0 ? { providerSettings: { extraHeaders } } : {}),
      });
      // The provider exists now; a lost avatar must not send the user back to create it twice.
      if (state.avatarUri) {
        await providerAvatars.persist(providerId, state.avatarUri).catch(() => {
          toast.show({ label: t('settings.provider.add.avatarSaveFailed'), variant: 'warning' });
        });
      }
      return { providerId, providerName };
    } catch {
      toast.show({ label: t('settings.provider.add.error'), variant: 'danger' });
      return undefined;
    } finally {
      setIsCreating(false);
    }
  }

  return {
    canContinue: continueHint === undefined && meta.canSubmit,
    continueHint,
    create,
    isCreating,
    isDirty: meta.isDirty,
    value,
  };
}
