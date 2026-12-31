import { generateImage as aiCoreGenerateImage } from '@cherrystudio/ai-core';
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import { AiService, type AiServiceDependencies } from '@/backend/ai/AiService';
import { materializeRemoteModels } from '@/backend/data/services/materializeRemoteModels';
import { providerRegistryService } from '@/backend/data/services/providerRegistry';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { createModelsModule } from '@/backend/services/models';
import { createUniqueModelId, type Model, type UniqueModelId } from '@/shared/data/types/model';
import type { AuthConfig, Provider } from '@/shared/data/types/provider';

jest.mock('@cherrystudio/ai-core', () => ({
  generateImage: jest.fn(),
}));

describe('AiService.listModels', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passes the Vertex service-account adapter to model listing', async () => {
    const provider = createProvider({
      authType: 'iam-gcp',
      defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      endpointConfigs: {
        [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
          adapterFamily: 'google-vertex',
          baseUrl: 'https://us-central1-aiplatform.googleapis.com',
        },
      },
      id: 'vertexai',
      presetProviderId: 'vertexai',
    });
    const privateKey = '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----';
    const authConfig: AuthConfig = {
      credentials: { client_email: 'svc@example.com', private_key: privateKey },
      location: 'us-central1',
      project: 'project-id',
      type: 'iam-gcp',
    };
    const services = createServices({ authConfig, provider });
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(JSON.stringify({ publisherModels: [] }), { status: 200 }),
      );

    await new AiService(services).listModels({ providerId: provider.id, throwOnError: true });

    expect(services.vertexAuth.getAccessToken).toHaveBeenCalledWith(
      {
        providerId: provider.id,
        projectId: 'project-id',
        serviceAccount: { clientEmail: 'svc@example.com', privateKey },
      },
      undefined,
    );
  });

  it('returns the registry catalog without requesting the upstream API', async () => {
    const provider = createProvider({
      id: 'login-provider',
      modelListSource: 'registry',
      presetProviderId: 'login-provider',
    });
    const registryModel = createModel('registry-model', { providerId: provider.id });
    const services = createServices({ provider, registryModels: [registryModel] });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    await expect(new AiService(services).listModels({ providerId: provider.id })).resolves.toEqual({
      isComplete: true,
      models: [registryModel],
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uses the injected catalog endpoint preference for a copied Poe provider', async () => {
    const provider = createProvider({
      id: 'poe-copy',
      presetProviderId: 'poe',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
    });
    const registered = createModel('registered-bot', {
      providerId: provider.id,
      apiModelId: 'wire-bot',
      endpointTypes: [ENDPOINT_TYPE.OPENAI_RESPONSES],
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { id: 'wire-bot', supported_endpoints: ['/v1/chat/completions', '/v1/responses'] },
            { id: 'community' },
          ],
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const result = await new AiService(
      createServices({ provider, registryModels: [registered] }),
    ).listModels({
      providerId: provider.id,
      throwOnError: true,
    });
    expect(result.models.map((model) => [model.apiModelId, model.endpointTypes])).toEqual([
      ['wire-bot', [ENDPOINT_TYPE.OPENAI_RESPONSES]],
      ['community', [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]],
    ]);
  });

  it('returns only live remote models for API-backed providers without appending unreturned registry entries', async () => {
    const provider = createProvider({ id: 'deepseek', presetProviderId: 'deepseek' });
    const liveRegistryModel = createModel('deepseek-chat', {
      apiModelId: 'deepseek-chat',
      providerId: provider.id,
    });
    const retiredRegistryModel = createModel('deepseek-reasoner', {
      apiModelId: 'deepseek-reasoner',
      providerId: provider.id,
    });
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ data: [{ id: 'deepseek-chat', owned_by: 'deepseek' }] }), {
          status: 200,
        }),
    );
    const service = new AiService(
      createServices({ provider, registryModels: [liveRegistryModel, retiredRegistryModel] }),
    );

    const result = await service.listModels({ providerId: provider.id, throwOnError: true });

    expect(result.models.map((model) => model.apiModelId)).toEqual(['deepseek-chat']);
  });

  it('pins model listing to the first enabled API key without advancing key rotation', async () => {
    const provider = createProvider({ id: 'openai', presetProviderId: 'openai' });
    const listApiKeys = jest.fn(async () => ({
      keys: [
        { id: 'key-1', key: 'sk-primary', isEnabled: true },
        { id: 'key-2', key: 'sk-secondary', isEnabled: true },
      ],
    }));
    const services = createServices({ provider });
    services.provider.listApiKeys = listApiKeys;

    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }] }), {
          status: 200,
        }),
    );
    const service = new AiService(services);

    await service.listModels({ providerId: provider.id, throwOnError: true });
    await service.listModels({ providerId: provider.id, throwOnError: true });

    expect(listApiKeys).toHaveBeenCalledWith(provider.id, { enabled: true });
    expect(services.provider.resolveApiKey).toHaveBeenNthCalledWith(1, provider.id, 'sk-primary');
    expect(services.provider.resolveApiKey).toHaveBeenNthCalledWith(2, provider.id, 'sk-primary');
    expect(services.provider.getRotatedApiKey).not.toHaveBeenCalled();
    for (const [input, init] of fetchSpy.mock.calls) {
      const headers = input instanceof Request ? input.headers : new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer sk-primary');
    }
  });

  it('keeps a setup key on the selected preset and out of the saved credential rotation', async () => {
    const provider = createProvider({ id: 'deepseek', presetProviderId: 'deepseek' });
    const services = createServices({ provider });
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(JSON.stringify({ data: [{ id: 'deepseek-chat' }] })),
      );
    await new AiService(services).listModels(
      { providerId: provider.id, throwOnError: true },
      { provider, apiKey: 'private-canary' },
    );
    expect(fetch).toHaveBeenCalled();
    for (const [input, init] of fetch.mock.calls) {
      const headers = input instanceof Request ? input.headers : new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer private-canary');
      expect(String(input)).not.toContain('private-canary');
    }
    expect(services.provider.getRotatedApiKey).not.toHaveBeenCalled();
    expect(services.provider.resolveApiKey).not.toHaveBeenCalled();
  });

  it('requires an explicit provider id', async () => {
    await expect(new AiService(createServices({})).listModels({} as never)).rejects.toThrow(
      'listModels requires providerId',
    );
  });

  it('keeps discovery results partial when an OpenRouter sub-endpoint fails', async () => {
    const provider = createProvider({ id: 'openrouter', presetProviderId: 'openrouter' });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/images/models')) {
        return new Response(JSON.stringify({ error: { message: 'Unavailable' } }), {
          status: 404,
        });
      }
      return new Response(
        JSON.stringify({
          data: url.endsWith('/v1/models') ? [{ id: 'anthropic/claude-sonnet-4' }] : [],
        }),
      );
    });

    await expect(
      new AiService(createServices({ provider })).listModels({
        providerId: provider.id,
        throwOnError: true,
      }),
    ).resolves.toEqual({
      isComplete: false,
      models: [expect.objectContaining({ apiModelId: 'anthropic/claude-sonnet-4' })],
    });
  });

  it('keeps registry-only providers pulling from the registry catalog without hitting fetch', async () => {
    installProviderRegistryTestSnapshot();
    const provider = createProvider({
      id: 'aws-bedrock',
      modelListSource: 'registry',
      name: 'AWS Bedrock',
      presetProviderId: 'aws-bedrock',
    });
    const registryModels = providerRegistryService.listProviderRegistryModels({
      presetProviderId: 'aws-bedrock',
      providerId: 'aws-bedrock',
    });
    expect(registryModels.length).toBeGreaterThan(1);
    const savedCurrent = registryModels[0];
    const savedRetired = createModel('legacy-bedrock-model', {
      presetModelId: 'legacy-bedrock-model',
      providerId: 'aws-bedrock',
    });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    const services = createServices({ provider });
    services.providerRegistry = providerRegistryService;
    const aiService = new AiService(services);
    const localModels = [savedCurrent, savedRetired];
    const modelsModule = createModelsModule({
      ai: { listModels: (input) => aiService.listModels(input) },
      checkChatModel: jest.fn(async () => ({ latency: 10, status: 'success' as const })),
      isSystemSupportedModel: () => true,
      materializeRemoteModels,
      models: {
        get: jest.fn(async (id: UniqueModelId) => localModels.find((m) => m.id === id) ?? null),
        list: jest.fn(async () => localModels),
        reconcile: jest.fn(async () => ({ added: [], removedIds: [] })),
      },
      providers: {
        auth: async () => null,
        get: jest.fn(async () => provider),
        keys: jest.fn(async () => []),
      },
    });

    const result = await modelsModule.pull('aws-bedrock');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.status).toBe('changes');
    if (result.status !== 'changes') {
      throw new Error('Expected changes preview');
    }
    expect(result.preview.missing).toEqual([savedRetired]);
    expect(result.preview.added.map((entry) => entry.id)).toEqual(
      registryModels.slice(1).map((entry) => entry.id),
    );
  });

  it('blocks remote model listing when EXPO_PUBLIC_DEV_MOCK_STRICT=1', async () => {
    const previousProvider = process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER;
    const previousStrict = process.env.EXPO_PUBLIC_DEV_MOCK_STRICT;
    process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER = '1';
    process.env.EXPO_PUBLIC_DEV_MOCK_STRICT = '1';
    try {
      const provider = createProvider({ id: 'openai', presetProviderId: 'openai' });
      const fetchSpy = jest.spyOn(globalThis, 'fetch');

      await expect(
        new AiService(createServices({ provider })).listModels({
          providerId: provider.id,
          throwOnError: true,
        }),
      ).rejects.toThrow(/Offline strict dev-mock mode blocks remote model listing/);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      if (previousProvider === undefined) {
        delete process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER;
      } else {
        process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER = previousProvider;
      }
      if (previousStrict === undefined) {
        delete process.env.EXPO_PUBLIC_DEV_MOCK_STRICT;
      } else {
        process.env.EXPO_PUBLIC_DEV_MOCK_STRICT = previousStrict;
      }
    }
  });
});

