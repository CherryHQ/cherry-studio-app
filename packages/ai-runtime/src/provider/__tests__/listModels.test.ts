import type * as AiSdkProviderUtils from '@ai-sdk/provider-utils';
import {
  ENDPOINT_TYPE,
  MODALITY,
  MODEL_CAPABILITY,
} from '@cherrystudio/universal/data/types/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ModelListContext } from '../listModels';
import {
  AIHubMixModelsResponseSchema,
  CommandCodeModelsResponseSchema,
  TokenDanceModelsResponseSchema,
} from '../listModels/schemas';
import { DEFAULT_VERTEX_MODEL_PUBLISHERS } from '../listModels/vertex';
import { makeProvider } from './fixtures';

// Mock credential callbacks and provider-utils' getFromApi to capture request URLs and headers
// without persistence, signing, or network access.
const {
  getRotatedApiKeyMock,
  getAuthConfigMock,
  getVertexAccessTokenMock,
  getCopilotTokenMock,
  aiSdkGetFromApiMock,
  postJsonToApiMock,
} = vi.hoisted(() => ({
  getRotatedApiKeyMock: vi.fn<(providerId: string) => string>(),
  getAuthConfigMock: vi.fn(),
  getVertexAccessTokenMock: vi.fn(),
  getCopilotTokenMock: vi.fn(),
  aiSdkGetFromApiMock: vi.fn(),
  postJsonToApiMock: vi.fn(),
}));

vi.mock('@ai-sdk/provider-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof AiSdkProviderUtils>();
  return {
    ...actual,
    getFromApi: aiSdkGetFromApiMock,
    postJsonToApi: postJsonToApiMock,
  };
});

// Import the SUT after the mocks are declared.
const { listModels: listModelCatalog } = await import('../listModels');

async function listModels(
  provider: Parameters<typeof listModelCatalog>[0],
  signal?: AbortSignal,
  options?: { throwOnError?: boolean },
  contextOverrides: Partial<ModelListContext> = {},
) {
  return (await listModelCatalog(provider, listContext(contextOverrides), signal, options)).models;
}

function listContext(overrides: Partial<ModelListContext> = {}): ModelListContext {
  return {
    appHeaders: { 'User-Agent': 'CherryStudio-Test' },
    getAuthConfig: getAuthConfigMock,
    getCopilotToken: async (headers) => (await getCopilotTokenMock(null, headers)).token,
    getRotatedApiKey: getRotatedApiKeyMock,
    getVertexAccessToken: getVertexAccessTokenMock,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getRotatedApiKeyMock.mockReturnValue('AIza-secret-key');
  getCopilotTokenMock.mockResolvedValue({ token: 'copilot-token' });
  postJsonToApiMock.mockResolvedValue({ value: {} });
  // listModels' getFromApi wrapper reads `value` off the provider-utils result.
  aiSdkGetFromApiMock.mockResolvedValue({
    value: {
      models: [
        { name: 'models/gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', description: 'fast' },
      ],
    },
  });
});

function makeGeminiProvider() {
  return makeProvider({
    id: 'gemini',
    defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
    endpointConfigs: {
      [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      },
    },
  });
}

describe('listModels — default grouping', () => {
  it('strips query and fragment suffixes from imported model IDs', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: { data: [{ id: 'vendor/model?route=fast#details' }, { id: 'other-model?#' }] },
    });
    const models = await listModels(makeProvider({ id: 'custom' }));
    expect(models).toMatchObject([
      {
        id: 'custom::vendor/model',
        apiModelId: 'vendor/model',
        name: 'vendor/model',
        group: 'vendor',
      },
      { id: 'custom::other-model', apiModelId: 'other-model' },
    ]);
  });

  it.each(['7f8b0f84-36d1-45ec-9f49-0bfb535ab38d', 'opencode'])(
    'derives model-family groups instead of using provider id %s',
    async (providerId) => {
      aiSdkGetFromApiMock.mockResolvedValue({
        value: {
          data: [
            { id: 'deepseek-v4-pro', owned_by: providerId },
            { id: 'glm-5.2', owned_by: providerId },
            { id: 'grok-4.5', owned_by: providerId },
          ],
        },
      });
      const provider = makeProvider({
        id: providerId,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://models.example.com/v1' },
        },
      });

      const models = await listModels(provider);

      expect(models.map((model) => model.group)).toEqual(['deepseek', 'glm', 'grok']);
      expect(models.map((model) => model.group)).not.toContain(providerId);
    },
  );
});

describe('listModels — Poe endpoint discovery', () => {
  it.each(['poe', 'poe-copy'])('uses each bot declaration on %s', async (id) => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          { id: 'community', supported_endpoints: ['/v1/chat/completions'] },
          { id: 'claude', supported_endpoints: ['/v1/messages', '/v1/chat/completions'] },
          { id: 'responses', supported_endpoints: ['/v1/responses', '/v1/chat/completions'] },
        ],
      },
    });
    const provider = makeProvider({
      id,
      presetProviderId: 'poe',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      endpointConfigs: { [ENDPOINT_TYPE.OPENAI_RESPONSES]: { baseUrl: 'https://poe.test/v1' } },
    });
    const models = await listModels(provider, undefined, undefined, {
      getModelEndpointTypes: () => [ENDPOINT_TYPE.OPENAI_RESPONSES],
    });
    expect(models.map((model) => model.endpointTypes)).toEqual([
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      [ENDPOINT_TYPE.ANTHROPIC_MESSAGES, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      [ENDPOINT_TYPE.OPENAI_RESPONSES],
    ]);
  });

  it('keeps known registry routes and defaults an unknown bot to chat completions without declarations', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: { data: [{ id: 'known' }, { id: 'unknown' }] },
    });
    const models = await listModels(makeProvider({ id: 'poe' }), undefined, undefined, {
      getModelEndpointTypes: (id) =>
        id === 'known' ? [ENDPOINT_TYPE.OPENAI_RESPONSES] : undefined,
    });
    expect(models.map((model) => model.endpointTypes)).toEqual([
      [ENDPOINT_TYPE.OPENAI_RESPONSES],
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
    ]);
  });
});

describe('listModels — malformed entry diagnostics', () => {
  it('returns the valid models and reports skipped entries through the existing observer', async () => {
    aiSdkGetFromApiMock.mockImplementationOnce(async ({ successfulResponseHandler }) =>
      successfulResponseHandler({
        response: new Response(
          JSON.stringify({ data: [{ id: 'valid-model' }, { name: 'missing-id' }] }),
          {
            headers: { 'Content-Type': 'application/json' },
          },
        ),
        url: 'https://provider.test/v1/models',
        requestBodyValues: undefined,
      }),
    );
    const diagnostics = vi.fn();
    const models = await listModels(makeProvider({ id: 'custom' }), undefined, undefined, {
      diagnostics,
    });
    expect(models.map((model) => model.apiModelId)).toEqual(['valid-model']);
    expect(diagnostics.mock.calls[0]![0]).toMatchObject({
      code: 'model-list-entries-skipped',
      providerId: 'custom',
      error: expect.objectContaining({ message: 'Skipped 1 malformed model-list entries' }),
    });
  });
});

