import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';

import { detectClipboardApiKeyCandidate } from '@/frontend/components/ProviderConfiguration/editing/utils/providerApiServiceApiKeys';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { ModelPullError } from '@/shared/contracts/models';
import { ProviderSetupError } from '@/shared/contracts/providers';
import type { Model } from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type Provider,
} from '@/shared/data/types/provider';

import { getRemovableModelIds } from '../../models/utils/providerModelPullPreview';
import {
  getAutoSyncAccessFailure,
  isProviderConfigurationReady,
} from '../utils/providerDetailAutoSync';

function createModel(index: number, overrides: Partial<Model> = {}): Model {
  return {
    capabilities: [],
    group: 'chat',
    id: `openai::model-${index}`,
    isEnabled: true,
    modelId: `model-${index}`,
    name: `Model ${index}`,
    providerId: 'openai',
    ...overrides,
  } as Model;
}

function createProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    apiFeatures: DEFAULT_API_FEATURES,
    apiKeys: [],
    authType: 'api-key',
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointConfigs: {
      'openai-chat-completions': { baseUrl: 'https://api.openai.com/v1' },
    },
    id: 'openai',
    isEnabled: false,
    name: 'OpenAI',
    presetProviderId: 'openai',
    settings: DEFAULT_PROVIDER_SETTINGS,
    ...overrides,
  };
}

function createConfigValue(
  overrides: Partial<ProviderConfigurationValue> = {},
): ProviderConfigurationValue {
  const provider = overrides.provider ?? createProvider();
  return {
    actions: {
      addApiKey: jest.fn().mockResolvedValue(true),
      removeApiKey: jest.fn().mockResolvedValue(true),
      rename: jest.fn().mockResolvedValue(true),
      reorderApiKeys: jest.fn().mockResolvedValue(true),
      setAvatar: jest.fn().mockResolvedValue(true),
      setBaseUrl: jest.fn().mockResolvedValue(true),
      setDefaultEndpoint: jest.fn().mockResolvedValue(true),
      setEndpointUrl: jest.fn().mockResolvedValue(true),
      setExtraHeaders: jest.fn().mockResolvedValue(true),
      setLogoKey: jest.fn().mockResolvedValue(true),
      updateApiKey: jest.fn().mockResolvedValue(true),
    },
    address: {
      baseUrl: 'https://api.openai.com/v1',
      endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      kind: 'primary',
    },
    apiKeys: [{ id: 'k1', isEnabled: true, key: 'sk-test-1234567890' }],
    avatarUri: null,
    extraHeaders: {},
    isBusy: false,
    logoKey: null,
    name: provider.name,
    presetProviderId: provider.presetProviderId,
    provider,
    providerId: provider.id,
    ...overrides,
  };
}

describe('getAutoSyncAccessFailure', () => {
  it.each(['auth', 'permission'] as const)(
    'returns %s to the configuration panel',
    (reasonCode) => {
      expect(getAutoSyncAccessFailure(new ModelPullError({ reasonCode }))).toBe(reasonCode);
    },
  );

  it('keeps transient failures and incomplete local setups quiet', () => {
    expect(getAutoSyncAccessFailure(new ModelPullError({ reasonCode: 'network' }))).toBeUndefined();
    expect(
      getAutoSyncAccessFailure(new ModelPullError({ reasonCode: 'provider_unavailable' })),
    ).toBeUndefined();
    expect(
      getAutoSyncAccessFailure(new ModelPullError({ reasonCode: 'rate_limit' })),
    ).toBeUndefined();
    expect(getAutoSyncAccessFailure(new ProviderSetupError('missing-api-key'))).toBeUndefined();
    expect(getAutoSyncAccessFailure(new Error('unknown'))).toBeUndefined();
  });
});

describe('getRemovableModelIds', () => {
  it('separates protected default models from removable stale models', () => {
    const m1 = createModel(1);
    const m2 = createModel(2);
    const m3 = createModel(3);
    expect(getRemovableModelIds([m1, m2, m3], new Set([m2.id]))).toEqual([m1.id, m3.id]);
  });
});

describe('detectClipboardApiKeyCandidate', () => {
  it('accepts common provider key prefixes without whitespace', () => {
    expect(detectClipboardApiKeyCandidate('  sk-proj-1234567890abcdef  ')).toBe(
      'sk-proj-1234567890abcdef',
    );
    expect(detectClipboardApiKeyCandidate('AIzaSyD-1234567890abcdef')).toBe(
      'AIzaSyD-1234567890abcdef',
    );
    expect(detectClipboardApiKeyCandidate('gsk_1234567890abcdef')).toBe('gsk_1234567890abcdef');
  });

  it('rejects ordinary text, short strings, and multi-token strings', () => {
    expect(detectClipboardApiKeyCandidate('hello world')).toBeNull();
    expect(detectClipboardApiKeyCandidate('sk-short')).toBeNull();
    expect(detectClipboardApiKeyCandidate('sk-1234567890123456 extra')).toBeNull();
    expect(detectClipboardApiKeyCandidate('https://example.com')).toBeNull();
  });
});

describe('isProviderConfigurationReady', () => {
  it('accepts configured API-key, OAuth signed-in, and authOptional providers', () => {
    expect(isProviderConfigurationReady(createConfigValue())).toBe(true);
    expect(
      isProviderConfigurationReady(
        createConfigValue({
          apiKeys: [],
          provider: createProvider({ authOptional: true }),
        }),
      ),
    ).toBe(true);
    expect(
      isProviderConfigurationReady(
        createConfigValue({
          account: {
            capabilities: {
              apiKeys: false,
              balance: false,
              enterpriseDomain: false,
              flow: 'interactive',
              signIn: true,
            },
            onBusyChange: jest.fn(),
            signedIn: true,
          },
          address: { kind: 'none' },
          apiKeys: null,
          provider: createProvider({ authMethods: ['oauth'], id: 'copilot' }),
        }),
      ),
    ).toBe(true);
  });

  it('rejects missing/disabled keys, signed-out OAuth-only, and invalid endpoints', () => {
    expect(isProviderConfigurationReady(createConfigValue({ apiKeys: [] }))).toBe(false);
    expect(
      isProviderConfigurationReady(
        createConfigValue({ apiKeys: [{ id: 'k1', isEnabled: false, key: 'sk-123456' }] }),
      ),
    ).toBe(false);
    expect(
      isProviderConfigurationReady(
        createConfigValue({
          address: {
            baseUrl: 'https://example.com/v1/chat/completions',
            endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
            kind: 'primary',
          },
        }),
      ),
    ).toBe(false);
  });
});