describe('AiService.generateImage', () => {
  afterEach(() => {
    jest.mocked(aiCoreGenerateImage).mockReset();
  });

  it.each([
    ['generate', ENDPOINT_TYPE.OPENAI_RESPONSES],
    ['edit', ENDPOINT_TYPE.OPENAI_RESPONSES],
    ['generate', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
    ['edit', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
    ['generate', ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
  ] as const)(
    'keeps chat parameters out of image %s requests using %s connections',
    async (mode, endpointType) => {
      const provider = createProvider({
        defaultChatEndpoint: endpointType,
        endpointConfigs: {
          [endpointType]: { adapterFamily: 'openai', baseUrl: 'https://api.example.com' },
        },
        settings: { serviceTier: 'priority' },
      });
      const model = createModel('local-image', {
        apiModelId: 'gpt-image-2-2026-04-21',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      });
      const services = createServices({ model, provider });
      const signal = new AbortController().signal;
      const inputImages = mode === 'edit' ? ['data:image/png;base64,iVBORw0KGgo='] : undefined;
      jest.mocked(aiCoreGenerateImage).mockRejectedValue(new Error('image request captured'));

      await expect(
        new AiService(services).generateImage({
          apiKeyOverride: 'image-key',
          inputImages,
          mode,
          paramValues: { background: 'opaque', quality: 'high', size: '1024x1024' },
          prompt: 'Draw a cat.',
          requestOptions: {
            headers: { 'X-Image': 'test', unused: undefined },
            maxRetries: 2,
            signal,
          },
          uniqueModelId: model.id,
        }),
      ).rejects.toThrow('image request captured');

      const [, providerSettings, params] = jest.mocked(aiCoreGenerateImage).mock
        .calls[0] as unknown as [string, unknown, { providerOptions?: Record<string, unknown> }];
      expect(providerSettings).toMatchObject({
        apiKey: 'image-key',
        baseURL: 'https://api.example.com/v1',
      });
      expect(services.provider.resolveApiKey).toHaveBeenCalledTimes(1);
      expect(params).toMatchObject({
        abortSignal: signal,
        headers: { 'X-Image': 'test' },
        maxRetries: 2,
        model: 'gpt-image-2-2026-04-21',
        n: 1,
        prompt: inputImages ? { images: inputImages, text: 'Draw a cat.' } : 'Draw a cat.',
        size: '1024x1024',
      });
      expect(params.providerOptions?.openai).toEqual({ background: 'opaque', quality: 'high' });
    },
  );

  it('blocks remote image generation when EXPO_PUBLIC_DEV_MOCK_STRICT=1', async () => {
    const previousProvider = process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER;
    const previousStrict = process.env.EXPO_PUBLIC_DEV_MOCK_STRICT;
    process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER = '1';
    process.env.EXPO_PUBLIC_DEV_MOCK_STRICT = '1';
    try {
      const provider = createProvider({ id: 'openai', presetProviderId: 'openai' });
      const model = createModel('gpt-image-1', {
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        providerId: provider.id,
      });

      await expect(
        new AiService(createServices({ model, provider })).generateImage({
          mode: 'generate',
          paramValues: {},
          prompt: 'Draw a cat.',
          uniqueModelId: model.id,
        }),
      ).rejects.toThrow(/Offline strict dev-mock mode blocks real provider image generation/);
      expect(aiCoreGenerateImage).not.toHaveBeenCalled();
    } finally {
      if (previousProvider === undefined) {
        delete process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER;
      } else {
        process.env.EXPO_PUBLIC_DEV_MOCK_PROVIDER = previousProvider;
      }
      if (previousStrict === undefined) {
        delete process.env.EXPO_PUBLIC_DEV_MOCK_STRICT;
      } else {
        process.env.EXPO_PUBLIC_DEV_MOCK_STRICT = previousStrict;
      }
    }
  });
});

function createServices({
  authConfig = null,
  model,
  provider = createProvider(),
  registryModels = [],
}: {
  authConfig?: AuthConfig | null;
  model?: Model;
  provider?: Provider;
  registryModels?: Model[];
}): AiServiceDependencies {
  const modelsById = new Map<UniqueModelId, Model>(model ? [[model.id, model]] : []);
  return {
    aiUsageRecord: { recordInvocation: jest.fn(async () => undefined) },
    model: {
      getById: jest.fn(async (id: UniqueModelId) => modelsById.get(id) ?? null),
    },
    provider: {
      getAuthConfig: jest.fn(async () => authConfig),
      getByProviderId: jest.fn(async () => provider),
      getRotatedApiKey: jest.fn(async () => 'rotated-key'),
      resolveApiKey: jest.fn(async (_providerId: string, override?: string) => ({
        apiKeySelection: override
          ? { attribution: 'unknown' as const }
          : { attribution: 'explicit' as const, id: 'key-1', masked: 'ro****ey' },
        value: override ?? 'rotated-key',
      })),
    },
    providerRegistry: {
      getImageGenerationSupport: jest.fn(() => null),
      listProviderRegistryModels: jest.fn(() => registryModels),
    },
    vertexAuth: {
      getAccessToken: jest.fn(async () => 'vertex-token'),
    },
  };
}

function createProvider(overrides: Partial<Provider> = {}): Provider {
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
    endpointConfigs: {
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.example.com' },
    },
    id: 'test-provider',
    isEnabled: true,
    name: 'Test Provider',
    settings: {},
    ...overrides,
  };
}

function createModel(modelId: string, overrides: Partial<Model> = {}): Model {
  const providerId = overrides.providerId ?? 'test-provider';
  return {
    capabilities: [],
    id: createUniqueModelId(providerId, modelId),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId,
    name: modelId,
    providerId,
    supportsStreaming: true,
    ...overrides,
  };
}
