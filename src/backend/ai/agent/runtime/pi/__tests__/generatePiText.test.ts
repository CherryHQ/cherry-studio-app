import { zstdDecompressSync } from 'node:zlib';

import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import type { Api, AssistantMessage, Model } from '@earendil-works/pi-ai';
import { streamSimple as streamSimpleCodex } from '@earendil-works/pi-ai/api/openai-codex-responses';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';

import { projectDiagnosticLog } from '@/backend/services/diagnostics/diagnosticMetadata';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { installLogWriter, type LogRecord } from '@/shared/core/logger/LoggerService';

import { generatePiText } from '../generatePiText';
import { bindPiStream, resolvePiApiAdapter } from '../piApiAdapters';
import type { PiRuntimeDependencies, PiStreamFn } from '../piModelTypes';
import { emptyAssistantMessage } from '../piStreamEvents';

function setup() {
  const model: Model<Api> = {
    api: 'openai-codex-responses',
    provider: 'openai-codex',
    id: 'translator',
    name: 'Translator',
    baseUrl: 'https://chatgpt.com/backend-api',
    input: ['text'],
    reasoning: true,
    contextWindow: 8192,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const source = new AssistantMessageEventStream();
  const streamFn = jest.fn<ReturnType<PiStreamFn>, Parameters<PiStreamFn>>(() => source);
  const resolution = {
    model,
    streamFn,
    shouldStream: true,
    defaultThinkingLevel: 'medium',
    redactionValues: ['oauth-access'],
    supportsTools: true,
    usageContext: {
      providerId: 'configured-provider',
      modelId: 'translator',
      credentialReceipt: { attribution: 'unknown' },
    },
  };
  const resolveModel = jest.fn().mockResolvedValue(resolution);
  const dependencies: PiRuntimeDependencies = {
    preflightModel: jest.fn(),
    resolveModel,
  };
  const request = {
    model: { providerId: 'configured-provider', modelId: 'translator' },
    instructions: 'Translate into Chinese.',
    text: 'Hello',
    options: { reasoningEffort: 'none' as const },
  };
  const message = (text: string): AssistantMessage => ({
    ...emptyAssistantMessage(model),
    content: [{ type: 'text', text }],
    usage: { ...emptyAssistantMessage(model).usage, input: 10, output: 2, totalTokens: 12 },
  });
  return { dependencies, request, source, streamFn, resolveModel, resolution, message };
}

test('sends a text-only translation through the installed Codex adapter with OAuth headers', async () => {
  const { dependencies, request, resolveModel, resolution } = setup();
  const token = `header.${Buffer.from(
    JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' } }),
  ).toString('base64')}.signature`;
  const item = {
    type: 'message',
    id: 'answer',
    role: 'assistant',
    content: [{ type: 'output_text', text: '你好', annotations: [] }],
  };
  const body = [
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_item.done', output_index: 0, item },
    {
      type: 'response.completed',
      response: {
        id: 'response',
        status: 'completed',
        usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
      },
    },
  ]
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');
  const fetch = jest.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
  );
  const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai-codex');
  const loadStream = jest
    .spyOn(adapter, 'loadStreamSimple')
    .mockResolvedValue(streamSimpleCodex as unknown as PiStreamFn);
  try {
    const streamFn = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: token,
      fetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 4096,
    });
    resolveModel.mockResolvedValue({ ...resolution, streamFn, redactionValues: [token] });
    await expect(generatePiText(dependencies, request)).resolves.toEqual({
      text: '你好',
      finishReason: 'stop',
    });
  } finally {
    loadStream.mockRestore();
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toBe('https://chatgpt.com/backend-api/codex/responses');
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe(`Bearer ${token}`);
  expect(headers.get('chatgpt-account-id')).toBe('test-account');
  const sentBody = new Response(init?.body);
  const sent = JSON.parse(
    headers.get('content-encoding') === 'zstd'
      ? zstdDecompressSync(new Uint8Array(await sentBody.arrayBuffer())).toString()
      : await sentBody.text(),
  );
  expect(sent).toMatchObject({
    stream: true,
    store: false,
    reasoning: { effort: 'none' },
    input: [
      { role: 'developer', content: request.instructions },
      expect.objectContaining({
        role: 'user',
        content: [{ type: 'input_text', text: request.text }],
      }),
    ],
  });
  expect(sent.instructions).toBeUndefined();
  expect(sent.temperature).toBeUndefined();
  expect(sent.tools).toBeUndefined();
});

