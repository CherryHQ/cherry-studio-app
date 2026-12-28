import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  FetchFunction,
  Model,
} from '@earendil-works/pi-ai';
import {
  stream as streamAnthropic,
  streamSimple as streamSimpleAnthropic,
} from '@earendil-works/pi-ai/api/anthropic-messages';
import { stream as streamAzure } from '@earendil-works/pi-ai/api/azure-openai-responses';
import { streamSimple as streamSimpleGoogle } from '@earendil-works/pi-ai/api/google-generative-ai';
import {
  stream as streamCodex,
  streamSimple as streamSimpleCodex,
} from '@earendil-works/pi-ai/api/openai-codex-responses';
import {
  stream as streamCompletions,
  streamSimple as streamSimpleCompletions,
} from '@earendil-works/pi-ai/api/openai-completions';
import {
  stream as streamResponses,
  streamSimple as streamSimpleResponses,
} from '@earendil-works/pi-ai/api/openai-responses';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { classifyAutoFallbackError } from '@/backend/utils/autoModelError';
import { normalizeAiError } from '@/backend/utils/normalizeAiError';
import { createAiFailure } from '@/shared/utils/createAiFailure';

import { bindPiStream, resolvePiApiAdapter } from '../piApiAdapters';
import { withPiApiKeyFallback } from '../piApiKeyFallback';
import { piDurableSetupError } from '../piDurableStream';
import { piModelTerminalErrorAttributes } from '../piModelDiagnostics';
import { readPiTerminalError } from '../piModelError';
import type { PiStreamFn as StreamFn } from '../piModelTypes';
import { emptyAssistantMessage, providerErrorEvent } from '../piStreamEvents';

