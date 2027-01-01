import {
  ENDPOINT_TYPE,
  MODEL_CAPABILITY,
  REASONING_FORMAT_PROFILES,
  selectFormatWire,
} from '@cherrystudio/provider-registry';
import type {
  AssistantMessage,
  FetchFunction,
  JsonValue,
  Model as PiModel,
} from '@earendil-works/pi-ai';
import { KIMI_CODING_MODELS } from '@earendil-works/pi-ai/providers/kimi-coding.models';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { modelService } from '@/backend/services/providers/modelData';
import { providerService } from '@/backend/services/providers/providerData';
import type { Model } from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { createTraceRecorder } from '../../../../observability/__tests__/_traceRecorder';
import { formatMessageQuote } from '../../../host/turnRuntimeInput';
import { toPiConversation } from '../modelMessages';
import {
  bindPiStream,
  resolvePiApiAdapter,
  type PiLanguageEndpointType,
  type SupportedPiApi,
} from '../piApiAdapters';
import { withPiApiKeyFallback } from '../piApiKeyFallback';
import { piModelPayloadAttributes } from '../piModelDiagnostics';
import { createPiModelResolver } from '../piModelResolver';
import type { PiStreamFn } from '../piModelTypes';
import type { PiProviderDocument } from '../piProviderDocument';
import { emptyAssistantMessage } from '../piStreamEvents';
import { applyPiWebReplay } from '../PiWebResponse';

const mockExpoFetch = jest.fn();

jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockExpoFetch(...args) }));
jest.mock('@/backend/services/providers/modelData', () => ({
  modelService: { getById: jest.fn() },
}));
jest.mock('@/backend/services/providers/providerData', () => ({
  providerService: {
    getByProviderId: jest.fn(),
    resolveApiKey: jest.fn(),
  },
}));

const mockAnthropicStreamSimple = jest.fn();
const mockGoogleStreamSimple = jest.fn();
const mockOpenAiCompletionsStreamSimple = jest.fn();
const mockOpenAiResponsesStreamSimple = jest.fn();
const mockAzureResponsesStreamSimple = jest.fn();

const mockStreamResult = { id: 'stream' };
const mockFetch = jest.fn() as unknown as FetchFunction;
const context = normalizeContext({ messages: [] });
const echoedPdfInput = [{ type: 'input_file', file_data: 'JVBERg==' }];

const CASES: {
  api: SupportedPiApi;
  baseUrl: string;
  endpointType: PiLanguageEndpointType;
  expectedBaseUrl: string;
  expectedFetch: FetchFunction | undefined;
  streamSimple: jest.Mock;
}[] = [
  {
    api: 'openai-responses',
    baseUrl: 'https://api.openai.test',
    endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
    expectedBaseUrl: 'https://api.openai.test/v1',
    expectedFetch: mockFetch,
    streamSimple: mockOpenAiResponsesStreamSimple,
  },
  {
    api: 'openai-completions',
    baseUrl: 'https://api.compat.test',
    endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    expectedBaseUrl: 'https://api.compat.test/v1',
    expectedFetch: mockFetch,
    streamSimple: mockOpenAiCompletionsStreamSimple,
  },
  {
    api: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.test/v1',
    endpointType: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
    expectedBaseUrl: 'https://api.anthropic.test',
    expectedFetch: mockFetch,
    streamSimple: mockAnthropicStreamSimple,
  },
  {
    api: 'google-generative-ai',
    baseUrl: 'https://api.google.test',
    endpointType: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
    expectedBaseUrl: 'https://api.google.test/v1beta',
    expectedFetch: mockFetch,
    streamSimple: mockGoogleStreamSimple,
  },
];