describe('listModels — Ollama capabilities', () => {
  function makeOllamaProvider() {
    return makeProvider({
      id: 'ollama',
      defaultChatEndpoint: ENDPOINT_TYPE.OLLAMA_CHAT,
      endpointConfigs: {
        [ENDPOINT_TYPE.OLLAMA_CHAT]: { baseUrl: 'http://ollama.test:11434' },
      },
    });
  }

  it('maps native thinking support to the reasoning capability without declaring controls', async () => {
    aiSdkGetFromApiMock.mockResolvedValueOnce({
      value: {
        models: [
          {
            name: 'qwen3:32b-q4_K_M',
            capabilities: ['completion', 'tools', 'thinking'],
            details: { family: 'qwen3' },
          },
          {
            name: 'qwen3-embedding:4b',
            capabilities: ['embedding'],
            details: { family: 'qwen3' },
          },
        ],
      },
    });
    postJsonToApiMock.mockResolvedValueOnce({
      value: {
        model_info: {
          'general.architecture': 'qwen3',
          'qwen3.context_length': 65536,
        },
      },
    });

    const models = await listModels(makeOllamaProvider());

    expect(models[0]).toMatchObject({
      apiModelId: 'qwen3:32b-q4_K_M',
      capabilities: [MODEL_CAPABILITY.REASONING, MODEL_CAPABILITY.FUNCTION_CALL],
      contextWindow: 65536,
    });
    expect(models[0]!.reasoning).toBeUndefined();
    expect(models[1]).toMatchObject({ capabilities: [MODEL_CAPABILITY.EMBEDDING] });
    expect(models[1]!.reasoning).toBeUndefined();
    expect(aiSdkGetFromApiMock.mock.calls[0]![0]).toMatchObject({
      url: 'http://ollama.test:11434/api/tags',
    });
    expect(postJsonToApiMock.mock.calls[0]![0]).toMatchObject({
      url: 'http://ollama.test:11434/api/show',
      body: { model: 'qwen3:32b-q4_K_M' },
    });
  });
});

describe('listModels — geminiFetcher API key transport', () => {
  it('passes the API key via the x-goog-api-key header, never the ?key= query (REGRESSION)', async () => {
    const provider = makeGeminiProvider();

    await listModels(provider);

    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(1);
    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as {
      url: string;
      headers: Record<string, string>;
    };

    // The key must NOT leak into the URL (it would be logged via APICallError.url).
    expect(call.url).not.toContain('AIza-secret-key');
    expect(call.url).not.toContain('key=');
    expect(call.url).toBe('https://generativelanguage.googleapis.com/v1beta/models');

    // The key travels in the header instead.
    expect(call.headers['x-goog-api-key']).toBe('AIza-secret-key');
  });

  it('forwards provider extraHeaders alongside x-goog-api-key', async () => {
    const provider = makeProvider({
      id: 'gemini',
      defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      endpointConfigs: {
        [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        },
      },
      settings: { extraHeaders: { 'X-Custom': 'on' } } as never,
    });

    await listModels(provider);

    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as { headers: Record<string, string> };
    expect(call.headers['x-goog-api-key']).toBe('AIza-secret-key');
    expect(new Headers(call.headers).get('X-Custom')).toBe('on');
  });

  it('maps the listed models, stripping the models/ prefix from the id', async () => {
    const provider = makeGeminiProvider();

    const models = await listModels(provider);

    expect(models).toHaveLength(1);
    expect(models[0]!.apiModelId).toBe('gemini-2.0-flash');
    expect(models[0]!.name).toBe('Gemini 2.0 Flash');
  });

  it('follows opaque page tokens, deduplicates models, and classifies predict and embed methods', async () => {
    const chat = { name: 'models/gemini-chat', supportedGenerationMethods: ['generateContent'] };
    aiSdkGetFromApiMock
      .mockResolvedValueOnce({ value: { models: [chat], nextPageToken: 'page/2+=' } })
      .mockResolvedValueOnce({
        value: {
          models: [
            chat,
            {
              name: 'models/imagen-preview',
              supportedGenerationMethods: ['generateContent', 'predict'],
            },
            {
              name: 'models/new-vector-model',
              supportedGenerationMethods: ['asyncBatchEmbedContent'],
            },
            { name: 'models/music', supportedGenerationMethods: ['bidiGenerateMusic'] },
            { name: 'models/token-counter', supportedGenerationMethods: ['countTokens'] },
          ],
          nextPageToken: null,
        },
      });
    const signal = new AbortController().signal;
    const models = await listModels(makeGeminiProvider(), signal);
    const [first, second] = aiSdkGetFromApiMock.mock.calls.map(([call]) => call);
    expect(new URL(second.url).searchParams.get('pageToken')).toBe('page/2+=');
    expect(second).toMatchObject({ headers: first.headers, abortSignal: signal });
    expect(models).toMatchObject([
      { apiModelId: 'gemini-chat', supportsStreaming: true },
      {
        apiModelId: 'imagen-preview',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        outputModalities: [MODALITY.IMAGE],
        supportsStreaming: false,
      },
      {
        apiModelId: 'new-vector-model',
        capabilities: [MODEL_CAPABILITY.EMBEDDING],
        outputModalities: [MODALITY.VECTOR],
        supportsStreaming: false,
      },
    ]);
  });

  it('rejects a repeated page token instead of requesting the same page indefinitely', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({ value: { models: [], nextPageToken: 'same' } });
    await expect(
      listModels(makeGeminiProvider(), undefined, { throwOnError: true }),
    ).rejects.toThrow('repeated page token');
    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(2);
  });

  it('classifies Live models and excludes Gemini TTS and video generation', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        models: [
          {
            name: 'models/gemini-2.0-flash',
            displayName: 'Gemini 2.0 Flash',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
          {
            name: 'models/gemini-2.5-flash-image',
            displayName: 'Gemini 2.5 Flash Image',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
          {
            name: 'models/imagen-4.0-generate-001',
            displayName: 'Imagen 4',
            supportedGenerationMethods: ['predict'],
          },
          {
            name: 'models/gemini-embedding-001',
            displayName: 'Gemini Embedding 001',
            supportedGenerationMethods: ['embedContent', 'countTokens'],
          },
          {
            name: 'models/veo-3.1-generate-preview',
            displayName: 'Veo 3.1',
            supportedGenerationMethods: ['predictLongRunning'],
          },
          {
            name: 'models/gemini-2.5-flash-preview-tts',
            displayName: 'Gemini 2.5 Flash TTS',
            supportedGenerationMethods: ['countTokens', 'generateContent'],
          },
          {
            name: 'models/gemini-2.5-flash-native-audio-dialog',
            displayName: 'Gemini Native Audio',
            supportedGenerationMethods: ['countTokens', 'bidiGenerateContent'],
          },
          { name: 'models/gemini-live-preview' },
          { name: 'models/gemini-native-audio-preview' },
          { name: 'models/future-dialog', supportedGenerationMethods: ['bidiGenerateContent'] },
        ],
      },
    });

    const models = await listModels(makeGeminiProvider());

    expect(models.map((m) => m.apiModelId)).toEqual([
      'gemini-2.0-flash',
      'gemini-2.5-flash-image',
      'imagen-4.0-generate-001',
      'gemini-embedding-001',
      'gemini-2.5-flash-native-audio-dialog',
      'gemini-live-preview',
      'gemini-native-audio-preview',
      'future-dialog',
    ]);
    expect(models.slice(4)).toEqual(
      Array(4).fill(
        expect.objectContaining({
          capabilities: [MODEL_CAPABILITY.REALTIME],
          inputModalities: [MODALITY.AUDIO],
          outputModalities: [MODALITY.AUDIO],
        }),
      ),
    );
  });
});

