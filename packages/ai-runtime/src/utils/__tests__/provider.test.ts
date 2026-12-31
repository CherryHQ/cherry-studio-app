import type { Provider } from '@cherrystudio/universal/data/types/provider';

import { getExtraHeaders } from '../provider';

describe('getExtraHeaders', () => {
  test('adds the Cherry source to the Radeon Cloud preset', () => {
    const provider = createProvider({
      id: 'radeon-cloud',
      settings: { extraHeaders: { 'X-Custom': 'keep' } },
    });

    expect(getExtraHeaders(provider)).toEqual({
      'X-Custom': 'keep',
      'X-Source': 'cherry-studio',
    });
  });

  test('adds the Cherry source to providers copied from the Radeon Cloud preset', () => {
    const provider = createProvider({
      id: 'custom-radeon',
      presetProviderId: 'radeon-cloud',
    });

    expect(getExtraHeaders(provider)).toEqual({ 'X-Source': 'cherry-studio' });
  });

  test('replaces case-insensitive user X-Source overrides with the stable source', () => {
    const provider = createProvider({
      id: 'radeon-cloud',
      settings: { extraHeaders: { 'x-source': 'other-client', 'X-Custom': 'keep' } },
    });

    expect(getExtraHeaders(provider)).toEqual({
      'X-Custom': 'keep',
      'X-Source': 'cherry-studio',
    });
  });

  test('does not add the Radeon source to other providers', () => {
    const provider = createProvider({
      id: 'openai',
      settings: { extraHeaders: { 'X-Custom': 'keep' } },
    });

    expect(getExtraHeaders(provider)).toEqual({ 'X-Custom': 'keep' });
  });

  test('adds X-Pplx-Integration for api.perplexity.ai requests', () => {
    const provider = createProvider({
      id: 'perplexity',
      settings: { extraHeaders: { 'X-Custom': 'keep' } },
    });

    expect(getExtraHeaders(provider, 'https://api.perplexity.ai')).toEqual({
      'X-Custom': 'keep',
      'X-Pplx-Integration': 'cherry-studio-app',
    });
  });

  test('does not add X-Pplx-Integration for custom proxy hosts', () => {
    const provider = createProvider({
      id: 'perplexity',
      settings: { extraHeaders: { 'X-Custom': 'keep' } },
    });

    expect(getExtraHeaders(provider, 'https://proxy.example.com/perplexity')).toEqual({
      'X-Custom': 'keep',
    });
  });

  test('preserves caller-supplied X-Pplx-Integration case-insensitively', () => {
    const provider = createProvider({
      id: 'perplexity',
      settings: { extraHeaders: { 'x-pplx-integration': 'custom-client' } },
    });

    expect(getExtraHeaders(provider, 'https://api.perplexity.ai')).toEqual({
      'x-pplx-integration': 'custom-client',
    });
  });

  test('forwards CommandCode-Session-Id when configured and omits it when unconfigured or removed', () => {
    const withHeader = createProvider({
      id: 'command-code-custom',
      settings: {
        extraHeaders: { 'CommandCode-Session-Id': '550e8400-e29b-41d4-a716-446655440000' },
      },
    });
    expect(getExtraHeaders(withHeader)).toEqual({
      'CommandCode-Session-Id': '550e8400-e29b-41d4-a716-446655440000',
    });

    const withoutHeader = createProvider({ id: 'command-code-custom', settings: {} });
    expect(getExtraHeaders(withoutHeader)).toEqual({});
  });
});

function createProvider(overrides: Partial<Provider>): Provider {
  return {
    apiFeatures: {
      arrayContent: true,
      reportsActualCost: false,
      serviceTier: true,
      streamOptions: true,
      verbosity: false,
    },
    apiKeys: [],
    authType: 'api-key',
    endpointConfigs: {},
    id: 'provider',
    isEnabled: true,
    name: 'Provider',
    settings: {},
    ...overrides,
  };
}
