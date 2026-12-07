import { JINA_MIRROR_HOSTS } from '@cherrystudio/web-search/providers/jina';

import { normalizeKnownEndpointUrl } from '@/backend/utils/normalizeKnownEndpointUrl';
import { WEB_SEARCH_PROVIDER_PRESET_MAP } from '@/shared/data/presets/webSearchProviders';
import type {
  WebSearchCapability,
  WebSearchProvider,
  WebSearchProviderId,
} from '@/shared/data/types/webSearch';

import { WebSearchConfigError } from '../WebSearchConfigError';

export function resolveProviderApiHost(
  provider: WebSearchProvider,
  capability: WebSearchCapability,
): string {
  const host = provider.capabilities.find((item) => item.feature === capability)?.apiHost?.trim();
  if (!host) {
    throw new WebSearchConfigError(
      'api_host_missing',
      `API host is required for provider ${provider.id} capability ${capability}`,
    );
  }

  let protocol: string;
  try {
    protocol = new URL(host).protocol;
  } catch (cause) {
    throw new WebSearchConfigError(
      'api_host_invalid',
      `API host must be a valid HTTP(S) URL for provider ${provider.id} capability ${capability}`,
      { cause },
    );
  }

  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new WebSearchConfigError(
      'api_host_invalid',
      `API host must be a valid HTTP(S) URL for provider ${provider.id} capability ${capability}`,
    );
  }

  return host;
}

export type WebSearchServiceIdentity =
  | { kind: 'local'; providerId: 'fetch' }
  | {
      kind: 'remote';
      providerId: Exclude<WebSearchProviderId, 'fetch'>;
      isOfficialDirect: boolean;
      credentialsProviderId?: string;
    };

export function resolveWebSearchServiceIdentity(
  provider: WebSearchProvider,
  capability: WebSearchCapability,
): WebSearchServiceIdentity {
  if (provider.id === 'fetch') {
    if (!provider.capabilities.some((item) => item.feature === capability)) {
      throw new WebSearchConfigError(
        'capability_unsupported',
        `Local fetch does not support ${capability}`,
      );
    }
    return { kind: 'local', providerId: 'fetch' };
  }
  const apiHost = resolveProviderApiHost(provider, capability);
  const presetApiHost = WEB_SEARCH_PROVIDER_PRESET_MAP[provider.id].capabilities.find(
    (item) => item.feature === capability,
  )?.apiHost;
  const preset = normalizeKnownEndpointUrl(presetApiHost ?? '');
  const mirror = provider.id === 'jina' && preset ? JINA_MIRROR_HOSTS[preset] : undefined;
  const actual = normalizeKnownEndpointUrl(apiHost);
  return {
    kind: 'remote',
    providerId: provider.id,
    isOfficialDirect:
      actual !== null && (actual === preset || actual === normalizeKnownEndpointUrl(mirror ?? '')),
    ...(provider.credentialsProviderId
      ? { credentialsProviderId: provider.credentialsProviderId }
      : {}),
  };
}

export function isSameWebSearchServiceIdentity(
  a: WebSearchServiceIdentity,
  b: WebSearchServiceIdentity,
): boolean {
  if (a.kind !== b.kind || a.providerId !== b.providerId) return false;
  return (
    a.kind === 'local' ||
    (b.kind === 'remote' &&
      a.isOfficialDirect === b.isOfficialDirect &&
      a.credentialsProviderId === b.credentialsProviderId)
  );
}

/**
 * The configuration a capability needs before any request is worth sending. Adapters still resolve
 * their own host and key; this states the preset's contract once for every provider.
 */
export function assertProviderReady(
  provider: WebSearchProvider,
  capability: WebSearchCapability,
): void {
  const providerCapability = provider.capabilities.find((item) => item.feature === capability);
  if (!providerCapability) {
    throw new WebSearchConfigError(
      'capability_unsupported',
      `Web search provider ${provider.id} does not support capability ${capability}`,
    );
  }
  let requiresApiKey = providerCapability.requiresApiKey;
  if (providerCapability.requiresApiHost) {
    const apiHost = resolveProviderApiHost(provider, capability);
    if (provider.id === 'crawl4ai') {
      const { hostname } = new URL(apiHost);
      // Cloud requires a key; self-hosted Crawl4AI keeps optional authentication.
      requiresApiKey ||= hostname === 'crawl4ai.com' || hostname.endsWith('.crawl4ai.com');
    }
  }
  if (requiresApiKey && !provider.apiKeys.some((key) => key.trim())) {
    throw new WebSearchConfigError(
      'api_key_missing',
      `API key is required for provider ${provider.id}`,
    );
  }
}

export class ApiKeyRotationState {
  private readonly lastUsedKeyByProvider = new Map<WebSearchProvider['id'], string>();

  resolve(provider: WebSearchProvider, required = true): string {
    // `indexOf` reports the first occurrence, so a repeated entry would pin the rotation to it.
    const keys = [...new Set(provider.apiKeys.flatMap((key) => key.trim() || []))];

    if (keys.length === 0) {
      if (required) {
        throw new WebSearchConfigError(
          'api_key_missing',
          `API key is required for provider ${provider.id}`,
        );
      }
      return '';
    }

    if (keys.length === 1) {
      return keys[0];
    }

    const lastUsedKey = this.lastUsedKeyByProvider.get(provider.id);
    const currentIndex = lastUsedKey ? keys.indexOf(lastUsedKey) : -1;
    const nextIndex = (currentIndex + 1) % keys.length;
    const nextKey = keys[nextIndex];

    this.lastUsedKeyByProvider.set(provider.id, nextKey);
    return nextKey;
  }

  clear(): void {
    this.lastUsedKeyByProvider.clear();
  }
}