function sse(event: string | undefined, data: unknown): string {
  return `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
}

// Synthetic account claim; the adapter only decodes it for request routing.
const CODEX_API_KEY = `header.${Buffer.from(
  JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' } }),
).toString('base64')}.signature`;

const CASES: { name: string; api: Api; stream: StreamFn; body: string }[] = [
  {
    name: 'OpenAI-compatible error type with a truncated diagnostic body',
    api: 'openai-completions',
    stream: streamCompletions as StreamFn,
    body: sse(undefined, { error: { type: 'rate_limit_error', message: 'x'.repeat(4_500) } }),
  },
  {
    name: 'OpenAI-compatible error body',
    api: 'openai-completions',
    stream: streamCompletions as StreamFn,
    body: sse(undefined, { error: { code: 429, message: 'Rate limited' } }),
  },
  {
    name: 'Responses error event',
    api: 'openai-responses',
    stream: streamResponses as StreamFn,
    body: sse('error', { type: 'error', code: 'rate_limit_exceeded', message: 'Rate limited' }),
  },
  {
    name: 'Responses failed response after an empty text block',
    api: 'openai-responses',
    stream: streamResponses as StreamFn,
    body:
      sse('response.output_item.added', {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'message', id: 'message', role: 'assistant', content: [] },
      }) +
      sse('response.failed', {
        type: 'response.failed',
        response: { status: 'failed', error: { code: 'rate_limit_exceeded', message: 'Limited' } },
      }),
  },
  {
    name: 'Azure Responses failed response',
    api: 'azure-openai-responses',
    stream: streamAzure as StreamFn,
    body: sse('response.failed', {
      type: 'response.failed',
      response: { status: 'failed', error: { code: 'rate_limit_exceeded', message: 'Limited' } },
    }),
  },
  {
    name: 'Anthropic error after an empty thinking block',
    api: 'anthropic-messages',
    stream: streamAnthropic as StreamFn,
    body:
      sse('content_block_start', {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'thinking', thinking: '' },
      }) +
      sse('error', { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limited' } }),
  },
  {
    name: 'Anthropic error type with a truncated diagnostic body',
    api: 'anthropic-messages',
    stream: streamAnthropic as StreamFn,
    body: sse('error', {
      type: 'error',
      error: { type: 'rate_limit_error', message: 'x'.repeat(4_500) },
    }),
  },
];

function model(api: Api): Model<Api> {
  return {
    api,
    provider: 'test',
    id: 'test-model',
    name: 'Test model',
    baseUrl: 'https://provider.example.test/v1',
    reasoning: false,
    input: ['text'],
    contextWindow: 4096,
    maxTokens: 256,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

const success: StreamFn = (model) => {
  const stream = new AssistantMessageEventStream();
  const message: AssistantMessage = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: [{ type: 'text', text: 'Recovered' }],
    stopReason: 'stop',
    timestamp: 1,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  stream.push({ type: 'done', reason: 'stop', message });
  return stream;
};

describe('Pi provider stream errors', () => {
  // Synthetic 503 JSON fixtures, not captured upstream responses.
  test.each([
    {
      error: {
        err_code: -10003,
        message: 'Parameter error. Please check your request parameters.',
      },
      providerCode: '-10003',
      sourceCode: 'provider_error',
    },
    {
      error: { type: 'api_error', err_code: -10003, message: 'Parameter error.' },
      providerCode: '-10003',
      sourceCode: 'api_error',
    },
    {
      error: { param: 'model', message: 'Upstream unavailable' },
      providerCode: undefined,
      sourceCode: 'provider_error',
    },
  ])(
    'keeps the Anthropic HTTP 503 body and classification for $error',
    async ({ error, providerCode, sourceCode }) => {
      const body = JSON.stringify({ error });
      const result = await streamSimpleAnthropic(
        model('anthropic-messages') as Model<'anthropic-messages'>,
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
        {
          apiKey: 'fixture',
          maxRetries: 0,
          fetch: async () =>
            new Response(body, {
              status: 503,
              headers: { 'content-type': 'application/json' },
            }),
        },
      ).result();

      const terminalError = readPiTerminalError(result);
      expect(terminalError?.context?.responseBody).toBe(body);
      expect(terminalError?.code).toBe(sourceCode);
      const attributes = piModelTerminalErrorAttributes(result);
      expect(attributes).toMatchObject({
        'http.status_code': 503,
        'error.category': 'provider_unavailable',
      });
      expect(attributes['error.provider.code']).toBe(providerCode);
    },
  );

  test('recovers a wrapped 503 only for classification, outside the retry and fallback inputs', async () => {
    const error = new Error('Request rejected', {
      cause: Object.assign(new Error('private diagnostic'), { statusCode: 503 }),
    });
    const normalized = normalizeAiError(error);
    expect(normalized).toMatchObject({ retryable: false, context: { statusCode: 503 } });
    const wire = model('openai-completions');
    const attempt = providerErrorEvent(emptyAssistantMessage(wire), error);
    const setup = await piDurableSetupError(wire, error, [])[Symbol.asyncIterator]().next();
    if (setup.done || setup.value.type !== 'error') throw new Error('Expected a setup failure');
    for (const terminal of [attempt.error, setup.value.error]) {
      expect(isRetryableAssistantError(terminal)).toBe(false);
      expect(classifyAutoFallbackError(terminal).category).toBeNull();
      expect(piModelTerminalErrorAttributes(terminal)).toMatchObject({
        'error.category': 'provider_unavailable',
        'http.status_code': 503,
      });
      expect(JSON.stringify(terminal)).not.toContain('private diagnostic');
    }
  });

  test('preserves a quota code through a generic response without changing the attempt', () => {
    const error = {
      code: 'RATE_LIMITED',
      message: 'Too many requests',
      statusCode: 429,
      retryable: false,
      data: { error: { code: 'insufficient_quota', type: 'rate_limit_error', message: 'private' } },
      isUpstreamRateLimit: true,
    };
    const event = providerErrorEvent(emptyAssistantMessage(model('openai-completions')), error);
    const terminal = readPiTerminalError(event.error)!;
    expect(createAiFailure(terminal).failure).toMatchObject({
      reasonCode: 'quota',
      source: { code: 'RATE_LIMITED' },
      context: { statusCode: 429, providerError: { code: 'insufficient_quota' } },
    });
    expect(piModelTerminalErrorAttributes(event.error)['error.provider.code']).toBe(
      'insufficient_quota',
    );
    expect(classifyAutoFallbackError(event.error)).toMatchObject({
      category: 'rate_limited',
      isGlobalRateLimit: false,
    });
    expect(JSON.stringify(event)).not.toContain('private');
    expect(isRetryableAssistantError(event.error)).toBe(false);
  });

  test.each([
    { message: '网络连接已中断', retryable: true, expected: true },
    { message: '503 service unavailable', retryable: false, expected: false },
    { message: 'insufficient_quota', retryable: true, expected: false },
  ])('uses structured retryability for $message', ({ message, retryable, expected }) => {
    const event = providerErrorEvent(emptyAssistantMessage(model('openai-completions')), {
      message,
      retryable,
    });
    expect(isRetryableAssistantError(event.error)).toBe(expected);
    expect(isRetryableAssistantError({ ...event.error, stopReason: 'aborted' })).toBe(false);
  });

  test.each([
    { status: 503, expected: true },
    { status: 429, expected: true },
    { status: 401, expected: false },
  ])('uses the provider status when its message is opaque: $status', ({ status, expected }) => {
    const event = providerErrorEvent(emptyAssistantMessage(model('openai-completions')), {
      message: '请求失败',
      status,
    });
    expect(isRetryableAssistantError(event.error)).toBe(expected);
  });

  test.each([
    { code: 'server_error', expected: true },
    { code: 'rate_limit_exceeded', expected: true },
    { code: 'insufficient_quota', expected: false },
  ])('classifies an opaque provider message by its code: $code', ({ code, expected }) => {
    const event = providerErrorEvent(emptyAssistantMessage(model('openai-responses')), {
      message: '请求失败',
      code,
    });
    expect(isRetryableAssistantError(event.error)).toBe(expected);
  });

  test.each([
    {
      endpointType: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      adapterFamily: undefined,
      streamSimple: streamSimpleGoogle,
      message: '网络连接已中断。',
    },
    {
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      adapterFamily: undefined,
      streamSimple: streamSimpleCompletions,
      message: '网络连接已中断。',
    },
    {
      endpointType: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      adapterFamily: undefined,
      streamSimple: streamSimpleAnthropic,
      message: 'Software caused connection abort',
    },
    {
      endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
      adapterFamily: undefined,
      streamSimple: streamSimpleResponses,
      message: 'Software caused connection abort',
    },
    {
      endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
      adapterFamily: 'openai-codex',
      streamSimple: streamSimpleCodex,
      message: '网络连接已中断。',
    },
  ])(
    'retries a $endpointType connection dropped mid-body: $message',
    async ({ endpointType, adapterFamily, streamSimple, message }) => {
      const adapter = resolvePiApiAdapter(endpointType, adapterFamily);
      // Jest loads the same installed adapter through CommonJS; Metro uses its import entry.
      const loadStream = jest
        .spyOn(adapter, 'loadStreamSimple')
        .mockResolvedValue(streamSimple as unknown as StreamFn);
      const stream = await bindPiStream(adapter, {
        shouldStream: true,
        apiKey: adapter.api === 'openai-codex-responses' ? CODEX_API_KEY : 'test-key',
        // The native layer reports the drop as an OS-localized message without status or code.
        fetch: async () =>
          new Response(
            new ReadableStream({
              start: (controller) => controller.enqueue(new TextEncoder().encode(': ping\n\n')),
              pull: (controller) => controller.error(new Error(message)),
            }),
            { headers: { 'Content-Type': 'text/event-stream' } },
          ),
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
      });
      loadStream.mockRestore();
      const source = await stream(
        model(adapter.api),
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
        {},
      );
      const result = await source.result();
      expect(result).toMatchObject({ stopReason: 'error', errorMessage: message });
      expect(isRetryableAssistantError(result)).toBe(true);
      expect(result.diagnostics?.at(-1)).toMatchObject({
        type: 'provider_response_failure',
        error: { code: 'stream_disconnected' },
        details: { retryable: true },
      });
    },
  );

  test.each([
    {
      name: 'Gemini',
      endpointType: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
      adapterFamily: undefined,
      streamSimple: streamSimpleGoogle,
    },
    {
      name: 'OpenAI Chat',
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      adapterFamily: undefined,
      streamSimple: streamSimpleCompletions,
    },
    {
      name: 'Anthropic',
      endpointType: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      adapterFamily: undefined,
      streamSimple: streamSimpleAnthropic,
    },
    {
      name: 'OpenAI Responses',
      endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
      adapterFamily: undefined,
      streamSimple: streamSimpleResponses,
    },
    {
      name: 'Codex',
      endpointType: ENDPOINT_TYPE.OPENAI_RESPONSES,
      adapterFamily: 'openai-codex',
      streamSimple: streamSimpleCodex,
    },
  ])(
    'classifies a $name request that receives no response as a network failure',
    async ({ endpointType, adapterFamily, streamSimple }) => {
      const adapter = resolvePiApiAdapter(endpointType, adapterFamily);
      const loadStream = jest
        .spyOn(adapter, 'loadStreamSimple')
        .mockResolvedValue(streamSimple as unknown as StreamFn);
      const stream = await bindPiStream(adapter, {
        shouldStream: true,
        apiKey: adapter.api === 'openai-codex-responses' ? CODEX_API_KEY : 'test-key',
        // The native layer rejects with an OS-localized message without status or code.
        fetch: async () => {
          throw new Error('fetch failed: 似乎已断开与互联网的连接。');
        },
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
      });
      loadStream.mockRestore();
      const source = await stream(
        model(adapter.api),
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
        {},
      );
      const result = await source.result();
      expect(result.stopReason).toBe('error');
      // The code is diagnostic only; the existing retry decision still applies.
      expect(isRetryableAssistantError(result)).toBe(true);
      expect(piModelTerminalErrorAttributes(result)).toMatchObject({
        'error.code': 'no_response',
        'error.stage': 'stream',
        'error.category': 'network',
        'error.retryable': true,
      });
    },
  );

  test('does not classify a cancelled connection attempt as a network failure', async () => {
    // Codex surfaces the fetch rejection itself; the SDK adapters replace it on abort.
    const adapter = resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES, 'openai-codex');
    const loadStream = jest
      .spyOn(adapter, 'loadStreamSimple')
      .mockResolvedValue(streamSimpleCodex as unknown as StreamFn);
    const controller = new AbortController();
    const stream = await bindPiStream(adapter, {
      shouldStream: true,
      apiKey: CODEX_API_KEY,
      fetch: async () => {
        controller.abort();
        throw new Error('fetch failed: The operation was aborted.');
      },
      headers: {},
      maxRetries: 0,
      maxTokens: 256,
    });
    loadStream.mockRestore();
    const result = await (
      await stream(
        model(adapter.api),
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
        { signal: controller.signal },
      )
    ).result();
    expect(result.stopReason).toBe('aborted');
    expect(result.diagnostics?.at(-1)?.error?.code).toBeUndefined();
  });

  test.each([
    { status: 503, body: '暂时不可用', retryable: true },
    { status: 429, body: '暂时不可用', retryable: true },
    { status: 401, body: 'service unavailable', retryable: false },
    {
      status: 429,
      body: JSON.stringify({ error: { code: 'usage_limit_reached', message: 'Quota exhausted' } }),
      retryable: false,
    },
  ])('preserves Codex HTTP $status retry classification for $body', async (testCase) => {
    const stream = streamCodex(
      model('openai-codex-responses') as Model<'openai-codex-responses'>,
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      {
        apiKey: CODEX_API_KEY,
        transport: 'sse',
        maxRetries: 0,
        fetch: async () => new Response(testCase.body, { status: testCase.status }),
      },
    );
    const result = await stream.result();
    expect(result.stopReason).toBe('error');
    expect(result.diagnostics?.at(-1)).toMatchObject({
      type: 'provider_response_failure',
      details: { status: testCase.status },
    });
    expect(isRetryableAssistantError(result)).toBe(testCase.retryable);
  });

  test.each([
    { error: { code: 'rate_limit_exceeded', message: 'Retry in one second' }, retryable: true },
    { error: { type: 'rate_limit_exceeded', message: 'Retry in one second' }, retryable: true },
    { error: { message: '请求过于频繁，请稍后重试' }, retryable: true },
    { error: { code: 'usage_limit_reached', message: '请求失败' }, retryable: false },
    { error: { type: 'usage_not_included', message: '请求失败' }, retryable: false },
    {
      error: { code: 'subscription_sharing_usage_limit_exceeded', message: '请求失败' },
      retryable: false,
    },
    {
      error: {
        code: 'subscription_sharing_workplace_individual_usage_limit_exceeded',
        message: '请求失败',
      },
      retryable: false,
    },
    { error: { code: 'insufficient_quota', message: '请求失败' }, retryable: false },
    { error: { code: 'billing_not_active', message: '请求失败' }, retryable: false },
  ])('distinguishes Codex JSON throttling from quota exhaustion: $error', async (testCase) => {
    const body = JSON.stringify({ error: testCase.error });
    const stream = streamCodex(
      model('openai-codex-responses') as Model<'openai-codex-responses'>,
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      {
        apiKey: CODEX_API_KEY,
        transport: 'sse',
        maxRetries: 0,
        fetch: async () => new Response(body, { status: 429 }),
      },
    );
    const result = await stream.result();
    expect(result.stopReason).toBe('error');
    expect(result.diagnostics?.at(-1)).toMatchObject({
      type: 'provider_response_failure',
      error: { code: testCase.error.code ?? testCase.error.type ?? '' },
      details: { status: 429 },
    });
    expect(isRetryableAssistantError(result)).toBe(testCase.retryable);
    if (testCase.retryable) expect(result.errorMessage).toBe(testCase.error.message);
  });

  test('retains Codex stream error codes over HTTP 200', async () => {
    const stream = streamCodex(
      model('openai-codex-responses') as Model<'openai-codex-responses'>,
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      {
        apiKey: CODEX_API_KEY,
        transport: 'sse',
        maxRetries: 0,
        fetch: async () =>
          new Response(
            sse('error', { type: 'error', code: 'server_error', message: '暂时不可用' }),
            { headers: { 'Content-Type': 'text/event-stream' } },
          ),
      },
    );
    const result = await stream.result();
    expect(result.diagnostics?.at(-1)).toMatchObject({
      type: 'provider_response_failure',
      error: { name: 'CodexApiError', code: 'server_error' },
    });
    expect(isRetryableAssistantError(result)).toBe(true);
  });

  test.each(CASES)('switches keys for $name over HTTP 200', async (testCase) => {
    // Exercise the installed SDK/parser and its patch; no live provider requests.
    const fetch = jest.fn(
      async () => new Response(testCase.body, { headers: { 'Content-Type': 'text/event-stream' } }),
    );
    const primary: StreamFn = (model, context, options) =>
      testCase.stream(model, context, { ...options, apiKey: 'failed-key', maxRetries: 0, fetch });
    const fallback = jest.fn(async () => success);
    const stream = await withPiApiKeyFallback([async () => primary, fallback])(
      model(testCase.api),
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      {},
    );
    const events: AssistantMessageEvent[] = [];
    for await (const event of stream) events.push(event);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(events.map((event) => event.type)).toEqual(['start', 'done']);
    expect((await stream.result()).content).toEqual([{ type: 'text', text: 'Recovered' }]);
  });
});

describe('Gemini injected transport', () => {
  const context = normalizeContext({
    messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
  });
  const googleModel = model('google-generative-ai');
  const bind = (fetch: FetchFunction) =>
    bindPiStream(
      {
        ...resolvePiApiAdapter(ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT),
        loadStreamSimple: async () => streamSimpleGoogle as unknown as StreamFn,
      },
      {
        shouldStream: true,
        apiKey: 'test-key',
        fetch,
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
      },
    );

  test('keeps concurrent Gemini clients on their own fetch without touching global fetch', async () => {
    const globalFetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected global fetch'));
    try {
      const streams = await Promise.all(
        ['first', 'second'].map(async (label) => {
          const stream = await bind(
            async () =>
              new Response(
                sse(undefined, {
                  candidates: [
                    { content: { role: 'model', parts: [{ text: label }] }, finishReason: 'STOP' },
                  ],
                }),
                { headers: { 'Content-Type': 'text/event-stream' } },
              ),
          );
          return (await stream(googleModel, context, {})).result();
        }),
      );
      expect(streams.map((result) => result.content)).toEqual([
        [{ type: 'text', text: 'first' }],
        [{ type: 'text', text: 'second' }],
      ]);
      expect(streams.map((result) => result.stopReason)).toEqual(['stop', 'stop']);
      expect(globalFetch).not.toHaveBeenCalled();
    } finally {
      globalFetch.mockRestore();
    }
  });

  test('forwards cancellation during body reading without making it retryable', async () => {
    const controller = new AbortController();
    let requestSignal: AbortSignal | null | undefined;
    const fetch = jest.fn(async (_input: unknown, init?: RequestInit) => {
      requestSignal = init?.signal;
      return new Response(
        new ReadableStream({
          start: (body) => body.enqueue(new TextEncoder().encode(': ping\n\n')),
          pull: (body) => {
            controller.abort();
            body.error(new Error('操作已取消。'));
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    });
    const stream = await bind(fetch);
    const result = await (
      await stream(googleModel, context, { signal: controller.signal })
    ).result();
    expect(result.stopReason).toBe('aborted');
    expect(requestSignal?.aborted).toBe(true);
    expect(isRetryableAssistantError(result)).toBe(false);
    expect(result.diagnostics?.at(-1)?.error?.code).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test.each([
    { finishReason: 'SAFETY', category: 'content_filter' },
    { finishReason: 'MALFORMED_FUNCTION_CALL', category: 'unknown' },
    { finishReason: 'UNEXPECTED_TOOL_CALL', category: 'unknown' },
  ])(
    'retains the provider terminal reason $finishReason with category $category',
    async ({ finishReason, category }) => {
      const stream = await bind(
        async () =>
          new Response(
            sse(undefined, {
              candidates: [{ finishReason }],
            }),
            { headers: { 'Content-Type': 'text/event-stream' } },
          ),
      );
      const result = await (await stream(googleModel, context, {})).result();
      expect(result).toMatchObject({ stopReason: 'error', rawStopReason: finishReason });
      expect(piModelTerminalErrorAttributes(result)).toMatchObject({
        'error.category': category,
        'error.retryable': false,
      });
    },
  );

  test('extracts rejected parameter from plain-text OpenAI Responses HTTP 400 errors', async () => {
    const responsesModel = { ...model('openai-responses'), provider: 'openai' };
    const source = streamSimpleResponses(
      responsesModel as Model<'openai-responses'>,
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      {
        apiKey: 'test-key',
        maxRetries: 0,
        fetch: async () =>
          new Response("Unsupported parameter: 'max_output_tokens' is not supported", {
            status: 400,
            headers: { 'content-type': 'text/plain' },
          }),
      },
    );
    const result = await source.result();
    expect(result.stopReason).toBe('error');
    expect(piModelTerminalErrorAttributes(result)).toMatchObject({
      'http.status_code': 400,
      'error.provider.param': 'max_output_tokens',
      'error.category': 'invalid_input',
    });
  });

  test('extracts structured Gemini error metadata from message-only JSON errors', async () => {
    const rejectedStream = await bind(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: "Unsupported parameter: 'maxOutputTokens'",
              status: 'INVALID_ARGUMENT',
            },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
    );
    const rejected = await (await rejectedStream(googleModel, context, {})).result();
    expect(rejected.stopReason).toBe('error');
    expect(piModelTerminalErrorAttributes(rejected)).toMatchObject({
      'http.status_code': 400,
      'error.provider.code': '400',
      'error.provider.type': 'INVALID_ARGUMENT',
      'error.provider.param': 'maxOutputTokens',
      'error.category': 'invalid_input',
    });

    const privateStream = await bind(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'private prompt violation',
              status: 'INVALID_ARGUMENT',
            },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
    );
    const withPrivateText = await (await privateStream(googleModel, context, {})).result();
    const attributes = piModelTerminalErrorAttributes(withPrivateText);
    expect(attributes).toMatchObject({
      'http.status_code': 400,
      'error.provider.code': '400',
      'error.provider.type': 'INVALID_ARGUMENT',
    });
    expect(JSON.stringify(attributes)).not.toMatch(/private|prompt/);
  });

  test('keeps an early end without a finish reason distinct from a provider rejection', async () => {
    const stream = await bind(
      async () =>
        new Response(
          sse(undefined, {
            candidates: [{ content: { role: 'model', parts: [{ text: 'Partial' }] } }],
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
    );
    const result = await (await stream(googleModel, context, {})).result();
    expect(result.stopReason).toBe('error');
    expect(result.rawStopReason).toBeUndefined();
    expect(result.errorMessage).toContain('without a finish reason');
    expect(piModelTerminalErrorAttributes(result)['error.category']).toBe('unknown');
    // Pi already retries incomplete streams; an absent provider reason must not disable that.
    expect(isRetryableAssistantError(result)).toBe(true);
  });
});