describe('listModels — openAIFetcher (official OpenAI provider, audio/video filtering)', () => {
  function makeOpenAIProvider() {
    return makeProvider({
      id: 'openai',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.openai.com/v1' },
      },
    });
  }

  it('keeps dedicated speech and realtime models while excluding unsupported audio and video variants', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          { id: 'gpt-4o' },
          { id: 'o3' },
          { id: 'gpt-image-1' },
          { id: 'dall-e-3' },
          { id: 'text-embedding-3-large' },
          { id: 'omni-moderation-latest' },
          { id: 'tts-1' },
          { id: 'gpt-4o-mini-tts' },
          { id: 'whisper-1' },
          { id: 'gpt-4o-transcribe' },
          { id: 'gpt-4o-realtime-preview' },
          { id: 'gpt-4o-audio-preview' },
          { id: 'sora-2' },
        ],
      },
    });

    const models = await listModels(makeOpenAIProvider());

    expect(models.map((m) => m.apiModelId)).toEqual([
      'gpt-4o',
      'o3',
      'gpt-image-1',
      'dall-e-3',
      'text-embedding-3-large',
      'omni-moderation-latest',
      'tts-1',
      'gpt-4o-mini-tts',
      'whisper-1',
      'gpt-4o-transcribe',
      'gpt-4o-realtime-preview',
    ]);
    expect(models.slice(6).map((model) => model.capabilities)).toEqual([
      [MODEL_CAPABILITY.AUDIO_GENERATION],
      [MODEL_CAPABILITY.AUDIO_GENERATION],
      [MODEL_CAPABILITY.AUDIO_TRANSCRIPT],
      [MODEL_CAPABILITY.AUDIO_TRANSCRIPT],
      [MODEL_CAPABILITY.REALTIME],
    ]);
  });

  it('keeps voice models for copied OpenAI providers and still filters Sora', async () => {
    const copiedOpenAIProvider = makeProvider({
      id: '550e8400-e29b-41d4-a716-446655440000',
      presetProviderId: 'openai',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.openai.com/v1' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [{ id: 'gpt-4o' }, { id: 'tts-1' }, { id: 'whisper-1' }, { id: 'sora-2' }],
      },
    });

    const models = await listModels(copiedOpenAIProvider);

    expect(models.map((m) => m.apiModelId)).toEqual(['gpt-4o', 'tts-1', 'whisper-1']);
  });
});

describe('listModels — cloud speech providers', () => {
  it('classifies compatible STT and TTS models with vendor-prefixed IDs', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: { data: [{ id: 'local/funasr' }, { id: 'local/kokoro' }, { id: 'chat' }] },
    });
    const models = await listModels(makeProvider({ id: 'custom' }));
    expect(models.map((model) => model.capabilities)).toEqual([
      [MODEL_CAPABILITY.AUDIO_TRANSCRIPT],
      [MODEL_CAPABILITY.AUDIO_GENERATION],
      [],
    ]);
  });

  it('uses the Volcengine Speech catalog without calling a model endpoint', async () => {
    const models = await listModels(
      makeProvider({ id: 'copy', presetProviderId: 'volcengine-speech' }),
    );
    expect(models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'copy::doubao-realtime',
          capabilities: [MODEL_CAPABILITY.REALTIME],
        }),
        expect.objectContaining({
          id: 'copy::seed-tts-1.1',
          capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
          supportsStreaming: false,
        }),
        expect.objectContaining({
          id: 'copy::seed-tts-2.0',
          capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
          supportsStreaming: true,
        }),
      ]),
    );
    expect(aiSdkGetFromApiMock).not.toHaveBeenCalled();
  });

  it.each(['minimax', 'minimax-global'])(
    'adds curated speech offers to %s models without duplicates',
    async (id) => {
      aiSdkGetFromApiMock.mockResolvedValue({
        value: { data: [{ id: 'MiniMax-M2' }, { id: 'speech-2.8-hd' }] },
      });
      const models = await listModels(makeProvider({ id }));
      expect(models[0]).toMatchObject({ apiModelId: 'MiniMax-M2', capabilities: [] });
      expect(models.filter((model) => model.apiModelId === 'speech-2.8-hd')).toMatchObject([
        { capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION] },
      ]);
      expect(models.some((model) => model.apiModelId === 'speech-2.8-turbo')).toBe(true);
    },
  );

  it('keeps curated MiniMax speech models without marking an unavailable remote catalog complete', async () => {
    aiSdkGetFromApiMock.mockRejectedValue(
      Object.assign(new Error('Model-list route unavailable'), { statusCode: 404 }),
    );

    const result = await listModelCatalog(
      makeProvider({ id: 'minimax' }),
      listContext(),
      undefined,
      {
        throwOnError: true,
      },
    );

    expect(result.isComplete).toBe(false);
    expect(result.models).toContainEqual(
      expect.objectContaining({
        apiModelId: 'speech-2.8-hd',
        capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
      }),
    );
  });

  it('only lists ElevenLabs TTS models and authenticates with xi-api-key', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: [
        { model_id: 'eleven_v3', name: 'Eleven v3', can_do_text_to_speech: true },
        { model_id: 'scribe_v2', can_do_text_to_speech: true, can_do_speech_to_text: true },
        { model_id: 'voice_changer', can_do_text_to_speech: false },
      ],
    });
    const models = await listModels(
      makeProvider({
        id: 'elevenlabs',
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH]: { baseUrl: 'https://api.elevenlabs.io/v1' },
        },
        settings: { extraHeaders: { 'X-Project': 'project' } },
      }),
    );
    expect(models).toMatchObject([
      {
        apiModelId: 'eleven_v3',
        name: 'Eleven v3',
        capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
      },
    ]);
    expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://api.elevenlabs.io/v1/models',
        headers: expect.objectContaining({
          'xi-api-key': 'AIza-secret-key',
          'X-Project': 'project',
        }),
      }),
    );
  });
});

