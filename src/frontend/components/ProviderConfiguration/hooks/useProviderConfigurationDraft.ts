import { useCallback, useMemo, useState } from 'react';

import type { EndpointType } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { CHAT_ENDPOINT_TYPES } from '@/shared/utils/providerEndpoints';
import {
  areProviderExtraHeadersEqual,
  normalizeProviderExtraHeaders,
} from '@/shared/utils/providerExtraHeaders';

import type { ProviderDraft, ProviderDraftActions } from '../draftTypes';
import {
  areApiKeyEntriesEqual,
  getApiKeyValidationError,
} from '../editing/utils/providerApiServiceApiKeys';
import {
  hasConfiguredCustomProviderTextEndpoint,
  normalizeCustomProviderDefaultEndpoint,
} from '../editing/utils/providerApiServiceEndpointRules';
import {
  isProviderConfigurationDirty,
  type ProviderConfigurationValues,
} from '../utils/providerConfigurationValues';

/**
 * Local state for a provider that does not exist yet. Saved providers write each
 * change straight through (`useSavedProviderConfiguration`); only creation needs
 * a draft, because there is no record to write to until the user continues.
 *
 * `sourceKey` is what the draft is seeded from. Seeding is keyed rather than
 * compared by identity, so a re-render never throws away what the user entered.
 */
