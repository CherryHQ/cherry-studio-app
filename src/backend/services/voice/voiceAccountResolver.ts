import { getBaseUrl } from '@cherrystudio/ai-runtime/provider';
import {
  getVoiceVendor,
  matchChatProvidersToVoiceVendors,
} from '@cherrystudio/voice-runtime/catalog';
import type {
  ChatProviderSnapshot,
  MatchedVoiceAccount,
  VoiceCredential,
  VoiceVendorId,
} from '@cherrystudio/voice-runtime/contracts';

import { providerService } from '@/backend/data/services/ProviderService';
import type { Provider } from '@/shared/data/types/provider';

export type VoiceAccountProviderReader = {
  list(query?: { enabled?: boolean }): Promise<Provider[]>;
  listApiKeys(
    providerId: string,
    query?: { enabled?: boolean },
  ): Promise<{ keys: readonly { key: string; isEnabled?: boolean }[] }>;
  getByProviderId(providerId: string): Promise<Provider>;
  resolveApiKey(providerId: string): Promise<{ value: string }>;
};

function hasNonEmptyKey(
  keys: readonly { key: string; isEnabled?: boolean }[] | undefined,
): boolean {
  return Boolean(keys?.some((entry) => entry.isEnabled !== false && entry.key.trim().length > 0));
}

async function providerHasEnabledKey(
  providers: VoiceAccountProviderReader,
  provider: Provider,
  signal?: AbortSignal,
): Promise<boolean> {
  if (provider.authType !== 'api-key') return false;
  try {
    const { keys } = await providers.listApiKeys(provider.id, { enabled: true });
    signal?.throwIfAborted();
    return hasNonEmptyKey(keys);
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

function toSnapshot(provider: Provider, hasApiKey: boolean): ChatProviderSnapshot {
  return {
    id: provider.id,
    name: provider.name,
    presetProviderId: provider.presetProviderId ?? null,
    baseUrl: getBaseUrl(provider) || '',
    isEnabled: provider.isEnabled,
    authType: provider.authType,
    hasApiKey,
  };
}

export function createVoiceAccountResolver(
  providers: VoiceAccountProviderReader = providerService,
) {
  async function listMatchedChatVoiceAccounts(
    signal?: AbortSignal,
  ): Promise<MatchedVoiceAccount[]> {
    signal?.throwIfAborted();
    const enabledProviders = await providers.list({ enabled: true });
    signal?.throwIfAborted();

    const snapshots = await Promise.all(
      enabledProviders.map(async (provider) => {
        const hasKey = await providerHasEnabledKey(providers, provider, signal);
        return toSnapshot(provider, hasKey);
      }),
    );
    signal?.throwIfAborted();
    return matchChatProvidersToVoiceVendors(snapshots);
  }

  async function resolveVoiceCredentialFromChatProvider(
    vendorId: VoiceVendorId,
    options?: { providerId?: string; signal?: AbortSignal },
  ): Promise<VoiceCredential | null> {
    options?.signal?.throwIfAborted();
    const accounts = await listMatchedChatVoiceAccounts(options?.signal);
    const matched = options?.providerId
      ? accounts.find(
          (account) => account.vendorId === vendorId && account.providerId === options.providerId,
        )
      : accounts.find((account) => account.vendorId === vendorId);

    if (!matched?.providerId) return null;

    const provider = await providers.getByProviderId(matched.providerId);
    options?.signal?.throwIfAborted();
    if (!provider.isEnabled) return null;

    const selectedKey = await providers.resolveApiKey(provider.id);
    options?.signal?.throwIfAborted();
    const apiKey = selectedKey.value.trim();

    const vendor = getVoiceVendor(vendorId);
    const baseUrl = matched.baseUrl || vendor.defaultBaseUrl;
    const isLocalLoopback =
      baseUrl.startsWith('http://localhost') ||
      baseUrl.startsWith('http://127.0.0.1') ||
      baseUrl.startsWith('http://[::1]');

    if (!apiKey && !isLocalLoopback) return null;

    const extraHeaders = provider.settings?.extraHeaders;
    return {
      ...(apiKey ? { apiKey } : {}),
      baseUrl,
      ...(matched.region ? { region: matched.region } : {}),
      ...(extraHeaders && Object.keys(extraHeaders).length > 0 ? { headers: extraHeaders } : {}),
    };
  }

  return {
    listMatchedChatVoiceAccounts,
    resolveVoiceCredentialFromChatProvider,
  };
}

export const voiceAccountResolver = createVoiceAccountResolver();