describe('listModels — anthropicFetcher (x-api-key + anthropic-version transport)', () => {
  function makeAnthropicProvider() {
    return makeProvider({
      id: 'anthropic',
      defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://api.anthropic.com' },
      },
    });
  }

  it('hits /v1/models with x-api-key + anthropic-version, never Authorization: Bearer', async () => {
    getRotatedApiKeyMock.mockReturnValue('sk-ant-secret');
    aiSdkGetFromApiMock.mockResolvedValue({
      value: { data: [{ id: 'claude-opus-4-8', display_name: 'Claude Opus 4.8' }] },
    });

    const models = await listModels(makeAnthropicProvider());

    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(1);
    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as {
      url: string;
      headers: Record<string, string>;
    };
    expect(call.url).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(call.headers['x-api-key']).toBe('sk-ant-secret');
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.headers.Authorization).toBeUndefined();

    expect(models).toHaveLength(1);
    expect(models[0]!.apiModelId).toBe('claude-opus-4-8');
    expect(models[0]!.name).toBe('Claude Opus 4.8');
    expect(models[0]!.ownedBy).toBe('anthropic');
  });

  it('routes copied Anthropic providers (uuid id + presetProviderId) through the Anthropic fetcher (REGRESSION)', async () => {
    const copied = makeProvider({
      id: 'a1b2c3d4-e5f6-7089-1234-56789abcdef0',
      presetProviderId: 'anthropic',
      defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://api.anthropic.com' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: { data: [{ id: 'claude-opus-4-8' }, { id: 'claude-opus-4-8' }] },
    });

    const models = await listModels(copied);

    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as { headers: Record<string, string> };
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    // dedup keeps a single entry for the repeated id
    expect(models.map((m) => m.apiModelId)).toEqual(['claude-opus-4-8']);
  });
});

describe('listModels — copilotFetcher (preset-aware routing)', () => {
  it('replaces the configured Authorization header regardless of casing', async () => {
    const provider = makeProvider({
      id: 'copilot',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.githubcopilot.com' },
      },
      settings: { extraHeaders: { authorization: 'Bearer custom' } },
    });
    aiSdkGetFromApiMock.mockResolvedValue({ value: { data: [{ id: 'gpt-4o' }] } });
    await listModels(provider);
    const headers = new Headers(aiSdkGetFromApiMock.mock.calls[0]![0].headers);
    expect(headers.get('authorization')).toBe('Bearer copilot-token');
  });

  it('routes copied Copilot providers (uuid id + presetProviderId) through the Copilot fetcher and its audio filter (REGRESSION)', async () => {
    const copiedCopilotProvider = makeProvider({
      id: 'c1a2b3c4-d5e6-7f80-9012-3456789abcde',
      presetProviderId: 'copilot',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.githubcopilot.com' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [{ id: 'gpt-4o' }, { id: 'tts-1' }, { id: 'whisper-1' }],
      },
    });

    const models = await listModels(copiedCopilotProvider);

    expect(getCopilotTokenMock).toHaveBeenCalledTimes(1);
    expect(models.map((m) => m.apiModelId)).toEqual(['gpt-4o']);
  });
});

describe('listModels — ppioFetcher capability mapping', () => {
  it('keeps only RERANK when the same model id appears in chat and reranker endpoints', async () => {
    const provider = makeProvider({
      id: 'ppio',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.ppio.com/v1' },
      },
    });
    aiSdkGetFromApiMock.mockImplementation(({ url }: { url: string }) => {
      if (url.endsWith('/models?model_type=embedding')) {
        return Promise.resolve({ value: { data: [{ id: 'ppio-embedding' }] } });
      }
      if (url.endsWith('/models?model_type=reranker')) {
        return Promise.resolve({
          value: {
            data: [
              {
                id: 'ppio-reranker',
                owned_by: 'ppio-rerank',
                name: 'PPIO Rerank Pro',
                description: 'Reranker endpoint metadata',
                group: 'rerankers',
              },
            ],
          },
        });
      }
      return Promise.resolve({ value: { data: [{ id: 'ppio-chat' }, { id: 'ppio-reranker' }] } });
    });

    const models = await listModels(provider);
    const chatModel = models.find((model) => model.apiModelId === 'ppio-chat');
    const rerankerModel = models.find((model) => model.apiModelId === 'ppio-reranker');

    expect(chatModel?.capabilities).not.toContain(MODEL_CAPABILITY.RERANK);
    expect(rerankerModel?.capabilities).toContain(MODEL_CAPABILITY.RERANK);
    expect(rerankerModel?.ownedBy).toBeUndefined();
    expect(rerankerModel?.name).toBe('ppio-reranker');
    expect(rerankerModel?.description).toBeUndefined();
    expect(rerankerModel?.group).toBe('ppio');
  });
});

describe('listModels — openRouterFetcher image models', () => {
  function makeOpenRouterProvider() {
    return makeProvider({
      id: 'openrouter',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          adapterFamily: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1/',
          modelsApiUrls: {
            default: 'https://openrouter.example/models',
            embedding: 'https://openrouter.example/embeddings/models',
            image: 'https://openrouter.example/images/models',
            reranker: 'https://openrouter.example/models?output_modalities=rerank',
          },
        },
        [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: {
          adapterFamily: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1/',
        },
      },
    });
  }

  it('unions the dedicated image catalog and marks duplicate image models for image routing', async () => {
    const provider = makeOpenRouterProvider();
    aiSdkGetFromApiMock.mockImplementation(({ url }: { url: string }) => {
      if (url.endsWith('/embeddings/models')) {
        return Promise.resolve({ value: { data: [{ id: 'openai/text-embedding-3-small' }] } });
      }
      if (url.endsWith('/images/models')) {
        return Promise.resolve({
          value: {
            data: [
              { id: 'openai/gpt-image-2', name: 'OpenAI: GPT Image 2' },
              { id: 'sourceful/riverflow-v2.5-fast', name: 'Sourceful: Riverflow V2.5 Fast' },
            ],
          },
        });
      }
      if (url.endsWith('output_modalities=rerank')) {
        return Promise.resolve({ value: { data: [{ id: 'provider/rerank-v1' }] } });
      }
      return Promise.resolve({
        value: { data: [{ id: 'anthropic/claude-sonnet-4' }, { id: 'openai/gpt-image-2' }] },
      });
    });

    const { models, isComplete } = await listModelCatalog(provider, listContext());

    expect(isComplete).toBe(true);

    expect(aiSdkGetFromApiMock.mock.calls.map(([call]) => call.url)).toEqual([
      'https://openrouter.example/models',
      'https://openrouter.example/embeddings/models',
      'https://openrouter.example/images/models',
      'https://openrouter.example/models?output_modalities=rerank',
    ]);
    expect(models.map((model) => model.apiModelId)).toEqual([
      'anthropic/claude-sonnet-4',
      'openai/gpt-image-2',
      'openai/text-embedding-3-small',
      'sourceful/riverflow-v2.5-fast',
      'provider/rerank-v1',
    ]);
    expect(models.find((model) => model.apiModelId === 'openai/gpt-image-2')).toMatchObject({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
    });
    expect(
      models.find((model) => model.apiModelId === 'sourceful/riverflow-v2.5-fast'),
    ).toMatchObject({
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
      name: 'Sourceful: Riverflow V2.5 Fast',
    });
    expect(models.at(-1)?.capabilities).toEqual([MODEL_CAPABILITY.RERANK]);
  });

  const optionalRoutes = [
    ['/embeddings/models', 'embedding'],
    ['/images/models', 'image'],
    ['output_modalities=rerank', 'reranker'],
  ] as const;

  it.each(optionalRoutes)(
    'marks the catalog partial when %s fails in strict sync mode',
    async (suffix, missingId) => {
      const provider = makeOpenRouterProvider();
      aiSdkGetFromApiMock.mockImplementation(async ({ url }: { url: string }) => {
        if (url.endsWith(suffix)) throw new Error('optional catalog unavailable');
        const id = optionalRoutes.find(([endpoint]) => url.endsWith(endpoint))?.[1] ?? 'chat';
        return { value: { data: [{ id }] } };
      });

      const { models, isComplete } = await listModelCatalog(provider, listContext(), undefined, {
        throwOnError: true,
      });
      expect(isComplete).toBe(false);
      expect(models.map((model) => model.apiModelId)).toEqual(
        ['chat', 'embedding', 'image', 'reranker'].filter((id) => id !== missingId),
      );
    },
  );
});

