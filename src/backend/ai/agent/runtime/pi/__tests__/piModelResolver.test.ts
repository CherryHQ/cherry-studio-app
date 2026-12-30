import {
  ENDPOINT_TYPE,
  MODEL_CAPABILITY,
  REASONING_FORMAT_PROFILES,
  type EndpointType,
  type ReasoningWireProfile,
} from '@cherrystudio/provider-registry';
import type { AssistantMessage, FetchFunction } from '@earendil-works/pi-ai';
import { streamSimple as streamOpenaiCompletions } from '@earendil-works/pi-ai/api/openai-completions';
import { buildBaseOptions } from '@earendil-works/pi-ai/api/simple-options';
import { clampThinkingLevel } from '@earendil-works/pi-ai/models';
import { GITHUB_COPILOT_MODELS } from '@earendil-works/pi-ai/providers/github-copilot.models';
import { KIMI_CODING_MODELS } from '@earendil-works/pi-ai/providers/kimi-coding.models';
import { OPENAI_CODEX_MODELS } from '@earendil-works/pi-ai/providers/openai-codex.models';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';
import { File } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';

import { application } from '@/backend/core/application';
import { getMobileRegistryLoader } from '@/backend/data/services/mobileRegistryLoader';
import { providerRegistryService } from '@/backend/data/services/providerRegistry';
import { buildRuntimeEndpointConfigs } from '@/backend/data/services/providerRegistryProjection';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { fileContent } from '@/backend/services/file';
import { createTranslationModule } from '@/backend/services/translation';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { FileEntrySchema } from '@/shared/data/types/file';
import type { Model } from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { RuntimeOptionsSchema } from '../../runtimeSchemas';
import { generatePiText } from '../generatePiText';
import { createPiModelResolver, toPiModelPreflight } from '../piModelResolver';
import type { PiRuntimeDependencies } from '../piModelTypes';
import * as piOAuthModels from '../piOAuthModels';
import { resolvePiConversationOutputBudget } from '../piOutputReservation';
import { applyPiRequestParameters } from '../piRequestParameters';
import { emptyAssistantMessage } from '../piStreamEvents';

type BindPiStream = typeof import('../piApiAdapters').bindPiStream;

const mockGetModelById = jest.fn();
const mockGetResolvedModelById = jest.fn();
const mockGetProviderById = jest.fn();
const mockGetAuthConfig = jest.fn();
const mockResolveApiKey = jest.fn();
const mockListApiKeys = jest.fn();
const mockBoundStreamFn = jest.fn();
const mockBindPiStream = jest.fn<ReturnType<BindPiStream>, Parameters<BindPiStream>>();