test('publishes cumulative text without reasoning and captures the terminal usage', async () => {
  const { dependencies, request, source, message } = setup();
  const onText = jest.fn();
  const onUsage = jest.fn().mockResolvedValue(undefined);
  let now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => (now += 5));
  const reasoning: AssistantMessage = {
    ...message(''),
    content: [{ type: 'thinking', thinking: 'private reasoning' }],
  };
  source.push({ type: 'thinking_start', contentIndex: 0, partial: reasoning });
  source.push({
    type: 'thinking_delta',
    contentIndex: 0,
    delta: 'private reasoning',
    partial: reasoning,
  });
  source.push({
    type: 'thinking_end',
    contentIndex: 0,
    content: 'private reasoning',
    partial: reasoning,
  });
  source.push({ type: 'text_delta', contentIndex: 0, delta: '你', partial: message('你') });
  source.push({ type: 'text_delta', contentIndex: 0, delta: '好', partial: message('你好') });
  source.push({ type: 'done', reason: 'stop', message: message('你好') });

  try {
    await expect(generatePiText(dependencies, request, { onText, onUsage })).resolves.toEqual({
      text: '你好',
      finishReason: 'stop',
    });
  } finally {
    clock.mockRestore();
  }
  expect(onText.mock.calls).toEqual([['你'], ['你好']]);
  expect(onUsage).toHaveBeenCalledWith(
    expect.objectContaining({
      usage: expect.objectContaining({ inputTokens: 10, outputTokens: 2, totalTokens: 12 }),
      context: expect.objectContaining({ providerId: 'configured-provider' }),
      metrics: expect.objectContaining({
        timeFirstTokenMs: expect.any(Number),
        timeThinkingMs: expect.any(Number),
        timeCompletionMs: expect.any(Number),
      }),
    }),
  );
});

test('preserves structured provider failures while logging only diagnostic metadata', async () => {
  const { dependencies, request, source, message } = setup();
  const records: LogRecord[] = [];
  const stopLogging = installLogWriter((record) => records.push(record));
  source.push({
    type: 'error',
    reason: 'error',
    error: {
      ...message(''),
      stopReason: 'error',
      errorMessage: 'Rejected oauth-access',
      diagnostics: [
        {
          type: 'provider_response_failure',
          timestamp: 1,
          error: { name: 'ProviderError', message: 'Rejected oauth-access', code: 'quota' },
          details: { statusCode: 429, body: 'private response body' },
        },
      ],
    },
  });
  try {
    await expect(generatePiText(dependencies, request)).rejects.toMatchObject({
      message: 'Rejected [REDACTED]',
      cause: {
        code: 'quota',
        context: expect.objectContaining({ statusCode: 429, finishReason: 'error' }),
      },
    });
  } finally {
    stopLogging();
  }
  expect(records).toContainEqual(
    expect.objectContaining({ 'error.code': 'quota', 'http.status_code': 429 }),
  );
  expect(projectDiagnosticLog(records[0] as unknown as Record<string, unknown>)).toMatchObject({
    level: 'warn',
    module: 'PiTextGeneration',
    message: 'Text generation failed',
    facts: {
      operation: 'pi.text_generation',
      providerId: 'configured-provider',
      modelId: 'translator',
      'error.code': 'quota',
      'http.status_code': 429,
      'error.stage': 'stream',
      'error.category': 'rate_limit',
    },
  });
  expect(JSON.stringify(records)).not.toContain('oauth-access');
  expect(JSON.stringify(records)).not.toContain('private response body');
  expect(JSON.stringify(records)).not.toContain(request.text);
});

test('keeps a quota code when a workflow removes the provider body', async () => {
  const { dependencies, request, source, message } = setup();
  source.push({
    type: 'error',
    reason: 'error',
    error: {
      ...message(''),
      stopReason: 'error',
      errorMessage: 'Too many requests',
      diagnostics: [
        {
          type: 'provider_response_failure',
          timestamp: 1,
          error: { code: 'RATE_LIMITED', message: 'Too many requests' },
          details: {
            status: 429,
            retryable: false,
            body: { error: { code: 'insufficient_quota', message: 'private' } },
          },
        },
      ],
    },
  });
  const failure = await generatePiText(dependencies, request).catch((error: unknown) => error);
  if (!(failure instanceof Error)) throw new Error('Expected text generation to fail');
  expect(failure).toMatchObject({
    cause: {
      code: 'RATE_LIMITED',
      retryable: false,
      context: {
        statusCode: 429,
        providerError: { code: 'insufficient_quota' },
      },
    },
  });
  expect(JSON.stringify(failure.cause)).not.toContain('private');
});