describe('listModels — provider-advertised routes', () => {
  it('uses TokenDance protocols, limits, and configured listing URL for a copied provider', async () => {
    const url = 'https://tokendance.example/catalog';
    const provider = makeProvider({
      id: 'tokendance-copy',
      presetProviderId: 'tokendance',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { modelsApiUrls: { default: url } },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: TokenDanceModelsResponseSchema.parse({
        data: [
          {
            id: 'code',
            name: 'Code',
            context_length: 64000,
            description: 'Coding model',
            supported_protocols: ['anthropic:messages', 'openai:responses'],
          },
          { id: 'vectors', supported_protocols: ['openai:embeddings'] },
          { id: 'unsupported', supported_protocols: null },
        ],
      }),
    });
    expect(await listModels(provider)).toMatchObject([
      {
        apiModelId: 'code',
        name: 'Code',
        contextWindow: 64000,
        description: 'Coding model',
        endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES, ENDPOINT_TYPE.OPENAI_RESPONSES],
      },
      {
        apiModelId: 'vectors',
        endpointTypes: [ENDPOINT_TYPE.OPENAI_EMBEDDINGS],
        capabilities: [MODEL_CAPABILITY.EMBEDDING],
      },
    ]);
    expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(expect.objectContaining({ url }));
    expect(getRotatedApiKeyMock).toHaveBeenCalledWith('tokendance-copy');
  });

  it('uses Command Code routes and honors registry preferences only among advertised routes', async () => {
    const url = 'https://commandcode.example/provider/v1/models';
    const provider = makeProvider({
      id: 'commandcode-copy',
      presetProviderId: 'commandcode',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { modelsApiUrls: { default: url } },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: CommandCodeModelsResponseSchema.parse({
        data: [
          {
            id: 'messages',
            owned_by: 'commandcode',
            context_length: 100000,
            supported_endpoints: [' /v1/messages/ '],
          },
          { id: 'multiple', supported_endpoints: ['/chat/completions', 'responses'] },
          { id: 'fallback', supported_endpoints: null },
        ],
      }),
    });
    const models = await listModels(provider, undefined, undefined, {
      getModelEndpointTypes: () => [ENDPOINT_TYPE.OPENAI_RESPONSES],
    });
    expect(models).toMatchObject([
      {
        apiModelId: 'messages',
        ownedBy: 'commandcode',
        contextWindow: 100000,
        endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES],
      },
      { apiModelId: 'multiple', endpointTypes: [ENDPOINT_TYPE.OPENAI_RESPONSES] },
      { apiModelId: 'fallback', endpointTypes: [ENDPOINT_TYPE.OPENAI_RESPONSES] },
    ]);
    expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(expect.objectContaining({ url }));
  });

  it.each(['https://router.huggingface.co/v1/', 'https://hf-proxy.example/v1'])(
    'declares Hugging Face router dialects only on the public router (%s)',
    async (baseUrl) => {
      const provider = makeProvider({
        id: 'hf-copy',
        presetProviderId: 'huggingface',
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        endpointConfigs: { [ENDPOINT_TYPE.OPENAI_RESPONSES]: { baseUrl } },
      });
      aiSdkGetFromApiMock.mockResolvedValue({ value: { data: [{ id: 'zai-org/GLM-5.1' }] } });
      const [model] = await listModels(provider);
      expect(model?.endpointTypes).toEqual(
        baseUrl.includes('huggingface.co')
          ? [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, ENDPOINT_TYPE.ANTHROPIC_MESSAGES]
          : undefined,
      );
      expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(
        expect.objectContaining({ url: `${baseUrl.replace(/\/$/, '')}/models` }),
      );
    },
  );
});

describe('listModels — local provider discovery', () => {
  it('reads the OVMS v1 config and lists registered models across loading states', async () => {
    const provider = makeProvider({
      id: 'ovms',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'http://ovms.test/v3/' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        ready: { model_version_status: [{ state: 'AVAILABLE' }] },
        loading: { model_version_status: [{ state: 'LOADING' }] },
      },
    });
    expect(await listModels(provider)).toMatchObject([
      { apiModelId: 'ready' },
      { apiModelId: 'loading' },
    ]);
    expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://ovms.test/v1/config' }),
    );
  });

  it('lists LM Studio native model keys and falls back to the OpenAI route on older servers', async () => {
    const provider = makeProvider({
      id: 'lmstudio',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'http://lmstudio.test/api/v0' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValueOnce({
      value: {
        models: [
          {
            key: 'loaded-model',
            display_name: 'Loaded Model',
            capabilities: { vision: true, trained_for_tool_use: true },
            max_context_length: 64000,
          },
          { key: 'vector-model', type: 'embedding' },
        ],
      },
    });
    expect(await listModels(provider)).toMatchObject([
      {
        apiModelId: 'loaded-model',
        name: 'Loaded Model',
        contextWindow: 64000,
        capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.IMAGE_RECOGNITION],
      },
      { apiModelId: 'vector-model', endpointTypes: [ENDPOINT_TYPE.OPENAI_EMBEDDINGS] },
    ]);
    aiSdkGetFromApiMock
      .mockRejectedValueOnce(new Error('native models unavailable'))
      .mockResolvedValueOnce({ value: { data: [{ id: 'older-model' }] } });
    expect(await listModels(provider)).toMatchObject([{ apiModelId: 'older-model' }]);
    expect(aiSdkGetFromApiMock.mock.calls.map(([request]) => request.url)).toEqual([
      'http://lmstudio.test/api/v1/models',
      'http://lmstudio.test/api/v1/models',
      'http://lmstudio.test/v1/models',
    ]);
  });

  it('projects oMLX model limits and modalities, excluding hidden and diffusion models', async () => {
    const provider = makeProvider({
      id: 'omlx',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      endpointConfigs: { [ENDPOINT_TYPE.OPENAI_RESPONSES]: { baseUrl: 'http://omlx.test/v2' } },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        models: [
          {
            id: 'vision',
            model_type: 'vlm',
            model_alias: 'Vision Model',
            max_context_window: 128000,
            max_tokens: 8192,
          },
          { id: 'hidden', model_type: 'llm', is_hidden: true },
          { id: 'diffusion', model_type: 'llm', config_model_type: 'diffusion-block' },
          { id: 'markitdown', model_type: 'markitdown' },
        ],
      },
    });
    expect(await listModels(provider)).toMatchObject([
      {
        apiModelId: 'vision',
        name: 'Vision Model',
        contextWindow: 128000,
        maxOutputTokens: 8192,
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        endpointTypes: [
          ENDPOINT_TYPE.OPENAI_RESPONSES,
          ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
          ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
        ],
      },
      { apiModelId: 'markitdown', endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS] },
    ]);
    expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://omlx.test/v1/models/status' }),
    );
  });

  it('lists nested ComfyUI image workflows without retrieving the stored API key', async () => {
    const provider = makeProvider({
      id: 'comfyui',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: { baseUrl: 'http://comfyui.test:8188/#' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: [
        { name: 'portrait.json', type: 'file', path: 'workflows/nested/portrait.json' },
        { name: 'a#b.json', type: 'file' },
        { name: 'nested', type: 'directory' },
      ],
    });
    const diagnostics = vi.fn();
    expect(await listModels(provider, undefined, undefined, { diagnostics })).toMatchObject([
      {
        apiModelId: 'nested/portrait',
        name: 'portrait',
        endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
      },
    ]);
    expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://comfyui.test:8188/v2/userdata?path=workflows',
        headers: { 'User-Agent': 'CherryStudio-Test' },
      }),
    );
    expect(getRotatedApiKeyMock).not.toHaveBeenCalled();
    expect(diagnostics).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'model-list-entries-skipped' }),
    );
  });
});

