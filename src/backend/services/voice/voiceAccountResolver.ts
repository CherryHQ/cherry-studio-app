import { getBaseUrl } from '@cherrystudio/ai-runtime/provider';
import {
  listVoiceVendors,
  matchChatProvidersToVoiceVendors,
} from '@cherrystudio/voice-runtime/catalog';
import { VoiceRuntimeError } from '@cherrystudio/voice-runtime/contracts';
import type {
  ChatProviderSnapshot,
  MatchedVoiceAccount,
  VoiceCredential,
  VoiceVendorId,
} from '@cherrystudio/voice-runtime/contracts';
import { fetch as expoFetch } from 'expo/fetch';

import { providerService } from '@/backend/data/services/ProviderService';
import { VoiceError, type VoiceAccountSummary } from '@/shared/contracts/voice';
import type { Provider } from '@/shared/data/types/provider';

import { voiceCredentialStore } from './voiceCredentialStore';

export const voiceFetch = expoFetch as unknown as typeof fetch;

export function toVoiceError(error: unknown, message: string): VoiceError {
  if (error instanceof VoiceError) return error;
  const code = error instanceof VoiceRuntimeError ? error.code : 'failed';
  return new VoiceError(
    code === 'unauthorized' || code === 'invalid-config'
      ? 'service-not-configured'
      : code === 'unsupported' || code === 'invalid-voice'
        ? code
        : 'failed',
    message,
    { cause: error },
  );
}

export function requireVoiceVendor(id: VoiceVendorId | 'system' | 'sensevoice'): VoiceVendorId {
  if (id === 'system' || id === 'sensevoice')
    throw new VoiceError('unsupported', 'Device voice engines have no cloud account.');
  return id;
}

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
  credentials: Pick<typeof voiceCredentialStore, 'read'> = voiceCredentialStore,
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
    const candidate = accounts.find(
      (account) =>
        account.vendorId === vendorId &&
        (!options?.providerId || account.providerId === options.providerId),
    );
    if (!candidate?.providerId) return null;
    const provider = await providers.getByProviderId(candidate.providerId);
    options?.signal?.throwIfAborted();
    if (!provider.isEnabled) return null;

    const selectedKey =
      provider.authType === 'api-key' ? await providers.resolveApiKey(provider.id) : undefined;
    options?.signal?.throwIfAborted();
    const apiKey = selectedKey?.value.trim();
    const matched = matchChatProvidersToVoiceVendors([toSnapshot(provider, Boolean(apiKey))]).find(
      (account) => account.vendorId === vendorId,
    );
    if (!matched) return null;

    const extraHeaders = provider.settings?.extraHeaders;
    return {
      ...(apiKey ? { apiKey } : {}),
      baseUrl: matched.baseUrl,
      ...(matched.region ? { region: matched.region } : {}),
      ...(extraHeaders && Object.keys(extraHeaders).length > 0 ? { headers: extraHeaders } : {}),
    };
  }

  async function listMatchedAccounts(signal?: AbortSignal): Promise<VoiceAccountSummary[]> {
    signal?.throwIfAborted();
    const vendors = listVoiceVendors();
    const [matched, stored] = await Promise.all([
      listMatchedChatVoiceAccounts(signal),
      Promise.all(vendors.map((vendor) => credentials.read(vendor.id))),
    ]);
    signal?.throwIfAborted();
    return [
      ...vendors.flatMap((vendor, index): VoiceAccountSummary[] => {
        const credential = stored[index];
        return credential
          ? [
              {
                vendorId: vendor.id,
                source: 'standalone',
                region: credential.region,
                capabilities: vendor.capabilities,
              },
            ]
          : [];
      }),
      ...matched.map(({ vendorId, source, providerId, providerName, region, capabilities }) => ({
        vendorId,
        source,
        providerId,
        providerName,
        region,
        capabilities,
      })),
    ];
  }

  async function resolveVoiceCredential(vendorId: VoiceVendorId, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const standalone = await credentials.read(vendorId);
    signal?.throwIfAborted();
    return standalone ?? resolveVoiceCredentialFromChatProvider(vendorId, { signal });
  }

  async function isVoiceConfigured(vendorId: VoiceVendorId, signal: AbortSignal) {
    signal.throwIfAborted();
    const standalone = await credentials.read(vendorId);
    signal.throwIfAborted();
    return (
      Boolean(standalone) ||
      (await listMatchedChatVoiceAccounts(signal)).some((account) => account.vendorId === vendorId)
    );
  }

  async function requireVoiceCredential(vendorId: VoiceVendorId, signal: AbortSignal) {
    const credential = await resolveVoiceCredential(vendorId, signal);
    if (!credential)
      throw new VoiceError('service-not-configured', 'Configure the selected voice service first.');
    return credential;
  }

  return {
    listMatchedAccounts,
    listMatchedChatVoiceAccounts,
    isVoiceConfigured,
    resolveVoiceCredential,
    resolveVoiceCredentialFromChatProvider,
    requireVoiceCredential,
  };
}

export const voiceAccountResolver = createVoiceAccountResolver();