test('preserves length termination so translation cannot save a partial result', async () => {
  const { dependencies, request, source, message } = setup();
  source.push({
    type: 'done',
    reason: 'length',
    message: { ...message('部分'), stopReason: 'length' },
  });
  await expect(generatePiText(dependencies, request)).resolves.toEqual({
    text: '部分',
    finishReason: 'length',
  });
});

test('rejects missing terminal events and redacts OAuth credentials from provider failures', async () => {
  const missing = setup();
  missing.source.end();
  await expect(generatePiText(missing.dependencies, missing.request)).rejects.toThrow(
    'without a completion event',
  );
  const failed = setup();
  failed.source.push({
    type: 'error',
    reason: 'error',
    error: { ...failed.message(''), stopReason: 'error', errorMessage: 'Rejected oauth-access' },
  });
  await expect(generatePiText(failed.dependencies, failed.request)).rejects.toThrow(
    'Rejected [REDACTED]',
  );
});

test('stops the transport and ignores queued chunks after the caller cancels', async () => {
  const { dependencies, request, source, streamFn, message } = setup();
  const controller = new AbortController();
  const cancelled = new Error('Cancelled translation');
  const onText = jest.fn(() => controller.abort(cancelled));
  source.push({ type: 'text_delta', contentIndex: 0, delta: '你', partial: message('你') });
  source.push({ type: 'done', reason: 'stop', message: message('你好') });
  await expect(
    generatePiText(dependencies, request, { signal: controller.signal, onText }),
  ).rejects.toBe(cancelled);
  expect(onText.mock.calls).toEqual([['你']]);
  expect(streamFn.mock.calls[0][2]?.signal?.aborted).toBe(true);
});

test('does not resolve credentials for a pre-aborted request', async () => {
  const { dependencies, request, resolveModel } = setup();
  const controller = new AbortController();
  controller.abort(new Error('Already cancelled'));
  await expect(generatePiText(dependencies, request, { signal: controller.signal })).rejects.toBe(
    controller.signal.reason,
  );
  expect(resolveModel).not.toHaveBeenCalled();
});

test.each([undefined, 512, 65_536, 131_072])(
  'forwards only explicit maxOutputTokens (%s) without fabricating a default cap',
  async (explicit) => {
    const { dependencies, request, resolution, streamFn, source, message } = setup();
    resolution.model.maxTokens = 1_048_576;
    resolution.model.contextWindow = 1_048_576;
    source.push({ type: 'done', reason: 'stop', message: message('OK') });
    await generatePiText(dependencies, {
      ...request,
      options: { ...request.options, maxOutputTokens: explicit },
    });
    const sentOptions = streamFn.mock.calls[0]?.[2];
    if (explicit === undefined) {
      expect(sentOptions).not.toHaveProperty('maxTokens');
    } else {
      expect(sentOptions).toEqual(expect.objectContaining({ maxTokens: explicit }));
    }
  },
);

test.each([
  {
    name: 'omits wire max_tokens when output capability is unknown and caller leaves it unset',
    outputLimits: {
      configuredContextWindow: undefined,
      contextWindowSource: 'unknown' as const,
      configuredMaxOutputTokens: undefined,
      maxOutputTokensSource: 'unknown' as const,
      isOpenRouter: false,
    },
    explicit: undefined,
    expectedWireMaxTokens: undefined,
  },
  {
    name: 'applies window-sized 65536 reservation when model limit equals context window',
    outputLimits: {
      configuredContextWindow: 1_048_576,
      contextWindowSource: 'catalog' as const,
      configuredMaxOutputTokens: 1_048_576,
      maxOutputTokensSource: 'catalog' as const,
      isOpenRouter: false,
    },
    explicit: undefined,
    expectedWireMaxTokens: 65_536,
  },
  {
    name: 'clamps explicit request above known capability to the known ceiling',
    outputLimits: {
      configuredContextWindow: 1_048_576,
      contextWindowSource: 'catalog' as const,
      configuredMaxOutputTokens: 64_000,
      maxOutputTokensSource: 'catalog' as const,
      isOpenRouter: false,
    },
    explicit: 131_072,
    expectedWireMaxTokens: 64_000,
  },
])(
  'delegates wire output cap policy to bindPiStream: $name',
  async ({ outputLimits, explicit, expectedWireMaxTokens }) => {
    const { dependencies, request, resolveModel, resolution } = setup();
    const model = {
      ...resolution.model,
      api: 'openai-completions' as const,
      contextWindow: outputLimits.configuredContextWindow ?? 128_000,
      maxTokens: outputLimits.configuredMaxOutputTokens ?? 8_192,
    };
    const fetch = jest.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    );
    const streamFn = await bindPiStream(
      {
        ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS),
        loadStreamSimple: async () =>
          jest.requireActual('@earendil-works/pi-ai/api/openai-completions').streamSimple,
      },
      {
        shouldStream: false,
        apiKey: 'key',
        fetch,
        headers: {},
        maxRetries: 0,
        outputLimits,
      },
    );
    resolveModel.mockResolvedValue({ ...resolution, model, streamFn, shouldStream: false });
    await expect(
      generatePiText(dependencies, {
        ...request,
        options: { ...request.options, maxOutputTokens: explicit },
      }),
    ).resolves.toEqual({ text: 'OK', finishReason: 'stop' });
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body)) as Record<string, unknown>;
    expect(body.max_completion_tokens ?? body.max_tokens).toBe(expectedWireMaxTokens);
  },
);