export function useProviderConfigurationDraft({
  createInitialValues,
  defaultEndpointNeedsRepair = false,
  endpointTypes,
  initiallyDirty = false,
  isSubmitting,
  normalizeCustomEndpoints = false,
  provider,
  sourceKey,
}: {
  createInitialValues: () => ProviderConfigurationValues;
  defaultEndpointNeedsRepair?: boolean;
  endpointTypes: readonly EndpointType[];
  initiallyDirty?: boolean;
  isSubmitting: boolean;
  normalizeCustomEndpoints?: boolean;
  provider?: Provider;
  sourceKey: string;
}): ProviderDraft {
  const [seed, setSeed] = useState(() => ({
    defaultEndpointNeedsRepair,
    isInitiallyDirty: initiallyDirty,
    key: sourceKey,
    values: createInitialValues(),
  }));
  const [values, setValues] = useState(seed.values);
  const [hasEditedEndpointUrls, setHasEditedEndpointUrls] = useState(false);

  if (seed.key !== sourceKey) {
    const seededValues = createInitialValues();
    setSeed({
      defaultEndpointNeedsRepair,
      isInitiallyDirty: initiallyDirty,
      key: sourceKey,
      values: seededValues,
    });
    setValues(seededValues);
    setHasEditedEndpointUrls(false);
  }

  const setName = useCallback((name: string) => setValues((current) => ({ ...current, name })), []);
  const reset = useCallback(
    (nextValues?: ProviderConfigurationValues) => {
      const nextSeed = nextValues ?? createInitialValues();
      setSeed({
        defaultEndpointNeedsRepair: nextValues ? false : defaultEndpointNeedsRepair,
        isInitiallyDirty: nextValues ? false : initiallyDirty,
        key: sourceKey,
        values: nextSeed,
      });
      setValues(nextSeed);
      setHasEditedEndpointUrls(false);
    },
    [createInitialValues, defaultEndpointNeedsRepair, initiallyDirty, sourceKey],
  );
  const addApiKey = useCallback<ProviderDraftActions['addApiKey']>((entry) => {
    setValues((current) =>
      current.apiKeys.some((key) => key.id === entry.id)
        ? current
        : { ...current, apiKeys: [...current.apiKeys, entry] },
    );
  }, []);
  const updateApiKey = useCallback<ProviderDraftActions['updateApiKey']>(
    (id, updates) =>
      setValues((current) => {
        const apiKeys = current.apiKeys.map((entry) =>
          entry.id === id ? { ...entry, ...updates } : entry,
        );
        return areApiKeyEntriesEqual(apiKeys, current.apiKeys) ? current : { ...current, apiKeys };
      }),
    [],
  );
  const removeApiKey = useCallback(
    (id: string) =>
      setValues((current) => {
        const apiKeys = current.apiKeys.filter((entry) => entry.id !== id);
        return apiKeys.length === current.apiKeys.length ? current : { ...current, apiKeys };
      }),
    [],
  );
  const replaceSavedApiKeys = useCallback<ProviderDraftActions['replaceSavedApiKeys']>(
    (apiKeys) => {
      setSeed((current) => ({ ...current, values: { ...current.values, apiKeys } }));
      setValues((current) => ({ ...current, apiKeys }));
    },
    [],
  );
  const reorderApiKeys = useCallback<ProviderDraftActions['reorderApiKeys']>((apiKeys) => {
    setValues((current) => ({ ...current, apiKeys }));
  }, []);
  const setAvatarUri = useCallback(
    (avatarUri: string | null) => setValues((current) => ({ ...current, avatarUri })),
    [],
  );
  const setLogoKey = useCallback(
    (logoKey: string | null) => setValues((current) => ({ ...current, logoKey })),
    [],
  );
  const setExtraHeaders = useCallback((headers: Record<string, string>) => {
    const normalized = normalizeProviderExtraHeaders(headers);
    setValues((current) =>
      areProviderExtraHeadersEqual(current.extraHeaders, normalized)
        ? current
        : { ...current, extraHeaders: normalized },
    );
  }, []);
  const setEndpointUrl = useCallback(
    (endpoint: EndpointType, value: string) => {
      setHasEditedEndpointUrls(true);
      setValues((current) => {
        if (current.endpointUrls[endpoint] === value) {
          return current;
        }

        const endpointUrls = { ...current.endpointUrls, [endpoint]: value };
        return {
          ...current,
          defaultChatEndpoint:
            normalizeCustomEndpoints && hasConfiguredCustomProviderTextEndpoint(endpointUrls)
              ? normalizeCustomProviderDefaultEndpoint(endpointUrls, current.defaultChatEndpoint)
              : current.defaultChatEndpoint,
          endpointUrls,
        };
      });
    },
    [normalizeCustomEndpoints],
  );
  const setDefaultChatEndpoint = useCallback((defaultChatEndpoint: EndpointType) => {
    setValues((current) =>
      current.defaultChatEndpoint === defaultChatEndpoint
        ? current
        : { ...current, defaultChatEndpoint },
    );
  }, []);
  const replaceTextEndpoint = useCallback((endpoint: EndpointType) => {
    setHasEditedEndpointUrls(true);
    setValues((current) => {
      if (current.defaultChatEndpoint === endpoint) return current;
      const baseUrl = current.endpointUrls[current.defaultChatEndpoint] ?? '';
      const endpointUrls = { ...current.endpointUrls };
      for (const type of CHAT_ENDPOINT_TYPES) delete endpointUrls[type];
      endpointUrls[endpoint] = baseUrl;
      return { ...current, defaultChatEndpoint: endpoint, endpointUrls };
    });
  }, []);
  const actions = useMemo<ProviderDraftActions>(
    () => ({
      reset,
      replaceSavedApiKeys,
      replaceTextEndpoint,
      addApiKey,
      updateApiKey,
      removeApiKey,
      reorderApiKeys,
      setAvatarUri,
      setDefaultChatEndpoint,
      setEndpointUrl,
      setExtraHeaders,
      setLogoKey,
      setName,
    }),
    [
      reset,
      replaceSavedApiKeys,
      replaceTextEndpoint,
      addApiKey,
      updateApiKey,
      removeApiKey,
      reorderApiKeys,
      setAvatarUri,
      setDefaultChatEndpoint,
      setEndpointUrl,
      setExtraHeaders,
      setLogoKey,
      setName,
    ],
  );

  return useMemo(
    () => ({
      actions,
      meta: {
        provider,
        baseUrlEndpoint: endpointTypes[0] ?? null,
        canSubmit:
          values.name.trim().length > 0 &&
          !isSubmitting &&
          values.apiKeys.every((entry) => !getApiKeyValidationError(entry, values.apiKeys)),
        defaultEndpointNeedsRepair: seed.defaultEndpointNeedsRepair,
        hasEditedEndpointUrls,
        hasApiKeyChanges: !areApiKeyEntriesEqual(values.apiKeys, seed.values.apiKeys),
        isDirty:
          seed.isInitiallyDirty ||
          isProviderConfigurationDirty({ endpointTypes, initialValues: seed.values, values }),
        isSubmitting,
      },
      state: values,
    }),
    [actions, endpointTypes, hasEditedEndpointUrls, isSubmitting, provider, seed, values],
  );
}
