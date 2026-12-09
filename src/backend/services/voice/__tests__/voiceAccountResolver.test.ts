import type { Provider } from '@/shared/data/types/provider';

import {
  createVoiceAccountResolver,
  type VoiceAccountProviderReader,
} from '../voiceAccountResolver';

function makeProvider(
  overrides: Partial<Provider> & Pick<Provider, 'id' | 'name'> & { baseUrl?: string },
): Provider {
  const { baseUrl = '', endpointConfigs, defaultChatEndpoint, ...rest } = overrides;
  return {
    authType: 'api-key',
    defaultChatEndpoint: defaultChatEndpoint ?? 'openai-chat-completions',
    endpointConfigs: endpointConfigs ?? (baseUrl ? { 'openai-chat-completions': { baseUrl } } : {}),
    isEnabled: true,
    isSystem: true,
    orderKey: 0,
    type: 'openai',
    ...rest,
  } as Provider;
}

function createFakeReader(
  providers: Provider[],
  keysByProvider: Record<string, string[]>,
): VoiceAccountProviderReader {
  return {
    async list(query) {
      return query?.enabled ? providers.filter((p) => p.isEnabled) : providers;
    },
    async listApiKeys(providerId) {
      return {
        keys: (keysByProvider[providerId] ?? []).map((key, index) => ({
          id: `${providerId}-k-${index}`,
          isEnabled: true,
          key,
        })),
      };
    },
    async getByProviderId(providerId) {
      const found = providers.find((p) => p.id === providerId);
      if (!found) throw new Error(`Provider not found: ${providerId}`);
      return found;
    },
    async resolveApiKey(providerId) {
      const value = keysByProvider[providerId]?.[0] ?? '';
      return { value };
    },
  };
}

describe('voiceAccountResolver', () => {
  it('matches configured chat providers across OpenAI, Gemini, MiniMax CN/Global, DeepSeek, and New API', async () => {
    const providers: Provider[] = [
      makeProvider({
        id: 'openai',
        name: 'OpenAI',
        presetProviderId: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      }),
      makeProvider({
        id: 'gemini',
        name: 'Gemini',
        presetProviderId: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
      }),
      makeProvider({
        id: 'minimax',
        name: 'MiniMax CN',
        presetProviderId: 'minimax',
        baseUrl: 'https://api.minimaxi.com',
      }),
      makeProvider({
        id: 'minimax-global',
        name: 'MiniMax Global',
        presetProviderId: 'minimax-global',
        baseUrl: 'https://api.minimax.io',
      }),
      makeProvider({
        id: 'deepseek',
        name: 'DeepSeek',
        presetProviderId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
      }),
      makeProvider({
        id: 'silicon',
        name: 'SiliconFlow',
        presetProviderId: 'silicon',
        baseUrl: 'https://api.siliconflow.cn/v1',
      }),
      makeProvider({
        id: 'disabled-openai',
        name: 'Disabled',
        presetProviderId: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        isEnabled: false,
      }),
      makeProvider({
        id: 'empty-key-openai',
        name: 'No Key',
        presetProviderId: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      }),
    ];

    const resolver = createVoiceAccountResolver(
      createFakeReader(providers, {
        openai: ['sk-openai'],
        gemini: ['gem-key'],
        minimax: ['mm-cn'],
        'minimax-global': ['mm-global'],
        deepseek: ['ds-key'],
        silicon: ['sf-key'],
        'disabled-openai': ['sk-disabled'],
        'empty-key-openai': ['   '],
      }),
    );

    const accounts = await resolver.listMatchedChatVoiceAccounts();
    expect(accounts.map((a) => [a.vendorId, a.providerId, a.region])).toEqual([
      ['openai', 'openai', undefined],
      ['gemini', 'gemini', undefined],
      ['minimax', 'minimax', 'cn'],
      ['minimax', 'minimax-global', 'global'],
      ['deepseek', 'deepseek', undefined],
      ['openai-compatible', 'silicon', undefined],
    ]);
  });

  it('resolves rotated key, normalized baseUrl, region, and extra headers on demand', async () => {
    const providers: Provider[] = [
      makeProvider({
        id: 'minimax-global',
        name: 'MiniMax Global',
        presetProviderId: 'minimax-global',
        baseUrl: 'https://api.minimax.io/',
        settings: {
          extraHeaders: { 'X-Custom': '1' },
        } as Provider['settings'],
      }),
    ];

    const resolver = createVoiceAccountResolver(
      createFakeReader(providers, { 'minimax-global': ['mm-secret'] }),
    );

    const credential = await resolver.resolveVoiceCredentialFromChatProvider('minimax', {
      providerId: 'minimax-global',
    });

    expect(credential).toEqual({
      apiKey: 'mm-secret',
      baseUrl: 'https://api.minimax.io',
      region: 'global',
      headers: { 'X-Custom': '1' },
    });

    expect(await resolver.resolveVoiceCredentialFromChatProvider('elevenlabs')).toBeNull();
  });

  it('falls back to regional baseUrl when minimax-global has empty endpointConfigs', async () => {
    const providers: Provider[] = [
      makeProvider({
        id: 'minimax-global',
        name: 'MiniMax Global',
        presetProviderId: 'minimax-global',
        endpointConfigs: {},
      }),
    ];

    const resolver = createVoiceAccountResolver(
      createFakeReader(providers, { 'minimax-global': ['mm-secret'] }),
    );

    const credential = await resolver.resolveVoiceCredentialFromChatProvider('minimax', {
      providerId: 'minimax-global',
    });

    expect(credential).toEqual({
      apiKey: 'mm-secret',
      baseUrl: 'https://api.minimax.io',
      region: 'global',
    });
  });

  it('propagates abort signal before hitting provider storage', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const list = jest.fn();
    const resolver = createVoiceAccountResolver({
      list,
      listApiKeys: jest.fn(),
      getByProviderId: jest.fn(),
      resolveApiKey: jest.fn(),
    });

    await expect(resolver.listMatchedChatVoiceAccounts(controller.signal)).rejects.toThrow(
      'cancelled',
    );
    expect(list).not.toHaveBeenCalled();
  });
});

it('prefers a standalone credential, then inherits the current chat account after removal', async () => {
  const reader = createFakeReader(
    [makeProvider({ id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' })],
    { openai: ['chat-secret'] },
  );
  const standalone = { apiKey: 'voice-secret', baseUrl: 'https://example.com/v1' };
  const credentials = {
    read: jest.fn(async (vendorId: string) => (vendorId === 'openai' ? standalone : null)),
  };
  const resolver = createVoiceAccountResolver(reader, credentials);
  await expect(resolver.resolveVoiceCredential('openai')).resolves.toEqual(standalone);
  const accounts = await resolver.listMatchedAccounts();
  expect(accounts.map((account) => account.source)).toEqual(['standalone', 'chat-provider']);
  expect(JSON.stringify(accounts)).not.toMatch(/voice-secret|chat-secret|apiKey/);
  credentials.read.mockResolvedValue(null);
  await expect(resolver.resolveVoiceCredential('openai')).resolves.toMatchObject({
    apiKey: 'chat-secret',
  });
});