describe('listModels — copied preset provider routing', () => {
  it('routes a copied GitHub provider through the GitHub catalog fetcher', async () => {
    const provider = makeProvider({
      id: '550e8400-e29b-41d4-a716-446655440001',
      presetProviderId: 'github',
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: [{ id: 'openai/gpt-4o', name: 'GPT-4o', publisher: 'OpenAI' }],
    });

    const models = await listModels(provider);

    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(1);
    expect(aiSdkGetFromApiMock.mock.calls[0]![0]).toMatchObject({
      url: 'https://models.github.ai/catalog/models',
    });
    expect(models.map((model) => model.apiModelId)).toEqual(['openai/gpt-4o']);
  });
});

describe('listModels — Radeon Cloud source header', () => {
  it('adds X-Source to Radeon model listing without adding it to other providers', async () => {
    const radeonProvider = makeProvider({
      id: 'radeon-cloud',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
          baseUrl: 'https://developer.amd.com.cn/radeon/api/v1',
        },
      },
    });
    const otherProvider = makeProvider({
      id: 'other-openai-compatible',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.example.com/v1' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({ value: { data: [] } });

    await listModels(radeonProvider);
    await listModels(otherProvider);

    const radeonCall = aiSdkGetFromApiMock.mock.calls[0]![0] as {
      url: string;
      headers: Record<string, string>;
    };
    const otherCall = aiSdkGetFromApiMock.mock.calls[1]![0] as {
      url: string;
      headers: Record<string, string>;
    };
    expect(radeonCall.url).toBe('https://developer.amd.com.cn/radeon/api/v1/models');
    expect(radeonCall.headers['X-Source']).toBe('cherry-studio');
    expect(otherCall.headers).not.toHaveProperty('X-Source');
  });
});

describe('listModels — newApiFetcher endpoint types', () => {
  it('maps supported_endpoint_types from NewAPI model responses', async () => {
    const provider = makeProvider({
      id: 'new-api',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://newapi.example.com/v1' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          {
            id: 'agent/deepseek-v3.2',
            object: 'model',
            created: 1626777600,
            owned_by: 'custom',
            supported_endpoint_types: [
              'openai',
              'openai-response',
              'openai-response-compact',
              'anthropic',
              'gemini',
              'jina-rerank',
              'image-generation',
              'image-edit',
            ],
          },
        ],
      },
    });

    const models = await listModels(provider);

    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      apiModelId: 'agent/deepseek-v3.2',
      ownedBy: 'custom',
      endpointTypes: [
        ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        ENDPOINT_TYPE.OPENAI_RESPONSES,
        ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
        ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
        ENDPOINT_TYPE.JINA_RERANK,
        ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION,
        ENDPOINT_TYPE.OPENAI_IMAGE_EDIT,
      ],
    });
  });

  it('routes aionly through the NewAPI-compatible model parser', async () => {
    const provider = makeProvider({
      id: 'aionly',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.aionly.com/v1' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          {
            id: 'deepseek-v3.2',
            supported_endpoint_types: ['anthropic'],
          },
        ],
      },
    });

    const models = await listModels(provider);

    expect(models[0]!.endpointTypes).toEqual([ENDPOINT_TYPE.ANTHROPIC_MESSAGES]);
  });
});

describe('listModels — gatewayFetcher (Vercel AI Gateway /v3/ai/config)', () => {
  function makeGatewayProvider() {
    return makeProvider({
      id: 'gateway',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://ai-gateway.vercel.sh' },
      },
    });
  }

  it('hits /v3/ai/config with the protocol-version header (not the @ai-sdk/gateway path)', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        models: [
          {
            id: 'openai/gpt-4o',
            name: 'GPT-4o',
            description: 'omni',
            specification: { provider: 'openai' },
          },
        ],
      },
    });

    const models = await listModels(makeGatewayProvider());

    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(1);
    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as {
      url: string;
      headers: Record<string, string>;
    };
    expect(call.url).toBe('https://ai-gateway.vercel.sh/v3/ai/config');
    expect(call.headers['ai-gateway-protocol-version']).toBe('0.0.1');

    expect(models).toHaveLength(1);
    expect(models[0]!.apiModelId).toBe('openai/gpt-4o');
    expect(models[0]!.name).toBe('GPT-4o');
    expect(models[0]!.ownedBy).toBe('openai');
  });

  it('dedups models returned with duplicate ids', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        models: [
          { id: 'openai/gpt-4o', name: 'GPT-4o' },
          { id: 'openai/gpt-4o', name: 'GPT-4o (dup)' },
        ],
      },
    });

    const models = await listModels(makeGatewayProvider());
    expect(models).toHaveLength(1);
  });
});

describe('listModels — aiHubMixFetcher (configured base URL)', () => {
  it('accepts a catalog containing models with null pricing', () => {
    const response = AIHubMixModelsResponseSchema.parse({
      data: [
        { model_id: 'auto', pricing: { input: 2, output: 2 } },
        { model_id: 'qwen-image-2.1-pro', pricing: null },
        { model_id: 'qwen-image-2.1-turbo' },
      ],
      success: true,
    });

    expect(response.data.map((model) => model.model_id)).toEqual([
      'auto',
      'qwen-image-2.1-pro',
      'qwen-image-2.1-turbo',
    ]);
  });

  it('builds the models URL from the configured base URL, stripping a trailing /v1', async () => {
    const provider = makeProvider({
      id: 'aihubmix',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://custom.example.com/v1' },
      },
    });
    aiSdkGetFromApiMock.mockResolvedValue({
      value: { data: [{ model_id: 'qwen3.6-plus', model_name: 'Qwen3.6 Plus', desc: 'test' }] },
    });

    const models = await listModels(provider);

    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(1);
    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as { url: string };
    expect(call.url).toBe('https://custom.example.com/api/v1/models');
    expect(models.map((m) => m.apiModelId)).toEqual(['qwen3.6-plus']);
  });
});

