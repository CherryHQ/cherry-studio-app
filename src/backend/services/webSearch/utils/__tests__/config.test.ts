import { providerService } from '@/backend/services/providers/providerData';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { PreferenceSchema, PreferenceKeyType } from '@/shared/data/preference';
import type { Provider } from '@/shared/data/types/provider';

import {
  getProviderById,
  getProviderForCapability,
  getRuntimeConfig,
  mergeWebSearchProviderPreset,
} from '../config';

type PreferenceMap = Partial<PreferenceSchema>;

jest.mock('@/backend/services/providers/providerData', () => ({
  providerService: {
    listApiKeys: jest.fn(),
    getByProviderId: jest.fn(),
  },
}));

jest.mock('@cherrystudio/ai-runtime/provider', () => ({
  getBaseUrl: (provider: Provider) =>
    provider.endpointConfigs?.['openai-chat-completions']?.baseUrl ?? '',
}));

const listProviderApiKeysMock = providerService.listApiKeys as jest.MockedFunction<
  typeof providerService.listApiKeys
>;

describe('web search config', () => {
  beforeEach(() => {
    listProviderApiKeysMock.mockReset();
    listProviderApiKeysMock.mockResolvedValue({ keys: [] });
    jest.mocked(providerService.getByProviderId).mockReset();
  });

  test('DeepSeek search prefers current model keys and address over saved or draft copies', async () => {
    const modelProvider = {
      id: 'deepseek',
      isEnabled: true,
      authType: 'api-key',
      endpointConfigs: {
        'openai-chat-completions': { baseUrl: 'https://relay.example/deepseek/v1' },
      },
    } as Provider;
    jest.mocked(providerService.getByProviderId).mockResolvedValue(modelProvider);
    listProviderApiKeysMock.mockResolvedValue({
      keys: [{ id: 'key', isEnabled: true, key: ' current-key ' }],
    });
    const preferences = createPreferenceReader({
      'chat.web_search.provider_overrides': { deepseek: { apiKeys: ['old-key'] } },
    });
    const result = await getProviderById('deepseek', preferences, { apiKeys: ['draft-key'] });
    expect(result).toMatchObject({ credentialsProviderId: 'deepseek', apiKeys: ['current-key'] });
    expect(
      result.capabilities.every(
        (capability) => capability.apiHost === 'https://relay.example/deepseek',
      ),
    ).toBe(true);
    jest
      .mocked(providerService.getByProviderId)
      .mockResolvedValue({ ...modelProvider, isEnabled: false });
    const fallback = await getProviderById('deepseek', preferences);
    expect(fallback.apiKeys).toEqual(['old-key']);
    expect(fallback.credentialsProviderId).toBeUndefined();
  });

  test('keeps released DeepSeek search keys until the model provider can serve search', async () => {
    jest
      .mocked(providerService.getByProviderId)
      .mockRejectedValue(DataApiErrorFactory.notFound('Provider', 'deepseek'));
    const preferences = createPreferenceReader({
      'chat.web_search.provider_overrides': {
        deepseek: {
          apiKeys: ['old-key'],
          capabilities: { searchKeywords: { apiHost: 'https://legacy.example' } },
        },
      },
    });
    const fallback = await getProviderById('deepseek', preferences, {});
    expect(fallback.apiKeys).toEqual(['old-key']);
    expect(fallback.credentialsProviderId).toBeUndefined();
    expect(
      fallback.capabilities.find((capability) => capability.feature === 'searchKeywords')?.apiHost,
    ).toBe('https://legacy.example');
    await expect(getProviderById('deepseek', createPreferenceReader({}))).resolves.toMatchObject({
      apiKeys: [],
    });
  });

  test('merges provider presets with trimmed overrides', () => {
    expect(
      mergeWebSearchProviderPreset(
        {
          id: 'tavily',
          name: 'Tavily',
          type: 'api',
          capabilities: [
            {
              feature: 'searchKeywords',
              requiresApiHost: true,
              requiresApiKey: false,
              apiHost: 'https://api.tavily.com',
            },
          ],
        },
        {
          apiKeys: [' key-a ', '', 'key-b'],
          capabilities: {
            searchKeywords: { apiHost: ' https://example.com/ ' },
          },
          engines: [' google ', ''],
          basicAuthUsername: ' user ',
          basicAuthPassword: ' pass ',
        },
      ),
    ).toEqual({
      id: 'tavily',
      name: 'Tavily',
      type: 'api',
      apiKeys: ['key-a', 'key-b'],
      capabilities: [
        {
          feature: 'searchKeywords',
          requiresApiHost: true,
          requiresApiKey: false,
          apiHost: 'https://example.com/',
        },
      ],
      engines: ['google'],
      basicAuthUsername: 'user',
      basicAuthPassword: 'pass',
    });
  });

  test('resolves defaults and runtime config from preferences', async () => {
    const preferences = createPreferenceReader({
      'chat.web_search.default_search_keywords_provider': 'tavily',
      'chat.web_search.max_results': 0,
      'chat.web_search.compression.method': 'cutoff',
      'chat.web_search.compression.cutoff_limit': -1,
      'chat.web_search.provider_overrides': {
        tavily: {
          apiKeys: ['key'],
        },
      },
    });

    await expect(
      getProviderForCapability(undefined, 'searchKeywords', preferences),
    ).resolves.toMatchObject({
      id: 'tavily',
      apiKeys: ['key'],
    });
    await expect(getRuntimeConfig(preferences)).resolves.toEqual({
      maxResults: 1,
      compression: {
        method: 'cutoff',
        cutoffLimit: 2000,
      },
    });
  });

  test('uses the current enabled Zhipu model provider keys for web search', async () => {
    listProviderApiKeysMock.mockResolvedValue({
      keys: [{ id: 'key-1', isEnabled: true, key: ' current-model-key ' }],
    });
    const preferences = createPreferenceReader({
      'chat.web_search.provider_overrides': {
        zhipu: { apiKeys: ['stale-web-search-key'] },
      },
    });

    await expect(getProviderById('zhipu', preferences)).resolves.toMatchObject({
      id: 'zhipu',
      apiKeys: ['current-model-key'],
    });
    expect(listProviderApiKeysMock).toHaveBeenCalledWith('zhipu', { enabled: true });
  });

  test('ignores stale Zhipu web search keys when the model provider is missing', async () => {
    listProviderApiKeysMock.mockRejectedValue(DataApiErrorFactory.notFound('Provider', 'zhipu'));
    const preferences = createPreferenceReader({
      'chat.web_search.provider_overrides': {
        zhipu: { apiKeys: ['stale-web-search-key'] },
      },
    });

    await expect(getProviderById('zhipu', preferences)).resolves.toMatchObject({
      id: 'zhipu',
      apiKeys: [],
    });
  });

  test('lets Exa MCP authenticate with the Exa keys until it has its own', async () => {
    const overrides = { exa: { apiKeys: [' exa-key '] } };

    await expect(
      getProviderById(
        'exa-mcp',
        createPreferenceReader({ 'chat.web_search.provider_overrides': overrides }),
      ),
    ).resolves.toMatchObject({ apiKeys: ['exa-key'] });
    await expect(
      getProviderById(
        'exa-mcp',
        createPreferenceReader({
          'chat.web_search.provider_overrides': { ...overrides, 'exa-mcp': { apiKeys: ['own'] } },
        }),
      ),
    ).resolves.toMatchObject({ apiKeys: ['own'] });
  });

  test('resolves unsaved settings in place of the stored override', async () => {
    const preferences = createPreferenceReader({
      'chat.web_search.provider_overrides': {
        crawl4ai: { capabilities: { fetchUrls: { apiHost: 'http://stored:11235' } } },
      },
    });

    await expect(
      getProviderForCapability('crawl4ai', 'fetchUrls', preferences, {
        apiKeys: ['token'],
        capabilities: { fetchUrls: { apiHost: 'http://draft:11235' } },
      }),
    ).resolves.toMatchObject({
      apiKeys: ['token'],
      capabilities: [expect.objectContaining({ apiHost: 'http://draft:11235' })],
    });
  });

  test('does not hide unexpected failures while resolving Zhipu model provider keys', async () => {
    const error = new Error('database unavailable');
    listProviderApiKeysMock.mockRejectedValue(error);

    await expect(getProviderById('zhipu', createPreferenceReader())).rejects.toBe(error);
  });

  test('throws when default provider is missing or capability is unsupported', async () => {
    await expect(
      getProviderForCapability(undefined, 'searchKeywords', createPreferenceReader()),
    ).rejects.toThrow('Default web search provider is not configured');

    await expect(
      getProviderForCapability(
        'fetch',
        'searchKeywords',
        createPreferenceReader({
          'chat.web_search.provider_overrides': {},
        }),
      ),
    ).rejects.toThrow('does not support capability');
  });

  test('rejects non-string array provider IDs as provider_unknown instead of coercing to keys', async () => {
    const malformedId = ['jina'] as unknown as Parameters<typeof getProviderById>[0];
    await expect(getProviderById(malformedId, createPreferenceReader())).rejects.toMatchObject({
      name: 'WebSearchConfigError',
      code: 'provider_unknown',
    });
    await expect(
      getProviderForCapability(
        undefined,
        'fetchUrls',
        createPreferenceReader({
          'chat.web_search.default_fetch_urls_provider': malformedId,
        }),
      ),
    ).rejects.toMatchObject({
      name: 'WebSearchConfigError',
      code: 'provider_unknown',
    });
  });
});

function createPreferenceReader(values: PreferenceMap = {}) {
  // The two default-provider keys are deliberately absent: tests that exercise
  // the unconfigured path rely on `get` resolving them to undefined.
  const defaults: PreferenceMap = {
    'chat.web_search.max_results': 5,
    'chat.web_search.compression.method': 'none',
    'chat.web_search.compression.cutoff_limit': 2000,
    'chat.web_search.provider_overrides': {},
  };

  return {
    get: <K extends PreferenceKeyType>(key: K) =>
      (values[key] ?? defaults[key]) as PreferenceSchema[K],
  };
}
