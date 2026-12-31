import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';

import type { EndpointType } from '@/shared/data/types/model';
import type { ApiKeyEntry, Provider } from '@/shared/data/types/provider';
import { CHAT_ENDPOINT_TYPES } from '@/shared/utils/providerEndpoints';
import {
  areProviderExtraHeadersEqual,
  normalizeProviderExtraHeaders,
} from '@/shared/utils/providerExtraHeaders';
import { isVertexProjectEndpoint } from '@/shared/utils/vertexAuth';

import { areApiKeyEntriesEqual } from '../editing/utils/providerApiServiceApiKeys';
import {
  canEditProviderEndpoint,
  getPrimaryEndpoint,
  getProviderPrimaryBaseUrl,
  isCustomProviderTextEndpointType,
  isFullyCustomProvider,
  normalizeCustomProviderDefaultEndpoint,
} from '../editing/utils/providerApiServiceEndpointRules';

/**
 * Everything the provider form edits. Creating and editing a provider fill the
 * same shape; what differs is where the starting values come from and which
 * slots a screen composes.
 */
export type ProviderConfigurationValues = {
  apiKeys: ApiKeyEntry[];
  avatarUri: string | null;
  defaultChatEndpoint: EndpointType;
  endpointUrls: Partial<Record<EndpointType, string>>;
  extraHeaders: Record<string, string>;
  logoKey: string | null;
  name: string;
};

/** Text protocols offered when creating a fully custom mobile provider. */
export const NEW_PROVIDER_ENDPOINT_TYPES: readonly EndpointType[] = CHAT_ENDPOINT_TYPES;

export function createEmptyProviderConfigurationValues(): ProviderConfigurationValues {
  return {
    apiKeys: [],
    avatarUri: null,
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointUrls: {},
    extraHeaders: {},
    logoKey: null,
    name: '',
  };
}

/**
 * Fully custom providers expose every configurable chat endpoint. Presets keep their
 * single primary URL. Empty means the auth type has no editable URL at all.
 */
export function resolveProviderConfigurationEndpointTypes(
  provider: Provider,
): readonly EndpointType[] {
  if (!canEditProviderEndpoint(provider)) {
    return [];
  }

  return isFullyCustomProvider(provider) ? CHAT_ENDPOINT_TYPES : [getPrimaryEndpoint(provider)];
}

export function createProviderConfigurationValues({
  apiKeys = [],
  avatarUri,
  provider,
}: {
  apiKeys?: ApiKeyEntry[];
  avatarUri: string | null;
  provider: Provider;
}): ProviderConfigurationValues {
  if (isFullyCustomProvider(provider)) {
    const endpointUrls = Object.fromEntries(
      CHAT_ENDPOINT_TYPES.map((endpointType) => [
        endpointType,
        provider.endpointConfigs?.[endpointType]?.baseUrl ?? '',
      ]),
    ) as Partial<Record<EndpointType, string>>;

    return {
      apiKeys,
      avatarUri,
      defaultChatEndpoint:
        provider.defaultChatEndpoint &&
        isVertexProjectEndpoint(provider.authType, provider.defaultChatEndpoint)
          ? provider.defaultChatEndpoint
          : normalizeCustomProviderDefaultEndpoint(endpointUrls, provider.defaultChatEndpoint),
      endpointUrls,
      extraHeaders: normalizeProviderExtraHeaders(provider.settings?.extraHeaders),
      logoKey: provider.logoKey ?? null,
      name: provider.name,
    };
  }

  const primaryEndpoint = getPrimaryEndpoint(provider);

  return {
    apiKeys,
    avatarUri,
    defaultChatEndpoint: primaryEndpoint,
    endpointUrls: { [primaryEndpoint]: getProviderPrimaryBaseUrl(provider) },
    extraHeaders: normalizeProviderExtraHeaders(provider.settings?.extraHeaders),
    logoKey: provider.logoKey ?? null,
    name: provider.name,
  };
}

export function providerDefaultEndpointNeedsRepair(provider: Provider): boolean {
  if (
    !isFullyCustomProvider(provider) ||
    isVertexProjectEndpoint(provider.authType, provider.defaultChatEndpoint)
  ) {
    return false;
  }

  const configuredBaseUrl = isCustomProviderTextEndpointType(provider.defaultChatEndpoint)
    ? provider.endpointConfigs?.[provider.defaultChatEndpoint]?.baseUrl?.trim()
    : undefined;
  return !configuredBaseUrl;
}

/**
 * Whether the draft still matches what it started from. Compared field by field
 * against the seeded values rather than against the provider record, so a row
 * the user typed into and cleared again counts as untouched.
 */
export function isProviderConfigurationDirty({
  endpointTypes,
  initialValues,
  values,
}: {
  endpointTypes: readonly EndpointType[];
  initialValues: ProviderConfigurationValues;
  values: ProviderConfigurationValues;
}): boolean {
  if (
    values.name !== initialValues.name ||
    values.avatarUri !== initialValues.avatarUri ||
    values.logoKey !== initialValues.logoKey ||
    !areApiKeyEntriesEqual(values.apiKeys, initialValues.apiKeys) ||
    !areProviderExtraHeadersEqual(values.extraHeaders, initialValues.extraHeaders) ||
    values.defaultChatEndpoint !== initialValues.defaultChatEndpoint
  ) {
    return true;
  }

  return endpointTypes.some(
    (endpoint) =>
      (values.endpointUrls[endpoint] ?? '') !== (initialValues.endpointUrls[endpoint] ?? ''),
  );
}