describe('Pi API adapters', () => {
  test.each([ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, ENDPOINT_TYPE.OPENAI_RESPONSES])(
    'respects version suppression for %s',
    (endpoint) => {
      expect(resolvePiApiAdapter(endpoint).formatBaseUrl('https://api.example.com/gateway#')).toBe(
        'https://api.example.com/gateway',
      );
    },
  );
  beforeEach(() => {
    jest.restoreAllMocks();
    for (const testCase of CASES) testCase.streamSimple.mockReturnValue(mockStreamResult);
    jest.mocked(mockFetch).mockReset().mockResolvedValue(new Response(null));
  });

  test('real Responses payload keeps consecutive quoted requests separate across MCP, tools, and image blocks', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES);
    const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
      '@earendil-works/pi-ai/api/openai-responses',
    );
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
    const payloads: Record<string, unknown>[] = [];
    const fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
      payloads.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ error: { message: 'captured' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'test',
      fetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    });
    const model = {
      api: 'openai-responses',
      provider: 'test',
      id: 'model',
      name: 'Model',
      baseUrl: 'https://provider.test/v1',
      input: ['text', 'image'],
      reasoning: false,
      contextWindow: 4096,
      maxTokens: 256,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    } as PiModel<SupportedPiApi>;
    const quoted = (text: string, request: string) =>
      formatMessageQuote(request, [
        { id: 'q', sourceMessageId: '00000000-0000-7000-8000-000000000001', text },
      ]);
    const first = quoted('Snapshot one', 'Request one');
    const second = quoted('Snapshot two', 'Request two');
    const conversation = toPiConversation(
      {
        instructions: '',
        input: [{ type: 'text', text: 'Continue' }],
        history: [
          {
            turnId: 'past',
            messages: [
              {
                role: 'user',
                parts: [
                  { type: 'text', text: first },
                  { type: 'text', text: 'MCP application text' },
                ],
              },
              {
                role: 'user',
                parts: [
                  { type: 'text', text: second },
                  {
                    type: 'file',
                    fileEntryId: 'image',
                    mediaType: 'image/png',
                    uri: 'data:image/png;base64,cGl4ZWxz',
                    name: 'image.png',
                  },
                ],
              },
              {
                role: 'assistant',
                parts: [
                  {
                    type: 'tool-call',
                    toolCallId: 'call',
                    toolRef: { source: 'builtin', capabilityId: 'read_file' },
                    providerName: 'read_file',
                    input: {},
                  },
                  {
                    type: 'tool-result',
                    toolCallId: 'call',
                    output: { value: 'Tool result text', artifacts: [] },
                    isError: false,
                  },
                ],
              },
            ],
          },
        ],
      },
      model,
    );
    const result = await stream(
      model,
      normalizeContext({ messages: [...conversation.history, conversation.prompt] }),
    );
    await result.result();
    expect(payloads).toHaveLength(1);
    const wire = JSON.stringify(payloads[0]);
    expect(wire.match(/> Snapshot (one|two)/g)).toHaveLength(2);
    const blocks = payloads[0].input as {
      role?: string;
      content?: { text?: string; type?: string }[];
    }[];
    const users = blocks.filter((item) => item.role === 'user');
    expect(JSON.stringify(users[0])).toContain(JSON.stringify(first).slice(1, -1));
    expect(JSON.stringify(users[0])).not.toContain('Snapshot two');
    expect(JSON.stringify(users[1])).toContain(JSON.stringify(second).slice(1, -1));
    expect(wire).toContain('MCP application text');
    expect(wire).toContain('Tool result text');
    expect(wire).toContain('data:image/png;base64,cGl4ZWxz');
  });

  test.each([
    ['openai', true],
    ['openai', false],
    ['azure-responses', true],
  ] as const)(
    'the %s Responses wire payload includes managed PDFs alongside text and images (streaming: %s)',
    async (family, shouldStream) => {
      const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES, family);
      const azure = family === 'azure-responses';
      const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
        azure
          ? '@earendil-works/pi-ai/api/azure-openai-responses'
          : '@earendil-works/pi-ai/api/openai-responses',
      );
      jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
      const payloads: Record<string, unknown>[] = [];
      const fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
        payloads.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ error: { message: "Invalid value: 'input_file'." } }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      });
      const fileEntryId = '00000000-0000-7000-8000-000000000001';
      const readResponsesPdf = jest.fn(async ({ fileEntryId: id }: { fileEntryId: string }) =>
        id === fileEntryId ? 'JVBERg==' : undefined,
      );
      const stream = await bindPiStream(adapter, {
        shouldStream,
        apiKey: 'test',
        ...(azure ? { azureApiVersion: '2025-04-01-preview' } : {}),
        fetch,
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
        readResponsesPdf,
      });
      const model: PiModel<SupportedPiApi> = {
        api: adapter.api,
        provider: azure ? 'azure' : 'openai',
        id: 'model',
        name: 'Model',
        baseUrl: azure ? 'https://resource.openai.azure.com/openai' : 'https://provider.test/v1',
        input: ['text', 'image'],
        reasoning: false,
        contextWindow: 4096,
        maxTokens: 256,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
      const pdf = {
        type: 'text-attachment',
        inlinePdf: true,
        fileEntryId,
        revision: 42,
        mediaType: 'application/pdf',
        name: 'scan.pdf',
        text: 'The PDF requires native input.',
        truncated: false,
        trust: 'untrusted-user-content',
        attachmentReport: {
          mode: 'provider-document',
          sourceTruncated: false,
          requestTruncated: false,
        },
      } as const;
      const conversation = toPiConversation(
        {
          instructions: '',
          input: [
            { type: 'text', text: 'Compare these' },
            pdf,
            { type: 'file', mediaType: 'image/png', uri: 'data:image/png;base64,cGl4ZWxz' },
          ],
          history: [
            {
              turnId: 'earlier',
              messages: [
                {
                  role: 'user',
                  parts: [
                    {
                      ...pdf,
                      fileEntryId: '00000000-0000-7000-8000-000000000002',
                      name: 'earlier.pdf',
                    },
                  ],
                },
                { role: 'assistant', parts: [{ type: 'text', text: 'Earlier response' }] },
              ],
            },
          ],
        },
        model,
      );
      const messages = [...conversation.history, conversation.prompt];
      const result = await stream(model, normalizeContext({ messages }));
      const rejected = await result.result();

      expect(readResponsesPdf).toHaveBeenNthCalledWith(
        1,
        { fileEntryId, revision: 42, name: 'scan.pdf' },
        expect.any(Number),
        undefined,
      );
      expect(payloads).toHaveLength(1);
      expect(payloads[0]?.stream).toBe(shouldStream);
      expect(payloads[0]?.input).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: [
              expect.objectContaining({
                type: 'input_text',
                text: expect.stringContaining('earlier.pdf'),
              }),
            ],
          }),
          expect.objectContaining({
            role: 'user',
            content: [
              { type: 'input_text', text: 'Compare these' },
              {
                type: 'input_file',
                filename: 'scan.pdf',
                file_data: 'data:application/pdf;base64,JVBERg==',
              },
              expect.objectContaining({
                type: 'input_image',
                image_url: 'data:image/png;base64,cGl4ZWxz',
              }),
            ],
          }),
        ]),
      );
      expect(payloads[0]?.tools ?? []).toEqual([]);
      expect(rejected.diagnostics?.at(-1)?.error?.code).toBe('attachment_model_unsupported');
      expect(JSON.stringify(payloads[0])).not.toContain('[[cherry-pdf:');
      expect(JSON.stringify(messages)).not.toContain('JVBERg==');
    },
  );

  test.each([400, 422])(
    'redacts echoed PDF bytes from the %s rejection diagnostics',
    async (status) => {
      const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES);
      const uri = 'data:application/pdf;base64,JVBERg==';
      const bareData = 'ZmlsZS1kYXRh';
      const message = `Invalid input_file: ${uri}; file_data="${bareData}"`;
      const body = { error: { message, input: [{ file_data: bareData, echo: uri }] } };
      const bodyText = JSON.stringify(body);
      jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue((model) => {
        const source = new AssistantMessageEventStream();
        source.push({
          type: 'error',
          reason: 'error',
          error: {
            ...emptyAssistantMessage(model),
            stopReason: 'error',
            errorMessage: message,
            diagnostics: [
              {
                type: 'provider_response_failure',
                timestamp: 1,
                error: { message },
                details: { body: status === 400 ? bodyText : body },
              },
              {
                type: 'provider_response_failure',
                timestamp: 2,
                error: { message, stack: `Error: ${message}\n    at provider` },
                details: { status, body: status === 400 ? body : bodyText },
              },
            ],
          },
        });
        source.end();
        return source;
      });
      const stream = await bindPiStream(adapter, {
        shouldStream: true,
        headers: {},
        fetch: mockFetch,
        maxRetries: 0,
        maxTokens: 256,
        readResponsesPdf: async () => 'JVBERg==',
      });
      const part: PiProviderDocument = {
        type: 'text',
        text: 'Attached PDF',
        cherryProviderDocument: {
          fileEntryId: '00000000-0000-7000-8000-000000000001',
          mediaType: 'application/pdf',
          inlinePdfName: 'scan.pdf',
        },
      };
      const model = {
        api: 'openai-responses',
        input: ['text', 'image'],
      } as PiModel<SupportedPiApi>;
      const source = await stream(
        model,
        normalizeContext({ messages: [{ role: 'user', content: [part], timestamp: 1 }] }),
      );
      const result = await source.result();

      expect(result.errorMessage).toBe('Invalid input_file: [REDACTED]; file_data="[REDACTED]"');
      expect(result.diagnostics).toHaveLength(3);
      for (const diagnostic of result.diagnostics ?? []) {
        expect(JSON.stringify(diagnostic)).not.toContain('data:application/pdf;base64,');
        expect(JSON.stringify(diagnostic)).not.toContain('JVBERg==');
        expect(JSON.stringify(diagnostic)).not.toContain(bareData);
      }
      const rejection = result.diagnostics?.at(-1);
      expect(rejection).toMatchObject({
        error: { code: 'attachment_model_unsupported' },
        details: { status, retryable: false },
      });
      const cleanBody = rejection?.details?.body;
      expect(typeof cleanBody).toBe(status === 400 ? 'object' : 'string');
      expect(typeof cleanBody === 'string' ? JSON.parse(cleanBody) : cleanBody).toMatchObject({
        error: { input: [{ file_data: '[REDACTED]', echo: '[REDACTED]' }] },
      });
    },
  );

  test.each<{
    status: number;
    message: string;
    terminalMessage?: string;
    body?: JsonValue;
    shouldStream?: boolean;
    code?: string;
  }>([
    { status: 400, message: 'This model does not accept file input.' },
    { status: 422, message: 'File inputs are disabled.' },
    { status: 400, message: 'File-input is disabled.' },
    { status: 422, message: 'Unexpected parameter: file_data.' },
    { status: 400, message: 'Expected a text block, got input_file.' },
    { status: 422, message: 'This model only accepts text, not PDFs.' },
    { status: 400, message: 'Invalid request', terminalMessage: 'PDF is disabled.' },
    {
      status: 400,
      message: 'Invalid request',
      body: { error: { message: 'Invalid value', param: 'input[0].content[1].file_data' } },
    },
    {
      status: 422,
      message: 'Invalid request',
      body: JSON.stringify({ error: { message: 'File input is disabled' } }),
    },
    { status: 400, message: 'Invalid request', body: { message: 'No file inputs' } },
    { status: 422, message: 'Invalid request', body: { param: 'input_file' } },
    {
      status: 422,
      message: 'Invalid request',
      body: { detail: [{ msg: 'Unexpected field', loc: ['body', 'input', 0, 'file_data'] }] },
    },
    {
      status: 422,
      message: 'Invalid request',
      body: { detail: [{ msg: 'No PDF support', loc: ['body'] }] },
    },
    { status: 400, message: 'Invalid request', body: 'File input unavailable' },
    {
      status: 400,
      message: 'Invalid temperature (data:application/pdf;base64,JVBERg==)',
      body: { input: echoedPdfInput, param: 'temperature' },
      code: 'invalid_request',
    },
    {
      status: 422,
      message: 'This model does not support stream=false.',
      terminalMessage: `Responses API error (422): ${JSON.stringify({ input: echoedPdfInput })}`,
      body: JSON.stringify({ input: echoedPdfInput }),
      shouldStream: false,
      code: 'non_streaming_mode_unsupported',
    },
  ])('classifies $status $message using the provider rejection fields', async (testCase) => {
    const { status, message, terminalMessage = message, body, shouldStream = true } = testCase;
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue((model) => {
      const source = new AssistantMessageEventStream();
      source.push({
        type: 'error',
        reason: 'error',
        error: {
          ...emptyAssistantMessage(model),
          stopReason: 'error',
          errorMessage: terminalMessage,
          diagnostics: [
            {
              type: 'provider_response_failure',
              timestamp: 1,
              error: { code: 'invalid_request', message },
              details: { status, ...(body !== undefined && { body }) },
            },
          ],
        },
      });
      return source;
    });
    const stream = await bindPiStream(adapter, {
      shouldStream,
      headers: {},
      fetch: mockFetch,
      maxRetries: 0,
      maxTokens: 256,
      readResponsesPdf: async () => 'JVBERg==',
    });
    const part: PiProviderDocument = {
      type: 'text',
      text: 'Attached PDF',
      cherryProviderDocument: {
        fileEntryId: '00000000-0000-7000-8000-000000000001',
        mediaType: 'application/pdf',
        inlinePdfName: 'scan.pdf',
      },
    };
    const model = { api: adapter.api, input: ['text', 'image'] } as PiModel<SupportedPiApi>;
    const source = await stream(
      model,
      normalizeContext({ messages: [{ role: 'user', content: [part], timestamp: 1 }] }),
    );

    const result = await source.result();
    expect(result.diagnostics?.at(-1)?.error?.code).toBe(
      testCase.code ?? 'attachment_model_unsupported',
    );
  });

  test.each([
    {
      providerId: 'custom-relay',
      apiModelId: 'deepseek-reasoner',
      baseUrl: 'https://relay.example.test/v1',
      required: true,
    },
    {
      providerId: 'new-api',
      apiModelId: 'deepseek-flash',
      baseUrl: 'https://newapi.example.test/v1',
      required: true,
    },
    {
      providerId: 'custom-relay',
      apiModelId: 'qwen3',
      baseUrl: 'https://relay.example.test/v1',
      required: false,
    },
    {
      providerId: 'openrouter',
      apiModelId: 'deepseek/deepseek-reasoner',
      baseUrl: 'https://relay.example.test/v1',
      required: false,
    },
    {
      providerId: 'custom-openrouter',
      apiModelId: 'deepseek/deepseek-flash',
      baseUrl: 'https://openrouter.ai/api/v1',
      required: false,
    },
  ])(
    'real $providerId $apiModelId payload fills missing assistant reasoning only when required',
    async ({ providerId, apiModelId, baseUrl, required }) => {
      installProviderRegistryTestSnapshot();
      const endpoint = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
      const adapter = resolvePiApiAdapter(endpoint);
      const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
        '@earendil-works/pi-ai/api/openai-completions',
      );
      jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
      const payloads: Record<string, unknown>[] = [];
      mockExpoFetch.mockImplementation(async (_url: unknown, init?: RequestInit) => {
        payloads.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ error: { message: 'captured' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      const provider: Provider = {
        id: providerId,
        name: 'Relay',
        isEnabled: true,
        authType: 'api-key',
        authMethods: ['api-key'],
        apiKeys: [],
        apiFeatures: { ...DEFAULT_API_FEATURES },
        defaultChatEndpoint: endpoint,
        endpointConfigs: { [endpoint]: { adapterFamily: 'openai-compatible', baseUrl } },
        settings: {},
      };
      const model: Model = {
        id: `${providerId}::saved-model`,
        modelId: 'saved-model',
        apiModelId,
        name: 'Saved model',
        providerId,
        isEnabled: true,
        isHidden: false,
        capabilities: [MODEL_CAPABILITY.REASONING, MODEL_CAPABILITY.FUNCTION_CALL],
        endpointTypes: [endpoint],
        reasoning: { defaultEffort: 'high', selectableEfforts: ['high'] },
        supportsStreaming: true,
      };
      jest.mocked(modelService.getById).mockResolvedValue(model);
      jest.mocked(providerService.getByProviderId).mockResolvedValue(provider);
      jest.mocked(providerService.resolveApiKey).mockResolvedValue({
        value: 'test-key',
        apiKeySelection: { attribution: 'unknown' },
      });
      const resolution = await createPiModelResolver().resolveModel(
        { modelId: model.modelId, providerId },
        { reasoningEffort: 'high' },
        'session',
      );
      expect(resolution.model.reasoning).toBe(true);
      const historicalAssistant = emptyAssistantMessage(resolution.model);
      const source = await resolution.streamFn(
        resolution.model,
        normalizeContext({
          systemPrompt: 'Use lookup when needed.',
          tools: [
            {
              name: 'lookup',
              description: 'Look up data',
              parameters: { type: 'object', properties: {} },
            },
          ],
          messages: [
            { role: 'user', content: 'Look up data.', timestamp: 1 },
            { ...historicalAssistant, content: [{ type: 'text', text: 'I will look it up.' }] },
            {
              ...historicalAssistant,
              stopReason: 'toolUse',
              content: [{ type: 'toolCall', id: 'call', name: 'lookup', arguments: {} }],
            },
            {
              role: 'toolResult',
              toolCallId: 'call',
              toolName: 'lookup',
              content: [{ type: 'text', text: 'Found' }],
              isError: false,
              timestamp: 2,
            },
            { role: 'user', content: 'Continue.', timestamp: 3 },
          ],
        }),
        { reasoning: 'high' },
      );
      expect((await source.result()).errorMessage).toContain('captured');
      expect(payloads).toHaveLength(1);
      expect(payloads[0]).toMatchObject({
        model: apiModelId,
        tools: [{ type: 'function', function: { name: 'lookup' } }],
      });
      const assistants = (payloads[0]!.messages as Record<string, unknown>[]).filter(
        (message) => message.role === 'assistant',
      );
      expect(assistants).toHaveLength(2);
      expect(assistants[0]).toMatchObject({ content: 'I will look it up.' });
      expect(assistants[1]).toMatchObject({ tool_calls: [{ id: 'call' }] });
      for (const assistant of assistants) {
        if (required) expect(assistant).toHaveProperty('reasoning_content', '');
        else expect(assistant).not.toHaveProperty('reasoning_content');
      }
    },
  );

  test.each(CASES)('binds $endpointType to $api', async (testCase) => {
    const adapter = resolvePiApiAdapter(testCase.endpointType);
    expect(adapter).toBeDefined();
    if (!adapter) throw new Error('Expected a supported Pi API adapter.');

    expect(adapter.api).toBe(testCase.api);
    expect(adapter.formatBaseUrl(testCase.baseUrl)).toBe(testCase.expectedBaseUrl);
    jest
      .spyOn(adapter, 'loadStreamSimple')
      .mockResolvedValue(testCase.streamSimple as unknown as PiStreamFn);

    const streamFn = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'secret-key',
      fetch: mockFetch,
      headers: { 'X-App': 'Cherry' },
      maxRetries: 0,
      maxTokens: 2048,
      temperature: 0.2,
      cacheRetention: 'none',
      sessionId: 'stable-conversation',
    });
    const model = { api: testCase.api } as PiModel<SupportedPiApi>;
    const signal = new AbortController().signal;
    const result = streamFn(model, context, {
      cacheRetention: 'long',
      sessionId: 'per-request-id',
      fetch: jest.fn() as unknown as FetchFunction,
      headers: { 'X-Request': 'request' },
      maxTokens: 32,
      reasoning: 'high',
      signal,
    });

    expect(result).toBe(mockStreamResult);
    expect(testCase.streamSimple).toHaveBeenCalledWith(
      model,
      context,
      expect.objectContaining({
        apiKey: 'secret-key',
        headers: { 'X-App': 'Cherry', 'X-Request': 'request' },
        maxRetries: 0,
        maxTokens: 32,
        reasoning: 'high',
        signal,
        temperature: 0.2,
        cacheRetention: 'none',
        sessionId: 'stable-conversation',
      }),
    );
    // The adapter reaches the binding's transport, never the per-request one.
    const { fetch } = testCase.streamSimple.mock.calls[0][2] as { fetch?: FetchFunction };
    await fetch?.('https://provider.test');
    expect(jest.mocked(mockFetch).mock.calls).toEqual(
      testCase.expectedFetch ? [['https://provider.test', undefined]] : [],
    );
  });

  test('selects and binds the Azure Responses adapter for the Azure family', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES, 'azure-responses');
    expect(adapter.api).toBe('azure-openai-responses');
    expect(adapter.formatBaseUrl('https://resource.openai.azure.com/openai')).toBe(
      'https://resource.openai.azure.com/openai',
    );
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockAzureResponsesStreamSimple);
    mockAzureResponsesStreamSimple.mockReturnValue(mockStreamResult);

    const streamFn = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'azure-key',
      azureApiVersion: '2025-04-01-preview',
      fetch: mockFetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 2048,
    });
    const model = { api: 'azure-openai-responses' } as PiModel<SupportedPiApi>;
    expect(streamFn(model, context)).toBe(mockStreamResult);
    expect(mockAzureResponsesStreamSimple).toHaveBeenCalledWith(
      model,
      context,
      expect.objectContaining({
        apiKey: 'azure-key',
        azureApiVersion: '2025-04-01-preview',
      }),
    );
  });

  test.each(CASES)(
    'sends keyless $endpointType requests without generated authentication headers',
    async (testCase) => {
      const adapter = resolvePiApiAdapter(testCase.endpointType);
      const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
        `@earendil-works/pi-ai/api/${testCase.api}`,
      );
      jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
      const fetch = jest.fn(async (_input: unknown, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        expect(headers.get('authorization')).toBeNull();
        expect(headers.get('x-api-key')).toBeNull();
        expect(headers.get('x-goog-api-key') || null).toBeNull();
        expect(headers.get('x-app')).toBe('Cherry');
        return new Response(JSON.stringify({ error: { message: 'Gateway received request' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      const globalFetch = testCase.expectedFetch
        ? undefined
        : jest.spyOn(globalThis, 'fetch').mockImplementation(fetch);
      const streamFn = await bindPiStream(adapter, {
        shouldStream: true,
        apiKey: '',
        fetch,
        headers: { 'X-App': 'Cherry' },
        maxRetries: 0,
        maxTokens: 256,
      });
      const model = {
        api: testCase.api,
        provider: 'keyless-gateway',
        id: 'test-model',
        name: 'Test model',
        baseUrl: testCase.expectedBaseUrl,
        reasoning: false,
        input: ['text'],
        contextWindow: 4096,
        maxTokens: 256,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      } as PiModel<SupportedPiApi>;
      const source = await streamFn(
        model,
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      );
      const result = await source.result();
      globalFetch?.mockRestore();

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(result.errorMessage).toContain('Gateway received request');
    },
  );

  test('sends Kimi Code OAuth credentials through its official Chat Completions endpoint', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS);
    const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
      '@earendil-works/pi-ai/api/openai-completions',
    );
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
    const fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(input instanceof Request ? input.url : String(input)).toBe(
        'https://api.kimi.com/coding/v1/chat/completions',
      );
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer kimi-access');
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'kimi-for-coding' });
      return new Response(JSON.stringify({ error: { message: 'Kimi received request' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const streamFn = await bindPiStream(adapter, {
      shouldStream: true,
      fetch,
      headers: { Authorization: 'Bearer kimi-access' },
      maxRetries: 0,
      maxTokens: 256,
    });
    const source = await streamFn(
      KIMI_CODING_MODELS['kimi-for-coding'],
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
    );
    expect((await source.result()).errorMessage).toContain('Kimi received request');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('preserves configured authentication headers on a keyless gateway', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.ANTHROPIC_MESSAGES);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockAnthropicStreamSimple);
    const streamFn = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: '',
      fetch: mockFetch,
      headers: { aUtHoRiZaTiOn: 'Bearer gateway-token' },
      maxRetries: 0,
      maxTokens: 256,
    });

    await streamFn({ api: 'anthropic-messages' } as PiModel<SupportedPiApi>, context);

    expect(mockAnthropicStreamSimple.mock.calls.at(-1)?.[2].headers).toEqual({
      aUtHoRiZaTiOn: 'Bearer gateway-token',
      'x-api-key': null,
    });
  });

  test('composes existing payload hooks and recomputes thinking budgets for each request cap', async () => {
    const { traces, records } = createTraceRecorder();
    const trace = traces.startTrace('pi.generate_content');
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.ANTHROPIC_MESSAGES);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockAnthropicStreamSimple);
    const streamFn = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: mockFetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 8192,
      requestParameters: {
        model: {
          reasoning: { selectableEfforts: ['high'], thinkingTokenLimits: { min: 1024, max: 8192 } },
        } as Model,
        profile: selectFormatWire(REASONING_FORMAT_PROFILES.anthropic, 'budget'),
        selection: 'high',
      },
    });
    const piModel = { api: 'anthropic-messages' } as PiModel<SupportedPiApi>;
    const messages = [
      { role: 'user', content: 'private question' },
      { role: 'private-role', content: 'private answer' },
    ];
    await streamFn(piModel, context, {
      trace,
      maxTokens: 2048,
      onPayload: async () => ({
        model: 'rewritten-model',
        messages,
        max_tokens: 8192,
        tool_choice: { type: 'none' },
      }),
    });
    const options = mockAnthropicStreamSimple.mock.calls.at(-1)![2];
    expect(await options.onPayload({}, piModel)).toEqual({
      model: 'rewritten-model',
      messages,
      max_tokens: 2048,
      tool_choice: { type: 'none' },
      thinking: { type: 'enabled', budget_tokens: 1024 },
    });
    expect(options).not.toHaveProperty('trace');
    trace?.end('ok');
    expect(records.at(-1)?.attributes).toEqual({
      'gen_ai.request.model': 'rewritten-model',
      'gen_ai.request.message_roles': 'user|other',
      'gen_ai.request.max_tokens': 2048,
      'gen_ai.request.max_tokens_field': 'max_tokens',
    });
  });

  test('marks a withheld wire model and bounds the roles without reviving the configured alias', () => {
    const { traces, records } = createTraceRecorder();
    const trace = traces.startTrace(
      'pi.generate_content',
      {},
      { 'gen_ai.request.model': 'configured-alias' },
    );
    const messages = Array.from({ length: 10 }, () => ({ role: 'assistant', content: 'private' }));
    trace?.setAttributes(
      piModelPayloadAttributes({ model: 'private model label', messages }, 'openai-completions'),
    );
    trace?.end('error');
    expect(records.at(-1)?.attributes).toMatchObject({
      'gen_ai.request.model_omitted': true,
      'gen_ai.request.message_roles':
        'assistant|assistant|assistant|assistant|omitted|assistant|assistant|assistant|assistant',
    });
    expect(records.at(-1)?.attributes['gen_ai.request.model']).toBeUndefined();
    expect(JSON.stringify(records.at(-1))).not.toContain('private');
  });

  test('projects only recognized chat completion efforts', () => {
    const effort = (value: string) =>
      piModelPayloadAttributes({ reasoning_effort: value }, 'openai-completions')[
        'gen_ai.request.reasoning.effort'
      ];
    expect(effort('none')).toBe('none');
    expect(effort('private')).toBeUndefined();
  });

  test('projects safe Responses request options without leaking user-authored values', () => {
    const attributes = piModelPayloadAttributes(
      {
        input: [{ role: 'user', content: 'private input' }],
        reasoning: { effort: 'high', summary: 'concise' },
        include: ['reasoning.encrypted_content', 'private-include'],
        max_output_tokens: 1024,
        text: { format: { type: 'json_schema', description: 'private schema description' } },
      },
      'openai-responses',
    );
    expect(attributes).toEqual({
      'gen_ai.request.message_roles': 'user',
      'gen_ai.request.reasoning.effort': 'high',
      'gen_ai.request.reasoning.summary': 'concise',
      'gen_ai.request.include': 'reasoning.encrypted_content',
      'gen_ai.request.max_tokens': 1024,
      'gen_ai.request.max_tokens_field': 'max_output_tokens',
      'gen_ai.request.text.format.type': 'json_schema',
    });
    expect(JSON.stringify(attributes)).not.toContain('private');
  });

  test('applies Gemini tool compatibility after an existing payload hook without registry parameters', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockOpenAiCompletionsStreamSimple);
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: mockFetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    });
    const piModel = { api: 'openai-completions', id: 'gemini-3-pro' } as PiModel<SupportedPiApi>;
    await stream(piModel, context, {
      onPayload: async () => ({
        messages: [
          {
            role: 'assistant',
            tool_calls: [
              {
                id: 'call',
                type: 'function',
                function: { name: 'lookup', arguments: '{}' },
              },
            ],
          },
        ],
      }),
    });
    const options = mockOpenAiCompletionsStreamSimple.mock.calls.at(-1)![2];
    expect(await options.onPayload({}, piModel)).toMatchObject({
      messages: [
        {
          tool_calls: [
            {
              extra_content: { google: { thought_signature: 'skip_thought_signature_validator' } },
            },
          ],
        },
      ],
    });
  });

  test('skips top-level reasoning_effort fallback on initial and retry calls when extra_body.reasoning_effort is used', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockOpenAiCompletionsStreamSimple);
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: mockFetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    });
    const piModel = { api: 'openai-completions', id: 'gpt-6-sol' } as PiModel<SupportedPiApi>;

    // Initial request path (no fixed reasoningEffortFallback): resolver must not be queried.
    const resolveReasoningEffortFallback = jest.fn(() => 'none' as const);
    await stream(piModel, context, {
      resolveReasoningEffortFallback,
      onPayload: async () => ({
        model: 'gpt-6-sol',
        extra_body: { reasoning_effort: 'high' },
      }),
    } as Parameters<typeof stream>[2]);
    const initialOptions = mockOpenAiCompletionsStreamSimple.mock.calls.at(-1)![2];
    const initialPayload = await initialOptions.onPayload({}, piModel);
    expect(initialPayload.reasoning_effort).toBeUndefined();
    expect(initialPayload.extra_body).toEqual({ reasoning_effort: 'high' });
    expect(resolveReasoningEffortFallback).not.toHaveBeenCalled();

    // Forced retry path: explicit 'none' must not inject top-level reasoning_effort alongside extra_body.
    await stream(piModel, context, {
      reasoningEffortFallback: 'none',
      onPayload: async () => ({
        model: 'gpt-6-sol',
        extra_body: { reasoning_effort: 'high' },
      }),
    } as Parameters<typeof stream>[2]);
    const retryOptions = mockOpenAiCompletionsStreamSimple.mock.calls.at(-1)![2];
    const retryPayload = await retryOptions.onPayload({}, piModel);
    expect(retryPayload.reasoning_effort).toBeUndefined();
    expect(retryPayload.extra_body).toEqual({ reasoning_effort: 'high' });
  });

  test('keeps omit fallback when a custom profile emits top-level reasoning_effort while suppressing none', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockOpenAiCompletionsStreamSimple);
    const piModel = { api: 'openai-completions', id: 'minimax-m4' } as PiModel<SupportedPiApi>;
    const customStream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: mockFetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
      requestParameters: {
        selection: 'high',
        model: {
          id: 'custom::minimax-m4',
          modelId: 'minimax-m4',
          providerId: 'custom',
          name: 'MiniMax M4',
          capabilities: ['function_call', 'reasoning'],
          supportsStreaming: true,
          isEnabled: true,
          isHidden: false,
          reasoning: { defaultEffort: 'high', selectableEfforts: ['high'] },
        } as Model,
        profile: {
          effort: {
            operations: [{ target: 'reasoningEffort', value: { source: 'effort' } }],
          },
        },
      },
    });

    const resolveFallback = jest.fn(() => 'omit' as const);
    await customStream(piModel, context, { resolveReasoningEffortFallback: resolveFallback });
    const initialOptions = mockOpenAiCompletionsStreamSimple.mock.calls.at(-1)![2];
    const omittedPayload = await initialOptions.onPayload({ model: 'minimax-m4' }, piModel);
    expect(resolveFallback).toHaveBeenCalledWith('minimax-m4', 'high', false, false);
    expect(omittedPayload.reasoning_effort).toBeUndefined();

    // Even if forced to 'none', a non-openai-chat profile must not emit synthetic top-level 'none'.
    await customStream(piModel, context, { reasoningEffortFallback: 'none' });
    const noneOptions = mockOpenAiCompletionsStreamSimple.mock.calls.at(-1)![2];
    const preservedPayload = await noneOptions.onPayload({ model: 'minimax-m4' }, piModel);
    expect(preservedPayload.reasoning_effort).toBe('high');
  });

  test('sanitizes shorthand and historical tool declarations without mutating the source schemas', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT);
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(mockGoogleStreamSimple);
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: mockFetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    });
    const shorthand = {
      name: 'shorthand',
      description: '',
      parameters: { type: 'object', additionalProperties: false },
    };
    const laterTool = {
      name: 'later',
      description: '',
      parameters: { type: 'object', properties: { choice: { const: 'ready' } } },
    };
    const transcript = normalizeContext({
      tools: [shorthand],
      messages: [
        { role: 'user', content: 'Find it', timestamp: 1 },
        { role: 'system', content: 'Additional tool', toolsAdded: [laterTool], timestamp: 2 },
      ],
    });
    const original = structuredClone(transcript);
    await stream({ api: 'google-generative-ai' } as PiModel<SupportedPiApi>, transcript);

    const outbound = mockGoogleStreamSimple.mock.calls.at(-1)![1];
    expect(outbound.messages[0].toolsAdded[0].parameters).toEqual({
      type: 'object',
      properties: {},
    });
    expect(outbound.messages[2].toolsAdded[0].parameters.properties.choice).toEqual({
      enum: ['ready'],
    });
    expect(transcript).toEqual(original);
  });

  test('sends Anthropic adaptive block binding and its SDK beta header for signed replay', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.ANTHROPIC_MESSAGES);
    const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
      '@earendil-works/pi-ai/api/anthropic-messages',
    );
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
    const capture = jest.fn<ReturnType<FetchFunction>, Parameters<FetchFunction>>(
      async () => new Response(null, { status: 400 }),
    );
    const model: PiModel<'anthropic-messages'> = {
      api: 'anthropic-messages',
      id: 'claude-opus-5-5',
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      name: 'Claude',
      input: ['text'],
      reasoning: true,
      compat: { forceAdaptiveThinking: true },
      contextWindow: 64_000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: capture,
      headers: { 'anthropic-beta': 'files-api-2025-04-14' },
      maxRetries: 0,
      maxTokens: 256,
    });
    const replay: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [
        { type: 'thinking', thinking: 'Find the record', thinkingSignature: 'opaque-signature' },
        { type: 'text', text: 'Found it' },
      ],
    };

    const source = await stream(
      model,
      normalizeContext({
        messages: [
          { role: 'user', content: 'Look it up', timestamp: 0 },
          replay,
          { role: 'user', content: 'What next?', timestamp: 2 },
        ],
      }),
      { reasoning: 'high' },
    );
    await source.result();

    expect(capture).toHaveBeenCalledTimes(1);
    const [, init] = capture.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toMatchObject({
      thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
    });
    expect(new Headers(init?.headers).get('anthropic-beta')?.split(',')).toEqual([
      'files-api-2025-04-14',
      'thinking-binding-controls-2026-08-01',
    ]);
  });

  test('serializes DeepSeek Responses calls after narration, strips HuggingFace reasoning, and prices the requested tier', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES);
    const { stream: streamResponses } = jest.requireActual<
      typeof import('@earendil-works/pi-ai/api/openai-responses')
    >('@earendil-works/pi-ai/api/openai-responses');
    jest.spyOn(adapter, 'loadResponsesStream').mockResolvedValue(streamResponses);
    const model: PiModel<'openai-responses'> = {
      api: 'openai-responses',
      id: 'deepseek-flash',
      provider: 'relay',
      baseUrl: 'https://relay.test/v1',
      name: 'DeepSeek',
      input: ['text'],
      reasoning: true,
      contextWindow: 64_000,
      maxTokens: 4096,
      cost: { input: 2, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const completed = {
      type: 'response.completed',
      response: {
        id: 'resp_1',
        output: [],
        status: 'completed',
        usage: { input_tokens: 1_000, output_tokens: 0, total_tokens: 1_000 },
      },
    };
    const capture = jest.fn<ReturnType<FetchFunction>, Parameters<FetchFunction>>(
      async () =>
        new Response(
          `data: ${JSON.stringify(completed)}

`,
          {
            headers: { 'Content-Type': 'text/event-stream' },
          },
        ),
    );
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch: capture,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
      providerId: 'huggingface',
      serviceTier: 'flex',
    });
    const reasoningItem = { type: 'reasoning', id: 'rs_1', summary: [] };
    const messages = normalizeContext({
      messages: [
        {
          ...emptyAssistantMessage(model),
          stopReason: 'toolUse',
          content: [
            {
              type: 'thinking',
              thinking: 'Look up the record',
              thinkingSignature: JSON.stringify(reasoningItem),
            },
            { type: 'toolCall', id: 'call_1', name: 'lookup', arguments: {} },
            { type: 'text', text: 'I will check' },
          ],
        },
        {
          role: 'toolResult',
          toolCallId: 'call_1',
          toolName: 'lookup',
          isError: false,
          timestamp: 1,
          content: [{ type: 'text', text: 'Found it' }],
        },
      ],
    });
    const source = await stream(model, messages, {
      onPayload: (payload) => {
        const request = payload as { input: { type: string }[] };
        expect(request.input.map((item) => item.type)).toEqual([
          'message',
          'function_call',
          'function_call_output',
        ]);
        return { ...request, input: [reasoningItem, ...request.input] };
      },
    });

    const output = await source.result();
    expect(capture).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(capture.mock.calls[0][1]?.body));
    expect(body.service_tier).toBe('flex');
    expect(body.input.map((item: { type: string }) => item.type)).toEqual([
      'message',
      'function_call',
      'function_call_output',
    ]);
    expect(output.stopReason).toBe('stop');
    expect(output.usage.cost.input).toBe(0.001);
    expect(messages.messages[0]).toMatchObject({
      content: [{ type: 'thinking' }, { type: 'toolCall' }, { type: 'text' }],
    });
  });

  test.each([
    {
      provider: 'custom',
      id: 'opus-5.5',
      baseUrl: 'https://api.anthropic.com',
      omitCompletedThinking: true,
    },
    {
      provider: 'cherryin',
      id: 'anthropic/claude-sonnet-5.5',
      baseUrl: 'https://open.cherryin.net',
      omitCompletedThinking: true,
    },
    {
      provider: 'custom',
      id: 'claude-sonnet-5-5',
      baseUrl: 'https://relay.example/anthropic',
      omitCompletedThinking: true,
    },
    {
      provider: 'deepseek',
      id: 'deepseek-flash',
      baseUrl: 'https://api.deepseek.com/anthropic',
      omitCompletedThinking: false,
    },
  ])(
    '$provider/$id preserves active thinking bytes and applies its completed-turn replay policy',
    async ({ provider, id, baseUrl, omitCompletedThinking }) => {
      const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
        '@earendil-works/pi-ai/api/anthropic-messages',
      );
      const model: PiModel<'anthropic-messages'> = {
        api: 'anthropic-messages',
        provider,
        id,
        name: id,
        baseUrl,
        input: ['text'],
        reasoning: true,
        contextWindow: 4096,
        maxTokens: 256,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
      // Fake signatures prove byte preservation, not cryptographic validity.
      const expected = [
        { type: 'thinking', thinking: 'Find the deploy log.', signature: 'opaque-live-signature' },
        { type: 'redacted_thinking', data: 'opaque-live-ciphertext' },
        { type: 'tool_use', id: 'toolu_lookup', name: 'lookup', input: { query: 'deploy' } },
      ];
      const events = [
        {
          type: 'message_start',
          message: {
            id: 'msg_live',
            model: model.id,
            usage: { input_tokens: 1, output_tokens: 0 },
          },
        },
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: '', signature: '' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: 'Find the deploy log.' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'signature_delta', signature: 'opaque-live-signature' },
        },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'redacted_thinking', data: 'opaque-live-ciphertext' },
        },
        { type: 'content_block_stop', index: 1 },
        {
          type: 'content_block_start',
          index: 2,
          content_block: { type: 'tool_use', id: 'toolu_lookup', name: 'lookup', input: {} },
        },
        {
          type: 'content_block_delta',
          index: 2,
          delta: { type: 'input_json_delta', partial_json: '{"query":"deploy"}' },
        },
        { type: 'content_block_stop', index: 2 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 8 } },
        { type: 'message_stop' },
      ];
      const payloads: { messages: { role: string; content: unknown[] }[] }[] = [];
      const fetch = async (_url: unknown, init?: RequestInit) => {
        payloads.push(JSON.parse(String(init?.body)));
        return new Response(
          events
            .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
            .join(''),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      };
      const user = { role: 'user' as const, content: 'Find deploy', timestamp: 0 };
      const options = {
        apiKey: 'test',
        fetch,
        maxRetries: 0,
        onPayload: (payload: unknown) => applyPiWebReplay(payload, model, []),
      };
      const first = await (
        await streamSimple(model, normalizeContext({ messages: [user] }), options)
      ).result();
      expect(first.stopReason).toBe('toolUse');
      expect(payloads[0]).toMatchObject({ thinking: { type: 'disabled' } });
      await (
        await streamSimple(
          model,
          normalizeContext({
            messages: [
              user,
              first,
              {
                role: 'toolResult',
                toolCallId: 'toolu_lookup',
                toolName: 'lookup',
                content: [{ type: 'text', text: 'Found' }],
                isError: false,
                timestamp: 1,
              },
            ],
          }),
          options,
        )
      ).result();
      expect(JSON.stringify(payloads[1]!.messages[1]!.content)).toBe(JSON.stringify(expected));
      expect(payloads[1]!.messages[2]!.content).toEqual([
        {
          type: 'tool_result',
          tool_use_id: 'toolu_lookup',
          content: 'Found',
          is_error: false,
          cache_control: { type: 'ephemeral' },
        },
      ]);
      const history = [
        user,
        first,
        {
          role: 'toolResult' as const,
          toolCallId: 'toolu_lookup',
          toolName: 'lookup',
          content: [{ type: 'text' as const, text: 'Found' }],
          isError: false,
          timestamp: 1,
        },
        {
          ...first,
          stopReason: 'stop' as const,
          content: [{ type: 'text' as const, text: 'Found it.' }],
        },
        { ...user, content: 'What changed?' },
      ];
      await (await streamSimple(model, normalizeContext({ messages: history }), options)).result();
      expect(payloads[2]!.messages[1]!.content).toEqual(
        omitCompletedThinking ? [expected[2]] : expected,
      );
      expect(JSON.stringify(payloads[2])).toContain('Found it.');
    },
  );

  test('round-trips streamed Gemini tool signatures through saved context and isolates foreign histories', async () => {
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS);
    const { streamSimple } = jest.requireActual<{ streamSimple: PiStreamFn }>(
      '@earendil-works/pi-ai/api/openai-completions',
    );
    jest.spyOn(adapter, 'loadStreamSimple').mockResolvedValue(streamSimple);
    const payloads: Record<string, unknown>[] = [];
    const completion = (deltas: Record<string, unknown>[], finishReason: string) =>
      new Response(
        [...deltas, {}]
          .map(
            (delta, index) =>
              `data: ${JSON.stringify({
                id: 'completion',
                choices: [
                  { index: 0, delta, finish_reason: index === deltas.length ? finishReason : null },
                ],
              })}\n\n`,
          )
          .join('') + 'data: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    const fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
      payloads.push(JSON.parse(String(init?.body)));
      return payloads.length === 1
        ? completion(
            [
              {
                tool_calls: [
                  {
                    index: 0,
                    id: 'signed',
                    type: 'function',
                    function: { name: 'lookup', arguments: '{}' },
                  },
                  {
                    index: 1,
                    id: 'unsigned',
                    type: 'function',
                    function: { name: 'lookup', arguments: '{}' },
                  },
                ],
              },
              // The signature may arrive after the call's ID, name and arguments.
              {
                tool_calls: [
                  {
                    index: 0,
                    extra_content: { google: { thought_signature: 'real-google-signature' } },
                  },
                ],
              },
              { tool_calls: [{ index: 0, extra_content: { google: { thought_signature: '' } } }] },
            ],
            'tool_calls',
          )
        : completion([{ content: 'Done' }], 'stop');
    });
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: 'key',
      fetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    });
    const model: PiModel<'openai-completions'> = {
      api: 'openai-completions',
      provider: 'gemini-compatible',
      id: 'gemini-3-pro',
      name: 'Gemini',
      baseUrl: 'https://provider.test/v1',
      input: ['text'],
      reasoning: true,
      contextWindow: 4096,
      maxTokens: 256,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const first = await (
      await stream(
        model,
        normalizeContext({
          messages: [{ role: 'user', content: 'Look up both items.', timestamp: 1 }],
        }),
      )
    ).result();
    expect(first.stopReason).toBe('toolUse');
    expect(first.content).toEqual([
      expect.objectContaining({ id: 'signed', thoughtSignature: 'real-google-signature' }),
      expect.not.objectContaining({ thoughtSignature: expect.anything() }),
    ]);
    const saved = JSON.parse(JSON.stringify(first)) as AssistantMessage;
    const legacy = { type: 'reasoning.encrypted', id: 'legacy', data: 'encrypted-reasoning' };
    saved.content.push({
      type: 'toolCall',
      id: 'legacy',
      name: 'lookup',
      arguments: {},
      thoughtSignature: JSON.stringify(legacy),
    });
    for (const replay of [
      { model, message: saved, signed: true },
      { model: { ...model, provider: 'other-provider' }, message: saved, signed: false },
      { model: { ...model, id: 'gemini-4-argon' }, message: saved, signed: false },
      { model, message: { ...saved, api: 'google-generative-ai' as const }, signed: false },
    ]) {
      const source = await stream(replay.model, normalizeContext({ messages: [replay.message] }));
      expect((await source.result()).stopReason).toBe('stop');
      const assistant = (payloads.at(-1)!.messages as Record<string, unknown>[]).find(
        (message) => message.role === 'assistant',
      )!;
      const calls = assistant.tool_calls as {
        id: string;
        extra_content?: { google: { thought_signature: string } };
      }[];
      expect(calls.map((call) => [call.id, call.extra_content?.google.thought_signature])).toEqual([
        ['signed', replay.signed ? 'real-google-signature' : 'skip_thought_signature_validator'],
        ['unsigned', undefined],
        ['legacy', undefined],
      ]);
      if (replay.signed) expect(assistant.reasoning_details).toEqual([legacy]);
      else expect(assistant).not.toHaveProperty('reasoning_details');
    }
    expect(saved.content[0]).toMatchObject({ thoughtSignature: 'real-google-signature' });
  });

  test.each([
    {
      endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      payload: { max_tokens: 1024 },
      field: 'max_tokens',
    },
    {
      endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      payload: { max_completion_tokens: 1024 },
      field: 'max_completion_tokens',
    },
    {
      endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      payload: { max_output_tokens: 1024 },
      field: 'max_output_tokens',
    },
    {
      endpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      payload: { config: { maxOutputTokens: 1024 } },
      field: 'config.maxOutputTokens',
    },
    {
      endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
      family: 'openai-codex',
      payload: {},
      field: 'omitted',
    },
  ])(
    'records the final $field output cap without retaining the payload',
    async ({ endpoint, family, payload, field }) => {
      const { traces, records } = createTraceRecorder();
      const trace = traces.startTrace('pi.generate_content');
      const adapter = resolvePiApiAdapter(endpoint, family);
      const streamSimple = jest.fn((..._args: Parameters<PiStreamFn>) => mockStreamResult);
      jest
        .spyOn(adapter, 'loadStreamSimple')
        .mockResolvedValue(streamSimple as unknown as PiStreamFn);
      const streamFn = await bindPiStream(adapter, {
        shouldStream: true,
        apiKey: 'private-key',
        fetch: mockFetch,
        headers: {},
        maxRetries: 0,
        maxTokens: 2048,
      });
      const model = { api: adapter.api } as PiModel<SupportedPiApi>;
      await streamFn(model, context, { trace });
      const options = streamSimple.mock.calls[0]![2] as Parameters<PiStreamFn>[2];
      const body = { ...payload, input: 'private user content' };
      expect(await options?.onPayload?.(body, model)).toBe(body);
      expect(options).not.toHaveProperty('trace');
      trace?.end('ok');
      expect(records.at(-1)?.attributes).toEqual({
        'gen_ai.request.max_tokens_field': field,
        ...(field === 'omitted' ? {} : { 'gen_ai.request.max_tokens': 1024 }),
        ...(field === 'config.maxOutputTokens'
          ? { 'gen_ai.request.safety_settings': 'omitted' }
          : {}),
      });
      expect(JSON.stringify(records)).not.toContain('private');
    },
  );

  describe('output token policy and wire serialization', () => {
    function makeWireModel<TApi extends SupportedPiApi>(
      api: TApi,
      overrides: Partial<PiModel<TApi>> = {},
    ): PiModel<TApi> {
      return {
        api,
        provider: 'test-provider',
        id: 'test-model',
        name: 'Test Model',
        baseUrl:
          api === 'google-generative-ai'
            ? 'https://generativelanguage.googleapis.com/v1beta'
            : 'https://provider.example/v1',
        reasoning: false,
        input: ['text'],
        contextWindow: 128_000,
        maxTokens: 8_192,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        ...overrides,
      };
    }

    async function captureWireRequest<TApi extends SupportedPiApi>({
      endpoint,
      adapterFamily,
      api,
      sdkModule,
      modelOverrides,
      outputLimits,
      systemPrompt,
      tools,
      messages = [{ role: 'user' as const, content: 'Hello', timestamp: 1 }],
      callOptions,
      bindingOverrides,
    }: {
      endpoint: PiLanguageEndpointType;
      adapterFamily?: string;
      api: TApi;
      sdkModule: string;
      modelOverrides?: Partial<PiModel<TApi>>;
      outputLimits: Omit<
        NonNullable<Parameters<typeof bindPiStream>[1]['outputLimits']>,
        'contextWindowSource'
      > & {
        contextWindowSource?: NonNullable<
          Parameters<typeof bindPiStream>[1]['outputLimits']
        >['contextWindowSource'];
      };
      systemPrompt?: string;
      tools?: Parameters<typeof normalizeContext>[0]['tools'];
      messages?: Parameters<typeof normalizeContext>[0]['messages'];
      callOptions?: Parameters<PiStreamFn>[2];
      bindingOverrides?: Partial<Parameters<typeof bindPiStream>[1]>;
    }) {
      const { traces, records } = createTraceRecorder();
      const trace = traces.startTrace('pi.generate_content');
      const fetch = jest.fn<ReturnType<FetchFunction>, Parameters<FetchFunction>>(
        async () => new Response(JSON.stringify({ error: { message: 'stop' } }), { status: 400 }),
      );
      const baseAdapter = resolvePiApiAdapter(endpoint, adapterFamily);
      const streamSimple = jest.requireActual(sdkModule).streamSimple as PiStreamFn;
      const streamFn = await bindPiStream(
        { ...baseAdapter, loadStreamSimple: async () => streamSimple },
        {
          shouldStream: true,
          apiKey: 'test-key',
          fetch,
          headers: {},
          maxRetries: 0,
          outputLimits: {
            ...outputLimits,
            contextWindowSource:
              outputLimits.contextWindowSource ??
              (outputLimits.configuredContextWindow !== undefined ? 'catalog' : 'unknown'),
          },
          ...bindingOverrides,
        },
      );
      const model = makeWireModel(api, modelOverrides);
      const stream = await streamFn(model, normalizeContext({ systemPrompt, tools, messages }), {
        ...callOptions,
        trace,
      });
      const result = await stream.result();
      trace?.end(result.stopReason === 'error' ? 'error' : 'ok');
      const body =
        fetch.mock.calls.length > 0
          ? (JSON.parse(String(fetch.mock.calls[0][1]?.body)) as Record<string, unknown>)
          : undefined;
      return { body, fetch, result, traceAttributes: records.at(-1)?.attributes ?? {} };
    }

    test('omits max_tokens and max_completion_tokens on openai-completions when output limit is unknown', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        api: 'openai-completions',
        sdkModule: '@earendil-works/pi-ai/api/openai-completions',
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
      });
      expect(body).toBeDefined();
      expect(body).not.toHaveProperty('max_tokens');
      expect(body).not.toHaveProperty('max_completion_tokens');
      expect(traceAttributes['gen_ai.request.max_tokens_field']).toBe('omitted');
      expect(traceAttributes['gen_ai.request.max_tokens']).toBeUndefined();
    });

    test('omits max_output_tokens on openai-responses when output limit is unknown', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        api: 'openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-responses',
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
      });
      expect(body).toBeDefined();
      expect(body).not.toHaveProperty('max_output_tokens');
      expect(traceAttributes['gen_ai.request.max_tokens_field']).toBe('omitted');
    });

    test('omits config.maxOutputTokens on google-generative-ai when unknown while preserving systemInstruction and tools', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
        api: 'google-generative-ai',
        sdkModule: '@earendil-works/pi-ai/api/google-generative-ai',
        systemPrompt: 'Be helpful.',
        tools: [
          {
            name: 'lookup',
            description: 'Look up a fact',
            parameters: { type: 'object', properties: { q: { type: 'string' } } } as never,
          },
        ],
        messages: [{ role: 'user', content: 'Hello', timestamp: 2 }],
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
      });
      expect(body).toBeDefined();
      expect(
        (body?.generationConfig as Record<string, unknown> | undefined)?.maxOutputTokens,
      ).toBeUndefined();
      expect(body?.systemInstruction).toBeDefined();
      expect(body?.tools).toBeDefined();
      expect(traceAttributes['gen_ai.request.max_tokens_field']).toBe('omitted');
    });

    test.each([
      {
        label: 'explicit 8192 configured sends 8192',
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 8_192,
          maxOutputTokensSource: 'configured' as const,
          isOpenRouter: false,
        },
        requested: undefined,
        expected: 8_192,
      },
      {
        label: 'unknown model limit + explicit request 16384 sends 16384',
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown' as const,
          isOpenRouter: false,
        },
        requested: 16_384,
        expected: 16_384,
      },
      {
        label: '128k window + user configured 64k sends 64000 without 1/4 window cut',
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 64_000,
          maxOutputTokensSource: 'configured' as const,
          isOpenRouter: false,
        },
        requested: undefined,
        expected: 64_000,
      },
      {
        label: '1M window + direct catalog 128k sends 128000',
        outputLimits: {
          configuredContextWindow: 1_000_000,
          configuredMaxOutputTokens: 128_000,
          maxOutputTokensSource: 'catalog' as const,
          isOpenRouter: false,
        },
        requested: undefined,
        expected: 128_000,
      },
      {
        label: 'OpenRouter 1M/1M catalog sends 65536',
        outputLimits: {
          configuredContextWindow: 1_000_000,
          configuredMaxOutputTokens: 1_000_000,
          maxOutputTokensSource: 'catalog' as const,
          isOpenRouter: true,
        },
        requested: undefined,
        expected: 65_536,
      },
      {
        label: 'OpenRouter 1M/524k catalog sends 65536',
        outputLimits: {
          configuredContextWindow: 1_000_000,
          configuredMaxOutputTokens: 524_288,
          maxOutputTokensSource: 'catalog' as const,
          isOpenRouter: true,
        },
        requested: undefined,
        expected: 65_536,
      },
      {
        label: 'OpenRouter user configured 200k sends 200000',
        outputLimits: {
          configuredContextWindow: 1_000_000,
          configuredMaxOutputTokens: 200_000,
          maxOutputTokensSource: 'configured' as const,
          isOpenRouter: true,
        },
        requested: undefined,
        expected: 200_000,
      },
    ])(
      'serializes expected wire max tokens on openai-completions: $label',
      async ({ outputLimits, requested, expected }) => {
        const { body } = await captureWireRequest({
          endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
          api: 'openai-completions',
          sdkModule: '@earendil-works/pi-ai/api/openai-completions',
          modelOverrides: {
            contextWindow: outputLimits.configuredContextWindow ?? 128_000,
            maxTokens: outputLimits.configuredMaxOutputTokens ?? 8_192,
          },
          outputLimits,
          callOptions: requested !== undefined ? { maxTokens: requested } : undefined,
        });
        expect(body?.max_completion_tokens ?? body?.max_tokens).toBe(expected);
      },
    );

    test('uses 32000 fallback for Anthropic when output capability is unknown', async () => {
      const { body } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
        api: 'anthropic-messages',
        sdkModule: '@earendil-works/pi-ai/api/anthropic-messages',
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
      });
      expect(body?.max_tokens).toBe(32_000);
    });

    test('clamps OAuth/manual Anthropic thinking.budget_tokens to leave 1024 answer tokens even without requestParameters', async () => {
      const { body } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
        api: 'anthropic-messages',
        sdkModule: '@earendil-works/pi-ai/api/anthropic-messages',
        modelOverrides: { reasoning: true, maxTokens: 64_000, contextWindow: 200_000 },
        outputLimits: {
          configuredContextWindow: 200_000,
          configuredMaxOutputTokens: 64_000,
          maxOutputTokensSource: 'catalog',
          isOpenRouter: false,
        },
        callOptions: { reasoning: 'high', maxTokens: 4_096 },
      });
      expect(body?.max_tokens).toBe(4_096);
      expect(body?.thinking).toMatchObject({ type: 'enabled', budget_tokens: 3_072 });
    });

    test('does not re-inject max_output_tokens when Responses SDK compat omits it', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        api: 'openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-responses',
        modelOverrides: { compat: { supportsMaxOutputTokens: false } },
        outputLimits: {
          configuredContextWindow: 200_000,
          configuredMaxOutputTokens: 64_000,
          maxOutputTokensSource: 'catalog',
          isOpenRouter: false,
        },
      });
      expect(body).toBeDefined();
      expect(body).not.toHaveProperty('max_output_tokens');
      expect(traceAttributes['gen_ai.request.max_tokens_field']).toBe('omitted');
    });

    test('does not clamp max_tokens to 1 when real context window is unknown and estimated input exceeds 128k', async () => {
      const largeInput = 'x'.repeat(600_000);
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        api: 'openai-completions',
        sdkModule: '@earendil-works/pi-ai/api/openai-completions',
        modelOverrides: { contextWindow: 128_000, maxTokens: 16_384 },
        messages: [{ role: 'user', content: largeInput, timestamp: 1 }],
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: 16_384,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(body?.max_completion_tokens ?? body?.max_tokens).toBe(16_384);
      expect(traceAttributes['gen_ai.request.output_context_clamped']).toBe(false);
    });

    test('does not crush a 4k small context window down to 1 output token', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        api: 'openai-completions',
        sdkModule: '@earendil-works/pi-ai/api/openai-completions',
        modelOverrides: { contextWindow: 4_096, maxTokens: 2_048 },
        outputLimits: {
          configuredContextWindow: 4_096,
          configuredMaxOutputTokens: 2_048,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(body?.max_completion_tokens ?? body?.max_tokens).toBe(2_048);
      expect(traceAttributes['gen_ai.request.output_context_clamped']).toBe(false);
    });

    test('fails locally with context_length_exceeded without calling fetch when a known context window has insufficient room', async () => {
      const { fetch, result, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        api: 'openai-completions',
        sdkModule: '@earendil-works/pi-ai/api/openai-completions',
        modelOverrides: { contextWindow: 16_384, maxTokens: 4_096 },
        messages: [{ role: 'user', content: 'x'.repeat(60_000), timestamp: 1 }],
        outputLimits: {
          configuredContextWindow: 16_384,
          configuredMaxOutputTokens: 4_096,
          maxOutputTokensSource: 'catalog',
          isOpenRouter: false,
        },
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(result.stopReason).toBe('error');
      expect(result.errorMessage).toMatch(/exceeds the context window/i);
      expect(result.diagnostics?.at(-1)?.error?.code).toBe('context_length_exceeded');
      expect(traceAttributes['gen_ai.request.output_context_clamped']).toBe(true);
    });

    test('rejects an explicit Responses request below 16 tokens locally instead of silently widening to 16', async () => {
      const { fetch, result } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        api: 'openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-responses',
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 16_384,
          maxOutputTokensSource: 'catalog',
          isOpenRouter: false,
        },
        callOptions: { maxTokens: 8 },
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(result.stopReason).toBe('error');
      expect(result.diagnostics?.at(-1)?.error?.code).toBe('unsupported_value');
    });

    test.each(['configured', 'catalog'] as const)(
      'rejects a %s Responses output limit below 16 locally instead of silently widening to 16',
      async (source) => {
        const { fetch, result } = await captureWireRequest({
          endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
          api: 'openai-responses',
          sdkModule: '@earendil-works/pi-ai/api/openai-responses',
          modelOverrides: { maxTokens: 8 },
          outputLimits: {
            configuredContextWindow: 128_000,
            configuredMaxOutputTokens: 8,
            maxOutputTokensSource: source,
            isOpenRouter: false,
          },
        });
        expect(fetch).not.toHaveBeenCalled();
        expect(result.stopReason).toBe('error');
        expect(result.diagnostics?.at(-1)?.error?.code).toBe('unsupported_value');
        expect(result.diagnostics?.at(-1)?.details).toMatchObject({
          status: 400,
          retryable: false,
        });
      },
    );

    test('allows a configured Responses output limit of exactly 16 tokens', async () => {
      const { body, fetch } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        api: 'openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-responses',
        modelOverrides: { maxTokens: 16 },
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 16,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(body?.max_output_tokens).toBe(16);
    });

    test('preserves SDK omission when configured output limit is below 16 and compat disables max_output_tokens', async () => {
      const { body, fetch } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        api: 'openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-responses',
        modelOverrides: { maxTokens: 8, compat: { supportsMaxOutputTokens: false } },
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 8,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(body).not.toHaveProperty('max_output_tokens');
    });

    test('preserves ChatGPT sign-in SDK omission on openai-responses when configured output limit is below 16', async () => {
      const { body, fetch } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        api: 'openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-responses',
        modelOverrides: {
          provider: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          maxTokens: 8,
        },
        bindingOverrides: { apiKey: 'chatgpt-oauth-access-token' },
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 8,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(body).not.toHaveProperty('max_output_tokens');
    });

    test('rejects configured output limit below 16 on openai-codex-responses when max_output_tokens is serialized', async () => {
      const codexToken = `header.${Buffer.from(
        JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' } }),
      ).toString('base64')}.signature`;
      const { fetch, result } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        adapterFamily: 'openai-codex',
        api: 'openai-codex-responses',
        sdkModule: '@earendil-works/pi-ai/api/openai-codex-responses',
        modelOverrides: {
          provider: 'openai-codex',
          baseUrl: 'https://chatgpt.com/backend-api',
          maxTokens: 8,
        },
        bindingOverrides: { apiKey: codexToken },
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 8,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(result.stopReason).toBe('error');
      expect(result.diagnostics?.at(-1)?.error?.code).toBe('unsupported_value');
    });

    test('rejects configured output limit below 16 on azure-openai-responses', async () => {
      const { fetch, result } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        adapterFamily: 'azure-responses',
        api: 'azure-openai-responses',
        sdkModule: '@earendil-works/pi-ai/api/azure-openai-responses',
        modelOverrides: {
          provider: 'azure',
          baseUrl: 'https://resource.openai.azure.com/openai/v1',
          maxTokens: 8,
        },
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 8,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(result.stopReason).toBe('error');
      expect(result.diagnostics?.at(-1)?.error?.code).toBe('unsupported_value');
    });

    test('continues sending configured output limit below 16 on openai-completions', async () => {
      const { body, fetch } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        api: 'openai-completions',
        sdkModule: '@earendil-works/pi-ai/api/openai-completions',
        modelOverrides: { maxTokens: 8 },
        outputLimits: {
          configuredContextWindow: 128_000,
          configuredMaxOutputTokens: 8,
          maxOutputTokensSource: 'configured',
          isOpenRouter: false,
        },
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(body?.max_completion_tokens ?? body?.max_tokens).toBe(8);
    });

    test('does not rotate API keys when wire-stage Responses min-output validation rejects', async () => {
      const fetch = jest.fn<ReturnType<FetchFunction>, Parameters<FetchFunction>>(
        async () => new Response(JSON.stringify({ error: { message: 'stop' } }), { status: 400 }),
      );
      const baseAdapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES);
      const streamSimple = jest.requireActual('@earendil-works/pi-ai/api/openai-responses')
        .streamSimple as PiStreamFn;
      const primary = await bindPiStream(
        { ...baseAdapter, loadStreamSimple: async () => streamSimple },
        {
          shouldStream: true,
          apiKey: 'sk-key-1',
          fetch,
          headers: {},
          maxRetries: 0,
          outputLimits: {
            configuredContextWindow: 128_000,
            contextWindowSource: 'catalog',
            configuredMaxOutputTokens: 8,
            maxOutputTokensSource: 'configured',
            isOpenRouter: false,
          },
        },
      );
      const fallbackFactory = jest.fn(async () => primary);
      const ring = withPiApiKeyFallback([async () => primary, fallbackFactory]);
      const model = makeWireModel('openai-responses', { maxTokens: 8 });
      const stream = await ring(
        model,
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      );
      const result = await stream.result();
      expect(fetch).not.toHaveBeenCalled();
      expect(fallbackFactory).not.toHaveBeenCalled();
      expect(result.stopReason).toBe('error');
      expect(result.diagnostics?.at(-1)?.error?.code).toBe('unsupported_value');
    });

    test('serializes built-in gemini safetySettings into top-level wire JSON and records diagnostic attribute', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
        api: 'google-generative-ai',
        sdkModule: '@earendil-works/pi-ai/api/google-generative-ai',
        modelOverrides: { provider: 'gemini', id: 'gemini-3-8-flash-high' },
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
        bindingOverrides: {
          providerId: 'gemini',
          requestParameters: {
            model: {
              id: 'gemini::gemini-3-8-flash-high',
              providerId: 'gemini',
              modelId: 'gemini-3-8-flash-high',
              name: 'Gemini 3.8 Flash High',
              capabilities: [],
              isEnabled: true,
              isHidden: false,
              supportsStreaming: true,
            },
            providerId: 'gemini',
            profile: { disabled: true },
            selection: 'default',
          },
        },
      });
      expect(body?.safetySettings).toEqual([
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
      ]);
      expect(traceAttributes['gen_ai.request.safety_settings']).toBe('block_none');
    });

    test('omits safetySettings on non-built-in google-generative-ai provider and records omitted diagnostic attribute', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
        api: 'google-generative-ai',
        sdkModule: '@earendil-works/pi-ai/api/google-generative-ai',
        modelOverrides: { provider: 'custom-relay', id: 'gemini-3-8-flash-high' },
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
        bindingOverrides: {
          providerId: 'custom-relay',
          requestParameters: {
            model: {
              id: 'custom-relay::gemini-3-8-flash-high',
              providerId: 'custom-relay',
              modelId: 'gemini-3-8-flash-high',
              name: 'Gemini 3.8 Flash High',
              capabilities: [],
              isEnabled: true,
              isHidden: false,
              supportsStreaming: true,
            },
            providerId: 'custom-relay',
            profile: { disabled: true },
            selection: 'default',
          },
        },
      });
      expect(body).not.toHaveProperty('safetySettings');
      expect(traceAttributes['gen_ai.request.safety_settings']).toBe('omitted');
    });

    test('does not emit safetySettings or diagnostic attribute on openai-completions', async () => {
      const { body, traceAttributes } = await captureWireRequest({
        endpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        api: 'openai-completions',
        sdkModule: '@earendil-works/pi-ai/api/openai-completions',
        outputLimits: {
          configuredContextWindow: undefined,
          configuredMaxOutputTokens: undefined,
          maxOutputTokensSource: 'unknown',
          isOpenRouter: false,
        },
      });
      expect(body).not.toHaveProperty('safetySettings');
      expect(traceAttributes).not.toHaveProperty('gen_ai.request.safety_settings');
    });
  });
});
