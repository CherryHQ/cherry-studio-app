import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import type {
  AssistantMessage,
  AssistantMessageEvent,
  JsonObject,
  Model,
} from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { modelService } from '@/backend/services/providers/modelData';
import { providerService } from '@/backend/services/providers/providerData';
import type { Model as AppModel } from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { withPiApiKeyFallback } from '../piApiKeyFallback';
import { readPiTerminalError } from '../piModelError';
import { createPiModelResolver } from '../piModelResolver';
import type { PiStreamFn as StreamFn } from '../piModelTypes';
import {
  PiNonStreamingResponseError,
  PiNonStreamingUnsupportedError,
} from '../piNonStreamingFetch';
import { providerErrorEvent } from '../piStreamEvents';

const MODEL: Model<'openai-completions'> = {
  api: 'openai-completions',
  provider: 'test',
  id: 'model',
  name: 'Model',
  baseUrl: 'https://example.test',
  reasoning: false,
  input: ['text'],
  contextWindow: 4096,
  maxTokens: 256,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

function message(status?: number): AssistantMessage {
  return {
    role: 'assistant',
    api: MODEL.api,
    provider: MODEL.provider,
    model: MODEL.id,
    timestamp: 1,
    content: [],
    stopReason: status ? 'error' : 'stop',
    ...(status
      ? {
          errorMessage: `HTTP ${status}`,
          diagnostics: [{ type: 'provider_response_failure', timestamp: 1, details: { status } }],
        }
      : {}),
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function source(result: AssistantMessage, contentEvents: AssistantMessageEvent[] = []) {
  const stream = new AssistantMessageEventStream();
  stream.push({ type: 'start', partial: result });
  for (const event of contentEvents) stream.push(event);
  if (result.stopReason === 'error' || result.stopReason === 'aborted') {
    stream.push({ type: 'error', reason: result.stopReason, error: result });
  } else {
    stream.push({ type: 'done', reason: 'stop', message: result });
  }
  stream.end();
  return stream;
}

function ring(...streams: StreamFn[]): StreamFn {
  return withPiApiKeyFallback(streams.map((stream) => async () => stream));
}

function failure(details: Record<string, unknown>, code?: string | number): AssistantMessage {
  const result = message();
  result.stopReason = 'error';
  result.diagnostics = [
    {
      type: 'provider_response_failure',
      timestamp: 1,
      error: { message: 'Provider failure', code },
      details: details as JsonObject,
    },
  ];
  return result;
}

async function collect(streamFn: StreamFn, signal?: AbortSignal) {
  const stream = await streamFn(MODEL, normalizeContext({ messages: [] }), { signal });
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return { events, result: await stream.result() };
}

describe('Pi API key failover', () => {
  test.each([
    new PiNonStreamingResponseError('invalid_response'),
    new PiNonStreamingUnsupportedError('openai-codex-responses'),
    {
      code: 'context_length_exceeded',
      message: 'Estimated input leaves insufficient room.',
      status: 400,
      retryable: false,
    },
    {
      code: 'unsupported_value',
      message: 'Invalid max_output_tokens (8): must be at least 16.',
      status: 400,
      retryable: false,
    },
  ])('preserves a locally identified terminal failure without rotating keys: %p', async (error) => {
    const terminal = providerErrorEvent(message(), error).error;
    delete terminal.diagnostics!.at(-1)!.details!.retryable;
    const fallback = jest.fn(async () => () => source(message()));
    const stream = withPiApiKeyFallback([async () => () => source(terminal), fallback]);
    expect((await collect(stream)).result).toBe(terminal);
    expect(fallback).not.toHaveBeenCalled();
  });

  test.each([
    new PiNonStreamingResponseError('invalid_response'),
    new PiNonStreamingUnsupportedError('openai-codex-responses'),
  ])('does not rotate keys after a thrown local failure: %p', async (error) => {
    const fallback = jest.fn(async () => () => source(message()));
    const stream = withPiApiKeyFallback([
      async () => {
        throw error;
      },
      fallback,
    ]);
    const { result } = await collect(stream);
    expect(result.errorMessage).toBe(error.message);
    expect(result.diagnostics?.at(-1)?.error).toMatchObject({ name: error.name, code: error.code });
    expect(fallback).not.toHaveBeenCalled();
  });

  test('continues provider failover when only the code and retryable flag resemble a local error', async () => {
    const terminal = providerErrorEvent(
      message(),
      Object.assign(new Error('Limited'), {
        code: 'non_streaming_response_invalid',
        retryable: false,
        status: 429,
      }),
    ).error;
    const fallback = jest.fn(async () => () => source(message()));
    expect(
      (await collect(withPiApiKeyFallback([async () => () => source(terminal), fallback]))).result
        .stopReason,
    ).toBe('stop');
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  test('does not repeat provider web work on another key before answer text arrives', async () => {
    const nextKey = jest.fn(() => source(message()));
    const first: StreamFn = async (model, _context, options) => {
      await options?.onProviderStreamEvent?.(
        { type: 'response.web_search_call.in_progress' },
        model,
      );
      return source(message(503));
    };
    const { result } = await collect(ring(first, nextKey));
    expect(result.stopReason).toBe('error');
    expect(nextKey).not.toHaveBeenCalled();
  });
  test('advances past failed keys, hides failed attempts, and keeps the working key for later tool steps', async () => {
    const calls: string[] = [];
    const attempt =
      (key: string, status?: number): StreamFn =>
      () => {
        calls.push(key);
        return source(message(status));
      };
    const stream = ring(attempt('b', 401), attempt('c', 503), attempt('a'));

    const first = await collect(stream);
    expect(first.result.stopReason).toBe('stop');
    expect(first.events.map((event) => event.type)).toEqual(['start', 'done']);
    expect((await collect(stream)).result.stopReason).toBe('stop');
    expect(calls).toEqual(['b', 'c', 'a', 'a']);
  });

  test('walks the whole ring from the serving key on a later failure', async () => {
    const calls: string[] = [];
    const statuses: Record<string, (number | undefined)[]> = {
      a: [429, 200],
      b: [undefined, 503],
      c: [500],
    };
    const attempt =
      (key: string): StreamFn =>
      () => {
        calls.push(key);
        const status = statuses[key].shift();
        return source(message(status === 200 ? undefined : status));
      };
    const stream = ring(attempt('a'), attempt('b'), attempt('c'));

    expect((await collect(stream)).result.stopReason).toBe('stop');
    expect((await collect(stream)).result.stopReason).toBe('stop');
    expect(calls).toEqual(['a', 'b', 'b', 'c', 'a']);
  });

  test('tries each key once per failed request and reports the last failure', async () => {
    const calls: string[] = [];
    const attempt =
      (key: string, status: number): StreamFn =>
      () => {
        calls.push(key);
        return source(message(status));
      };
    const stream = ring(attempt('a', 401), attempt('b', 502), attempt('c', 429));

    expect((await collect(stream)).result.errorMessage).toBe('HTTP 429');
    expect(calls).toEqual(['a', 'b', 'c']);
  });

  test('treats a credential that cannot be resolved as a failed attempt', async () => {
    const calls: string[] = [];
    const stream = withPiApiKeyFallback([
      async () => () => {
        calls.push('a');
        return source(message(429));
      },
      async () => {
        calls.push('b');
        throw new Error('Key was removed');
      },
      async () => () => {
        calls.push('c');
        return source(message());
      },
    ]);

    expect((await collect(stream)).result.stopReason).toBe('stop');
    expect((await collect(stream)).result.stopReason).toBe('stop');
    expect(calls).toEqual(['a', 'b', 'c', 'c']);
  });

  test('reports a credential resolution failure when it is the last attempt', async () => {
    const stream = withPiApiKeyFallback([
      async () => () => source(message(503)),
      async () => {
        throw Object.assign(new Error('Key was removed'), { code: 'key_missing' });
      },
    ]);

    const { events, result } = await collect(stream);
    expect(events.map((event) => event.type)).toEqual(['start', 'error']);
    expect(result).toMatchObject({ stopReason: 'error', errorMessage: 'Key was removed' });
    expect(result.diagnostics?.at(-1)?.error?.code).toBe('key_missing');
  });

  test.each([401, 402, 403, 404, 408, 429, 500, 502, 503, 529])(
    'changes keys for HTTP %s',
    async (status) => {
      const result = await collect(
        ring(
          () => source(message(status)),
          () => source(message()),
        ),
      );

      expect(result.result.stopReason).toBe('stop');
    },
  );

  test.each([
    {},
    { status: '429' },
    { body: { type: 'overloaded_error' } },
    { body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } },
    { body: '{invalid JSON: 400}' },
    { status: 503, body: { error: { code: 400 } } },
  ])('changes keys for server and in-stream failures: %p', async (details) => {
    const result = await collect(
      ring(
        () => source(failure(details)),
        () => source(message()),
      ),
    );

    expect(result.result.stopReason).toBe('stop');
    expect(result.events.map((event) => event.type)).toEqual(['start', 'done']);
  });

  test.each([
    { details: { status: 400 } },
    { details: { statusCode: '400' } },
    { details: {}, code: 400 },
    { details: { body: { error: { code: 400, status: 'INVALID_ARGUMENT' } } } },
    { details: { body: JSON.stringify({ error: { code: '400' } }) } },
  ])('keeps the key for a rejected request: %p', async ({ details, code }) => {
    const rejected = failure(details, code);
    const fallback = jest.fn(async () => () => source(message()));

    expect(
      (await collect(withPiApiKeyFallback([async () => () => source(rejected), fallback]))).result,
    ).toBe(rejected);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('does not read HTTP 400 from error text', async () => {
    const result = message();
    result.stopReason = 'error';
    result.errorMessage = '400 Bad Request';

    expect(
      (
        await collect(
          ring(
            () => source(result),
            () => source(message()),
          ),
        )
      ).result.stopReason,
    ).toBe('stop');
  });

  test.each(['text', 'thinking', 'toolcall'] as const)(
    'preserves a partial %s response instead of replaying it with another key',
    async (kind) => {
      const failure = message(429);
      if (kind === 'text') failure.content = [{ type: 'text', text: 'already generated' }];
      if (kind === 'thinking') {
        failure.content = [{ type: 'thinking', thinking: 'already generated' }];
      }
      const event: AssistantMessageEvent = {
        type: `${kind}_start`,
        contentIndex: 0,
        partial: failure,
      };
      const fallback = jest.fn(async () => () => source(message()));
      const stream = withPiApiKeyFallback([async () => () => source(failure, [event]), fallback]);

      const result = await collect(stream);
      expect(result.events.map((event) => event.type)).toEqual(['start', `${kind}_start`, 'error']);
      expect(result.result).toBe(failure);
      expect(fallback).not.toHaveBeenCalled();
    },
  );

  test.each(['text', 'thinking'] as const)(
    'discards empty %s blocks before switching keys',
    async (kind) => {
      const failure = message(429);
      failure.content =
        kind === 'text' ? [{ type: 'text', text: '' }] : [{ type: 'thinking', thinking: '' }];
      const events: AssistantMessageEvent[] = [
        { type: `${kind}_start`, contentIndex: 0, partial: failure },
        { type: `${kind}_delta`, contentIndex: 0, delta: '', partial: failure },
        { type: `${kind}_end`, contentIndex: 0, content: '', partial: failure },
      ];
      const result = await collect(
        ring(
          () => source(failure, events),
          () => source(message()),
        ),
      );

      expect(result.result.stopReason).toBe('stop');
      expect(result.events.map((event) => event.type)).toEqual(['start', 'done']);
    },
  );

  test('flushes buffered events in order when real content commits the response', async () => {
    const empty = message();
    empty.content = [{ type: 'text', text: '' }];
    const failure = message(429);
    failure.content = [{ type: 'text', text: 'Hello' }];
    const events: AssistantMessageEvent[] = [
      { type: 'text_start', contentIndex: 0, partial: empty },
      { type: 'text_delta', contentIndex: 0, delta: 'Hello', partial: failure },
    ];
    const fallback = jest.fn(async () => () => source(message()));
    const result = await collect(
      withPiApiKeyFallback([async () => () => source(failure, events), fallback]),
    );

    expect(result.events.map((event) => event.type)).toEqual([
      'start',
      'text_start',
      'text_delta',
      'error',
    ]);
    expect(result.result.content).toEqual(failure.content);
    expect(fallback).not.toHaveBeenCalled();
  });

  test.each(['stop', 'error', 'aborted'] as const)(
    'flushes buffered empty events on terminal %s when no switch occurs',
    async (stopReason) => {
      const terminal = { ...message(stopReason === 'error' ? 400 : undefined), stopReason };
      terminal.content = [{ type: 'text', text: '' }];
      const fallback = jest.fn(async () => () => source(message()));
      const result = await collect(
        withPiApiKeyFallback([
          async () => () =>
            source(terminal, [{ type: 'text_start', contentIndex: 0, partial: terminal }]),
          fallback,
        ]),
      );

      expect(result.events.map((event) => event.type)).toEqual([
        'start',
        'text_start',
        stopReason === 'stop' ? 'done' : 'error',
      ]);
      expect(result.result).toBe(terminal);
      expect(fallback).not.toHaveBeenCalled();
    },
  );

  test('preserves signed reasoning even when its visible text is empty', async () => {
    const failure = message(429);
    failure.content = [{ type: 'thinking', thinking: '', thinkingSignature: 'signed' }];
    const fallback = jest.fn(async () => () => source(message()));

    expect(
      (await collect(withPiApiKeyFallback([async () => () => source(failure), fallback]))).result,
    ).toBe(failure);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('preserves content included only in the terminal error', async () => {
    const failure = message(401);
    failure.content = [{ type: 'text', text: 'already generated' }];
    const fallback = jest.fn(async () => () => source(message()));
    const result = await collect(
      withPiApiKeyFallback([async () => () => source(failure), fallback]),
    );

    expect(result.result.content).toEqual(failure.content);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('does not start a replacement request after cancellation during credential resolution', async () => {
    const controller = new AbortController();
    const replacement = jest.fn(() => source(message()));
    const stream = withPiApiKeyFallback([
      async () => () => source(message(401)),
      async () => {
        controller.abort(new Error('Cancelled'));
        return replacement;
      },
    ]);

    expect((await collect(stream, controller.signal)).result.stopReason).toBe('aborted');
    expect(replacement).not.toHaveBeenCalled();
  });

  test('does not send a request when already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const primary = jest.fn(() => source(message(401)));
    const fallback = jest.fn(async () => () => source(message()));

    const result = await collect(
      withPiApiKeyFallback([async () => primary, fallback]),
      controller.signal,
    );
    expect(result.result.stopReason).toBe('aborted');
    expect(primary).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  test('does not switch keys for an aborted provider response', async () => {
    const failure = { ...message(401), stopReason: 'aborted' as const };
    const fallback = jest.fn(async () => () => source(message()));

    expect(
      (await collect(withPiApiKeyFallback([async () => () => source(failure), fallback]))).result
        .stopReason,
    ).toBe('aborted');
    expect(fallback).not.toHaveBeenCalled();
  });

  test.each([
    Object.assign(new Error('Unauthorized'), { status: 401 }),
    new TypeError('Network request failed'),
  ])('changes keys after a failure thrown before the stream exists: %p', async (error) => {
    const stream = ring(
      () => {
        throw error;
      },
      () => source(message()),
    );

    expect((await collect(stream)).result.stopReason).toBe('stop');
  });

  test('keeps the key for an HTTP 400 thrown before the stream exists', async () => {
    const fallback = jest.fn(async () => () => source(message()));
    const stream = withPiApiKeyFallback([
      async () => () => {
        throw Object.assign(new Error('Bad request'), { status: 400 });
      },
      fallback,
    ]);

    expect((await collect(stream)).result.errorMessage).toBe('Bad request');
    expect(fallback).not.toHaveBeenCalled();
  });

  test('treats an unexpectedly closed stream as a failure', async () => {
    const incomplete = () => {
      const stream = new AssistantMessageEventStream();
      stream.end();
      return stream;
    };

    expect((await collect(ring(incomplete, () => source(message())))).result.stopReason).toBe(
      'stop',
    );
    expect((await collect(ring(incomplete))).result).toMatchObject({
      stopReason: 'error',
      errorMessage: 'The model response ended without a terminal event.',
    });
  });
});

const mockFiniteFetch = jest.fn();
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockFiniteFetch(...args) }));
jest.mock('@/backend/services/providers/modelData', () => ({
  modelService: { getById: jest.fn() },
}));
jest.mock('@/backend/services/providers/providerData', () => ({
  providerService: { getByProviderId: jest.fn(), resolveApiKey: jest.fn(), listApiKeys: jest.fn() },
}));

describe('resolved finite key failover', () => {
  beforeEach(installProviderRegistryTestSnapshot);
  afterEach(() => jest.restoreAllMocks());

  async function resolveFinite(isCodex = false) {
    const endpoint = isCodex
      ? ENDPOINT_TYPE.OPENAI_RESPONSES
      : ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const keys = ['a', 'b'].map((id) => ({ id, key: `secret-${id}`, isEnabled: true }));
    const provider: Provider = {
      id: 'test',
      name: 'Test',
      isEnabled: true,
      authType: 'api-key',
      authMethods: ['api-key'],
      apiFeatures: { ...DEFAULT_API_FEATURES },
      apiKeys: keys,
      settings: {},
      defaultChatEndpoint: endpoint,
      endpointConfigs: {
        [endpoint]: {
          baseUrl: isCodex ? 'https://chatgpt.com/backend-api' : 'https://provider.test/v1',
          adapterFamily: isCodex ? 'openai-codex' : 'openai-compatible',
        },
      },
      ...(isCodex ? { presetProviderId: 'openai-codex' } : {}),
    };
    const appModel: AppModel = {
      id: 'test::model',
      providerId: 'test',
      modelId: 'model',
      name: 'Model',
      isEnabled: true,
      isHidden: false,
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
      endpointTypes: [endpoint],
      supportsStreaming: false,
    };
    jest.mocked(providerService.getByProviderId).mockResolvedValue(provider);
    jest.mocked(modelService.getById).mockResolvedValue(appModel);
    jest
      .mocked(providerService.listApiKeys)
      .mockReset()
      .mockResolvedValue({ keys } as never);
    jest
      .mocked(providerService.resolveApiKey)
      .mockReset()
      .mockImplementation(async (_providerId, override) => ({
        value: override ?? keys[0].key,
        apiKeySelection: { attribution: 'explicit', id: override ? 'b' : 'a', masked: '****' },
      }));
    return createPiModelResolver().resolveModel(
      { providerId: 'test', modelId: 'model' },
      {},
      'session',
    );
  }

  test.each([
    {
      body: '{"choices":[]}',
      status: 200,
      contentType: 'application/json',
      error: new PiNonStreamingResponseError('invalid_response'),
    },
    {
      body: 'data: [DONE]\n\n',
      status: 200,
      contentType: 'text/event-stream',
      error: new PiNonStreamingUnsupportedError('openai-completions'),
    },
    {
      body: '{"error":{"message":"Streaming is required for this operation."}}',
      status: 400,
      contentType: 'application/json',
      error: new PiNonStreamingUnsupportedError('openai-completions'),
    },
    {
      body: '{"error":{"message":"This model only supports streaming."}}',
      status: 422,
      contentType: 'application/json',
      error: new PiNonStreamingUnsupportedError('openai-completions'),
    },
    {
      body: '{"error":{"message":"The model does not support stream=false"}}',
      status: 422,
      contentType: 'application/json',
      error: new PiNonStreamingUnsupportedError('openai-completions'),
    },
    {
      body: '{"error":{"message":"Unsupported value.","code":"streaming_required","param":"stream"}}',
      status: 422,
      contentType: 'application/json',
      error: new PiNonStreamingUnsupportedError('openai-completions'),
    },
  ])(
    'finite failure ($status, $contentType) stops the two-key ring after one request',
    async ({ body, status, contentType, error }) => {
      const adapterModule = jest.requireActual(
        '../piApiAdapters',
      ) as typeof import('../piApiAdapters');
      const originalResolve = adapterModule.resolvePiApiAdapter;
      jest.spyOn(adapterModule, 'resolvePiApiAdapter').mockImplementation((...args) => ({
        ...originalResolve(...args),
        loadStreamSimple: async () =>
          jest.requireActual('@earendil-works/pi-ai/api/openai-completions').streamSimple,
      }));
      mockFiniteFetch.mockReset().mockImplementation(
        async () =>
          new Response(body, {
            status,
            headers: { 'content-type': contentType },
          }),
      );
      const resolved = await resolveFinite();
      const stream = await resolved.streamFn(
        resolved.model,
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      );
      const result = await stream.result();
      expect(result).toMatchObject({ stopReason: 'error', content: [] });
      expect(result.diagnostics?.at(-1)).toMatchObject({
        error: { name: error.name, code: error.code },
        details: { retryable: false },
      });
      expect(readPiTerminalError(result)).toMatchObject({ code: error.code, retryable: false });
      expect(isRetryableAssistantError(result)).toBe(false);
      expect(mockFiniteFetch).toHaveBeenCalledTimes(1);
      expect(new Headers(mockFiniteFetch.mock.calls[0][1].headers).get('authorization')).toBe(
        'Bearer secret-a',
      );
      expect(providerService.resolveApiKey).toHaveBeenCalledTimes(1);
    },
  );

  test('keeps the original HTTP 400 when streaming is required to be disabled', async () => {
    const adapterModule = jest.requireActual(
      '../piApiAdapters',
    ) as typeof import('../piApiAdapters');
    const originalResolve = adapterModule.resolvePiApiAdapter;
    jest.spyOn(adapterModule, 'resolvePiApiAdapter').mockImplementation((...args) => ({
      ...originalResolve(...args),
      loadStreamSimple: async () =>
        jest.requireActual('@earendil-works/pi-ai/api/openai-completions').streamSimple,
    }));
    mockFiniteFetch
      .mockReset()
      .mockImplementation(async () =>
        Response.json(
          { error: { message: 'Streaming is required to be disabled for this parameter' } },
          { status: 400 },
        ),
      );
    const resolved = await resolveFinite();
    const stream = await resolved.streamFn(
      resolved.model,
      normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
    );
    const result = await stream.result();
    expect(result.errorMessage).toContain('Streaming is required to be disabled');
    expect(readPiTerminalError(result)).toMatchObject({
      code: 'provider_error',
      context: { statusCode: 400 },
    });
    expect(mockFiniteFetch).toHaveBeenCalledTimes(1);
    expect(providerService.resolveApiKey).toHaveBeenCalledTimes(1);
  });

  test.each([
    { status: 401, message: 'bad key' },
    { status: 422, message: 'Non-streaming is required for this operation.' },
  ])(
    'rebound requests keep finite mode after the first key fails with $status',
    async ({ status, message }) => {
      // Keep production binding and fallback; supply the installed ESM parser through Jest.
      const adapterModule = jest.requireActual(
        '../piApiAdapters',
      ) as typeof import('../piApiAdapters');
      const originalResolve = adapterModule.resolvePiApiAdapter;
      const resolveAdapter = jest
        .spyOn(adapterModule, 'resolvePiApiAdapter')
        .mockImplementation((...args) => ({
          ...originalResolve(...args),
          loadStreamSimple: async () =>
            jest.requireActual('@earendil-works/pi-ai/api/openai-completions').streamSimple,
        }));
      const bind = jest.spyOn(adapterModule, 'bindPiStream');
      mockFiniteFetch
        .mockReset()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message } }), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
        .mockImplementation(
          async () =>
            new Response(
              JSON.stringify({
                choices: [{ message: { role: 'assistant', content: 'Recovered whole answer' } }],
                usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
              }),
              { headers: { 'content-type': 'application/json' } },
            ),
        );
      const resolved = await resolveFinite();
      const stream = await resolved.streamFn(
        resolved.model,
        normalizeContext({ messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }),
      );
      expect((await stream.result()).content).toEqual([
        { type: 'text', text: 'Recovered whole answer' },
      ]);
      expect(mockFiniteFetch).toHaveBeenCalledTimes(2);
      expect(
        mockFiniteFetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).stream),
      ).toEqual([false, false]);
      expect(
        mockFiniteFetch.mock.calls.map(([, init]) =>
          new Headers(init.headers).get('authorization'),
        ),
      ).toEqual(['Bearer secret-a', 'Bearer secret-b']);
      expect(bind.mock.calls.map(([, binding]) => binding.shouldStream)).toEqual([false, false]);
      expect(jest.mocked(providerService.resolveApiKey)).toHaveBeenCalledTimes(2);
      resolveAdapter.mockRestore();
    },
  );

  test('unsupported finite mode never dispatches or enters the credential ring', async () => {
    mockFiniteFetch.mockReset();
    await expect(resolveFinite(true)).rejects.toMatchObject({
      code: 'non_streaming_mode_unsupported',
      retryable: false,
    });
    expect(mockFiniteFetch).not.toHaveBeenCalled();
    expect(providerService.resolveApiKey).not.toHaveBeenCalled();
    expect(providerService.listApiKeys).not.toHaveBeenCalled();
  });
});