describe('listModels — newApiFetcher endpoint-implied capabilities', () => {
  function makeNewApiProvider() {
    return makeProvider({
      id: 'new-api',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://new-api.example.com/v1' },
      },
    });
  }

  it('marks normalized primary jina-rerank models while ignoring unknown endpoint routing metadata', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          {
            id: 'opaque-model-id',
            owned_by: 'new-api',
            supported_endpoint_types: [' JINA-RERANK ', 'openai', 'unknown-endpoint'],
          },
        ],
      },
    });

    const models = await listModels(makeNewApiProvider());

    expect(models).toHaveLength(1);
    expect(models[0]!.capabilities).toContain(MODEL_CAPABILITY.RERANK);
    expect(models[0]!.endpointTypes).toEqual([
      ENDPOINT_TYPE.JINA_RERANK,
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    ]);
  });

  it('does not mark jina-rerank when a chat endpoint has higher priority', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          {
            id: 'multi-endpoint-chat-model',
            supported_endpoint_types: ['openai', 'jina-rerank'],
          },
        ],
      },
    });

    const models = await listModels(makeNewApiProvider());

    expect(models[0]!.endpointTypes).toEqual([
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      ENDPOINT_TYPE.JINA_RERANK,
    ]);
    expect(models[0]!.capabilities).not.toContain(MODEL_CAPABILITY.RERANK);
  });

  it('derives the capability for other capability-exclusive primary endpoints (image)', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          {
            id: 'opaque-image-model',
            supported_endpoint_types: ['image-generation', 'openai'],
          },
        ],
      },
    });

    const models = await listModels(makeNewApiProvider());

    expect(models[0]!.capabilities).toContain(MODEL_CAPABILITY.IMAGE_GENERATION);
    expect(models[0]!.endpointTypes).toEqual([
      ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION,
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    ]);
  });

  it('normalizes NewAPI embedding/video aliases and canonical media endpoints', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          { id: 'embed-model', supported_endpoint_types: ['embeddings'] },
          { id: 'video-model', supported_endpoint_types: ['openai-video'] },
          { id: 'speech-model', supported_endpoint_types: [ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH] },
        ],
      },
    });

    const models = await listModels(makeNewApiProvider());

    expect(models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          apiModelId: 'embed-model',
          endpointTypes: [ENDPOINT_TYPE.OPENAI_EMBEDDINGS],
          capabilities: [MODEL_CAPABILITY.EMBEDDING],
        }),
        expect.objectContaining({
          apiModelId: 'video-model',
          endpointTypes: [ENDPOINT_TYPE.OPENAI_VIDEO_GENERATION],
          capabilities: [MODEL_CAPABILITY.VIDEO_GENERATION],
        }),
        expect.objectContaining({
          apiModelId: 'speech-model',
          endpointTypes: [ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH],
          capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
        }),
      ]),
    );
  });

  it('normalizes colon aliases and recognizes a versioned embedding ID before generic chat routing', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          {
            id: 'vendor/text-embedding-v2',
            supported_endpoint_types: ['OpenAI:Chat-Completions', ' OpenAI:Embeddings '],
          },
          {
            id: 'chat-v2',
            supported_endpoint_types: [
              'openai:embeddings',
              'anthropic:messages',
              'gemini:generate-content',
              'openai:responses',
            ],
          },
        ],
      },
    });
    expect(await listModels(makeNewApiProvider())).toMatchObject([
      {
        capabilities: [MODEL_CAPABILITY.EMBEDDING],
        endpointTypes: [ENDPOINT_TYPE.OPENAI_EMBEDDINGS, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
      },
      {
        capabilities: [],
        endpointTypes: [
          ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
          ENDPOINT_TYPE.OPENAI_EMBEDDINGS,
          ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
          ENDPOINT_TYPE.OPENAI_RESPONSES,
        ],
      },
    ]);
  });
});

