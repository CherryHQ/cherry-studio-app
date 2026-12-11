import { buildVirtualPresetProvider } from '../utils/virtualPresetProvider';

describe('buildVirtualPresetProvider', () => {
  it('builds a virtual API-key preset from bundled registry without DB access', () => {
    const provider = buildVirtualPresetProvider('openai', 'OpenAI');
    expect(provider).not.toBeNull();
    expect(provider?.id).toBe('openai');
    expect(provider?.presetProviderId).toBe('openai');
    expect(provider?.authType).toBe('api-key');
    expect(provider?.isEnabled).toBe(false);
    expect(provider?.endpointConfigs).toBeDefined();
  });

  it('applies mobile OAuth and authOptional overrides cleanly', () => {
    const copilot = buildVirtualPresetProvider('copilot');
    expect(copilot?.authMethods).toEqual(['oauth']);

    const ollama = buildVirtualPresetProvider('ollama');
    expect(ollama?.authOptional).toBe(true);

    const vertex = buildVirtualPresetProvider('vertexai');
    expect(vertex?.authType).toBe('iam-gcp');
  });

  it('returns null for unknown preset IDs', () => {
    expect(buildVirtualPresetProvider('definitely-unknown-preset-id')).toBeNull();
  });
});