test('generates title text in finite mode with one text publication and one usage record', async () => {
  const { dependencies, request, resolveModel, resolution } = setup();
  const model = {
    ...resolution.model,
    api: 'openai-completions' as const,
    compat: { supportsFinishReason: false },
  };
  const fetch = jest.fn(
    async (_input: unknown, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'A short title' } }],
          usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  );
  const streamFn = await bindPiStream(
    {
      ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS),
      loadStreamSimple: async () =>
        jest.requireActual('@earendil-works/pi-ai/api/openai-completions').streamSimple,
    },
    {
      shouldStream: false,
      apiKey: 'key',
      fetch,
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    },
  );
  resolveModel.mockResolvedValue({ ...resolution, model, streamFn, shouldStream: false });
  const onText = jest.fn();
  const onUsage = jest.fn(async () => undefined);
  await expect(
    generatePiText(
      dependencies,
      { ...request, instructions: 'Write a short title.' },
      { onText, onUsage },
    ),
  ).resolves.toEqual({ text: 'A short title', finishReason: 'stop' });
  expect(onText.mock.calls).toEqual([['A short title']]);
  expect(onUsage).toHaveBeenCalledTimes(1);
  expect(onUsage).toHaveBeenCalledWith(
    expect.objectContaining({
      usage: expect.objectContaining({ inputTokens: 10, outputTokens: 3, totalTokens: 13 }),
    }),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ stream: false });
});

test('publishes all finite Responses text blocks together once', async () => {
  const { dependencies, request, resolveModel, resolution } = setup();
  const model = { ...resolution.model, api: 'openai-responses' as const };
  const streamFn = await bindPiStream(
    {
      ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES),
      loadStreamSimple: async () =>
        jest.requireActual('@earendil-works/pi-ai/api/openai-responses').streamSimple,
    },
    {
      shouldStream: false,
      apiKey: 'key',
      fetch: async () =>
        Response.json({
          id: 'response',
          status: 'completed',
          output: [
            {
              id: 'answer',
              type: 'message',
              role: 'assistant',
              content: ['First ', 'second'].map((text) => ({
                type: 'output_text',
                text,
                annotations: [],
              })),
            },
          ],
        }),
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    },
  );
  resolveModel.mockResolvedValue({ ...resolution, model, streamFn, shouldStream: false });
  const onText = jest.fn();
  await expect(generatePiText(dependencies, request, { onText })).resolves.toEqual({
    text: 'First second',
    finishReason: 'stop',
  });
  expect(onText.mock.calls).toEqual([['First second']]);
});

test('preserves raw ProviderAccountError diagnostics in logs without changing thrown error', async () => {
  const { dependencies, request, resolveModel } = setup();
  resolveModel.mockRejectedValueOnce(
    new ProviderAccountError('authorization', { detail: 'not_signed_in' }),
  );
  const logs: LogRecord[] = [];
  const dispose = installLogWriter((record) => logs.push(record));
  try {
    await expect(generatePiText(dependencies, request)).rejects.toThrow(
      'Provider account operation failed: authorization',
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ 'error.stage': 'model_resolution' });
    expect(projectDiagnosticLog(logs[0] as unknown as Record<string, unknown>)).toMatchObject({
      level: 'warn',
      module: 'PiTextGeneration',
      facts: {
        'error.type': 'ProviderAccountError',
        'provider_account.error.reason': 'authorization',
        'provider_account.error.detail': 'not_signed_in',
      },
    });
  } finally {
    dispose();
  }
});