describe('listModels — vertexFetcher (per-publisher pagination)', () => {
  function makeVertexProvider() {
    return makeProvider({
      id: 'vertex',
      authType: 'iam-gcp',
      defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      endpointConfigs: { [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {} },
    });
  }

  beforeEach(() => {
    getAuthConfigMock.mockReturnValue({
      type: 'iam-gcp',
      project: 'my-project',
      location: 'us-central1',
      credentials: {
        private_key: '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----\n',
        client_email: 'svc@my-project.iam.gserviceaccount.com',
      },
    });
    getVertexAccessTokenMock.mockResolvedValue('vertex-token');
  });

  it('queries every default publisher under the location aiplatform host with bearer authentication', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        publisherModels: [
          { name: 'publishers/google/models/gemini-2.0-flash', displayName: 'Gemini 2.0 Flash' },
          { name: 'publishers/google/models/imagen-tts', displayName: 'Imagen TTS' },
        ],
      },
    });

    const models = await listModels(makeVertexProvider());

    // One request per default publisher (single page each — no nextPageToken).
    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(DEFAULT_VERTEX_MODEL_PUBLISHERS.length);
    const urls = aiSdkGetFromApiMock.mock.calls.map((c) => (c[0] as { url: string }).url);
    for (const publisher of DEFAULT_VERTEX_MODEL_PUBLISHERS) {
      expect(
        urls.some((u) =>
          u.startsWith(
            `https://us-central1-aiplatform.googleapis.com/v1beta1/publishers/${publisher}/models?`,
          ),
        ),
      ).toBe(true);
    }
    const firstHeaders = (
      aiSdkGetFromApiMock.mock.calls[0]![0] as { headers: Record<string, string> }
    ).headers;
    expect(firstHeaders.Authorization).toBe('Bearer vertex-token');

    // Supported gemini model kept (deduped across publishers); the *-tts model filtered out.
    expect(models).toHaveLength(1);
    expect(models[0]!.apiModelId).toBe('gemini-2.0-flash');
    expect(models[0]!.ownedBy).toBe('google');
  });

  it.each([
    {
      defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      googleConfig: { [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: { adapterFamily: 'google-vertex' } },
      expectedBaseUrl: 'https://anthropic-proxy.example.com',
    },
    {
      defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      googleConfig: { [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: { adapterFamily: 'google-vertex' } },
      expectedBaseUrl: 'https://us-central1-aiplatform.googleapis.com',
    },
    {
      defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      googleConfig: {},
      expectedBaseUrl: 'https://us-central1-aiplatform.googleapis.com',
    },
  ])(
    'uses $expectedBaseUrl with default $defaultChatEndpoint and Google config $googleConfig',
    async ({ defaultChatEndpoint, googleConfig, expectedBaseUrl }) => {
      const provider = {
        ...makeVertexProvider(),
        defaultChatEndpoint,
        endpointConfigs: {
          ...googleConfig,
          [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://anthropic-proxy.example.com' },
        },
      };
      aiSdkGetFromApiMock.mockResolvedValue({ value: { publisherModels: [] } });

      await listModels(provider, undefined, { throwOnError: true });

      expect(aiSdkGetFromApiMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining(`${expectedBaseUrl}/v1beta1/publishers/google/models?`),
        }),
      );
    },
  );

  it('rejects an invalid project URL before exchanging credentials', async () => {
    const provider = makeVertexProvider();
    provider.endpointConfigs = {
      [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: {
        baseUrl: 'https://gateway.example/v1/projects/another-project/locations/us-central1',
      },
    };

    await expect(listModels(provider, undefined, { throwOnError: true })).rejects.toThrow(
      'project, location or base URL is invalid',
    );
    expect(getVertexAccessTokenMock).not.toHaveBeenCalled();
    expect(aiSdkGetFromApiMock).not.toHaveBeenCalled();
  });

  it('discovers native Gemini and Imagen image models without classifying text Gemini as drawing', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        publisherModels: [
          { name: 'publishers/google/models/gemini-3-pro-image' },
          { name: 'publishers/google/models/imagen-4.0-generate-001' },
          { name: 'publishers/google/models/gemini-2.5-flash' },
          { name: 'publishers/google/models/imagen-4.0-upscale-preview' },
        ],
      },
    });

    const models = await listModels(makeVertexProvider());
    expect(models.map((model) => model.apiModelId)).toEqual([
      'gemini-3-pro-image',
      'imagen-4.0-generate-001',
      'gemini-2.5-flash',
    ]);
    expect(models[0]).toMatchObject({
      capabilities: ['image-generation'],
      endpointTypes: [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT],
      inputModalities: ['text', 'image'],
      outputModalities: ['image'],
    });
    expect(models[1]).toMatchObject({
      capabilities: ['image-generation'],
      inputModalities: ['text'],
      outputModalities: ['image'],
    });
    expect(models[2]?.capabilities).toEqual([]);
  });

  it('passes cancellation to the shared token exchange', async () => {
    const controller = new AbortController();
    const cancelled = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    getVertexAccessTokenMock.mockRejectedValue(cancelled);
    controller.abort();

    await expect(
      listModels(makeVertexProvider(), controller.signal, { throwOnError: true }),
    ).rejects.toBe(cancelled);
    expect(getVertexAccessTokenMock).toHaveBeenCalledWith(expect.any(Object), controller.signal);
    expect(aiSdkGetFromApiMock).not.toHaveBeenCalled();
  });

  it('bakes the publisher prefix into MaaS (non-google) model ids so the OpenAI-compatible endpoint gets the right model', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        publisherModels: [
          {
            name: 'publishers/meta/models/llama-4-scout-17b-16e-instruct-maas',
            displayName: 'Llama 4 Scout',
          },
        ],
      },
    });

    const models = await listModels(makeVertexProvider());

    // Same MaaS model deduped across the per-publisher fan-out → a single entry.
    expect(models).toHaveLength(1);
    // Publisher-prefixed id (survives the bare-name support filter) is what the request sends.
    expect(models[0]!.apiModelId).toBe('meta/llama-4-scout-17b-16e-instruct-maas');
    expect(models[0]!.ownedBy).toBe('meta');
  });

  it('preserves the publisher prefix for MaaS models published by Google', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        publisherModels: [
          { name: 'publishers/google/models/gemma-4-26b-a4b-it-maas', displayName: 'Gemma 4 26B' },
        ],
      },
    });

    const models = await listModels(makeVertexProvider());

    expect(models).toHaveLength(1);
    expect(models[0]!.apiModelId).toBe('google/gemma-4-26b-a4b-it-maas');
    expect(models[0]!.ownedBy).toBe('google');
  });

  it('filters non-google publisher models that do not use the MaaS id format', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        publisherModels: [
          { name: 'publishers/meta/models/llama-4-scout-17b-16e-instruct-maas' },
          { name: 'publishers/meta/models/llama-3.1-8b-instruct' },
        ],
      },
    });

    const models = await listModels(makeVertexProvider());

    expect(models.map((model) => model.apiModelId)).toEqual([
      'meta/llama-4-scout-17b-16e-instruct-maas',
    ]);
  });

  it('paginates a publisher via nextPageToken', async () => {
    // First call returns a page token; every subsequent call returns a final page.
    aiSdkGetFromApiMock
      .mockResolvedValue({
        value: { publisherModels: [{ name: 'publishers/google/models/gemini-2.0-flash' }] },
      })
      .mockResolvedValueOnce({
        value: {
          publisherModels: [{ name: 'publishers/google/models/gemini-1.5-pro' }],
          nextPageToken: 'page-2',
        },
      });

    const models = await listModels(makeVertexProvider());

    // 7 publishers, with the first one taking an extra page → 8 requests.
    expect(aiSdkGetFromApiMock).toHaveBeenCalledTimes(DEFAULT_VERTEX_MODEL_PUBLISHERS.length + 1);
    const ids = models.map((m) => m.apiModelId).sort();
    expect(ids).toEqual(['gemini-1.5-pro', 'gemini-2.0-flash']);
  });

  it('returns [] when the provider is not configured with iam-gcp auth', async () => {
    getAuthConfigMock.mockReturnValue(null);

    const models = await listModels(makeVertexProvider());

    expect(models).toEqual([]);
    expect(aiSdkGetFromApiMock).not.toHaveBeenCalled();
  });
});

describe('listModels — jinaFetcher (strips jina-ai/ prefix)', () => {
  function makeJinaProvider() {
    return makeProvider({
      id: 'jina',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.jina.ai' },
      },
    });
  }

  // Jina's /v1/models returns `jina-ai/`-prefixed ids, but its inference endpoints and the registry
  // catalog both key on the bare id. Capabilities/metadata come from the registry at enrich time.
  it('strips the `jina-ai/` prefix so apiModelId matches the bare id (REGRESSION)', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [
          { id: 'jina-ai/jina-embeddings-v2-base-zh', name: 'Jina AI: Embeddings v2 Base ZH' },
          { id: 'jina-ai/jina-reranker-m0' },
        ],
      },
    });

    const models = await listModels(makeJinaProvider());

    const call = aiSdkGetFromApiMock.mock.calls[0]![0] as { url: string };
    expect(call.url).toBe('https://api.jina.ai/v1/models');
    expect(models.map((m) => m.apiModelId)).toEqual([
      'jina-embeddings-v2-base-zh',
      'jina-reranker-m0',
    ]);
    // Forward the upstream display name; fall back to the bare id when absent.
    expect(models.map((m) => m.name)).toEqual([
      'Jina AI: Embeddings v2 Base ZH',
      'jina-reranker-m0',
    ]);
  });
});

describe('listModels — openAICompatibleFetcher display names', () => {
  it('forwards the upstream name and falls back to the model id when absent', async () => {
    aiSdkGetFromApiMock.mockResolvedValue({
      value: {
        data: [{ id: 'named-model', name: 'Named Model' }, { id: 'unnamed-model' }],
      },
    });

    const models = await listModels(
      makeProvider({
        id: 'custom-openai-compatible',
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://example.com/v1' },
        },
      }),
    );

    expect(models.map((model) => model.name)).toEqual(['Named Model', 'unnamed-model']);
  });
});
