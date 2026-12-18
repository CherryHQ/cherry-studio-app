import { type AppProviderSettingsMap, createAihubmix } from '@cherrystudio/ai-runtime/provider';
import { createCherryIn, type CherryInProviderSettings } from '@cherrystudio/ai-sdk-provider';
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { generateImage, streamText } from 'ai';

import { createPresetProviderInput } from '@/backend/data/services/presetProviders';
import { providerRegistryService } from '@/backend/data/services/ProviderRegistryService';
import type { ResolvedProviderApiKey } from '@/backend/data/services/ProviderService';
import { ProviderSetupError } from '@/shared/contracts/providers';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import type { AuthConfig, Provider } from '@/shared/data/types/provider';

import { resolveProviderAiSdkConfig } from '../providerConfig';

describe('resolved SDK configuration', () => {
  it('streams chat for a CherryIN Gemini image-capable model with both gateway auth headers', async () => {
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const baseURL = 'https://relay.example.com/gemini/v1beta';
    const provider = createProvider({
      id: 'cherryin-copy',
      presetProviderId: 'cherryin',
      endpointConfigs: { [endpoint]: { adapterFamily: 'cherryin', baseUrl: baseURL } },
    });
    const model = {
      ...createModel(provider.id, 'gemini-nano-banana-2.1'),
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION, MODEL_CAPABILITY.IMAGE_RECOGNITION],
      endpointTypes: [endpoint],
    };
    const chunk = {
      candidates: [
        { content: { role: 'model', parts: [{ text: 'Hello' }] }, finishReason: 'STOP' },
      ],
    };
    const fetch = jest.fn(
      async (..._args: Parameters<typeof globalThis.fetch>) =>
        new Response(`data: ${JSON.stringify(chunk)}\n\n`, {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    );
    const { config } = await resolveProviderAiSdkConfig(provider, model, {
      ...createRuntime({ value: 'selected-key', apiKeySelection: { attribution: 'unknown' } }),
      fetch,
    });

    expect(config.providerId).toBe('cherryin');
    const cherryIn = createCherryIn(config.providerSettings as CherryInProviderSettings);
    const result = streamText({
      model: cherryIn.languageModel(model.modelId),
      prompt: 'Hello',
      maxRetries: 0,
    });

    await expect(result.text).resolves.toBe('Hello');
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe(`${baseURL}/models/${model.modelId}:streamGenerateContent?alt=sse`);
    const headers = new Headers(request?.headers);
    expect(headers.get('authorization')).toBe('Bearer selected-key');
    expect(headers.get('x-goog-api-key')).toBe('selected-key');
  });

  it.each(['dashscope', 'qwencloud'])(
    'derives the %s image origin from a full chat endpoint override',
    async (presetProviderId) => {
      const provider = createProvider({
        id: `${presetProviderId}-copy`,
        presetProviderId,
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'openai-compatible',
            baseUrl: 'https://proxy.example.com/qwen/compatible-mode/v1/chat/completions#',
          },
        },
      });
      const { config } = await resolveProviderAiSdkConfig(
        provider,
        {
          ...createModel(provider.id, 'qwen-image-2.0'),
          capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        },
        createRuntime(),
      );
      expect(config).toMatchObject({
        providerId: 'dashscope',
        endpoint: 'chat/completions',
        providerSettings: {
          baseURL: 'https://proxy.example.com/qwen/compatible-mode/v1',
          imageBaseURL: 'https://proxy.example.com/qwen',
        },
      });
    },
  );

  it.each([
    ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
    ENDPOINT_TYPE.OPENAI_RESPONSES,
  ])('uses the QwenCloud image origin independently of the %s text endpoint', async (endpoint) => {
    const preset = providerRegistryService.loadProviders().find(({ id }) => id === 'qwencloud')!;
    const input = createPresetProviderInput(preset);
    const provider = createProvider({
      id: 'qwencloud-copy',
      presetProviderId: 'qwencloud',
      defaultChatEndpoint: endpoint,
      endpointConfigs: {
        ...input.endpointConfigs,
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          ...input.endpointConfigs?.[ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
          baseUrl: 'https://proxy.example.com/qwen/compatible-mode/v1/',
        },
      },
      settings: { extraHeaders: { 'X-Provider': 'custom' } },
    });
    const fetch = jest.fn(async () => new Response());
    const { config } = await resolveProviderAiSdkConfig(
      provider,
      {
        ...createModel(provider.id, 'qwen-image-2.0'),
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      },
      { ...createRuntime(), fetch },
    );
    expect(config.providerId).toBe('dashscope');
    expect(config.providerSettings).toMatchObject({
      imageBaseURL: 'https://proxy.example.com/qwen',
      fetch,
      headers: { 'X-Provider': 'custom' },
    });
    const { config: chat } = await resolveProviderAiSdkConfig(
      provider,
      {
        ...createModel(provider.id, 'qwen3.8-max'),
        endpointTypes: [endpoint],
      },
      createRuntime(),
    );
    expect(chat.providerId).toBe(
      endpoint === ENDPOINT_TYPE.ANTHROPIC_MESSAGES
        ? 'anthropic'
        : endpoint === ENDPOINT_TYPE.OPENAI_RESPONSES
          ? 'openai'
          : 'openai-compatible',
    );
  });

  it('uses the xAI image adapter declared by the Grok catalog', async () => {
    const preset = providerRegistryService.loadProviders().find(({ id }) => id === 'grok')!;
    const input = createPresetProviderInput(preset);
    const provider = createProvider({
      id: 'grok-copy',
      presetProviderId: 'grok',
      defaultChatEndpoint: input.defaultChatEndpoint ?? undefined,
      endpointConfigs: input.endpointConfigs ?? undefined,
    });
    const { config } = await resolveProviderAiSdkConfig(
      provider,
      {
        ...createModel(provider.id, 'grok-imagine-image-2.0'),
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
      },
      createRuntime(),
    );
    expect(config.providerId).toBe('xai');
  });

  it('honors a versionless custom base URL during model checks', async () => {
    const provider = createProvider({
      id: 'custom-openai',
      presetProviderId: undefined,
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://example.com/gateway#' },
      },
    });
    const { config } = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'custom-model'),
      createRuntime(),
    );
    expect(config.providerSettings.baseURL).toBe('https://example.com/gateway');
  });
  it.each([
    ['opencode', ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai', 'https://opencode.ai/zen/go/v1'],
    ['cherryin', ENDPOINT_TYPE.OPENAI_RESPONSES, 'cherryin', 'https://open.cherryin.net/v1'],
    ['poe', ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai', 'https://api.poe.com/v1'],
    ['openrouter', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'anthropic', 'https://openrouter.ai/api/v1'],
    [
      'huggingface',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'anthropic',
      'https://router.huggingface.co/v1',
    ],
    ['new-api', ENDPOINT_TYPE.OPENAI_RESPONSES, 'newapi', 'http://localhost:3000/v1'],
    ['new-api', ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT, 'newapi', 'http://localhost:3000/v1beta'],
  ] as const)(
    'routes the bundled %s %s endpoint through %s',
    async (presetId, endpointType, sdkProviderId, baseURL) => {
      const preset = providerRegistryService.loadProviders().find(({ id }) => id === presetId);
      if (!preset) throw new Error(`Missing provider preset ${presetId}`);
      const { defaultChatEndpoint, endpointConfigs } = createPresetProviderInput(preset);

      for (const id of [presetId, `${presetId}-copy`]) {
        const provider = createProvider({
          id,
          presetProviderId: presetId,
          defaultChatEndpoint: defaultChatEndpoint ?? undefined,
          endpointConfigs: endpointConfigs ?? undefined,
        });
        const model = { ...createModel(id, 'test-model'), endpointTypes: [endpointType] };

        const { config } = await resolveProviderAiSdkConfig(provider, model, createRuntime(), {
          sessionId: 'probe-session',
        });

        expect(config.providerId).toBe(sdkProviderId);
        expect(config.providerSettings).toMatchObject({ baseURL });
        if (sdkProviderId === 'newapi' || sdkProviderId === 'cherryin') {
          expect(config.providerSettings).toMatchObject({
            endpointType:
              endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT ? 'gemini' : 'openai-response',
          });
        }
        if (presetId === 'opencode') {
          expect(config.providerSettings.headers).toMatchObject({
            'User-Agent': 'CherryStudioMobile/1.0',
            'x-opencode-session': 'probe-session',
          });
        }
      }
    },
  );

  it('selects the TokenHub image adapter for a copied preset without changing its chat adapter', async () => {
    const provider = createProvider({
      id: 'tokenhub-copy',
      presetProviderId: 'tokenhub',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'openai-compatible',
          baseUrl: 'https://tokenhub.tencentmaas.com/v1',
        },
      },
    });
    const image = {
      ...createModel(provider.id, 'hy-image-v3'),
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
    };
    const { config } = await resolveProviderAiSdkConfig(provider, image, createRuntime());
    expect(config.providerId).toBe('tokenhub');
    expect(config.providerSettings.baseURL).toBe('https://tokenhub.tencentmaas.com/v1');
    const { config: chatConfig } = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'hy4-preview'),
      createRuntime(),
    );
    expect(chatConfig.providerId).toBe('openai-compatible');
  });

  it('leaves generic OpenAI-compatible providers on the default fetch', async () => {
    const provider = createProvider({
      id: 'custom-openai',
      presetProviderId: undefined,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          baseUrl: 'https://example.com/v1',
        },
      },
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    });
    const model = createModel(provider.id, 'custom-model');

    const { config } = await resolveProviderAiSdkConfig(provider, model, createRuntime());

    expect(config.providerId).toBe('openai-compatible');
    expect(config.providerSettings.fetch).toBeUndefined();
  });

  it('uses endpoint stream-options dialect instead of the legacy global flag', async () => {
    const provider = createProvider({
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          baseUrl: 'https://example.com/v1',
          dialect: { streamOptions: false },
        },
      },
      id: 'custom-openai',
    });

    const { config } = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'custom-model'),
      createRuntime(),
    );

    expect(config.providerSettings).toMatchObject({ includeUsage: false });
  });

  it('resolves registered adapter extensions before falling back to openai-compatible', async () => {
    const provider = createProvider({
      id: 'together',
      presetProviderId: 'together',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'togetherai',
          baseUrl: 'https://api.together.ai',
        },
      },
    });

    const { config } = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'zai-org/GLM-5'),
      createRuntime(),
    );

    expect(config.providerId).toBe('togetherai');
  });

  it('routes an endpoint-declared image model through the provider image adapter', async () => {
    const provider = createProvider({
      id: 'silicon',
      presetProviderId: 'silicon',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: {
          adapterFamily: 'openai-compatible',
          baseUrl: 'https://api.siliconflow.cn/v1',
        },
      },
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    });
    const model = {
      ...createModel(provider.id, 'opaque-image-model'),
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
    };

    const { config } = await resolveProviderAiSdkConfig(provider, model, createRuntime());

    expect(config.providerId).toBe('silicon');
  });

  it('adds X-Source only to Radeon Cloud chat request headers', async () => {
    const radeonProvider = createProvider({
      id: 'radeon-cloud',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'openai-compatible',
          baseUrl: 'https://developer.amd.com.cn/radeon/v1',
        },
      },
    });
    const openAIProvider = createProvider({
      id: 'openai',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
        },
      },
    });

    const { config: radeonConfig } = await resolveProviderAiSdkConfig(
      radeonProvider,
      createModel(radeonProvider.id, 'DeepSeek-V4-Flash'),
      createRuntime(),
    );
    const { config: openAIConfig } = await resolveProviderAiSdkConfig(
      openAIProvider,
      createModel(openAIProvider.id, 'gpt-4o'),
      createRuntime(),
    );

    expect(radeonConfig.providerSettings.headers).toMatchObject({
      'X-Source': 'cherry-studio',
    });
    expect(openAIConfig.providerSettings.headers).not.toHaveProperty('X-Source');
    expect(radeonConfig.providerSettings).not.toHaveProperty('source');
    expect(radeonConfig.providerSettings).not.toHaveProperty('request_source');
  });

  it('returns the exact serving credential receipt with the provider config', async () => {
    const provider = createProvider({ id: 'custom-openai' });
    const model = createModel(provider.id, 'custom-model');
    const runtime = createRuntime({
      value: 'raw-secret-key',
      apiKeySelection: {
        attribution: 'explicit',
        id: 'key-1',
        label: 'Primary',
        masked: 'ra****ey',
      },
    });

    const resolved = await resolveProviderAiSdkConfig(provider, model, runtime);

    expect(resolved.config.providerSettings).toMatchObject({ apiKey: 'raw-secret-key' });
    expect(resolved.credentialReceipt).toEqual({
      attribution: 'explicit',
      id: 'key-1',
      label: 'Primary',
      masked: 'ra****ey',
    });
  });

  it('passes caller overrides to the atomic credential selector', async () => {
    const provider = createProvider({ id: 'custom-openai' });
    const model = createModel(provider.id, 'custom-model');
    const runtime = createRuntime({
      value: 'override-key',
      apiKeySelection: { attribution: 'unknown' },
    });

    await resolveProviderAiSdkConfig(provider, model, runtime, {
      apiKeyOverride: 'override-key',
    });

    expect(runtime.resolveApiKey).toHaveBeenCalledWith(provider.id, 'override-key');
  });

  it('builds native Ollama config without appending an OpenAI API version', async () => {
    const provider = createProvider({
      defaultChatEndpoint: ENDPOINT_TYPE.OLLAMA_CHAT,
      endpointConfigs: {
        [ENDPOINT_TYPE.OLLAMA_CHAT]: {
          adapterFamily: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
        },
      },
      id: 'ollama',
      presetProviderId: 'ollama',
    });
    const runtime = createRuntime({
      apiKeySelection: { attribution: 'unknown' },
      value: 'ollama-secret',
    });

    const resolved = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'qwen3:32b'),
      runtime,
    );

    expect(resolved.config).toMatchObject({
      providerId: 'ollama',
      providerSettings: {
        baseURL: 'http://127.0.0.1:11434/api',
        headers: { Authorization: 'Bearer ollama-secret' },
      },
    });
  });

  it('uses the native Ollama builder for a custom provider selected by endpoint', async () => {
    const provider = createProvider({
      defaultChatEndpoint: ENDPOINT_TYPE.OLLAMA_CHAT,
      endpointConfigs: {
        [ENDPOINT_TYPE.OLLAMA_CHAT]: {
          adapterFamily: 'ollama',
          baseUrl: 'http://192.168.1.20:11434',
        },
      },
      id: 'local-ollama',
      presetProviderId: undefined,
    });

    const resolved = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'qwen3:32b'),
      createRuntime(),
    );

    expect(resolved.config).toMatchObject({
      providerId: 'ollama',
      providerSettings: { baseURL: 'http://192.168.1.20:11434/api' },
    });
  });

  it('builds Bedrock IAM config and records the auth receipt', async () => {
    const provider = createProvider({
      authType: 'iam-aws',
      defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { adapterFamily: 'bedrock' },
      },
      id: 'aws-bedrock',
      presetProviderId: 'aws-bedrock',
    });
    const runtime = createRuntime(undefined, {
      accessKeyId: 'AKIA',
      region: 'us-east-1',
      secretAccessKey: 'secret',
      type: 'iam-aws',
    });

    const resolved = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'anthropic.claude-haiku-4-5-v1:0'),
      runtime,
    );

    expect(resolved).toMatchObject({
      config: {
        providerId: 'bedrock',
        providerSettings: {
          accessKeyId: 'AKIA',
          baseURL: undefined,
          region: 'us-east-1',
          secretAccessKey: 'secret',
        },
      },
      credentialReceipt: { attribution: 'auth', method: 'iam-aws' },
    });
    expect(runtime.resolveApiKey).not.toHaveBeenCalled();
  });

  it.each([
    [
      ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      'google-vertex',
      'gemini-2.5-flash',
      'https://us-central1-aiplatform.googleapis.com/v1/publishers/google',
    ],
    [
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'google-vertex-anthropic',
      'claude-haiku-4-5@20251001',
      'https://us-central1-aiplatform.googleapis.com/v1/publishers/anthropic/models',
    ],
  ])(
    'builds %s through %s with normalized service-account credentials',
    async (endpointType, adapterFamily, apiModelId, baseURL) => {
      const provider = createProvider({
        authType: 'iam-gcp',
        defaultChatEndpoint: endpointType,
        endpointConfigs: {
          [endpointType]: {
            adapterFamily,
            baseUrl: 'https://us-central1-aiplatform.googleapis.com/v1',
          },
        },
        id: 'vertexai',
        presetProviderId: 'vertexai',
      });
      const runtime = createRuntime(undefined, createVertexAuthConfig());
      const model = {
        ...createModel(provider.id, apiModelId),
        apiModelId,
        endpointTypes: [endpointType],
      };

      const resolved = await resolveProviderAiSdkConfig(provider, model, runtime);

      expect(resolved).toMatchObject({
        config: {
          providerId: adapterFamily,
          providerSettings: {
            baseURL,
            googleCredentials: { clientEmail: 'svc@example.com' },
            location: 'us-central1',
            project: 'project-id',
          },
        },
        credentialReceipt: { attribution: 'auth', method: 'iam-gcp' },
      });
      expect(runtime.resolveApiKey).not.toHaveBeenCalled();
    },
  );

  it('routes Vertex MaaS model ids through the dedicated OpenAI-compatible adapter', async () => {
    const provider = createProvider({
      authType: 'iam-gcp',
      defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      endpointConfigs: {
        [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: { adapterFamily: 'google-vertex' },
      },
      id: 'vertexai',
      presetProviderId: 'vertexai',
    });
    const runtime = createRuntime(undefined, createVertexAuthConfig());
    const model = {
      ...createModel(provider.id, 'zai-org/glm-5-maas'),
      apiModelId: 'zai-org/glm-5-maas',
    };

    const resolved = await resolveProviderAiSdkConfig(provider, model, runtime);

    expect(resolved.config).toMatchObject({
      providerId: 'google-vertex-maas',
      providerSettings: {
        location: 'us-central1',
        project: 'project-id',
      },
    });
    expect(resolved.config.providerSettings.baseURL).toBeUndefined();
  });

  it.each([
    ['imagen-4.0-upscale-preview', 'google-vertex'],
    ['gemini-3-pro-image', 'openai-compatible'],
  ])(
    'reports invalid-endpoint for Vertex image model %s with adapter %s',
    async (modelId, family) => {
      const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
      const provider = createProvider({
        id: 'vertexai',
        authType: 'iam-gcp',
        defaultChatEndpoint: endpoint,
        endpointConfigs: { [endpoint]: { adapterFamily: family } },
      });
      const model = createModel(provider.id, modelId);
      const runtime = createRuntime(undefined, createVertexAuthConfig());
      const result = resolveProviderAiSdkConfig(provider, model, runtime, { modality: 'image' });

      await expect(result).rejects.toBeInstanceOf(ProviderSetupError);
      await expect(result).rejects.toMatchObject({ reason: 'invalid-endpoint' });
    },
  );

  it.each([
    { authOverrides: { project: '' }, reason: 'invalid-service-account' },
    { authOverrides: { location: '' }, reason: 'invalid-service-account' },
    { authOverrides: { credentials: {} }, reason: 'invalid-service-account' },
    {
      authOverrides: {},
      baseUrl: 'https://relay.example/v1/projects/wrong-project/locations/us-central1',
      reason: 'invalid-endpoint',
    },
  ])(
    'reports $reason before minting tokens for a Vertex image',
    async ({ authOverrides, baseUrl, reason }) => {
      const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
      const provider = createProvider({
        id: 'google-vertex',
        authType: 'iam-gcp',
        defaultChatEndpoint: endpoint,
        endpointConfigs: { [endpoint]: { baseUrl } },
      });
      const model = createModel(provider.id, 'gemini-3-pro-image');
      const auth = createVertexAuthConfig();
      const runtime = {
        ...createRuntime(undefined, { ...auth, ...authOverrides } as AuthConfig),
        getVertexAccessToken: jest.fn(),
      };
      await expect(
        resolveProviderAiSdkConfig(provider, model, runtime, { modality: 'image' }),
      ).rejects.toMatchObject({ reason });
      expect(runtime.getVertexAccessToken).not.toHaveBeenCalled();
      expect(runtime.resolveApiKey).not.toHaveBeenCalled();
    },
  );

  it.each([
    [undefined, 'https://proxy.example.com/relay/gemini/v1beta'],
    ['https://gemini.example.com/custom/v1beta', 'https://gemini.example.com/custom/v1beta'],
  ])('routes AiHubMix Gemini images with Gemini override %s', async (override, expectedBaseURL) => {
    const primary = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const gemini = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const preset = providerRegistryService.loadProviders().find(({ id }) => id === 'aihubmix')!;
    const { defaultChatEndpoint, endpointConfigs } = createPresetProviderInput(preset);
    if (!endpointConfigs) throw new Error('Missing AiHubMix preset endpoint configuration');
    const provider = createProvider({
      id: 'aihubmix-copy',
      presetProviderId: 'aihubmix',
      defaultChatEndpoint: defaultChatEndpoint ?? undefined,
      endpointConfigs: {
        ...endpointConfigs,
        [primary]: { ...endpointConfigs[primary], baseUrl: 'https://proxy.example.com/relay/v1' },
        ...(override && { [gemini]: { ...endpointConfigs[gemini], baseUrl: override } }),
      },
    });
    const model = {
      ...createModel(provider.id, 'gemini-3-pro-image-preview'),
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [gemini],
    };
    const fetch = jest.fn(async (..._args: Parameters<typeof globalThis.fetch>) =>
      Response.json({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }],
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );
    const { config } = await resolveProviderAiSdkConfig(
      provider,
      model,
      {
        ...createRuntime({ value: 'sk-test', apiKeySelection: { attribution: 'unknown' } }),
        fetch,
      },
      { modality: 'image' },
    );

    expect(config.providerId).toBe('aihubmix');
    const aihubmix = createAihubmix(config.providerSettings as AppProviderSettingsMap['aihubmix']);
    await generateImage({
      model: aihubmix.imageModel(model.modelId),
      prompt: 'A fox',
      maxRetries: 0,
    });

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${expectedBaseURL}/models/${model.modelId}:generateContent`,
    ]);
  });

  it('passes every configured AiHubMix endpoint base URL to its routed factory', async () => {
    const provider = createProvider({
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: {
          adapterFamily: 'aihubmix',
          baseUrl: 'https://proxy.example.com/anthropic/v1',
        },
        [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
          adapterFamily: 'aihubmix',
          baseUrl: 'https://proxy.example.com/gemini/v1beta',
        },
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'aihubmix',
          baseUrl: 'https://proxy.example.com/chat/v1',
        },
        [ENDPOINT_TYPE.OPENAI_RESPONSES]: {
          adapterFamily: 'aihubmix',
          baseUrl: 'https://proxy.example.com/responses/v1',
        },
      },
      id: 'aihubmix',
      presetProviderId: 'aihubmix',
    });

    const { config } = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'gpt-5.4'),
      createRuntime(),
    );

    expect((config.providerSettings as Record<string, unknown>).endpointBaseURLs).toEqual({
      [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: 'https://proxy.example.com/anthropic/v1',
      [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: 'https://proxy.example.com/gemini/v1beta',
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: 'https://proxy.example.com/chat/v1',
      [ENDPOINT_TYPE.OPENAI_RESPONSES]: 'https://proxy.example.com/responses/v1',
    });
  });

  it('passes every configured DMXAPI endpoint base URL to its routed factory', async () => {
    const provider = createProvider({
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: {
          adapterFamily: 'dmxapi',
          baseUrl: 'https://proxy.example.com/anthropic/v1',
        },
        [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
          adapterFamily: 'dmxapi',
          baseUrl: 'https://proxy.example.com/gemini/v1beta',
        },
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'dmxapi',
          baseUrl: 'https://proxy.example.com/chat/v1',
        },
      },
      id: 'dmxapi',
      presetProviderId: 'dmxapi',
    });

    const { config } = await resolveProviderAiSdkConfig(
      provider,
      createModel(provider.id, 'gemini-2.5-pro'),
      createRuntime({ value: 'sk-test', apiKeySelection: { attribution: 'unknown' } }),
    );

    expect(config.providerId).toBe('dmxapi');
    expect((config.providerSettings as Record<string, unknown>).endpointBaseURLs).toEqual({
      [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: 'https://proxy.example.com/anthropic/v1',
      [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: 'https://proxy.example.com/gemini/v1beta',
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: 'https://proxy.example.com/chat/v1',
    });
  });

  it.each([
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'openai-compatible'],
    [ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai'],
    [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION, 'openai'],
    [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT, 'openai'],
  ] as const)(
    'routes a Doubao proxy image request on %s with its configured headers',
    async (endpoint, adapterFamily) => {
      const baseUrl = 'https://proxy.example.com/ark/v1';
      const provider = createProvider({
        id: 'doubao-copy',
        presetProviderId: 'doubao',
        endpointConfigs: { [endpoint]: { adapterFamily, baseUrl } },
        settings: { extraHeaders: { 'X-Proxy': 'ark' } },
      });
      const model = {
        ...createModel(provider.id, 'doubao-seedream-5-5-261028'),
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        endpointTypes: [endpoint],
      };
      const runtime = createRuntime({
        value: 'ark-key',
        apiKeySelection: { attribution: 'unknown' },
      });
      const { config } = await resolveProviderAiSdkConfig(provider, model, runtime, {
        modality: 'image',
      });

      expect(config).toMatchObject({
        providerId: 'doubao',
        providerSettings: {
          apiKey: 'ark-key',
          baseURL: baseUrl,
          headers: {
            'X-Proxy': 'ark',
            ...(adapterFamily === 'openai' && { 'X-Api-Key': 'ark-key' }),
          },
        },
      });
    },
  );

  it.each([
    [
      'https://ark.cn-beijing.volces.com/api/v3/',
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'openai-compatible',
    ],
    ['https://ark.cn-shanghai.volces.com/api/v3', ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai'],
    [
      'https://ark.ap-southeast.bytepluses.com/api/v3',
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'openai',
    ],
  ] as const)('selects Doubao for images only at %s', async (baseUrl, endpoint, adapterFamily) => {
    const provider = createProvider({
      id: 'custom-ark',
      defaultChatEndpoint: endpoint,
      endpointConfigs: { [endpoint]: { adapterFamily, baseUrl } },
    });
    const model = createModel(provider.id, 'custom-model');
    const imageModel = { ...model, capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION] };
    const runtime = createRuntime();
    const { config } = await resolveProviderAiSdkConfig(provider, imageModel, runtime);
    expect(config).toMatchObject({
      providerId: 'doubao',
      providerSettings: { baseURL: baseUrl.replace(/\/+$/, '') },
    });
    const text = await resolveProviderAiSdkConfig(provider, model, runtime);
    expect(text.config.providerId).not.toBe('doubao');
    const explicitText = await resolveProviderAiSdkConfig(provider, imageModel, runtime, {
      modality: 'text',
    });
    expect(explicitText.config.providerId).toBe(text.config.providerId);
  });

  it('keeps Doubao text and Anthropic requests on their own adapters', async () => {
    const provider = createProvider({
      id: 'doubao-copy',
      presetProviderId: 'doubao',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_RESPONSES]: {
          adapterFamily: 'openai',
          baseUrl: 'https://proxy.example.com/v1',
        },
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: {
          adapterFamily: 'anthropic',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/compatible',
        },
      },
    });
    const model = createModel(provider.id, 'doubao-1-5-pro');
    const runtime = createRuntime();
    const text = await resolveProviderAiSdkConfig(provider, model, runtime);
    expect(text.config.providerId).toBe('openai');
    const anthropic = await resolveProviderAiSdkConfig(
      provider,
      {
        ...model,
        endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES],
      },
      runtime,
      { modality: 'image' },
    );
    expect(anthropic.config.providerId).toBe('anthropic');
  });

  it('respects the OpenAI preset of an enterprise provider with id doubao', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
    const provider = createProvider({
      id: 'doubao',
      presetProviderId: 'openai',
      defaultChatEndpoint: endpoint,
      endpointConfigs: {
        [endpoint]: { adapterFamily: 'openai', baseUrl: 'https://enterprise.example.com/v1' },
      },
    });
    const { config } = await resolveProviderAiSdkConfig(
      provider,
      {
        ...createModel(provider.id, 'gpt-image-1'),
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      },
      createRuntime(),
      { modality: 'image' },
    );
    expect(config.providerId).toBe('openai');
    expect(config.providerSettings.fetch).toBeUndefined();
  });
});

function createRuntime(
  resolved: ResolvedProviderApiKey = {
    value: '',
    apiKeySelection: { attribution: 'unknown' },
  },
  authConfig: AuthConfig | null = null,
) {
  return {
    getAuthConfig: jest.fn(async () => authConfig),
    resolveApiKey: jest.fn(async () => resolved),
  };
}

function createVertexAuthConfig(): AuthConfig {
  return {
    credentials: {
      client_email: 'svc@example.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----',
    },
    location: 'us-central1',
    project: 'project-id',
    type: 'iam-gcp',
  };
}

function createProvider(overrides: Partial<Provider>): Provider {
  return {
    apiFeatures: {
      arrayContent: true,
      serviceTier: true,
      streamOptions: true,
      verbosity: false,
      reportsActualCost: false,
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

function createModel(providerId: string, modelId: string): Model {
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
  };
}
