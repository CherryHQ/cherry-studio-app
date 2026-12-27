import { extensionRegistry } from '@cherrystudio/ai-core/provider';
import { registerProviderExtensions } from '@cherrystudio/ai-runtime/provider';
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import { type AuthConfig, DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { createSystemModelSupport, type LanguageServingSupport } from '../systemModelSupport';

function supportWith(
  supportsLanguageModel: jest.Mock,
): ReturnType<typeof createSystemModelSupport> {
  const language: LanguageServingSupport = { supportsLanguageModel };
  return createSystemModelSupport(language);
}

describe('createSystemModelSupport', () => {
  it('admits a video-only account before activation without calling the language runtime', () => {
    const supportsLanguageModel = jest.fn().mockReturnValue(true);
    const support = supportWith(supportsLanguageModel);
    const provider = createProvider({ presetProviderId: 'grok', isEnabled: false });
    const model = createModel({
      modelId: 'grok-imagine-video',
      capabilities: [MODEL_CAPABILITY.VIDEO_GENERATION],
    });
    expect(support.isModelSupportedBySystem(provider, model)).toBe(true);
    expect(
      support.isModelSupportedBySystem({ ...provider, presetProviderId: 'unknown' }, model),
    ).toBe(false);
    expect(supportsLanguageModel).not.toHaveBeenCalled();
  });

  it('keeps Vertex text serving and rejects unknown image and voice protocols', () => {
    const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(true));
    const provider = createProvider({ authType: 'iam-gcp' });
    expect(isModelSupportedBySystem(provider, createModel())).toBe(true);
    for (const capability of [
      MODEL_CAPABILITY.IMAGE_GENERATION,
      MODEL_CAPABILITY.AUDIO_GENERATION,
      MODEL_CAPABILITY.EMBEDDING,
    ]) {
      expect(isModelSupportedBySystem(provider, createModel({ capabilities: [capability] }))).toBe(
        false,
      );
    }
  });

  it('offers native Vertex images and explains unsupported routes and incomplete credentials', async () => {
    const { listPaintingModels } = supportWith(jest.fn().mockReturnValue(false));
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const provider = createProvider({
      id: 'vertex',
      authType: 'iam-gcp',
      defaultChatEndpoint: endpoint,
      endpointConfigs: { [endpoint]: { adapterFamily: 'vertexai' } },
    });
    const gemini = createModel({
      apiModelId: 'gemini-3-pro-image',
      endpointTypes: [endpoint],
      providerId: provider.id,
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
    });
    const imagen = { ...gemini, apiModelId: 'imagen-4.0-generate-001' };
    const unsupported = { ...gemini, endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES] };
    const text = { ...gemini, apiModelId: 'gemini-3.5-flash', capabilities: [] };
    const auth: AuthConfig = {
      type: 'iam-gcp',
      project: 'project-id',
      location: 'global',
      credentials: {
        clientEmail: 'svc@example.com',
        privateKey: '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----',
      },
    };
    const getAuth = jest.fn(async () => auth);
    await expect(
      listPaintingModels([gemini, imagen, unsupported, text], [provider], getAuth),
    ).resolves.toEqual([
      gemini,
      imagen,
      { ...unsupported, paintingIssue: 'unsupported-vertex-image' },
    ]);
    expect(getAuth).toHaveBeenCalledTimes(1);
    await expect(
      listPaintingModels([gemini], [provider], async () => ({ ...auth, location: '' })),
    ).resolves.toEqual([{ ...gemini, paintingIssue: 'invalid-service-account' }]);
  });
  it.each([
    ['dashscope', 'qwen-image-3.0', '/api/v1/services/aigc/multimodal-generation/generation'],
    ['qwencloud', 'qwen-image-2.0', '/api/v1/services/aigc/multimodal-generation/generation'],
    ['ppio', 'seedream-4-0', '/v3/seedream-4.0'],
    ['tokenhub', 'hy-image-v3', '/v1/wand/hunyuan-image/v3-generation'],
  ])(
    'admits %s catalog routes only when the required descriptor is available',
    (presetProviderId, modelId, endpoint) => {
      const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(false));
      const provider = createProvider({ id: 'provider-copy', presetProviderId });
      const model = createModel({
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        apiModelId: modelId,
        imageGeneration: { modes: { generate: { supports: {}, vendorTransport: { endpoint } } } },
      });
      expect(isModelSupportedBySystem(provider, model)).toBe(true);
      expect(isModelSupportedBySystem(provider, { ...model, imageGeneration: undefined })).toBe(
        false,
      );
    },
  );

  it.each([
    ['dashscope', 'future-image', '/api/v1/services/aigc/multimodal-generation/generation'],
    ['qwencloud', 'future-image', '/api/v1/services/aigc/multimodal-generation/generation'],
    ['dashscope', 'qwen-image-3.0', '/api/v1/services/aigc/future-image/generation'],
    ['ppio', 'seedream-4-0', '/v3/new-image-protocol'],
    ['tokenhub', 'hy-image-v3', '/v1/api/image/submit'],
    ['tokenhub', 'hy-image-v3', '/v1/wand/hunyuan-image/future-generation'],
  ])(
    'does not offer unimplemented %s image routes as supported models',
    (presetProviderId, modelId, endpoint) => {
      const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(false));
      expect(
        isModelSupportedBySystem(
          createProvider({ presetProviderId }),
          createModel({
            capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
            apiModelId: modelId,
            imageGeneration: {
              modes: { generate: { supports: {}, vendorTransport: { endpoint } } },
            },
          }),
        ),
      ).toBe(false);
    },
  );

  it('delegates text models to the bound language serving support', () => {
    const supportsLanguageModel = jest.fn().mockReturnValue(true);
    const { isModelSupportedBySystem } = supportWith(supportsLanguageModel);
    const provider = createProvider();
    const model = createModel();

    expect(isModelSupportedBySystem(provider, model)).toBe(true);
    expect(supportsLanguageModel).toHaveBeenCalledWith(provider, model);

    supportsLanguageModel.mockReturnValue(false);
    expect(isModelSupportedBySystem(provider, model)).toBe(false);
  });

  it('keeps QwenCloud images available when Anthropic serves its text models', () => {
    const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(false));
    expect(
      isModelSupportedBySystem(
        createProvider({
          presetProviderId: 'qwencloud',
          defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
          endpointConfigs: { [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { adapterFamily: 'anthropic' } },
        }),
        createModel({
          endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES],
          apiModelId: 'qwen-image-2.0',
          capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
          imageGeneration: {
            modes: {
              generate: {
                supports: {},
                vendorTransport: {
                  endpoint: '/api/v1/services/aigc/multimodal-generation/generation',
                },
              },
            },
          },
        }),
      ),
    ).toBe(true);
  });

  it('registers provider extensions on demand when QwenCloud is checked before factory evaluation', () => {
    const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(false));
    extensionRegistry.unregister('dashscope');
    try {
      expect(
        isModelSupportedBySystem(
          createProvider({ presetProviderId: 'qwencloud' }),
          createModel({
            apiModelId: 'qwen-image-2.0',
            capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
            imageGeneration: {
              modes: {
                generate: {
                  supports: {},
                  vendorTransport: {
                    endpoint: '/api/v1/services/aigc/multimodal-generation/generation',
                  },
                },
              },
            },
          }),
        ),
      ).toBe(true);
    } finally {
      registerProviderExtensions();
    }
  });

  it('accepts endpoint-declared image models without consulting language serving', () => {
    const supportsLanguageModel = jest.fn().mockReturnValue(false);
    const { isModelSupportedBySystem } = supportWith(supportsLanguageModel);
    const provider = createProvider({
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: {
          adapterFamily: 'openai-compatible',
          baseUrl: 'https://api.example.com/v1',
        },
      },
    });
    const model = createModel({
      capabilities: [],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
    });

    expect(isModelSupportedBySystem(provider, model)).toBe(true);
    expect(supportsLanguageModel).not.toHaveBeenCalled();
  });

  it('rejects image models when the configured AI SDK adapter cannot generate images', () => {
    const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(false));
    const provider = createProvider({
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: {
          adapterFamily: 'anthropic',
          baseUrl: 'https://api.example.com/v1',
        },
      },
    });
    const model = createModel({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
    });

    expect(isModelSupportedBySystem(provider, model)).toBe(false);
  });

  it.each([
    {
      id: 'doubao-copy',
      presetProviderId: 'doubao',
      baseUrl: 'https://proxy.example.com/v1',
      expected: 'doubao',
    },
    {
      id: 'custom-ark',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      expected: 'doubao',
    },
    {
      id: 'doubao',
      presetProviderId: 'openai',
      baseUrl: 'https://proxy.example.com/v1',
      expected: 'openai-compatible',
    },
  ])(
    'uses $expected for $id images and respects the model endpoint override',
    ({ id, presetProviderId, baseUrl, expected }) => {
      const { isModelSupportedBySystem } = supportWith(jest.fn().mockReturnValue(false));
      const provider = createProvider({
        id,
        presetProviderId,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { adapterFamily: 'openai-compatible', baseUrl },
          [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: {
            adapterFamily: 'anthropic',
            baseUrl: 'https://ark.cn-beijing.volces.com/api/compatible',
          },
        },
      });
      const model = createModel({
        providerId: id,
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        endpointTypes: undefined,
      });
      const getExtension = jest.spyOn(extensionRegistry, 'get');
      try {
        expect(isModelSupportedBySystem(provider, model)).toBe(true);
        expect(getExtension).toHaveBeenLastCalledWith(expected);
        expect(
          isModelSupportedBySystem(provider, {
            ...model,
            endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES],
          }),
        ).toBe(false);
        expect(getExtension).toHaveBeenLastCalledWith('anthropic');
      } finally {
        getExtension.mockRestore();
      }
    },
  );

  it('rejects models that only serve unsupported product capabilities', () => {
    const supportsLanguageModel = jest.fn().mockReturnValue(true);
    const { isModelSupportedBySystem } = supportWith(supportsLanguageModel);
    const model = createModel({ capabilities: [MODEL_CAPABILITY.EMBEDDING] });

    expect(isModelSupportedBySystem(createProvider(), model)).toBe(false);
    expect(supportsLanguageModel).not.toHaveBeenCalled();
  });

  it('filters out models whose provider is unknown', () => {
    const { filterModelsSupportedBySystem } = supportWith(jest.fn().mockReturnValue(true));
    const provider = createProvider();
    const known = createModel();
    const orphan = createModel({
      id: createUniqueModelId('missing-provider', 'test-model'),
      providerId: 'missing-provider',
    });

    expect(filterModelsSupportedBySystem([known, orphan], [provider])).toEqual([known]);
  });
});

function createProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    apiFeatures: { ...DEFAULT_API_FEATURES },
    apiKeys: [{ id: 'key-1', isEnabled: true }],
    authMethods: ['api-key'],
    authType: 'api-key',
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointConfigs: {
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
        adapterFamily: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
      },
    },
    id: 'test-provider',
    isEnabled: true,
    name: 'Test Provider',
    settings: {},
    ...overrides,
  };
}

function createModel(overrides: Partial<Model> = {}): Model {
  return {
    capabilities: [],
    endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
    id: createUniqueModelId('test-provider', 'test-model'),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId: 'test-model',
    name: 'Test Model',
    providerId: 'test-provider',
    supportsStreaming: true,
    ...overrides,
  };
}