jest.mock('@/backend/services/providers/modelData', () => ({
  modelService: {
    getById: (...args: unknown[]) => mockGetModelById(...args),
    getResolvedById: (...args: unknown[]) => mockGetResolvedModelById(...args),
  },
}));
jest.mock('@/backend/services/providers/providerData', () => ({
  providerService: {
    getAuthConfig: (...args: unknown[]) => mockGetAuthConfig(...args),
    getByProviderId: (...args: unknown[]) => mockGetProviderById(...args),
    resolveApiKey: (...args: unknown[]) => mockResolveApiKey(...args),
    listApiKeys: (...args: unknown[]) => mockListApiKeys(...args),
  },
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('../piApiAdapters', () => {
  const actual = jest.requireActual('../piApiAdapters');
  return {
    ...actual,
    bindPiStream: (...args: Parameters<BindPiStream>) => mockBindPiStream(...args),
  };
});

const CREDENTIAL_RECEIPT = {
  attribution: 'explicit' as const,
  id: 'key-1',
  masked: 'secr****-key',
};

const INTERLEAVED_THINKING_BETA = 'interleaved-thinking-2025-05-14';

const CASES = [
  {
    adapterFamily: 'openai',
    api: 'openai-responses',
    baseUrl: 'https://responses.test',
    endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
    expectedBaseUrl: 'https://responses.test/v1',
    expectedModelId: 'models/test-model',
  },
  {
    adapterFamily: 'openai-compatible',
    api: 'openai-completions',
    baseUrl: 'https://chat.test/v1',
    endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    expectedBaseUrl: 'https://chat.test/v1',
    expectedModelId: 'models/test-model',
  },
  {
    adapterFamily: 'anthropic',
    api: 'anthropic-messages',
    baseUrl: 'https://anthropic.test/v1',
    endpointType: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
    expectedBaseUrl: 'https://anthropic.test',
    expectedModelId: 'models/test-model',
  },
  {
    adapterFamily: 'google',
    api: 'google-generative-ai',
    baseUrl: 'https://google.test',
    endpointType: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
    expectedBaseUrl: 'https://google.test/v1beta',
    expectedModelId: 'test-model',
  },
] as const;

beforeEach(installProviderRegistryTestSnapshot);

describe('Pi model resolver', () => {
  let resolver: PiRuntimeDependencies;

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    mockBoundStreamFn.mockReset();
    mockGetResolvedModelById.mockImplementation(async (id: unknown) => {
      const model = (await mockGetModelById(id)) as Model;
      return {
        model,
        limitSources: {
          contextWindow: model.contextWindow !== undefined ? 'catalog' : 'unknown',
          maxOutputTokens: model.maxOutputTokens !== undefined ? 'catalog' : 'unknown',
        },
      };
    });
    mockGetAuthConfig.mockResolvedValue(null);
    mockListApiKeys.mockResolvedValue({ keys: [] });
    mockResolveApiKey.mockResolvedValue({
      apiKeySelection: CREDENTIAL_RECEIPT,
      value: 'secret-key',
    });
    mockBindPiStream.mockResolvedValue(mockBoundStreamFn);
    resolver = createPiModelResolver();
  });

  test.each(['none', 'medium'] as const)(
    'recovers a rejected gpt-6-sol effort %s and remembers only the rejected request shape',
    async (reasoningEffort) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      const modelId = 'gpt-6-sol';
      const providerId = 'test-provider';
      const [registryModel] = providerRegistryService.resolveModels(providerId, [modelId]);
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, {
          ...registryModel,
          modelId,
          apiModelId: modelId,
          providerId,
          id: `${providerId}::${modelId}`,
          endpointTypes: [endpoint],
        }),
      );
      const requests: Record<string, unknown>[] = [];
      const { bindPiStream } =
        jest.requireActual<typeof import('../piApiAdapters')>('../piApiAdapters');
      async function send(host: string, toolCount: number, reject: boolean) {
        mockGetProviderById.mockResolvedValue(
          makeProvider(endpoint, `https://${host}.test/v1`, 'openai-compatible'),
        );
        mockBindPiStream.mockImplementationOnce((adapter, binding) =>
          bindPiStream(
            {
              ...adapter,
              loadStreamSimple: async () =>
                streamOpenaiCompletions as Awaited<ReturnType<typeof adapter.loadStreamSimple>>,
            },
            {
              ...binding,
              fetch: async (_url, init) => {
                const body = JSON.parse(String(init?.body));
                requests.push(body);
                if (reject && 'reasoning_effort' in body) {
                  return new Response(
                    JSON.stringify({
                      error: {
                        type: 'invalid_request_error',
                        param: 'reasoning_effort',
                        message: 'Rejected',
                      },
                    }),
                    {
                      status: 400,
                      headers: { 'content-type': 'application/json' },
                    },
                  );
                }
                const event = {
                  id: 'fixture',
                  object: 'chat.completion.chunk',
                  created: 1,
                  model: modelId,
                  choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }],
                };
                return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
                  headers: { 'content-type': 'text/event-stream' },
                });
              },
            },
          ),
        );
        const resolution = await resolver.resolveModel(
          { modelId, providerId },
          { reasoningEffort },
          'session-1',
        );
        const stream = await resolution.streamFn(
          resolution.model,
          normalizeContext({
            systemPrompt: 'Help.',
            messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
            tools: Array.from({ length: toolCount }, (_, i) => ({
              name: `tool_${i}`,
              description: 'Test',
              parameters: { type: 'object', properties: {} },
            })),
          }),
          { reasoning: reasoningEffort === 'none' ? undefined : reasoningEffort },
        );
        return stream.result();
      }
      const result = await send('relay', 8, true);
      expect(requests[0]).toMatchObject({ model: modelId, reasoning_effort: reasoningEffort });
      expect(requests[0].tools).toHaveLength(8);
      expect(result).toMatchObject({ stopReason: 'stop', content: [{ type: 'text', text: 'OK' }] });
      const expected = { ...requests[0] };
      delete expected.reasoning_effort;
      expect(requests[1]).toEqual(expected);
      await send('relay', 8, true);
      await send('relay', 0, false);
      await send('supported', 8, false);
      expect(requests).toHaveLength(5);
      expect(requests[2]).toEqual(expected);
      expect(requests[3].reasoning_effort).toBe(reasoningEffort);
      expect(requests[4].reasoning_effort).toBe(reasoningEffort);
    },
  );

  test('retries with reasoning_effort=none on openai-completions when tools + default reasoning are rejected', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const modelId = 'gpt-6.3-astra-ssvip';
    const providerId = 'dmxapi';
    const [registryModel] = providerRegistryService.resolveModels(providerId, [modelId]);
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, {
        ...registryModel,
        modelId,
        apiModelId: modelId,
        providerId,
        id: `${providerId}::${modelId}`,
        endpointTypes: [endpoint],
      }),
    );
    const requests: Record<string, unknown>[] = [];
    const { bindPiStream } =
      jest.requireActual<typeof import('../piApiAdapters')>('../piApiAdapters');

    async function send(toolCount: number) {
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://dmxapi.test/v1', providerId),
        id: providerId,
      });
      mockBindPiStream.mockImplementationOnce((adapter, binding) =>
        bindPiStream(
          {
            ...adapter,
            loadStreamSimple: async () =>
              streamOpenaiCompletions as Awaited<ReturnType<typeof adapter.loadStreamSimple>>,
          },
          {
            ...binding,
            fetch: async (_url, init) => {
              const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
              requests.push(body);
              const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
              if (hasTools && body.reasoning_effort !== 'none') {
                return new Response(
                  JSON.stringify({
                    message:
                      "Function tools with reasoning_effort are not supported for gpt-6.3-astra in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.",
                    type: 'invalid_request_error',
                    param: 'reasoning_effort',
                    code: null,
                  }),
                  {
                    status: 400,
                    headers: { 'content-type': 'application/json' },
                  },
                );
              }
              const event = {
                id: 'fixture',
                object: 'chat.completion.chunk',
                created: 1,
                model: modelId,
                choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }],
              };
              return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
                headers: { 'content-type': 'text/event-stream' },
              });
            },
          },
        ),
      );
      const resolution = await resolver.resolveModel(
        { modelId, providerId },
        { reasoningEffort: 'default' },
        'session-1',
      );
      const stream = await resolution.streamFn(
        resolution.model,
        normalizeContext({
          systemPrompt: 'Help.',
          messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
          tools: Array.from({ length: toolCount }, (_, i) => ({
            name: `tool_${i}`,
            description: 'Test',
            parameters: { type: 'object', properties: {} },
          })),
        }),
        {},
      );
      return stream.result();
    }

    const first = await send(8);
    expect(first).toMatchObject({ stopReason: 'stop', content: [{ type: 'text', text: 'OK' }] });
    expect(requests[0].reasoning_effort).toBeUndefined();
    expect(requests[1].reasoning_effort).toBe('none');
    expect(requests[1].tools).toEqual(requests[0].tools);

    const second = await send(8);
    expect(second).toMatchObject({ stopReason: 'stop', content: [{ type: 'text', text: 'OK' }] });
    expect(requests[2].reasoning_effort).toBe('none');

    const withoutTools = await send(0);
    expect(withoutTools).toMatchObject({
      stopReason: 'stop',
      content: [{ type: 'text', text: 'OK' }],
    });
    expect(requests[3].reasoning_effort).toBeUndefined();
    expect(requests).toHaveLength(4);
  });

  test('reads a renamed Responses PDF only at the attached revision', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
    mockGetProviderById.mockResolvedValue(
      makeProvider(endpoint, 'https://responses.test', 'openai'),
    );
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, { capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION] }),
    );
    const fileEntryId = '00000000-0000-7000-8000-000000000001';
    const entry = FileEntrySchema.parse({
      id: fileEntryId,
      filename: 'renamed.pdf',
      mediaType: 'application/pdf',
      provenance: 'imported',
      size: 4,
      createdAt: 1,
      updatedAt: 42,
    });
    const resolveFile = jest.spyOn(fileContent, 'resolve').mockResolvedValue({
      entry,
      uri: 'file:///managed/renamed.pdf',
    });
    jest.spyOn(File.prototype, 'exists', 'get').mockReturnValue(true);
    jest.spyOn(File.prototype, 'size', 'get').mockReturnValue(4);
    const base64 = jest.spyOn(File.prototype, 'base64').mockResolvedValue('JVBERg==');
    await resolve(resolver);
    const readPdf = mockBindPiStream.mock.lastCall![1].readResponsesPdf!;
    const reference = { fileEntryId, revision: 42, name: 'original.pdf' };

    await expect(readPdf(reference, 8)).resolves.toBe('JVBERg==');
    expect(resolveFile).toHaveBeenCalledWith(fileEntryId);
    await expect(readPdf({ ...reference, revision: 41 }, 8)).resolves.toBeUndefined();
    expect(base64).toHaveBeenCalledTimes(1);

    base64.mockRejectedValueOnce(new Error('Filesystem read failed'));
    await expect(readPdf(reference, 8)).resolves.toBeUndefined();
  });

  async function captureAnthropicRequest(
    providerId: string,
    modelId: string,
    {
      providerOverrides,
      reasoningEffort,
      temperature,
    }: {
      providerOverrides?: Partial<Provider>;
      reasoningEffort?: 'high' | 'none';
      temperature?: number;
    } = {},
  ) {
    const endpoint = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
    const preset = getMobileRegistryLoader().findProvider(
      providerOverrides?.presetProviderId ?? providerId,
    );
    const model = providerRegistryService.lookupModel(providerId, modelId).presetModel;
    if (!model) throw new Error(`Missing catalog model: ${modelId}`);

    // Synthetic stored provider and model, projected from the installed catalog.
    mockGetProviderById.mockResolvedValue({
      ...makeProvider(endpoint, 'https://anthropic.test', 'anthropic'),
      ...(preset ? { endpointConfigs: buildRuntimeEndpointConfigs(preset.endpointConfigs) } : {}),
      id: providerId,
      ...providerOverrides,
    });
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, {
        apiModelId: modelId,
        contextWindow: model.contextWindow,
        maxOutputTokens: model.maxOutputTokens,
        modelId,
        presetModelId: modelId,
        providerId,
      }),
    );

    // Synthetic transport response. Only the outgoing HTTP request is under test.
    const fetch = jest.fn<ReturnType<FetchFunction>, Parameters<FetchFunction>>(
      async () => new Response(null, { status: 400 }),
    );
    const { bindPiStream } =
      jest.requireActual<typeof import('../piApiAdapters')>('../piApiAdapters');
    const { streamSimple } = jest.requireActual<
      typeof import('@earendil-works/pi-ai/api/anthropic-messages')
    >('@earendil-works/pi-ai/api/anthropic-messages');
    mockBindPiStream.mockImplementationOnce((adapter, binding) => {
      expect(adapter.api).toBe('anthropic-messages');
      // Jest runs transformed CommonJS modules, so resolve the real SDK through requireActual.
      return bindPiStream(
        {
          ...adapter,
          loadStreamSimple: async () =>
            streamSimple as Awaited<ReturnType<typeof adapter.loadStreamSimple>>,
        },
        { ...binding, fetch },
      );
    });

    const resolution = await resolver.resolveModel(
      { modelId, providerId },
      { reasoningEffort, temperature },
      'session-1',
    );
    const maxTokens = resolvePiConversationOutputBudget(
      resolution.model.maxTokens,
      resolution.model.contextWindow,
    );
    const stream = await resolution.streamFn(
      resolution.model,
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      {
        maxTokens,
        reasoning:
          reasoningEffort === 'none'
            ? undefined
            : (reasoningEffort ??
              (resolution.defaultThinkingLevel === 'off'
                ? undefined
                : resolution.defaultThinkingLevel)),
      },
    );
    await stream.result();

    expect(fetch).toHaveBeenCalledTimes(1);
    const [, init] = fetch.mock.calls[0];
    return {
      body: JSON.parse(String(init?.body)),
      beta: (new Headers(init?.headers).get('anthropic-beta') ?? '')
        .split(',')
        .map((token) => token.trim()),
      maxTokens,
    };
  }

  test.each([
    [undefined, { type: 'adaptive', display: 'summarized' }, undefined],
    ['high', { type: 'adaptive', display: 'summarized' }, { effort: 'high' }],
    ['none', { type: 'between_tools' }, undefined],
  ] as const)(
    'serializes Sonnet 5.5 adaptive reasoning for %s',
    async (reasoningEffort, thinking, effort) => {
      const { body } = await captureAnthropicRequest('anthropic', 'claude-sonnet-5-5', {
        reasoningEffort,
        temperature: 0.7,
      });
      expect(body.thinking).toEqual(thinking);
      expect(body.output_config).toEqual(effort);
      expect(body).not.toHaveProperty('temperature');
    },
  );

  test('preserves ultra through saved runtime options, defaults and request serialization', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
    mockGetProviderById.mockResolvedValue(
      makeProvider(endpoint, 'https://responses.test', 'openai'),
    );
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, {
        reasoning: { defaultEffort: 'ultra', selectableEfforts: ['high', 'ultra'] },
      }),
    );

    const options = RuntimeOptionsSchema.parse({ reasoningEffort: 'ultra' });
    const resolution = await resolve(resolver, options);
    expect(resolution.defaultThinkingLevel).toBe('ultra');
    const binding = mockBindPiStream.mock.calls.at(-1)![1];
    expect(
      applyPiRequestParameters({}, 'openai-responses', binding.requestParameters!, 4096, undefined),
    ).toEqual({ reasoning: { effort: 'ultra' } });
  });

  test.each([
    ['302ai', undefined],
    ['custom-302ai', '302ai'],
  ])(
    'uses adaptive Anthropic thinking without the automatic interleaved beta on %s',
    async (providerId, presetProviderId) => {
      const { body, beta, maxTokens } = await captureAnthropicRequest(
        providerId,
        'claude-fable-5-2',
        {
          providerOverrides: { presetProviderId },
        },
      );

      expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
      expect(body).not.toHaveProperty('output_config');
      expect(body.max_tokens).toBe(maxTokens);
      expect(body).not.toHaveProperty('temperature');
      expect(beta).not.toContain(INTERLEAVED_THINKING_BETA);
    },
  );

  test.each([
    ['302ai', 'claude-opus-5-5'],
    ['anthropic', 'claude-fable-5-2'],
  ])('keeps the default Anthropic wire behavior for %s/%s', async (providerId, modelId) => {
    const { body, beta, maxTokens } = await captureAnthropicRequest(providerId, modelId);
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body).not.toHaveProperty('output_config');
    expect(body.max_tokens).toBe(maxTokens);
    expect(body).not.toHaveProperty('temperature');
    expect(beta).toContain(INTERLEAVED_THINKING_BETA);
  });

  test('keeps budget thinking and its beta on legacy Claude', async () => {
    const { body, beta, maxTokens } = await captureAnthropicRequest('302ai', 'claude-sonnet-4-5', {
      reasoningEffort: 'high',
    });
    expect(body.thinking).toMatchObject({ type: 'enabled', budget_tokens: expect.any(Number) });
    expect(body.max_tokens).toBe(maxTokens);
    expect(body).not.toHaveProperty('temperature');
    expect(beta).toContain(INTERLEAVED_THINKING_BETA);
  });

  test('preserves an explicitly configured Anthropic beta header', async () => {
    const { beta } = await captureAnthropicRequest('302ai', 'claude-fable-5-2', {
      providerOverrides: {
        settings: {
          extraHeaders: { 'anthropic-beta': `${INTERLEAVED_THINKING_BETA},custom-beta-1` },
        },
      },
    });
    expect(beta).toEqual(expect.arrayContaining([INTERLEAVED_THINKING_BETA, 'custom-beta-1']));
  });

  test.each([
    { format: 'budget', wire: REASONING_FORMAT_PROFILES.anthropic.budgetWire, thinking: 'enabled' },
    {
      format: 'disabled',
      wire: { disabled: true } satisfies ReasoningWireProfile,
      thinking: undefined,
    },
  ])('honors the $format Anthropic endpoint override on 302.AI', async ({ wire, thinking }) => {
    const endpoint = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
    const loader = getMobileRegistryLoader();
    const provider = loader.findProvider('302ai');
    if (!provider) throw new Error('Missing 302.AI provider preset');
    // Synthetic endpoint-level catalog override. The real registry still resolves the final wire.
    const findProvider = loader.findProvider.bind(loader);
    jest.spyOn(loader, 'findProvider').mockImplementation((id) =>
      id === '302ai'
        ? {
            ...provider,
            endpointConfigs: {
              ...provider.endpointConfigs,
              [endpoint]: {
                ...provider.endpointConfigs?.[endpoint],
                reasoningFormat: { type: 'anthropic', wire },
              },
            },
          }
        : findProvider(id),
    );

    const { body, beta } = await captureAnthropicRequest('302ai', 'claude-fable-5-2', {
      reasoningEffort: thinking ? 'high' : undefined,
    });
    if (thinking) {
      expect(body.thinking).toMatchObject({ type: thinking, budget_tokens: expect.any(Number) });
    } else {
      expect(body).not.toHaveProperty('thinking');
    }
    expect(beta).toContain(INTERLEAVED_THINKING_BETA);
  });

  test.each([false, true, undefined])(
    'derives shouldStream from effective supportsStreaming=%s',
    async (supportsStreaming) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      mockGetProviderById.mockResolvedValue(
        makeProvider(endpoint, 'https://chat.test', 'openai-compatible'),
      );
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { supportsStreaming }));
      await resolve(resolver);
      expect(mockBindPiStream.mock.calls[0][1]).toMatchObject({
        shouldStream: supportsStreaming !== false,
      });
    },
  );

  test('reads a changed streaming setting on the next resolution and only relaxes finite finish reasons', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    mockGetProviderById.mockResolvedValue(
      makeProvider(endpoint, 'https://chat.test', 'openai-compatible'),
    );
    for (const supportsStreaming of [false, true, false]) {
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { supportsStreaming }));
      const resolved = await resolve(resolver);
      expect(mockBindPiStream.mock.calls.at(-1)?.[1].shouldStream).toBe(supportsStreaming);
      if (supportsStreaming)
        expect(resolved.model.compat).not.toHaveProperty('supportsFinishReason');
      else
        expect(resolved.model.compat).toMatchObject({
          supportsFinishReason: false,
          supportsDeveloperRole: false,
        });
    }
  });

  test('cloud models always stream even when the stored model disables streaming', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const provider = {
      ...makeProvider(endpoint, 'https://cloud.test', 'openai-compatible'),
      id: CLOUD_PROVIDER_ID,
    };
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, { providerId: CLOUD_PROVIDER_ID, supportsStreaming: false }),
    );
    const createModelFetch = jest.fn(() => jest.fn());
    jest.spyOn(application, 'get').mockReturnValue({ createModelFetch } as never);
    const resolved = await resolver.resolveModel(
      { providerId: CLOUD_PROVIDER_ID, modelId: 'test-model' },
      {},
      'session',
    );
    expect(mockBindPiStream.mock.calls[0][1]).toMatchObject({
      shouldStream: true,
      isCloudGateway: true,
    });
    expect(resolved.model.compat).not.toHaveProperty('supportsFinishReason');
    expect(createModelFetch).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['openrouter', ' fast ', 'priority'],
    ['openrouter', ' default ', 'default'],
    ['openrouter', undefined, 'default'],
    ['groq', 'standard', 'on_demand'],
    ['groq', 'flex', 'flex'],
    ['groq', 'unsupported', 'on_demand'],
  ])(
    'maps %s service tier selection %s to %s on Chat Completions',
    async (presetProviderId, selection, serviceTier) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      const provider = makeProvider(endpoint, 'https://relay.test', 'openai-compatible');
      mockGetProviderById.mockResolvedValue({
        ...provider,
        presetProviderId,
        settings: { ...provider.settings, serviceTier: selection },
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint));
      await resolve(resolver);

      expect(mockBindPiStream.mock.calls[0][1]).toMatchObject({
        serviceTier,
        serviceTierKey: 'service_tier',
        requestParameters: { serviceTier, serviceTierKey: 'service_tier' },
      });
    },
  );

  test('does not borrow the preset default endpoint tier control for another endpoint', async () => {
    const endpoint = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
    const provider = makeProvider(endpoint, 'https://relay.test', 'anthropic');
    mockGetProviderById.mockResolvedValue({
      ...provider,
      presetProviderId: 'groq',
      defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      settings: { ...provider.settings, serviceTier: 'fast' },
    });
    mockGetModelById.mockResolvedValue(makeModel(endpoint));
    await resolve(resolver);

    expect(mockBindPiStream.mock.calls[0][0].api).toBe('anthropic-messages');
    expect(mockBindPiStream.mock.calls[0][1].serviceTier).toBeUndefined();
  });

  test.each([
    [ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai', true, ' flex ', 'flex'],
    [ENDPOINT_TYPE.OPENAI_RESPONSES, 'azure-responses', true, ' priority ', 'priority'],
    [ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'anthropic', true, ' standard ', 'standard'],
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'openai-compatible', false, 'flex', undefined],
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'openai-compatible', true, ' ', undefined],
    [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT, 'google', true, 'flex', undefined],
  ] as const)(
    'forwards legacy service tiers only on supported endpoints (%s, %s, %s, %s)',
    async (endpoint, family, enabled, selection, expected) => {
      const provider = makeProvider(endpoint, 'https://relay.test', family);
      if (family === 'azure-responses') provider.authType = 'iam-azure';
      mockGetProviderById.mockResolvedValue({
        ...provider,
        apiFeatures: { ...provider.apiFeatures, serviceTier: enabled },
        settings: { ...provider.settings, serviceTier: selection },
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint));
      await resolve(resolver);

      const [adapter, binding] = mockBindPiStream.mock.calls[0];
      if (family === 'azure-responses') expect(adapter.api).toBe('azure-openai-responses');
      expect(binding.serviceTier).toBe(expected);
      expect(binding.requestParameters?.serviceTier).toBe(expected);
    },
  );

  test('OpenRouter OAuth key exchange keeps the configured Pi request parameters', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const oauthModel = jest
      .spyOn(piOAuthModels, 'resolveOAuthPiModel')
      .mockResolvedValueOnce(undefined);
    const provider = makeProvider(endpoint, 'https://openrouter.ai/api/v1', 'openai-compatible');
    provider.presetProviderId = 'openrouter';
    provider.authMethods = ['oauth'];
    provider.settings.summaryText = 'detailed';
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(endpoint));
    const oauthResolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'openrouter',
        auth: { apiKey: 'exchanged-api-key' },
        availableModelIds: undefined,
      }),
    });

    const resolved = await resolve(oauthResolver, { temperature: 0.35, reasoningEffort: 'high' });

    expect(oauthModel).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'openrouter' }),
      'models/test-model',
    );
    expect(mockBindPiStream.mock.calls[0][1]).toMatchObject({
      apiKey: 'exchanged-api-key',
      temperature: 0.35,
      requestParameters: {
        model: { modelId: 'test-model', reasoning: expect.any(Object) },
        profile: expect.any(Object),
        providerId: 'openrouter',
        selection: 'high',
        summary: 'detailed',
      },
    });
    expect(resolved.model.api).toBe('openai-completions');
    expect(mockResolveApiKey).not.toHaveBeenCalled();
  });

  test('OIDC sends the session token to the configured gateway instead of any saved credential', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const provider = makeProvider(endpoint, 'https://gateway.home.test', 'openai-compatible');
    provider.presetProviderId = 'openai-oidc';
    provider.authMethods = ['oauth'];
    provider.settings.extraHeaders = { authorization: 'Bearer stale', 'X-Custom': 'custom' };
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(endpoint));
    const resolveAuth = async () => undefined;
    const getAccessToken = jest.fn(async () => 'session-token');

    const resolved = await resolve(createPiModelResolver({ resolveAuth, getAccessToken }), {});

    expect(resolved.model).toMatchObject({
      api: 'openai-completions',
      baseUrl: 'https://gateway.home.test/v1',
      headers: { 'X-Custom': 'custom' },
    });
    expect(resolved.model.headers).not.toHaveProperty('authorization');
    expect(mockBindPiStream.mock.calls[0][1]).toMatchObject({ apiKey: 'session-token' });
    expect(resolved.redactionValues).toContain('session-token');
    expect(mockResolveApiKey).not.toHaveBeenCalled();

    jest
      .mocked(expoFetch)
      .mockResolvedValueOnce(new Response(null, { status: 401 }) as never)
      .mockResolvedValueOnce(new Response(null, { status: 200 }) as never);
    getAccessToken.mockResolvedValueOnce('renewed-token');
    const response = await mockBindPiStream.mock.calls[0][1].fetch!(
      'https://gateway.home.test/v1',
      {
        body: '{}',
        headers: { authorization: 'Bearer session-token' },
      },
    );
    expect(response.status).toBe(200);
    expect(getAccessToken).toHaveBeenLastCalledWith(provider, undefined, 'session-token');
    expect(resolved.redactionValues).toContain('renewed-token');

    getAccessToken.mockRejectedValueOnce(new ProviderAccountError('authorization'));
    await expect(
      resolve(createPiModelResolver({ resolveAuth, getAccessToken }), {}),
    ).rejects.toMatchObject({ reason: 'authorization' });
  });

  test('OAuth finite completions carry the mode without requestParameters and preserve compatibility metadata', async () => {
    const oauthModel = Object.values(KIMI_CODING_MODELS)[0];
    jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce({
      ...oauthModel,
      compat: { ...oauthModel.compat, supportsFinishReason: true },
    });
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const provider = makeProvider(endpoint, 'https://api.kimi.com/coding/v1', 'openai-compatible');
    provider.presetProviderId = 'kimi-coding';
    provider.authMethods = ['oauth'];
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, { apiModelId: oauthModel.id, supportsStreaming: false }),
    );
    const oauthResolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'kimi-coding',
        auth: { apiKey: 'oauth-access' },
        availableModelIds: [oauthModel.id],
      }),
    });
    const resolved = await resolve(oauthResolver);
    expect(mockBindPiStream.mock.calls[0][1]).toMatchObject({
      shouldStream: false,
      requestParameters: undefined,
    });
    expect(resolved.model.compat).toMatchObject({
      ...oauthModel.compat,
      supportsDeveloperRole: false,
      supportsFinishReason: false,
    });
  });

  test.each([false, true])(
    'Codex finite mode rejects before keys or dispatch (OAuth: %s)',
    async (isOAuth) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
      const provider = makeProvider(endpoint, 'https://chatgpt.com/backend-api', 'openai-codex');
      provider.presetProviderId = 'openai-codex';
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { supportsStreaming: false }));
      if (isOAuth) {
        const oauthModel = Object.values(OPENAI_CODEX_MODELS)[0];
        jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce(oauthModel);
        resolver = createPiModelResolver({
          resolveAuth: async () => ({
            id: 'openai-codex',
            auth: { apiKey: 'oauth-access' },
            availableModelIds: [oauthModel.id],
          }),
        });
      }
      await expect(resolve(resolver)).rejects.toMatchObject({
        code: 'non_streaming_mode_unsupported',
        retryable: false,
      });
      expect(mockResolveApiKey).not.toHaveBeenCalled();
      expect(mockListApiKeys).not.toHaveBeenCalled();
      expect(mockBindPiStream).not.toHaveBeenCalled();
    },
  );

  test.each([
    {
      endpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      family: 'google-vertex',
      api: 'google-vertex',
      modelId: 'google/gemini-2.5-pro',
      expectedModelId: 'gemini-2.5-pro',
      expectedBaseUrl: 'https://aiplatform.googleapis.com/v1/projects/project-id/locations/global',
    },
    {
      endpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      family: 'google-vertex-anthropic',
      api: 'anthropic-messages',
      modelId: 'anthropic/claude-sonnet-4-5@20250929',
      expectedModelId: 'claude-sonnet-4-5@20250929',
      expectedBaseUrl: 'https://aiplatform.googleapis.com/v1',
    },
  ])(
    'resolves $family tokens per invocation without selecting keys or persisting tokens',
    async ({ endpoint, family, api, modelId, expectedModelId, expectedBaseUrl }) => {
      // A native declaration alone must never allow Vertex Anthropic search.
      if (api === 'anthropic-messages') {
        jest.spyOn(providerRegistryService, 'resolveServerTools').mockReturnValue(['web-search']);
      }
      const provider = makeProvider(endpoint, '', family);
      provider.authType = 'iam-gcp';
      provider.presetProviderId = 'vertexai';
      provider.apiFeatures.serviceTier = true;
      provider.settings.serviceTier = 'flex';
      provider.settings.extraHeaders = {
        Authorization: 'wrong-auth',
        'X-Goog-Api-Key': 'wrong-key',
        'X-Custom': 'kept',
      };
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: modelId }));
      mockGetAuthConfig.mockResolvedValue({
        type: 'iam-gcp',
        project: 'project-id',
        location: 'global',
        credentials: {
          client_email: 'svc@example.com',
          private_key: '-----BEGIN PRIVATE KEY-----\nYWJjZA==\n-----END PRIVATE KEY-----',
        },
      });
      const getAccessToken = jest
        .fn()
        .mockResolvedValueOnce('token-one')
        .mockResolvedValueOnce('token-two');
      const vertexResolver = createPiModelResolver(undefined, { getAccessToken });
      const native = await vertexResolver.nativeWebTools?.(
        {
          modelId: 'test-model',
          providerId: 'test-provider',
        },
        {},
      );
      expect(getAccessToken).not.toHaveBeenCalled();
      const first = await resolve(vertexResolver);
      const second = await resolve(vertexResolver);
      expect(mockResolveApiKey).not.toHaveBeenCalled();
      expect(mockListApiKeys).not.toHaveBeenCalled();
      expect(getAccessToken).toHaveBeenCalledTimes(2);
      expect(first.model).toMatchObject({
        api,
        baseUrl: expectedBaseUrl,
        id: expectedModelId,
        headers: { 'X-Custom': 'kept' },
      });
      expect(first.model.headers).not.toHaveProperty('Authorization');
      expect(first.model.headers).not.toHaveProperty('X-Goog-Api-Key');
      expect(JSON.stringify(first.model)).not.toContain('token-one');
      expect(first.usageContext?.credentialReceipt).toEqual({
        attribution: 'auth',
        method: 'iam-gcp',
      });
      expect(native).toEqual(
        api === 'google-vertex'
          ? { search: true, fetch: true, functionToolMixing: false, dialect: 'google' }
          : { search: false, fetch: false, functionToolMixing: false },
      );
      expect(first.nativeWebTools).toEqual(native);
      expect(second.redactionValues).toContain('token-two');
      expect(mockBindPiStream.mock.calls.at(-1)?.[1].serviceTier).toBeUndefined();
      expect(mockBindPiStream).toHaveBeenLastCalledWith(
        expect.objectContaining({ api, supportsCustomFetch: true }),
        expect.objectContaining({
          apiKey: undefined,
          accessToken: 'token-two',
          maxRetries: 0,
          ...(api === 'anthropic-messages'
            ? { vertex: { projectId: 'project-id', location: 'global' } }
            : {}),
        }),
      );
    },
  );

  test.each([{}, { baseUrl: '' }])(
    'routes Vertex Gemini chat to the project URL with Google config %o and an Anthropic proxy',
    async (config) => {
      const google = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
      const anthropic = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
      const provider: Provider = {
        ...makeProvider(
          anthropic,
          'https://anthropic-proxy.example.com',
          'google-vertex-anthropic',
        ),
        authType: 'iam-gcp',
      };
      provider.endpointConfigs = {
        ...provider.endpointConfigs,
        [google]: { adapterFamily: 'google-vertex', ...config },
      };
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(google, { apiModelId: 'gemini-2.5-pro' }));
      mockGetAuthConfig.mockResolvedValue({
        type: 'iam-gcp',
        project: 'project-id',
        location: 'global',
        credentials: {
          client_email: 'svc@example.com',
          private_key: '-----BEGIN PRIVATE KEY-----\nYWJjZA==\n-----END PRIVATE KEY-----',
        },
      });
      const vertexResolver = createPiModelResolver(undefined, {
        getAccessToken: jest.fn().mockResolvedValue('vertex-token'),
      });

      expect((await resolve(vertexResolver)).model).toMatchObject({
        api: 'google-vertex',
        baseUrl: 'https://aiplatform.googleapis.com/v1/projects/project-id/locations/global',
      });
    },
  );

  test.each([
    [
      'google-generative-ai',
      'google',
      'https://generativelanguage.googleapis.com/v1beta',
      'gemini-helium',
    ],
    [
      'google-generative-ai',
      'google',
      'https://generativelanguage.googleapis.com/v1beta',
      'gemini-pro-latest',
    ],
    [
      'google-vertex',
      'google-vertex',
      'https://aiplatform.googleapis.com/v1/projects/p/locations/global',
      'gemini-helium',
    ],
    [
      'google-vertex',
      'google-vertex',
      'https://aiplatform.googleapis.com/v1/projects/p/locations/global',
      'gemini-pro-latest',
    ],
  ] as const)(
    'forwards catalog Gemini compat flags for %s %s (%s)',
    async (api, adapterFamily, baseUrl, modelId) => {
      const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, baseUrl, adapterFamily),
        ...(api === 'google-vertex' ? { authType: 'iam-gcp' as const } : {}),
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: modelId }));
      if (api === 'google-vertex') {
        mockGetAuthConfig.mockResolvedValue({
          type: 'iam-gcp',
          project: 'p',
          location: 'global',
          credentials: {
            client_email: 'svc@example.com',
            private_key: '-----BEGIN PRIVATE KEY-----\nYWJjZA==\n-----END PRIVATE KEY-----',
          },
        });
      }
      const targetResolver =
        api === 'google-vertex'
          ? createPiModelResolver(undefined, {
              getAccessToken: jest.fn().mockResolvedValue('vertex-token'),
            })
          : resolver;
      const resolved = await resolve(targetResolver);
      expect(resolved.model.compat).toMatchObject({
        thinkingConfig: 'level',
        requiresToolCallId: true,
        supportsStrictMode: true,
      });
    },
  );

  test.each(['claude-opus-5-6', 'claude-sonnet-5-6'])(
    'inherits official cache and tool compat flags for %s',
    async (modelId) => {
      const endpoint = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
      mockGetProviderById.mockResolvedValue(
        makeProvider(endpoint, 'https://api.anthropic.com', 'anthropic'),
      );
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: modelId }));
      const resolved = await resolve(resolver);
      expect(resolved.model.compat).toMatchObject({
        supportsMidConvoSystemMessages: true,
        supportsMidConvoToolChanges: true,
      });
    },
  );

  test('no longer inherits removed gpt-5 grammar-tool compat from api.openai.com', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
    mockGetProviderById.mockResolvedValue(
      makeProvider(endpoint, 'https://api.openai.com', 'openai'),
    );
    mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: 'gpt-5' }));
    const resolved = await resolve(resolver);
    expect(resolved.model.compat).not.toHaveProperty('supportsOpenAIGrammarTools');
  });

  test('translates with the OpenAI OAuth account and Codex transport when no API key exists', async () => {
    const oauthModel = Object.values(OPENAI_CODEX_MODELS)[0];
    jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce(oauthModel);
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'https://chatgpt.com/backend-api',
      'openai-codex',
    );
    provider.presetProviderId = 'openai-codex';
    provider.authMethods = ['oauth'];
    provider.apiFeatures.serviceTier = true;
    provider.settings.serviceTier = 'priority';
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(
      makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, { apiModelId: oauthModel.id }),
    );
    mockResolveApiKey.mockRejectedValue(new Error('This provider has no manual API keys.'));
    resolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'openai-codex',
        auth: { apiKey: 'oauth-access' },
        availableModelIds: [oauthModel.id],
      }),
    });
    const message = {
      ...emptyAssistantMessage(oauthModel),
      content: [{ type: 'text' as const, text: '你好' }],
    };
    const source = new AssistantMessageEventStream();
    source.push({ type: 'done', reason: 'stop', message });
    mockBoundStreamFn.mockReturnValueOnce(source);
    const translator = createTranslationModule({
      ai: { generateText: (...args) => generatePiText(resolver, ...args) },
      cloud: { getState: jest.fn(), refresh: jest.fn(async () => {}) },
      preference: { get: async () => 'test-provider::test-model' },
      models: { getById: mockGetModelById },
    });

    await expect(translator.translate({ text: 'Hello', language: 'zh-CN' })).resolves.toBe('你好');
    expect(mockResolveApiKey).not.toHaveBeenCalled();
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.objectContaining({ api: 'openai-codex-responses' }),
      expect.objectContaining({ apiKey: 'oauth-access', temperature: undefined }),
    );
    expect(mockBindPiStream.mock.calls[0][1].serviceTier).toBeUndefined();
    const [sentModel, context] = mockBoundStreamFn.mock.calls[0];
    expect(sentModel.provider).toBe('openai-codex');
    expect(context.messages).toEqual([
      expect.objectContaining({ role: 'system', content: expect.stringContaining('简体中文') }),
      expect.objectContaining({ role: 'user', content: 'Hello' }),
    ]);
  });

  test('keeps ordinary API-key translation on its configured protocol', async () => {
    mockGetProviderById.mockResolvedValue(
      makeProvider(ENDPOINT_TYPE.OPENAI_RESPONSES, 'https://api.openai.com/v1', 'openai'),
    );
    mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES));
    mockBoundStreamFn.mockImplementationOnce((model) => {
      const source = new AssistantMessageEventStream();
      source.push({
        type: 'done',
        reason: 'stop',
        message: {
          ...emptyAssistantMessage(model),
          content: [{ type: 'text', text: '你好' }],
        },
      });
      return source;
    });
    const translator = createTranslationModule({
      ai: { generateText: (...args) => generatePiText(resolver, ...args) },
      cloud: { getState: jest.fn(), refresh: jest.fn(async () => {}) },
      preference: { get: async () => 'test-provider::test-model' },
      models: { getById: mockGetModelById },
    });
    await expect(translator.translate({ text: 'Hello', language: 'zh-CN' })).resolves.toBe('你好');
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.objectContaining({ api: 'openai-responses' }),
      expect.objectContaining({ apiKey: 'secret-key' }),
    );
  });

  test('retains canonical Copilot identity, model API, and credential-specific base URL', async () => {
    jest
      .spyOn(piOAuthModels, 'resolveOAuthPiModel')
      .mockResolvedValueOnce(GITHUB_COPILOT_MODELS['claude-sonnet-4.6']);
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'https://api.githubcopilot.com',
      'github-copilot-openai-compatible',
    );
    provider.presetProviderId = 'copilot';
    provider.authMethods = ['oauth'];
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(
      makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, { apiModelId: 'claude-sonnet-4.6' }),
    );
    resolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'github-copilot',
        auth: { apiKey: 'copilot-access', baseUrl: 'https://api.business.githubcopilot.com' },
        availableModelIds: ['claude-sonnet-4.6'],
      }),
    });
    const resolution = await resolve(resolver);
    expect(piOAuthModels.resolveOAuthPiModel).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'github-copilot' }),
      'claude-sonnet-4.6',
    );
    expect(resolution.model).toMatchObject({
      provider: 'github-copilot',
      api: 'anthropic-messages',
      baseUrl: 'https://api.business.githubcopilot.com',
    });
    expect(resolution.usageContext).toMatchObject({
      providerId: 'test-provider',
      credentialReceipt: { attribution: 'unknown' },
    });
    expect(mockResolveApiKey).not.toHaveBeenCalled();
  });

  test.each([
    {
      endpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      baseUrl: 'https://api.kimi.com/coding',
      family: 'anthropic',
    },
    {
      endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      baseUrl: 'https://api.kimi.com/coding/v1',
      family: 'openai-compatible',
    },
  ])(
    'uses the official Kimi protocol and authentication for saved $endpoint settings',
    async ({ endpoint, baseUrl, family }) => {
      jest
        .spyOn(piOAuthModels, 'resolveOAuthPiModel')
        .mockResolvedValueOnce(KIMI_CODING_MODELS['kimi-for-coding']);
      const provider = makeProvider(endpoint, baseUrl, family);
      provider.presetProviderId = 'kimi-coding';
      provider.authMethods = ['oauth'];
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: 'kimi-for-coding' }));
      resolver = createPiModelResolver({
        resolveAuth: async () => ({
          id: 'kimi-coding',
          auth: { headers: { Authorization: 'Bearer kimi-access' } },
          availableModelIds: undefined,
        }),
      });
      const resolution = await resolve(resolver);
      expect(piOAuthModels.resolveOAuthPiModel).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'kimi-coding' }),
        'kimi-for-coding',
      );
      expect(mockBindPiStream).toHaveBeenCalledWith(
        expect.objectContaining({ api: 'openai-completions' }),
        expect.objectContaining({
          apiKey: undefined,
          headers: expect.objectContaining({ Authorization: 'Bearer kimi-access' }),
        }),
      );
      expect(resolution.model).toMatchObject({
        provider: 'kimi-coding',
        api: 'openai-completions',
        baseUrl: 'https://api.kimi.com/coding/v1',
        compat: {
          requiresReasoningContentOnAssistantMessages: true,
          supportsMidConvoSystemMessages: true,
          supportsMidConvoToolAdditions: true,
        },
      });
      expect(resolution.redactionValues).toContain('kimi-access');
      expect(mockResolveApiKey).not.toHaveBeenCalled();
    },
  );

  test('never falls back to manual API keys after a stored OAuth refresh fails', async () => {
    mockGetProviderById.mockResolvedValue(
      makeProvider(ENDPOINT_TYPE.OPENAI_RESPONSES, 'https://api.x.ai/v1', 'xai-responses'),
    );
    mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES));
    resolver = createPiModelResolver({
      resolveAuth: async () => {
        throw new ProviderAccountError('authorization');
      },
    });
    await expect(resolve(resolver)).rejects.toEqual(new ProviderAccountError('authorization'));
    expect(mockResolveApiKey).not.toHaveBeenCalled();
  });

  test.each([
    { baseUrl: 'https://openrouter.ai/api', preset: undefined, enabled: true },
    { baseUrl: 'https://relay.example', preset: 'openrouter', enabled: false },
  ])(
    'enables explicit OpenRouter compatibility for custom provider ids: %p',
    async ({ baseUrl, preset, enabled }) => {
      const provider = makeProvider(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, baseUrl, 'openai');
      provider.presetProviderId = preset;
      provider.settings.cacheControl = { enabled };
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(
        makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, {
          apiModelId: 'anthropic/claude-sonnet-4.6',
        }),
      );
      const resolution = await resolve(resolver);
      expect(resolution.model).toMatchObject({
        provider: 'test-provider',
        compat: {
          cacheControlFormat: 'anthropic',
          sendSessionAffinityHeaders: true,
          sessionAffinityFormat: 'openrouter',
        },
      });
      expect(mockBindPiStream).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          sessionId: 'session-1',
          cacheRetention: enabled ? 'short' : 'none',
        }),
      );
    },
  );

  test('does not infer Anthropic cache support from a Claude model name on an unknown relay', async () => {
    mockGetProviderById.mockResolvedValue(
      makeProvider(
        ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        'https://openrouter.ai.untrusted.example/api',
        'openai',
      ),
    );
    mockGetModelById.mockResolvedValue(
      makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, {
        apiModelId: 'anthropic/claude-sonnet-4.6',
      }),
    );
    const resolution = await resolve(resolver);
    expect(resolution.model.compat).not.toHaveProperty('cacheControlFormat');
    expect(resolution.model.compat).not.toHaveProperty('sendSessionAffinityHeaders');
  });

  test.each([undefined, true, false])(
    'applies native Anthropic cache setting %p',
    async (enabled) => {
      const provider = makeProvider(
        ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
        'https://api.anthropic.com',
        'anthropic',
      );
      if (enabled !== undefined) provider.settings.cacheControl = { enabled };
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.ANTHROPIC_MESSAGES));
      await resolve(resolver);
      expect(mockBindPiStream).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          cacheRetention: enabled === false ? 'none' : 'short',
          sessionId: 'session-1',
        }),
      );
    },
  );

  test('uses the selected probe key for transport, attribution, and redaction', async () => {
    const testCase = CASES[0];
    const provider = makeProvider(testCase.endpointType, testCase.baseUrl, testCase.adapterFamily);
    provider.apiKeys = [
      { id: 'key-1', isEnabled: true },
      { id: 'key-2', isEnabled: true },
    ];
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(testCase.endpointType));
    mockResolveApiKey.mockResolvedValue({
      apiKeySelection: CREDENTIAL_RECEIPT,
      value: 'probe-key',
    });
    const resolution = await resolver.resolveModel(
      { modelId: 'test-model', providerId: 'test-provider' },
      {},
      'probe-session',
      'probe-key',
    );
    expect(mockResolveApiKey).toHaveBeenCalledWith('test-provider', 'probe-key', {
      affinityKey: 'probe-session',
    });
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ apiKey: 'probe-key' }),
    );
    expect(resolution.redactionValues).toContain('probe-key');
    expect(resolution.usageContext.credentialReceipt).toEqual(CREDENTIAL_RECEIPT);
    expect(mockListApiKeys).not.toHaveBeenCalled();
  });

  test('walks enabled keys as a ring and attributes each call to the serving key', async () => {
    const testCase = CASES[0];
    const keys = ['a', 'b', 'c'].map((id) => ({
      id,
      isEnabled: true,
      key: `secret-${id}`,
      label: `Account ${id}`,
    }));
    const provider = makeProvider(testCase.endpointType, testCase.baseUrl, testCase.adapterFamily);
    provider.apiKeys = [...keys, { id: 'disabled', isEnabled: false }];
    provider.settings.extraHeaders = {
      ...provider.settings.extraHeaders,
      'CF-AIG-Authorization': 'Bearer gateway-key',
    };
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(testCase.endpointType));
    mockListApiKeys.mockResolvedValue({ keys });
    mockResolveApiKey.mockImplementation(async (_providerId, override) => {
      const key = keys.find((entry) => entry.key === (override ?? 'secret-b'))!;
      return {
        value: key.key,
        apiKeySelection: {
          attribution: override ? 'matched' : 'explicit',
          id: key.id,
          label: key.label,
          masked: '****',
        },
      };
    });
    const usedKeys: string[] = [];
    const statuses: Record<string, number[]> = {
      'secret-a': [200, 200, 503],
      'secret-b': [401, 200],
      'secret-c': [429],
    };
    mockBindPiStream.mockImplementation(async (_adapter, binding) => () => {
      const { apiKey } = binding;
      if (!apiKey) throw new Error('Expected an API key for credential rotation.');
      usedKeys.push(apiKey);
      const status = statuses[apiKey].shift()!;
      const response: AssistantMessage = {
        role: 'assistant',
        api: testCase.api,
        provider: provider.id,
        model: 'test-model',
        content: status === 200 ? [{ type: 'text', text: 'ok' }] : [],
        stopReason: status === 200 ? 'stop' : 'error',
        timestamp: 1,
        diagnostics: [{ type: 'provider_response_failure', timestamp: 1, details: { status } }],
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      const stream = new AssistantMessageEventStream();
      stream.push(
        status === 200
          ? { type: 'done', reason: 'stop', message: response }
          : { type: 'error', reason: 'error', error: response },
      );
      stream.end();
      return stream;
    });

    const resolution = await resolve(resolver);
    expect(resolution.redactionValues).toEqual(
      expect.arrayContaining(['secret-a', 'secret-b', 'secret-c']),
    );
    for (const [servingKey, attribution] of [
      ['a', 'matched'],
      ['a', 'matched'],
      ['b', 'explicit'],
    ]) {
      const stream = await resolution.streamFn(
        resolution.model,
        normalizeContext({ messages: [] }),
      );
      expect((await stream.result()).content).toEqual([{ type: 'text', text: 'ok' }]);
      expect(resolution.usageContext.credentialReceipt).toMatchObject({
        attribution,
        id: servingKey,
        label: `Account ${servingKey}`,
      });
    }
    expect(usedKeys).toEqual([
      'secret-b',
      'secret-c',
      'secret-a',
      'secret-a',
      'secret-a',
      'secret-b',
    ]);
    expect(mockListApiKeys).toHaveBeenCalledWith(provider.id, { enabled: true });
  });

  test('bounds all credential attempts to thirty minutes before output', async () => {
    jest.useFakeTimers();
    try {
      const testCase = CASES[0];
      const keys = ['key-1', 'key-2', 'key-3'].map((id) => ({
        id,
        isEnabled: true,
        key: `secret-${id}`,
      }));
      const provider = makeProvider(
        testCase.endpointType,
        testCase.baseUrl,
        testCase.adapterFamily,
      );
      provider.apiKeys = keys;
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(testCase.endpointType));
      mockListApiKeys.mockResolvedValue({ keys });
      mockResolveApiKey.mockImplementation(async (_providerId, override) => ({
        value: override ?? keys[0].key,
        apiKeySelection: {
          ...CREDENTIAL_RECEIPT,
          id: keys.find((key) => key.key === (override ?? keys[0].key))!.id,
        },
      }));
      const usedKeys: string[] = [];
      let signal: AbortSignal | undefined;
      mockBindPiStream.mockImplementation(
        async (_adapter, binding) => (_model, _context, options) => {
          const { apiKey } = binding;
          if (!apiKey) throw new Error('Expected an API key for credential retries.');
          usedKeys.push(apiKey);
          signal = options?.signal;
          if (apiKey === keys[0].key) {
            return new Promise<AssistantMessageEventStream>((_resolve, reject) => {
              setTimeout(() => reject(new Error('Temporary failure')), 60_000);
            });
          }
          return new AssistantMessageEventStream();
        },
      );

      const resolution = await resolve(resolver);
      const stream = await resolution.streamFn(
        resolution.model,
        normalizeContext({ messages: [] }),
      );
      await jest.advanceTimersByTimeAsync(30 * 60_000);

      expect(await stream.result()).toMatchObject({
        stopReason: 'error',
        errorMessage: 'The model response timed out after 1800 seconds without data.',
      });
      expect(usedKeys).toEqual([keys[0].key, keys[1].key]);
      expect(signal?.aborted).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test.each([
    ...CASES.map((testCase) => ({
      ...testCase,
      authHeader: 'aUtHoRiZaTiOn',
      value: 'Bearer header-secret',
    })),
    { ...CASES[0], authHeader: 'Authorization', value: '' },
    { ...CASES[2], authHeader: 'X-Api-Key', value: 'header-secret' },
    { ...CASES[3], authHeader: 'X-Goog-Api-Key', value: 'header-secret' },
    ...['API-Key', 'Authorization'].map((authHeader) => ({
      ...CASES[0],
      adapterFamily: 'azure-responses',
      api: 'azure-openai-responses',
      authHeader,
      value: 'header-secret',
    })),
  ])(
    'preserves $authHeader on $api without rotating or attributing the overridden key',
    async (testCase) => {
      const provider = makeProvider(
        testCase.endpointType,
        testCase.baseUrl,
        testCase.adapterFamily,
      );
      provider.apiKeys = [
        { id: 'key-1', isEnabled: true },
        { id: 'key-2', isEnabled: true },
      ];
      provider.settings.extraHeaders = { [testCase.authHeader]: testCase.value };
      if (testCase.adapterFamily === 'azure-responses') provider.authType = 'iam-azure';
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(testCase.endpointType));
      mockListApiKeys.mockResolvedValue({
        keys: provider.apiKeys.map((key) => ({ ...key, key: `secret-${key.id}` })),
      });

      const resolution = await resolve(resolver);
      expect(resolution.usageContext.credentialReceipt).toEqual({ attribution: 'unknown' });
      expect(resolution.redactionValues).toEqual(['secret-key', testCase.value]);
      expect(mockBindPiStream).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({ [testCase.authHeader]: testCase.value }),
        }),
      );

      for (const status of [401, 429]) {
        const failure: AssistantMessage = {
          role: 'assistant',
          api: resolution.model.api,
          provider: provider.id,
          model: resolution.model.id,
          content: [],
          stopReason: 'error',
          timestamp: 1,
          diagnostics: [{ type: 'provider_response_failure', timestamp: 1, details: { status } }],
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        };
        mockBoundStreamFn.mockImplementation(() => {
          const stream = new AssistantMessageEventStream();
          stream.push({ type: 'error', reason: 'error', error: failure });
          return stream;
        });
        const stream = await resolution.streamFn(
          resolution.model,
          normalizeContext({ messages: [] }),
        );
        expect(await stream.result()).toBe(failure);
      }
      expect(mockBoundStreamFn).toHaveBeenCalledTimes(2);
      expect(mockListApiKeys).not.toHaveBeenCalled();
      expect(mockResolveApiKey).toHaveBeenCalledTimes(1);
    },
  );

  test.each(CASES)('resolves $endpointType through $api', async (testCase) => {
    const provider = makeProvider(testCase.endpointType, testCase.baseUrl, testCase.adapterFamily);
    const model = makeModel(testCase.endpointType);
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(model);

    const resolution = await resolve(resolver, { maxOutputTokens: 1024, temperature: 0.25 });

    expect(resolution.model).toMatchObject({
      api: testCase.api,
      baseUrl: testCase.expectedBaseUrl,
      contextWindow: 128_000,
      id: testCase.expectedModelId,
      input: ['text'],
      maxTokens: 4096,
      provider: 'test-provider',
      reasoning: true,
    });
    expect(resolution.model.compat).toEqual(
      testCase.api === 'openai-completions'
        ? {
            maxTokensField: 'max_tokens',
            supportsDeveloperRole: false,
            supportsStore: false,
            supportsStrictMode: false,
            supportsUsageInStreaming: provider.apiFeatures.streamOptions,
          }
        : testCase.api === 'openai-responses'
          ? { supportsDeveloperRole: false }
          : undefined,
    );
    expect(resolution.model.headers).not.toHaveProperty('x-opencode-session');
    expect(resolution.supportsTools).toBe(true);
    expect(resolution.defaultThinkingLevel).toBe('high');
    expect(resolution.redactionValues).toEqual(['secret-key']);
    expect(resolution.usageContext).toMatchObject({
      credentialReceipt: CREDENTIAL_RECEIPT,
      modelId: testCase.expectedModelId,
      providerId: 'test-provider',
    });
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.objectContaining({ api: testCase.api }),
      expect.objectContaining({
        apiKey: 'secret-key',
        headers: expect.objectContaining({
          'X-App-Name': 'CherryStudioMobile',
          'X-Custom': 'custom',
        }),
        maxRetries: 0,
        maxTokens: 1024,
        temperature: 0.25,
      }),
    );
  });

  test('resolves Azure Responses and forwards the Azure API version', async () => {
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'https://resource.openai.azure.com/openai',
      'azure-responses',
    );
    provider.authMethods = undefined;
    provider.authType = 'iam-azure';
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES));
    mockGetAuthConfig.mockResolvedValue({ type: 'iam-azure', apiVersion: '2025-04-01-preview' });

    const resolution = await resolve(resolver, { maxOutputTokens: 1024 });

    expect(resolution.model).toMatchObject({
      api: 'azure-openai-responses',
      baseUrl: 'https://resource.openai.azure.com/openai',
    });
    expect(mockGetAuthConfig).toHaveBeenCalledWith('test-provider');
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.objectContaining({ api: 'azure-openai-responses' }),
      expect.objectContaining({ azureApiVersion: '2025-04-01-preview' }),
    );
  });

  test.each(CASES.filter((testCase) => testCase.adapterFamily !== 'google'))(
    'adds the OpenCode session header to the $api model and transport',
    async (testCase) => {
      for (const id of ['opencode', 'opencode-copy']) {
        const provider = {
          ...makeProvider(testCase.endpointType, testCase.baseUrl, testCase.adapterFamily),
          id,
          presetProviderId: id === 'opencode-copy' ? 'opencode' : undefined,
        };
        mockGetProviderById.mockResolvedValue(provider);
        mockGetModelById.mockResolvedValue(makeModel(testCase.endpointType, { providerId: id }));

        for (const sessionId of ['session-1', 'session-2']) {
          const resolution = await resolver.resolveModel(
            { modelId: 'test-model', providerId: id },
            {},
            sessionId,
          );

          expect(resolution.model.headers).toMatchObject({
            'x-opencode-session': sessionId,
            'X-Custom': 'custom',
          });
          expect(mockBindPiStream).toHaveBeenLastCalledWith(
            expect.anything(),
            expect.objectContaining({ headers: resolution.model.headers }),
          );
        }
        expect(provider.settings.extraHeaders).not.toHaveProperty('x-opencode-session');
      }
    },
  );

  test('preserves an explicit OpenCode session header regardless of casing', async () => {
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'https://opencode.ai/zen/go/v1',
      'openai-compatible',
    );
    provider.presetProviderId = 'opencode';
    provider.settings.extraHeaders = { 'X-OpenCode-Session': 'configured-session' };
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS));

    const resolution = await resolve(resolver);

    expect(resolution.model.headers).toMatchObject({ 'X-OpenCode-Session': 'configured-session' });
    expect(resolution.model.headers).not.toHaveProperty('x-opencode-session');
    expect(mockBindPiStream).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ headers: resolution.model.headers }),
    );
  });

  test.each([
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'openai-completions', 'https://opencode.ai/zen/go/v1'],
    [ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai-responses', 'https://opencode.ai/zen/go/v1'],
    [ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'anthropic-messages', 'https://opencode.ai/zen/go'],
  ] as const)(
    'keeps OpenCode Go conversations on the bundled %s route',
    async (endpointType, api, baseUrl) => {
      const preset = providerRegistryService.loadProviders().find(({ id }) => id === 'opencode');
      if (!preset) throw new Error('Missing OpenCode provider preset');
      const provider = {
        ...makeProvider(endpointType, baseUrl, ''),
        id: 'opencode',
        presetProviderId: 'opencode',
        endpointConfigs: buildRuntimeEndpointConfigs(preset.endpointConfigs),
      };
      mockGetProviderById.mockResolvedValue(provider);
      mockGetModelById.mockResolvedValue(makeModel(endpointType, { providerId: provider.id }));

      const resolution = await resolver.resolveModel(
        { modelId: 'test-model', providerId: provider.id },
        {},
        'conversation-session',
      );

      expect(resolution.model).toMatchObject({
        api,
        baseUrl,
        headers: {
          'User-Agent': 'CherryStudioMobile/1.0',
          'x-opencode-session': 'conversation-session',
        },
      });
      expect(mockBindPiStream).toHaveBeenLastCalledWith(
        expect.objectContaining({ api }),
        expect.objectContaining({
          apiKey: 'secret-key',
          headers: resolution.model.headers,
        }),
      );
    },
  );

  test.each<{
    label: string;
    model?: Partial<Model>;
    provider?: Partial<Provider>;
    endpoint?: EndpointType;
    required: boolean;
  }>([
    {
      label: 'custom relay with a DeepSeek model id',
      model: { modelId: 'deepseek-reasoner' },
      required: true,
    },
    {
      label: 'New API relay with a DeepSeek wire id',
      model: { apiModelId: 'deepseek-flash' },
      provider: { presetProviderId: 'new-api' },
      required: true,
    },
    {
      label: 'normalized and namespaced DeepSeek ids',
      model: { modelId: 'deepseek-v4-1-flash', apiModelId: 'vendor/DeepSeek-V4.1-Flash:free' },
      required: true,
    },
    {
      label: 'namespaced DeepSeek wire id only',
      model: { apiModelId: 'deepseek-ai/DeepSeek-Reasoner' },
      required: true,
    },
    { label: 'DeepSeek display name', model: { name: 'DeepSeek Flash' }, required: true },
    { label: 'non-DeepSeek reasoning model', model: { apiModelId: 'qwen3' }, required: false },
    {
      label: 'OpenRouter provider id',
      model: { apiModelId: 'deepseek/deepseek-reasoner' },
      provider: { id: 'openrouter' },
      required: false,
    },
    {
      label: 'OpenRouter preset',
      model: { modelId: 'deepseek-flash' },
      provider: { presetProviderId: 'openrouter' },
      required: false,
    },
    {
      label: 'OpenRouter host',
      model: { apiModelId: 'deepseek/deepseek-reasoner' },
      required: false,
      provider: {
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: {
            adapterFamily: 'openai-compatible',
            baseUrl: 'https://openrouter.ai/api/v1',
          },
        },
      },
    },
    {
      label: 'DeepSeek Responses',
      endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      model: { modelId: 'deepseek-flash' },
      required: false,
    },
    {
      label: 'DeepSeek Anthropic',
      endpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      model: { modelId: 'deepseek-flash' },
      required: false,
    },
  ])(
    'sets assistant reasoning compatibility only for DeepSeek completions: $label',
    async ({ model, provider, endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, required }) => {
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://relay.example.test/v1', 'openai-compatible'),
        ...provider,
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint, model));

      const resolution = await resolve(resolver);

      if (required) {
        expect(resolution.model.compat).toHaveProperty(
          'requiresReasoningContentOnAssistantMessages',
          true,
        );
      } else {
        expect(resolution.model.compat ?? {}).not.toHaveProperty(
          'requiresReasoningContentOnAssistantMessages',
        );
      }
    },
  );

  test.each([
    [
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'api.anthropic.com',
      'claude-sonnet-5-5',
      { supportsMidConvoSystemMessages: true, supportsMidConvoToolChanges: true },
    ],
    [
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'api.openai.com',
      'gpt-5.1',
      { supportsOpenAIGrammarTools: true, supportsDeveloperRole: false },
    ],
    [ENDPOINT_TYPE.OPENAI_RESPONSES, 'api.x.ai', 'grok-4.7', { supportsLongCacheRetention: false }],
    [
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'api.kimi.com',
      'kimi-for-coding',
      { supportsMidConvoToolAdditions: true, supportsDeveloperRole: false },
    ],
    [
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'api.deepseek.com',
      'deepseek-flash',
      {
        supportsMidConvoSystemMessages: true,
        requiresReasoningContentOnAssistantMessages: true,
      },
    ],
  ] as const)(
    'inherits verified %s cache and tool compatibility from %s by wire id',
    async (endpoint, host, apiModelId, compat) => {
      mockGetProviderById.mockResolvedValue(
        makeProvider(
          endpoint,
          'https://' + host + (host === 'api.kimi.com' ? '/coding/v1' : ''),
          'openai-compatible',
        ),
      );
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId }));
      const resolved = (await resolve(resolver)).model.compat;
      expect(resolved).toMatchObject(compat);
      expect(resolved).not.toHaveProperty('allowedFallbackModels');
      expect(resolved).not.toHaveProperty('forceAdaptiveThinking');
      expect(resolved).not.toHaveProperty('supportsMidConvoEffort');
      expect(mockResolveApiKey).toHaveBeenCalledWith('test-provider', undefined, {
        affinityKey: 'session-1',
      });
    },
  );

  test.each(['api.kimi.com.proxy.test', 'relay.test'])(
    'does not trust a Kimi model name on %s',
    async (host) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      mockGetProviderById.mockResolvedValue(
        makeProvider(endpoint, 'https://' + host, 'openai-compatible'),
      );
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: 'kimi-for-coding' }));
      expect((await resolve(resolver)).model.compat).not.toHaveProperty(
        'supportsMidConvoToolAdditions',
      );
    },
  );

  test.each([ENDPOINT_TYPE.OPENAI_RESPONSES, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS])(
    'keeps system updates inline only for flash wire models on the official DeepSeek %s endpoint',
    async (endpoint) => {
      for (const { baseUrl, apiModelId, modelId, inline } of [
        {
          baseUrl: 'https://api.deepseek.com/v1',
          apiModelId: 'deepseek-flash',
          modelId: 'custom-flash',
          inline: true,
        },
        {
          baseUrl: 'https://api.deepseek.com/v1',
          apiModelId: 'deepseek-v4-flash',
          modelId: 'deepseek-v4-flash',
          inline: true,
        },
        {
          baseUrl: 'https://api.deepseek.com/v1',
          apiModelId: 'deepseek-v4-pro',
          modelId: 'deepseek-flash',
          inline: false,
        },
        {
          baseUrl: 'https://relay.example.test/v1',
          apiModelId: 'deepseek-flash',
          modelId: 'deepseek-flash',
          inline: false,
        },
      ]) {
        mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId, modelId }));
        mockGetProviderById.mockResolvedValue(makeProvider(endpoint, baseUrl, 'openai-compatible'));
        const resolution = await resolve(resolver);
        if (inline) {
          expect(resolution.model.compat).toMatchObject({ supportsMidConvoSystemMessages: true });
        } else {
          expect(resolution.model.compat).not.toHaveProperty('supportsMidConvoSystemMessages');
        }
      }
    },
  );

  test.each(CASES)(
    'normalizes DeepSeek responses on the configured $api route',
    async (testCase) => {
      mockGetProviderById.mockResolvedValue(
        makeProvider(testCase.endpointType, testCase.baseUrl, testCase.adapterFamily),
      );
      mockGetModelById.mockResolvedValue(
        makeModel(testCase.endpointType, { name: 'DeepSeek V4.1 Flash' }),
      );
      const resolution = await resolve(resolver, {});
      const source = new AssistantMessageEventStream();
      const response: AssistantMessage = {
        role: 'assistant',
        api: testCase.api,
        provider: 'test-provider',
        model: resolution.model.id,
        timestamp: 1,
        stopReason: 'stop',
        content: [
          {
            type: 'text',
            text: '<｜DSML｜tool_calls><｜DSML｜invoke name="lookup"></｜DSML｜invoke></｜DSML｜tool_calls>',
          },
        ],
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      source.push({ type: 'done', reason: 'stop', message: response });
      mockBoundStreamFn.mockReturnValueOnce(source);
      const stream = await resolution.streamFn(
        resolution.model,
        normalizeContext({ messages: [] }),
      );
      expect(await stream.result()).toMatchObject({
        stopReason: 'toolUse',
        content: [
          { type: 'text', text: '' },
          expect.objectContaining({ type: 'toolCall', name: 'lookup', arguments: {} }),
        ],
      });
    },
  );

  test('keeps the independent input cap separate from the default output reservation', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const model = makeModel(endpoint, {
      contextWindow: 128_000,
      maxInputTokens: 120_000,
      maxOutputTokens: 32_000,
    });
    mockGetProviderById.mockResolvedValue(
      makeProvider(endpoint, 'https://chat.test/v1', 'openai-compatible'),
    );
    mockGetModelById.mockResolvedValue(model);

    const resolution = await resolve(resolver, { maxOutputTokens: 1024 });

    expect(toPiModelPreflight(model).maxInputTokens).toBe(120_000);
    expect(resolution.maxInputTokens).toBe(120_000);
    expect(resolution.model.contextWindow).toBe(128_000);
    expect(resolution.model.maxTokens).toBe(32_000);
  });

  test.each([
    ['openai-compatible', 'o1', 'max_completion_tokens'],
    ['openai-compatible', 'o3-mini', 'max_completion_tokens'],
    ['openai-compatible', 'o4-mini', 'max_completion_tokens'],
    ['openai-compatible', 'gpt-5.2', 'max_completion_tokens'],
    ['openai-compatible', 'gpt-6.1-sol', 'max_completion_tokens'],
    ['openai-compatible', 'openai/gpt-6.1-sol', 'max_completion_tokens'],
    ['openai-compatible', 'openai:gpt-6.1-sol', 'max_completion_tokens'],
    ['openai-compatible', 'external/OpenAI:GPT-5.2', 'max_completion_tokens'],
    ['openai-compatible', 'openai/gpt-5.2:free', 'max_completion_tokens'],
    ['openai-compatible', 'gpt-5-chat-latest', 'max_tokens'],
    ['openai-compatible', 'openai:gpt-5-chat-latest', 'max_tokens'],
    ['openai-compatible', 'gpt-4o', 'max_tokens'],
    ['openai-compatible', 'gpt-oss:120b', 'max_tokens'],
    ['openai-compatible', 'deepseek-r1', 'max_tokens'],
    ['openai', 'gpt-4o', 'max_completion_tokens'],
  ] as const)(
    'serializes %s output limits for %s as %s',
    async (adapterFamily, modelId, expectedField) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      mockGetProviderById.mockResolvedValue(
        makeProvider(endpoint, 'https://chat.test/v1', adapterFamily),
      );
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, { apiModelId: modelId, contextWindow: 128_000 }),
      );

      for (const maxOutputTokens of [undefined, 1024]) {
        const resolution = await resolve(resolver, { maxOutputTokens });
        const binding = mockBindPiStream.mock.calls.at(-1)![1];
        const model = { ...resolution.model, api: 'openai-completions' as const };
        let body = '';
        const result = await streamOpenaiCompletions(
          model,
          normalizeContext({
            messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
          }),
          {
            apiKey: 'fixture',
            maxTokens: binding.maxTokens,
            maxRetries: 0,
            fetch: async (_url, init) => {
              body = String(init?.body);
              const event = {
                id: 'fixture',
                object: 'chat.completion.chunk',
                created: 1,
                model: modelId,
                choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }],
              };
              return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
                headers: { 'content-type': 'text/event-stream' },
              });
            },
          },
        ).result();

        const request = JSON.parse(body);
        expect(result.stopReason).toBe('stop');
        expect(request).toMatchObject({
          model: modelId,
          [expectedField]: maxOutputTokens ?? 4096,
        });
        expect(request).not.toHaveProperty(
          expectedField === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens',
        );
      }
    },
  );

  test.each([
    [1_048_576, 1_048_576, undefined, 65_536],
    [1_048_576, 1_048_576, 131_072, 131_072],
    [64_000, 1_048_576, undefined, 64_000],
    [32_000, 128_000, undefined, 32_000],
  ])(
    'serializes pinned SDK output reservation %i/%i with explicit %s',
    async (ceiling, window, explicit, expected) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      mockGetProviderById.mockResolvedValue(
        makeProvider(endpoint, 'https://openrouter.ai/api/v1', 'openai-compatible'),
      );
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, {
          apiModelId: 'gemini-4-argon',
          contextWindow: window,
          maxOutputTokens: ceiling,
        }),
      );
      const resolution = await resolve(resolver, { maxOutputTokens: explicit });
      const binding = mockBindPiStream.mock.calls.at(-1)![1];
      const model = {
        ...resolution.model,
        api: 'openai-completions' as const,
        reasoning: false,
        compat: { maxTokensField: 'max_tokens' as const },
      };
      const context = normalizeContext({
        messages: [
          {
            role: 'user' as const,
            content: ceiling >= window ? 'x'.repeat(397_190) : 'Hello',
            timestamp: 1,
          },
        ],
      });
      const capture = async (maxTokens: number | undefined) => {
        let body = '';
        const result = await streamOpenaiCompletions(model, context, {
          apiKey: 'fixture',
          maxTokens,
          maxRetries: 0,
          fetch: async (_url, init) => {
            body = String(init?.body);
            const event = {
              id: 'fixture',
              object: 'chat.completion.chunk',
              created: 1,
              model: model.id,
              choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }],
            };
            return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
              headers: { 'content-type': 'text/event-stream' },
            });
          },
        }).result();
        expect(result.stopReason).toBe('stop');
        return body;
      };
      const body = await capture(binding.maxTokens);
      expect(JSON.parse(body)).toHaveProperty('max_tokens', expected);
      expect(resolution.model.maxTokens).toBe(ceiling);
      if (ceiling < window) {
        // The old resolver supplied the capability directly; compare the entire serialized request.
        expect(body).toBe(await capture(ceiling));
      }
    },
  );

  test.each([
    [CASES[0], true, true],
    [CASES[0], false, false],
    [CASES[1], true, false],
  ] as const)(
    'advertises and binds inline PDF input for %j with image input %s (supported: %s)',
    async ({ endpointType, baseUrl, adapterFamily }, acceptsImages, supported) => {
      mockGetProviderById.mockResolvedValue(makeProvider(endpointType, baseUrl, adapterFamily));
      const model = makeModel(endpointType, {
        capabilities: acceptsImages ? [MODEL_CAPABILITY.IMAGE_RECOGNITION] : [],
      });
      mockGetModelById.mockResolvedValue(model);

      const preflight = await resolver.preflightModel({
        providerId: model.providerId,
        modelId: model.modelId,
      });
      await resolve(resolver);
      expect(preflight.supportsInlinePdf ?? false).toBe(supported);
      expect(Boolean(mockBindPiStream.mock.calls.at(-1)?.[1].readResponsesPdf)).toBe(supported);
    },
  );

  test('preserves input capacity and the output capability when both span the full context', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
    const model = makeModel(endpoint, {
      apiModelId: 'grok-4.5',
      contextWindow: 500_000,
      maxOutputTokens: 500_000,
    });
    mockGetProviderById.mockResolvedValue(
      makeProvider(endpoint, 'https://api.x.ai/v1', 'xai-responses'),
    );
    mockGetModelById.mockResolvedValue(model);

    const preflight = await resolver.preflightModel({
      providerId: 'test-provider',
      modelId: model.modelId,
    });
    const resolution = await resolve(resolver);

    expect(preflight).toMatchObject({
      contextWindow: 500_000,
      maxInputTokens: 500_000,
      maxOutputTokens: 500_000,
    });
    expect(resolution.model.maxTokens).toBe(500_000);
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ maxTokens: 65_536 }),
    );
    const binding = mockBindPiStream.mock.calls.at(-1)![1];
    const shortRequest = buildBaseOptions(
      resolution.model,
      normalizeContext({
        messages: [{ role: 'user', content: '测试', timestamp: 1 }],
      }),
      { maxTokens: binding.maxTokens },
    );
    const longerRequest = buildBaseOptions(
      resolution.model,
      normalizeContext({
        messages: [{ role: 'user', content: 'x'.repeat(100_000), timestamp: 1 }],
      }),
      { maxTokens: binding.maxTokens },
    );
    expect(shortRequest.maxTokens).toBe(65_536);
    expect(longerRequest.maxTokens).toBe(65_536);
  });

  test.each([{ id: 'perplexity' }, { id: 'copied-perplexity', presetProviderId: 'perplexity' }])(
    'preserves the Perplexity API root for $id',
    async (identity) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://api.perplexity.ai/', 'openai-compatible'),
        ...identity,
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint));

      const resolution = await resolve(resolver);
      expect(resolution.model.baseUrl).toBe('https://api.perplexity.ai');
    },
  );

  test('uses endpoint usage declarations and preserves the materialized effort vocabulary', async () => {
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'https://proxy.test/v1',
      'openai-compatible',
    );
    provider.apiFeatures.streamOptions = true;
    provider.endpointConfigs![ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]!.dialect = {
      streamOptions: false,
    };
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS));

    const resolution = await resolve(resolver, { reasoningEffort: 'auto' });
    expect(resolution.model.compat).toMatchObject({
      supportsUsageInStreaming: false,
      maxTokensField: 'max_tokens',
    });
    const parameters = mockBindPiStream.mock.calls[0][1].requestParameters;
    expect(parameters?.selection).toBe('auto');
    expect(parameters?.model.reasoning?.selectableEfforts).toEqual(['high']);
    expect(parameters?.profile.effort?.operations).toContainEqual({
      target: 'reasoningEffort',
      value: { source: 'effort' },
    });
  });

  test('preflights image input from the model registry without selecting credentials', async () => {
    mockGetProviderById.mockResolvedValue(
      makeProvider(ENDPOINT_TYPE.OPENAI_RESPONSES, 'https://responses.test', 'openai'),
    );
    mockGetModelById.mockResolvedValue(
      makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, {
        capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.FUNCTION_CALL],
      }),
    );

    await expect(
      resolver.preflightModel({ modelId: 'test-model', providerId: 'test-provider' }),
    ).resolves.toMatchObject({
      contextWindow: 128_000,
      inputModalities: ['text', 'image'],
      maxInputTokens: 128_000,
      maxOutputTokens: 4_096,
      supportsTools: true,
    });
    expect(mockResolveApiKey).not.toHaveBeenCalled();
    expect(mockBindPiStream).not.toHaveBeenCalled();
  });

  test('infers image preflight from inputModalities without widening inline PDF support', () => {
    const modalityOnly = makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, {
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: ['text', 'image'],
    });
    const preflight = toPiModelPreflight(modalityOnly, 'openai-responses');
    expect(preflight.inputModalities).toEqual(['text', 'image']);
    expect(preflight.supportsInlinePdf).toBeUndefined();

    const explicitlyDisabled = makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, {
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
      inputModalities: ['text'],
    });
    expect(toPiModelPreflight(explicitlyDisabled, 'openai-responses').inputModalities).toEqual([
      'text',
    ]);
  });

  test.each([
    ['openai', ENDPOINT_TYPE.OPENAI_RESPONSES, true],
    [null, ENDPOINT_TYPE.OPENAI_RESPONSES, false],
    ['openai', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, false],
  ] as const)(
    'gates native search by trusted identity %s and actual endpoint %s',
    async (presetProviderId, endpoint, search) => {
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://copied.test', 'openai'),
        presetProviderId,
      });
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, { apiModelId: 'gpt-4.1', modelId: 'gpt-4.1' }),
      );
      expect((await resolve(resolver)).nativeWebTools).toMatchObject({ search, fetch: false });
    },
  );

  describe.each(['gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.2-sol'] as const)(
    '%s web tools',
    (modelId) => {
      test.each([
        ['openai', ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai', 'openai-responses', true],
        ['openai', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'openai', 'openai-completions', false],
        [
          'generic',
          ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
          'openai-compatible',
          'openai-completions',
          false,
        ],
        [
          'openai-codex',
          ENDPOINT_TYPE.OPENAI_RESPONSES,
          'openai-codex',
          'openai-codex-responses',
          false,
        ],
        ['cherryin', ENDPOINT_TYPE.OPENAI_RESPONSES, 'cherryin', 'openai-responses', false],
      ] as const)(
        'supports function tools for %s over %s (%s) with %s, native search: %s',
        async (providerId, endpoint, adapterFamily, api, search) => {
          const isCodex = providerId === 'openai-codex';
          const baseUrl = isCodex ? 'https://chatgpt.com/backend-api' : 'https://api.test';
          const provider = makeProvider(endpoint, baseUrl, adapterFamily);
          provider.id = providerId;
          if (isCodex) {
            provider.authMethods = ['oauth'];
            resolver = createPiModelResolver({
              resolveAuth: async () => ({
                id: 'openai-codex',
                auth: { apiKey: 'oauth-access' },
                availableModelIds: [modelId],
              }),
            });
            jest
              .spyOn(piOAuthModels, 'resolveOAuthPiModel')
              .mockResolvedValueOnce(OPENAI_CODEX_MODELS[modelId]);
          }
          mockGetProviderById.mockResolvedValue(provider);
          mockGetModelById.mockResolvedValue(
            makeModel(endpoint, {
              apiModelId: modelId,
              id: `${providerId}::${modelId}`,
              modelId,
              providerId,
            }),
          );
          const reference = { modelId, providerId };
          const nativeWebTools = {
            search,
            fetch: false,
            functionToolMixing: search,
            ...(search ? { dialect: 'openai-responses' } : {}),
          };

          await expect(resolver.nativeWebTools?.(reference, {})).resolves.toEqual(nativeWebTools);
          const resolved = await resolver.resolveModel(reference, {}, 'session-1');
          expect(resolved).toMatchObject({
            model: { api },
            supportsTools: true,
          });
          expect(resolved.nativeWebTools).toEqual(nativeWebTools);
        },
      );
    },
  );

  test('answers native web support for a configuration without selecting a key', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
    mockGetProviderById.mockResolvedValue({
      ...makeProvider(endpoint, 'https://openai.test', 'openai'),
      presetProviderId: 'openai',
    });
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, { apiModelId: 'gpt-5', modelId: 'gpt-5', presetModelId: 'gpt-5' }),
    );
    const model = { modelId: 'test-model', providerId: 'test-provider' };
    mockResolveApiKey.mockClear();
    expect(await resolver.nativeWebTools?.(model, {})).toEqual({
      search: true,
      fetch: false,
      functionToolMixing: true,
      dialect: 'openai-responses',
    });
    expect((await resolver.nativeWebTools?.(model, { reasoningEffort: 'minimal' }))?.search).toBe(
      false,
    );
    expect(mockResolveApiKey).not.toHaveBeenCalled();
  });

  test.each([
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'deepseek-chat', 'openai-compatible'],
    [ENDPOINT_TYPE.OPENAI_RESPONSES, 'deepseek-responses', 'openai'],
    [ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'deepseek-messages', 'anthropic'],
  ] as const)(
    'keeps DeepSeek Flash native web tools exclusive of client functions on %s',
    async (endpoint, dialect, family) => {
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(
          endpoint,
          endpoint === ENDPOINT_TYPE.ANTHROPIC_MESSAGES
            ? 'https://api.deepseek.com/anthropic'
            : 'https://api.deepseek.com',
          family,
        ),
        id: 'deepseek',
      });
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, { apiModelId: 'deepseek-flash', modelId: 'deepseek-flash' }),
      );
      expect(
        await resolver.nativeWebTools?.({ providerId: 'deepseek', modelId: 'deepseek-flash' }, {}),
      ).toEqual({
        dialect,
        search: true,
        fetch: true,
        functionToolMixing: false,
        failureGroup: 'web:deepseek',
      });
      expect(mockResolveApiKey).not.toHaveBeenCalled();
    },
  );

  test('disables native web function-tool mixing on Vertex while preserving it on Gemini 3 AI Studio', async () => {
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, {
        apiModelId: 'gemini-3-flash-preview',
        modelId: 'gemini-3-flash-preview',
      }),
    );

    mockGetProviderById.mockResolvedValue({
      ...makeProvider(endpoint, 'https://aiplatform.googleapis.com', 'google-vertex'),
      authType: 'iam-gcp',
      authMethods: ['iam-gcp'],
      presetProviderId: 'vertexai',
    });
    expect(
      await resolver.nativeWebTools?.(
        { modelId: 'gemini-3-flash-preview', providerId: 'test-provider' },
        {},
      ),
    ).toEqual({
      search: true,
      fetch: true,
      functionToolMixing: false,
      dialect: 'google',
    });

    mockGetProviderById.mockResolvedValue({
      ...makeProvider(endpoint, 'https://gemini.test', 'gemini'),
      presetProviderId: 'gemini',
    });
    expect(
      await resolver.nativeWebTools?.(
        { modelId: 'gemini-3-flash-preview', providerId: 'test-provider' },
        {},
      ),
    ).toEqual({
      search: true,
      fetch: true,
      functionToolMixing: true,
      dialect: 'google',
    });
  });

  test('preserves ultra thinking support on openai-codex OAuth models declared with ultra in the registry', async () => {
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'https://chatgpt.com/backend-api',
      'openai-codex',
    );
    provider.id = 'openai-codex';
    provider.presetProviderId = 'openai-codex';
    provider.authMethods = ['oauth'];
    mockGetProviderById.mockResolvedValue(provider);
    resolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'openai-codex',
        auth: { apiKey: 'oauth-access' },
        availableModelIds: ['gpt-6-sol', 'gpt-6-luna'],
      }),
    });

    const solOAuthModel = OPENAI_CODEX_MODELS['gpt-6-sol'];
    jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce(solOAuthModel);
    mockGetModelById.mockResolvedValue(
      makeModel(undefined, {
        apiModelId: 'gpt-6-sol',
        endpointTypes: undefined,
        id: 'openai-codex::gpt-6-sol',
        modelId: 'gpt-6-sol',
        presetModelId: 'gpt-6-sol',
        providerId: 'openai-codex',
        reasoning: undefined,
      }),
    );
    const solResolution = await resolver.resolveModel(
      { modelId: 'gpt-6-sol', providerId: 'openai-codex' },
      { reasoningEffort: 'ultra' },
      'session-1',
    );
    expect(solResolution.model.thinkingLevelMap?.ultra).toBe('ultra');
    expect(clampThinkingLevel(solResolution.model, 'ultra')).toBe('ultra');

    const lunaOAuthModel = OPENAI_CODEX_MODELS['gpt-6-luna'];
    jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce(lunaOAuthModel);
    mockGetModelById.mockResolvedValue(
      makeModel(undefined, {
        apiModelId: 'gpt-6-luna',
        endpointTypes: undefined,
        id: 'openai-codex::gpt-6-luna',
        modelId: 'gpt-6-luna',
        presetModelId: 'gpt-6-luna',
        providerId: 'openai-codex',
        reasoning: undefined,
      }),
    );
    const lunaResolution = await resolver.resolveModel(
      { modelId: 'gpt-6-luna', providerId: 'openai-codex' },
      { reasoningEffort: 'ultra' },
      'session-1',
    );
    expect(lunaResolution.model.thinkingLevelMap?.ultra).toBeUndefined();
    expect(clampThinkingLevel(lunaResolution.model, 'ultra')).toBe('max');
  });

  test.each([
    [
      'openai',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://api.openai.com',
      'web:openai',
    ],
    [
      'openai',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://api.openai.com/v1',
      'web:openai',
    ],
    [
      'openai',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://api.openai.com/proxy',
      undefined,
    ],
    [
      'openai',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://api.openai.com#',
      undefined,
    ],
    [
      'openai',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://api.openai.com?x=1',
      undefined,
    ],
    [
      'anthropic',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'claude-sonnet-4-5',
      'anthropic',
      'https://api.anthropic.com',
      'web:anthropic',
    ],
    [
      'gemini',
      ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      'gemini-3-flash-preview',
      'gemini',
      'https://generativelanguage.googleapis.com',
      'web:gemini',
    ],
    [
      'deepseek',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'deepseek-v4-pro',
      'anthropic',
      'https://api.deepseek.com/anthropic',
      'web:deepseek',
    ],
    [
      'deepseek',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'deepseek-v4-pro',
      'anthropic',
      'https://api.deepseek.com/other',
      undefined,
    ],
    [
      'deepseek',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'deepseek-v4-pro',
      'anthropic',
      'https://api.deepseek.com',
      undefined,
    ],
    [
      'cherryin',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'openai/gpt-5',
      'openai',
      'https://open.cherryin.net',
      undefined,
    ],
    [
      'openrouter',
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'vendor/any-model',
      'openai-compatible',
      'https://openrouter.ai/api/v1/',
      undefined,
    ],
    [
      'aihubmix',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://aihubmix.com/v1',
      undefined,
    ],
    [
      'poe',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'gpt-5',
      'openai',
      'https://api.poe.com/v1/',
      undefined,
    ],
    [
      'zai',
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'glm-5-4',
      'openai-compatible',
      'https://api.z.ai/api/paas/v4/',
      'web:zai',
    ],
  ] as const)(
    'identifies native web services only on the full official %s %s endpoint (%s %s %s)',
    async (id, endpoint, modelId, family, url, failureGroup) => {
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, url, family),
        presetProviderId: id,
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: modelId, modelId }));
      const native = await resolver.nativeWebTools?.({ providerId: 'test-provider', modelId }, {});
      expect(native?.search).toBe(true);
      expect(native?.failureGroup).toBe(failureGroup);
      if (failureGroup === 'web:deepseek') {
        expect(native).toEqual({
          search: true,
          fetch: false,
          functionToolMixing: true,
          dialect: 'anthropic',
          failureGroup,
        });
      }
    },
  );

  test('resolves seeded zai provider native web search with the zhipu dialect and web:zai failure group', async () => {
    const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    mockGetProviderById.mockResolvedValue({
      ...makeProvider(endpoint, 'https://api.z.ai/api/paas/v4/', 'openai-compatible'),
      id: 'zai',
      presetProviderId: 'zhipu',
    });
    mockGetModelById.mockResolvedValue(
      makeModel(endpoint, { apiModelId: 'glm-5-4', modelId: 'glm-5-4' }),
    );

    expect(
      await resolver.nativeWebTools?.({ providerId: 'zai', modelId: 'glm-5-4' }, {}),
    ).toMatchObject({
      search: true,
      fetch: false,
      dialect: 'zhipu',
      failureGroup: 'web:zai',
    });
  });

  test.each([
    ['gemini-3-flash-preview', true],
    ['gemini-2.5-flash', false],
  ])('mixes Gemini native tools with functions only from Gemini 3: %s', async (id, mixing) => {
    const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    mockGetProviderById.mockResolvedValue({
      ...makeProvider(endpoint, 'https://gemini.test', 'gemini'),
      presetProviderId: 'gemini',
    });
    mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: id, modelId: id }));
    expect((await resolve(resolver)).nativeWebTools).toEqual({
      search: true,
      fetch: true,
      functionToolMixing: mixing,
      dialect: 'google',
    });
  });

  test.each([
    ['anthropic', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'claude-sonnet-4-5', 'anthropic', true],
    ['openai', ENDPOINT_TYPE.OPENAI_RESPONSES, 'gpt-6.1-terra', 'openai-responses', false],
    ['deepseek', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'deepseek-v4-pro', 'anthropic', false],
    // DeepSeek ignores the tool on Responses, so that endpoint keeps the external service.
    ['deepseek', ENDPOINT_TYPE.OPENAI_RESPONSES, 'deepseek-v4-pro', undefined, false],
    ['grok', ENDPOINT_TYPE.OPENAI_RESPONSES, 'grok-4-1-fast', 'xai', false],
    ['poe', ENDPOINT_TYPE.OPENAI_RESPONSES, 'gpt-5', 'openai-preview', false],
    ['doubao', ENDPOINT_TYPE.OPENAI_RESPONSES, 'doubao-seed-2-0-pro', 'openai-responses', false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_RESPONSES, 'qwen3-max', 'dashscope-responses', true],
    ['dashscope', ENDPOINT_TYPE.OPENAI_RESPONSES, 'qwen-plus', undefined, false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'qwen-plus', 'dashscope', true],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'qwen-turbo', 'dashscope', false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'qwen3-max', 'dashscope', true],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'qwen3.8-max', 'dashscope', false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_RESPONSES, 'qwen3.8-max', 'dashscope-responses', true],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'glm-5-2', undefined, false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'kimi-k3', undefined, false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_RESPONSES, 'glm-5.2', 'dashscope-responses', false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_RESPONSES, 'kimi-k3', 'dashscope-responses', false],
    ['dashscope', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'qwen3.8-flash', 'qwen-anthropic', true],
    ['dashscope', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'qwen-plus', undefined, false],
    ['dashscope', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'deepseek-v4-flash', undefined, false],
    [
      'dashscope',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'deepseek-v4-flash-0731',
      'qwen-anthropic',
      true,
    ],
    ['qwencloud', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'qwen3.8-flash', 'qwencloud', false],
    ['qwencloud', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'qwen3.8-max-preview', undefined, false],
    ['qwencloud', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'glm-5.2', undefined, false],
    [
      'qwencloud',
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'deepseek-v4.1-flash-1017',
      undefined,
      false,
    ],
    [
      'qwencloud',
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'deepseek-v4.1-flash-1017',
      'openai-responses',
      false,
    ],
    ['qwencloud', ENDPOINT_TYPE.OPENAI_RESPONSES, 'glm-5.2', 'openai-responses', false],
    ['qwencloud', ENDPOINT_TYPE.OPENAI_RESPONSES, 'qwen3.8-flash', undefined, false],
    ['qwencloud', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'qwen3.8-max', 'qwen-anthropic', true],
    ['qwencloud', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'qwen3.8-flash', undefined, false],
    ['qwencloud', ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'deepseek-v4.1-flash', undefined, false],
    [
      'qwencloud',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'deepseek-v4.1-flash-1017',
      'qwen-anthropic',
      true,
    ],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'glm-5-3', undefined, false],
    ['dashscope', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'kimi-k2-5', undefined, false],
    ['zhipu', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'glm-5-2', 'zhipu', false],
    ['openrouter', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'vendor/any-model', 'openrouter', false],
    ['perplexity', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'sonar-pro', 'perplexity', false],
    [
      'cherryin',
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      'anthropic/claude-sonnet-4.5',
      'anthropic',
      true,
    ],
    ['cherryin', ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai/gpt-5', 'openai-responses', false],
    // A host's Chat Completions endpoint has no native tool to pass through.
    ['cherryin', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, 'openai/gpt-5', undefined, false],
  ] as const)(
    'serves %s over %s for %s through the %s adapter',
    async (presetProviderId, endpoint, id, dialect, fetch) => {
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://host.test', 'openai'),
        presetProviderId,
      });
      mockGetModelById.mockResolvedValue(makeModel(endpoint, { apiModelId: id, modelId: id }));
      expect((await resolve(resolver)).nativeWebTools).toMatchObject(
        dialect ? { search: true, fetch, dialect } : { search: false, fetch: false },
      );
    },
  );

  test.each([
    ['openai', 'openai', 'api-key', 'openai-responses'],
    ['azure-openai', 'azure-responses', 'iam-azure', 'openai-preview'],
  ] as const)(
    'gates %s native search using the effort that will be sent',
    async (presetProviderId, family, authType, dialect) => {
      const endpoint = ENDPOINT_TYPE.OPENAI_RESPONSES;
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://openai.test', family),
        authType,
        presetProviderId,
      });
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, { apiModelId: 'gpt-5', modelId: 'gpt-5', presetModelId: 'gpt-5' }),
      );
      const runtimeModel = { modelId: 'test-model', providerId: 'test-provider' };
      expect(
        await resolver.nativeWebTools?.(runtimeModel, { reasoningEffort: 'minimal' }),
      ).toMatchObject({ search: false, dialect });

      // A saved selection is projected to the known high tier when the target has no minimal tier.
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, { apiModelId: 'gpt-5', modelId: 'gpt-5' }),
      );
      expect(
        await resolver.nativeWebTools?.(runtimeModel, { reasoningEffort: 'minimal' }),
      ).toMatchObject({ search: true, dialect });
    },
  );

  test.each([ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, ENDPOINT_TYPE.OPENAI_RESPONSES])(
    'keeps DashScope search available when thinking-dependent fetch is off on %s',
    async (endpoint) => {
      const modelId = 'qwen3-max';
      mockGetProviderById.mockResolvedValue({
        ...makeProvider(endpoint, 'https://dashscope.test', 'openai'),
        presetProviderId: 'dashscope',
      });
      mockGetModelById.mockResolvedValue(
        makeModel(endpoint, {
          apiModelId: modelId,
          modelId,
          presetModelId: modelId,
        }),
      );
      const resolution = await resolve(resolver, { reasoningEffort: 'none' });
      expect(resolution.nativeWebTools).toMatchObject({ search: true, fetch: false });
      expect(resolution.supportsTools).toBe(true);
    },
  );

  test('bounds the independent input limit by the total context window', () => {
    expect(
      toPiModelPreflight(
        makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, {
          contextWindow: 16_000,
          maxInputTokens: 20_000,
          maxOutputTokens: 4_000,
        }),
      ),
    ).toMatchObject({ contextWindow: 16_000, maxInputTokens: 16_000, maxOutputTokens: 4_000 });
  });

  test('uses the existing per-model gateway route', async () => {
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'https://aihubmix.test/v1',
      'aihubmix',
    );
    provider.id = 'aihubmix';
    provider.presetProviderId = 'aihubmix';
    provider.endpointConfigs = {
      ...provider.endpointConfigs,
      [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: {
        adapterFamily: 'aihubmix',
        baseUrl: 'https://aihubmix.test',
      },
    };
    const model = makeModel(undefined, {
      apiModelId: 'claude-sonnet-4-5',
      endpointTypes: undefined,
      id: 'aihubmix::claude-sonnet-4-5',
      modelId: 'claude-sonnet-4-5',
      providerId: 'aihubmix',
    });
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(model);

    const resolution = await resolver.resolveModel(
      { modelId: 'claude-sonnet-4-5', providerId: 'aihubmix' },
      {},
      'session-1',
    );

    expect(resolution.model).toMatchObject({
      api: 'anthropic-messages',
      baseUrl: 'https://aihubmix.test',
    });
  });

  test.each([
    {
      name: 'an unsupported endpoint',
      provider: makeProvider(ENDPOINT_TYPE.OLLAMA_CHAT, 'http://localhost:11434', 'ollama'),
      error: 'does not support the selected endpoint: ollama-chat',
    },
    {
      name: 'a non-standard adapter family',
      provider: makeProvider(
        ENDPOINT_TYPE.OPENAI_RESPONSES,
        'https://azure.test',
        'azure-responses',
      ),
      error: 'does not support provider adapter family: azure-responses',
    },
    {
      name: 'a non-API-key auth type',
      provider: {
        ...makeProvider(ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'https://bedrock.test', 'anthropic'),
        authType: 'iam-aws' as const,
      },
      error: 'does not support provider authentication type: iam-aws',
    },
    {
      name: 'a custom endpoint path',
      provider: makeProvider(
        ENDPOINT_TYPE.OPENAI_RESPONSES,
        'https://responses.test/responses#',
        'openai',
      ),
      error: 'does not support a separate custom endpoint path',
    },
  ])('fails before credential selection for $name', async ({ provider, error }) => {
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(provider.defaultChatEndpoint));

    await expect(resolve(resolver)).rejects.toThrow(error);
    expect(mockResolveApiKey).not.toHaveBeenCalled();
    expect(mockBindPiStream).not.toHaveBeenCalled();
  });

  test('rejects a missing API key before binding the provider stream', async () => {
    mockGetProviderById.mockResolvedValue(
      makeProvider(ENDPOINT_TYPE.OPENAI_RESPONSES, 'https://responses.test', 'openai'),
    );
    mockGetModelById.mockResolvedValue(makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES));
    mockResolveApiKey.mockResolvedValue({
      apiKeySelection: { attribution: 'unknown' },
      value: '',
    });

    await expect(resolve(resolver)).rejects.toMatchObject({
      code: 'invalid_api_key',
      message: expect.stringContaining('requires an API key'),
      name: 'PiModelResolutionError',
      retryable: false,
    });
    expect(mockBindPiStream).not.toHaveBeenCalled();
  });

  test.each(CASES)('resolves a keyless gateway using $endpointType', async (testCase) => {
    const provider = makeProvider(testCase.endpointType, testCase.baseUrl, testCase.adapterFamily);
    provider.authOptional = true;
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(makeModel(testCase.endpointType));
    mockResolveApiKey.mockResolvedValue({
      apiKeySelection: { attribution: 'unknown' },
      value: '',
    });

    const resolution = await resolve(resolver);

    expect(resolution.model).toMatchObject({ api: testCase.api });
    expect(resolution.usageContext.credentialReceipt).toEqual({ attribution: 'unknown' });
    expect(resolution.redactionValues).not.toContain('unused');
    expect(mockBindPiStream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ apiKey: '' }),
    );
  });

  test('does not cap an OAuth model to the 8192 fallback when local maxOutputTokens is missing', async () => {
    const baseOAuthModel = Object.values(OPENAI_CODEX_MODELS)[0];
    const oauthModel = { ...baseOAuthModel, contextWindow: 400_000, maxTokens: 128_000 };
    jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce(oauthModel);
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'https://chatgpt.com/backend-api',
      'openai-codex',
    );
    provider.presetProviderId = 'openai-codex';
    provider.authMethods = ['oauth'];
    mockGetProviderById.mockResolvedValue(provider);
    mockGetModelById.mockResolvedValue(
      makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, {
        apiModelId: oauthModel.id,
        contextWindow: undefined,
        maxOutputTokens: undefined,
      }),
    );
    resolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'openai-codex',
        auth: { apiKey: 'oauth-access' },
        availableModelIds: [oauthModel.id],
      }),
    });

    const resolution = await resolve(resolver);

    expect(resolution.model.maxTokens).toBe(128_000);
    expect(resolution.model.contextWindow).toBe(400_000);
    expect(resolution.configuredMaxOutputTokens).toBe(128_000);
    expect(resolution.maxOutputTokensSource).toBe('catalog');
    expect(resolution.configuredContextWindow).toBe(400_000);
    expect(resolution.contextWindowSource).toBe('catalog');
    expect(mockBindPiStream.mock.calls.at(-1)?.[1].outputLimits).toEqual({
      configuredContextWindow: 400_000,
      contextWindowSource: 'catalog',
      configuredMaxOutputTokens: 128_000,
      maxOutputTokensSource: 'catalog',
      isOpenRouter: false,
      defaultRequestedMaxTokens: undefined,
    });
  });

  test('intersects explicit local configured maxOutputTokens with the OAuth model ceiling', async () => {
    const baseOAuthModel = Object.values(OPENAI_CODEX_MODELS)[0];
    const oauthModel = { ...baseOAuthModel, contextWindow: 400_000, maxTokens: 128_000 };
    jest.spyOn(piOAuthModels, 'resolveOAuthPiModel').mockResolvedValueOnce(oauthModel);
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_RESPONSES,
      'https://chatgpt.com/backend-api',
      'openai-codex',
    );
    provider.presetProviderId = 'openai-codex';
    provider.authMethods = ['oauth'];
    mockGetProviderById.mockResolvedValue(provider);
    mockGetResolvedModelById.mockResolvedValueOnce({
      model: makeModel(ENDPOINT_TYPE.OPENAI_RESPONSES, {
        apiModelId: oauthModel.id,
        contextWindow: 400_000,
        maxOutputTokens: 16_384,
      }),
      limitSources: { contextWindow: 'catalog', maxOutputTokens: 'configured' },
    });
    resolver = createPiModelResolver({
      resolveAuth: async () => ({
        id: 'openai-codex',
        auth: { apiKey: 'oauth-access' },
        availableModelIds: [oauthModel.id],
      }),
    });

    const resolution = await resolve(resolver);

    expect(resolution.model.maxTokens).toBe(16_384);
    expect(resolution.configuredMaxOutputTokens).toBe(16_384);
    expect(resolution.maxOutputTokensSource).toBe('configured');
  });

  test('propagates OpenRouter provenance and unknown limits into binding.outputLimits and preflight', async () => {
    const provider = makeProvider(
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      'https://openrouter.ai/api/v1',
      'openai-compatible',
    );
    provider.id = 'openrouter';
    provider.presetProviderId = 'openrouter';
    mockGetProviderById.mockResolvedValue(provider);
    mockGetResolvedModelById.mockResolvedValueOnce({
      model: makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, {
        providerId: 'openrouter',
        contextWindow: 1_000_000,
        maxOutputTokens: 200_000,
      }),
      limitSources: { contextWindow: 'catalog', maxOutputTokens: 'configured' },
    });

    const resolution = await resolver.resolveModel(
      { modelId: 'test-model', providerId: 'openrouter' },
      {},
      'session-1',
    );

    expect(resolution.isOpenRouter).toBe(true);
    expect(resolution.configuredMaxOutputTokens).toBe(200_000);
    expect(resolution.maxOutputTokensSource).toBe('configured');
    expect(mockBindPiStream.mock.calls.at(-1)?.[1].outputLimits).toEqual({
      configuredContextWindow: 1_000_000,
      contextWindowSource: 'catalog',
      configuredMaxOutputTokens: 200_000,
      maxOutputTokensSource: 'configured',
      isOpenRouter: true,
      defaultRequestedMaxTokens: undefined,
    });

    const unknownPreflight = toPiModelPreflight(
      makeModel(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, {
        contextWindow: undefined,
        maxOutputTokens: undefined,
      }),
    );
    expect(unknownPreflight.contextWindow).toBe(128_000);
    expect(unknownPreflight.maxOutputTokens).toBe(8_192);
    expect(unknownPreflight.configuredContextWindow).toBeUndefined();
    expect(unknownPreflight.configuredMaxOutputTokens).toBeUndefined();
  });

  test.each([
    {
      apiModelId: 'openai/gpt-6.3-astra',
      baseUrl: 'https://open.cherryin.ai/v1',
      emptyCatalog: false,
      endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
      expectedLowPayload: { reasoning: { effort: 'low' } },
      providerId: 'cherryin',
    },
    {
      apiModelId: 'openai/gpt-6.3-astra',
      baseUrl: 'https://openrouter.ai/api/v1',
      emptyCatalog: false,
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      expectedLowPayload: { reasoning: { effort: 'low' } },
      providerId: 'openrouter',
    },
    {
      apiModelId: 'gpt-6.3-astra',
      baseUrl: 'https://relay.example.com/v1',
      emptyCatalog: true,
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      expectedLowPayload: { reasoning_effort: 'low' },
      providerId: 'custom-provider',
    },
    {
      apiModelId: 'gpt-6.3-astra@openai',
      baseUrl: 'https://gateway.example.com/v1',
      emptyCatalog: true,
      endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
      expectedLowPayload: { reasoning: { effort: 'low' } },
      providerId: 'enterprise',
    },
  ])(
    'omits unsupported reasoning.effort=none on $providerId ($apiModelId, emptyCatalog=$emptyCatalog)',
    async ({ apiModelId, baseUrl, emptyCatalog, endpointType, expectedLowPayload, providerId }) => {
      if (emptyCatalog) {
        providerRegistryService.installRemoteSnapshot(
          providerRegistryService.parseRemoteSnapshot({
            models: { version: 'empty-astra-pi-test', models: [] },
            providerModels: { version: 'empty-astra-pi-test', overrides: [] },
          }),
        );
      }

      const adapterFamily =
        endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES ? 'openai-responses' : 'openai-compatible';
      const provider = makeProvider(endpointType, baseUrl, adapterFamily);
      provider.id = providerId;
      mockGetProviderById.mockResolvedValue(provider);

      const [resolvedRegistryModel] = providerRegistryService.resolveModels(providerId, [
        apiModelId,
      ]);
      const model = makeModel(endpointType, {
        ...resolvedRegistryModel,
        apiModelId,
        endpointTypes: [endpointType],
        id: `${providerId}::${apiModelId}`,
        modelId: apiModelId,
        providerId,
      });
      mockGetResolvedModelById.mockResolvedValueOnce({
        limitSources: { contextWindow: 'catalog', maxOutputTokens: 'catalog' },
        model,
      });

      const resolver = createPiModelResolver({
        resolveAuth: async () => undefined,
      });
      await resolver.resolveModel(
        { modelId: apiModelId, providerId },
        { reasoningEffort: 'none' },
        'session-1',
      );

      const requestParameters = mockBindPiStream.mock.calls.at(-1)?.[1].requestParameters;
      expect(requestParameters?.selection).toBe('none');
      expect(requestParameters?.model.reasoning?.selectableEfforts).not.toContain('none');
      expect(requestParameters?.model.reasoning?.selectableEfforts).toEqual(
        expect.arrayContaining(['low', 'medium', 'high', 'xhigh', 'max']),
      );
      const api =
        endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES ? 'openai-responses' : 'openai-completions';
      const payload = applyPiRequestParameters(
        { model: 'mock-id', reasoning: { effort: 'none' }, reasoning_effort: 'none' },
        api,
        requestParameters!,
        undefined,
        undefined,
      );
      expect(payload).not.toHaveProperty('reasoning_effort');
      expect(payload).not.toHaveProperty('reasoningEffort');
      expect(payload).not.toHaveProperty('reasoning');

      const lowPayload = applyPiRequestParameters(
        { model: 'mock-id' },
        api,
        { ...requestParameters!, selection: 'low' },
        undefined,
        undefined,
      );
      expect(lowPayload).toMatchObject(expectedLowPayload);
    },
  );
});

function makeProvider(
  endpointType: EndpointType,
  baseUrl: string,
  adapterFamily: string,
): Provider {
  return {
    apiFeatures: { ...DEFAULT_API_FEATURES },
    apiKeys: [],
    authMethods: ['api-key'],
    authType: 'api-key',
    defaultChatEndpoint: endpointType,
    endpointConfigs: { [endpointType]: { adapterFamily, baseUrl } },
    id: 'test-provider',
    isEnabled: true,
    name: 'Test Provider',
    settings: {
      extraHeaders: {
        'X-Custom': 'custom',
      },
    },
  };
}

function makeModel(endpointType: EndpointType | undefined, overrides: Partial<Model> = {}): Model {
  return {
    apiModelId: 'models/test-model',
    capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.REASONING],
    endpointTypes: endpointType ? [endpointType] : undefined,
    id: 'test-provider::test-model',
    isEnabled: true,
    isHidden: false,
    maxOutputTokens: 4096,
    modelId: 'test-model',
    name: 'Test Model',
    providerId: 'test-provider',
    reasoning: { defaultEffort: 'high', selectableEfforts: ['high'] },
    supportsStreaming: true,
    ...overrides,
  };
}

function resolve(
  resolver: PiRuntimeDependencies,
  options: Parameters<PiRuntimeDependencies['resolveModel']>[1] = {},
) {
  return resolver.resolveModel(
    { modelId: 'test-model', providerId: 'test-provider' },
    options,
    'session-1',
  );
}
