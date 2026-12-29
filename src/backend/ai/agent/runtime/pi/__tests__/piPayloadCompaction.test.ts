import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import type { Api, Model } from '@earendil-works/pi-ai';
import { streamSimple as streamChat } from '@earendil-works/pi-ai/api/openai-completions';
import { streamSimple as streamResponses } from '@earendil-works/pi-ai/api/openai-responses';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';
import { MemoryStorage } from '@earendil-works/pi-durable';

import { createTraceRecorder } from '../../../../observability/__tests__/_traceRecorder';
import { toAgentErrorView } from '../../../host/runtimeProjection';
import {
  runtimeLane,
  type RuntimeDurableSubmission,
  type RuntimeExecutionPorts,
  type RuntimeImageProcessor,
} from '../../durableTypes';
import { bindPiStream, resolvePiApiAdapter } from '../piApiAdapters';
import {
  DEFAULT_MAX_REQUEST_PAYLOAD_BYTES as limit,
  formatPiCompactionFailureMessage,
  planPiOverflowCompaction,
  readPiCompactionFailure,
  serializePiCompactionFailure,
  summarizePiCompaction,
} from '../piCompaction';
import { withPiDeepseekFiles } from '../piDeepseekFiles';
import { PiDurableAgentRuntime } from '../PiDurableAgentRuntime';
import {
  allocateImagePayloadBudgets,
  fitPiRequestImagesToPayloadBudget,
} from '../piImagePayloadBudget';
import { readPiTerminalError } from '../piModelError';
import type { PiStreamFn } from '../piModelTypes';
import type { PiProviderDocument } from '../piProviderDocument';
import { emptyAssistantMessage, providerErrorEvent } from '../piStreamEvents';

const reference = { providerId: 'provider', modelId: 'wire-model' };
const wire: Model<'openai-completions'> = {
  api: 'openai-completions',
  provider: reference.providerId,
  id: reference.modelId,
  name: 'Large context model',
  baseUrl: 'https://provider.test/v1',
  contextWindow: 1_000_000,
  maxTokens: 64_000,
  input: ['text', 'image'],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const lane = runtimeLane('session-2135');
const configuration = { model: reference, instructions: 'Help.', options: {}, tools: [] };

function chatReply(text: string) {
  const chunk = { choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function rejected(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

async function fixture(
  respond: (body: string) => Response | Promise<Response> = (body) =>
    chatReply(body.includes('Write a conversation summary') ? 'Retained history' : 'Answer'),
  maxRequestPayloadBytes?: number,
  imageProcessor?: RuntimeImageProcessor,
) {
  const sent: string[] = [];
  const { traces, records } = createTraceRecorder();
  const streamFn = await bindPiStream(
    {
      ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS),
      loadStreamSimple: async () => streamChat as PiStreamFn,
    },
    {
      fetch: async (_url, init) => {
        const body = String(init?.body);
        sent.push(body);
        return respond(body);
      },
      apiKey: 'fixture',
      shouldStream: true,
      headers: {},
      maxRetries: 0,
      maxTokens: wire.maxTokens,
    },
  );
  const runtime = await startRuntime(
    wire,
    streamFn,
    maxRequestPayloadBytes,
    async ({ sessionId, turnId, requestId }, operation) =>
      traces.startTrace(operation ?? 'pi.generate_content', {
        sessionId,
        turnId: turnId ?? undefined,
        requestId: requestId ?? undefined,
      }),
    imageProcessor,
  );
  return { runtime, sent, records };
}

async function startRuntime(
  model: Model<Api>,
  streamFn: PiStreamFn,
  maxRequestPayloadBytes?: number,
  traceModel?: RuntimeExecutionPorts['traceModel'],
  imageProcessor?: RuntimeImageProcessor,
) {
  const runtime = new PiDurableAgentRuntime(
    {
      preflightModel: () => ({
        contextWindow: model.contextWindow,
        maxInputTokens: model.contextWindow,
        maxOutputTokens: model.maxTokens,
        inputModalities: ['text', 'image'],
        supportsTools: true,
      }),
      resolveModel: () => ({
        model,
        streamFn,
        defaultThinkingLevel: 'off',
        redactionValues: [],
        supportsTools: true,
        usageContext: {
          providerId: reference.providerId,
          providerName: null,
          modelId: reference.modelId,
          modelName: model.name,
          pricingSnapshot: null,
          trustProviderReportedCost: false,
          reportedCostCurrency: null,
          credentialReceipt: { attribution: 'unknown' },
        },
      }),
    },
    async () => new MemoryStorage(),
    { maxRequestPayloadBytes },
  );
  const ports: RuntimeExecutionPorts = {
    assertExecutionAllowed: jest.fn(),
    resolveTool: jest.fn(),
    requestApproval: jest.fn(),
    admitArtifacts: jest.fn(),
    recordUsage: jest.fn(async () => true),
    traceModel,
    imageProcessor,
  };
  await runtime.initialize({ close: async () => {} } as never, ports);
  await runtime.ensureConversation({ lane, revision: 0, configuration });
  return runtime;
}

function image(marker: string, size: number): RuntimeDurableSubmission['input'][number] {
  return {
    type: 'file',
    mediaType: 'image/png',
    uri: `data:image/png;base64,${marker.repeat(Math.floor((size * 1024 * 1024) / 4) * 4)}`,
  };
}

async function submitAndWait(
  runtime: PiDurableAgentRuntime,
  text: string,
  target = lane,
  parts: RuntimeDurableSubmission['input'] = [],
) {
  const settled = Promise.withResolvers<void>();
  const observation = await runtime.observe(target, (event) => {
    if (
      event.type === 'turn.updated' &&
      event.turn.identity.requestId === text &&
      (event.turn.status === 'completed' || event.turn.status === 'failed')
    )
      settled.resolve();
  });
  try {
    await runtime.submit(target, {
      requestId: text,
      turnId: `turn-${text}`,
      userMessageId: `user-${text}`,
      assistantMessageId: `answer-${text}`,
      createdAt: 1,
      input: [{ type: 'text', text }, ...parts],
      metadata: {},
    });
    await settled.promise;
    return (await runtime.message(target, `answer-${text}`))!.turn;
  } finally {
    await observation.unsubscribe();
  }
}

const isSummaryRequest = (body: string) => body.includes('Write a conversation summary');
const summaryRequests = (sent: string[]) => sent.filter(isSummaryRequest);

describe('Pi compaction failure details', () => {
  test.each([
    ['non_streaming_mode_unsupported', 'The summarization model requires streaming.'],
    [
      'non_streaming_response_invalid',
      'The provider returned an invalid non-streaming summary response.',
    ],
  ])('preserves the persisted text for %s', (code, message) => {
    const error = { code, message, retryable: false, origin: 'provider' as const };
    expect(formatPiCompactionFailureMessage({ ...error, message: 'Raw provider text' })).toBe(
      message,
    );
    expect(readPiCompactionFailure(message)).toEqual(error);
    expect(readPiCompactionFailure(`Compaction failed: ${message}`)).toEqual(error);
    expect(readPiCompactionFailure(serializePiCompactionFailure(error))).toEqual(error);
  });

  test.each([
    [401, 'auth'],
    [403, 'permission'],
    [429, 'rate_limit'],
    [503, 'provider_unavailable'],
  ])('round-trips HTTP %i in submission and task outcome details', (statusCode, reasonCode) => {
    const error = {
      code: 'provider_error',
      message: 'Request rejected',
      retryable: true,
      origin: 'provider' as const,
      context: { statusCode, providerId: 'provider', modelId: 'wire-model' },
    };
    const failure = serializePiCompactionFailure(error);
    expect(failure).toStrictEqual({ kind: 'pi_compaction_failure', version: 1, error });
    expect(formatPiCompactionFailureMessage(error)).toBe(error.message);
    for (const detail of [failure, { reason: 'model_error', failure }]) {
      const decoded = readPiCompactionFailure(detail);
      expect(decoded).toEqual(error);
      expect(toAgentErrorView(decoded!).failure?.reasonCode).toBe(reasonCode);
    }
  });

  test('removes credential patterns and bounds diagnostics before persisting them', () => {
    const error = {
      code: 'x'.repeat(300),
      message: `Quota exhausted for Bearer test-only-token ${'x'.repeat(4_100)}`,
      retryable: false,
      context: {
        providerId: 'x'.repeat(300),
        modelId: 'api_key=private-model-key',
        statusCode: 600,
        responseBody: 'password=secret-value',
      },
    };
    const detail = serializePiCompactionFailure(error);
    const decoded = readPiCompactionFailure(detail);
    const message = formatPiCompactionFailureMessage(error);
    expect(message).toContain('Quota exhausted for Bearer [REDACTED]');
    expect(message).toHaveLength(4_000);
    expect(JSON.stringify(detail)).not.toMatch(/test-only-token|secret-value|private-model-key/);
    expect(detail).toStrictEqual(JSON.parse(JSON.stringify(detail)));
    expect(decoded?.message).toHaveLength(4_000);
    expect(decoded?.code).toHaveLength(128);
    expect(decoded?.context?.providerId).toHaveLength(256);
    expect(decoded?.context?.statusCode).toBeUndefined();
  });

  test('uses the generic message for empty error text', () => {
    const error = { code: 'provider_error', message: ' ', retryable: false };
    expect(formatPiCompactionFailureMessage(error)).toBe(
      'The conversation could not be summarized.',
    );
  });

  test('bounds the serialized UTF-8 size even for strings that require JSON escaping', () => {
    const text = '界\u0001'.repeat(12_000);
    const failure = serializePiCompactionFailure({
      code: text,
      message: text,
      name: text,
      retryable: false,
      context: { providerId: text, modelId: text, finishReason: text, responseBody: text },
    });
    expect(Buffer.byteLength(JSON.stringify(failure), 'utf8')).toBeLessThanOrEqual(64 * 1024);
    expect(readPiCompactionFailure(failure)).toStrictEqual(failure.error);

    const oversized = { ...failure, error: { ...failure.error, message: text } };
    expect(Buffer.byteLength(JSON.stringify(oversized), 'utf8')).toBeGreaterThan(64 * 1024);
    expect(readPiCompactionFailure(oversized)).toBeUndefined();
    expect(readPiCompactionFailure({ reason: 'model_error', failure: oversized })).toBeUndefined();
  });

  const error = { code: 'provider_error', message: 'Blocked', retryable: true };
  const failure = { kind: 'pi_compaction_failure', version: 1, error };
  const malformedDetails = [
    null,
    [failure],
    JSON.stringify(failure),
    `Compaction failed: cherry_pi_compaction_error:v1:${JSON.stringify(error)}`,
    'Compaction failed: Blocked',
    { message: 'The conversation could not be summarized.' },
    { ...failure, version: 2 },
    { ...failure, error: { ...error, retryable: 'true' } },
    { ...failure, error: { ...error, raw: 'Unexpected field' } },
    { ...failure, error: { ...error, context: { statusCode: '403' } } },
    { ...failure, error: { ...error, context: { requestUrl: 'https://provider.test' } } },
    { reason: 'overflow', failure },
    { reason: 'model_error', failure, extra: true },
    { reason: 'model_error', failure: 'Blocked' },
  ];
  test.each(malformedDetails.map((detail) => [detail] as const))(
    'ignores malformed or unsupported failure details %#',
    (detail) => {
      expect(readPiCompactionFailure(detail)).toBeUndefined();
    },
  );
});

describe('planPiOverflowCompaction', () => {
  test.each([
    [{ statusCode: 413 }, 'payload_too_large', { keepRecentBytes: Math.floor(limit / 4) }],
    [{ code: 'context_length_exceeded' }, 'context_length', {}],
  ] as const)('uses %j for recovery only on the direct attempt', (facts, reason, plan) => {
    const partial = emptyAssistantMessage(wire);
    const direct = providerErrorEvent(partial, { message: 'Rejected', ...facts }).error;
    const wrapped = providerErrorEvent(partial, new Error('Rejected', { cause: facts })).error;
    for (const failure of [direct, wrapped]) {
      expect(toAgentErrorView(readPiTerminalError(failure)!).failure?.reasonCode).toBe(reason);
    }
    expect(planPiOverflowCompaction(direct, limit)).toEqual(plan);
    expect(planPiOverflowCompaction(wrapped, limit)).toBeUndefined();
    expect(isContextOverflow(wrapped)).toBe(false);
  });

  test.each([
    [
      new Error('Summary failed', { cause: { statusCode: 413 } }),
      { message: 'Summary failed', context: { statusCode: 413 } },
    ],
    [
      { code: 'rate_limit_exceeded', message: 'Too many tokens', retryable: false },
      { code: 'rate_limit_exceeded', message: 'Too many tokens' },
    ],
  ] as const)(
    'reports %j without splitting or resending a terminal summary',
    async (error, expected) => {
      const failure = providerErrorEvent(emptyAssistantMessage(wire), error).error;
      const completeSimple = jest.fn(async () => failure);
      await expect(
        summarizePiCompaction(
          [{ role: 'user', content: 'Remember this', timestamp: 1 }],
          { completeSimple },
          wire,
          {
            limits: { contextWindow: 8192, maxInputTokens: 8192, maxOutputTokens: 512 },
            sessionId: 'session',
            signal: new AbortController().signal,
          },
        ),
      ).rejects.toMatchObject({
        name: 'PiCompactionError',
        runtimeError: expected,
      });
      expect(completeSimple).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    [500, { keepRecentBytes: Math.floor(limit / 4) }],
    [429, 'no-overflow'],
    [403, undefined],
  ] as const)(
    'respects the direct status %i when inferring a gateway byte limit',
    (status, plan) => {
      const failure = providerErrorEvent(emptyAssistantMessage(wire), {
        status,
        message: 'Request failed',
        body: 'Request body too large',
      }).error;
      expect(planPiOverflowCompaction(failure, limit)).toEqual(plan);
    },
  );

  test.each([
    { message: 'Rate limit exceeded: too many tokens per minute' },
    { message: '429: {"error":{"message":"Too many tokens"}}' },
    { message: 'Too many tokens', body: { error: { type: 'rate_limit_error' } } },
    { message: 'Too many tokens', code: 429 },
  ])('keeps streamed throttling out of overflow recovery for %j', (error) => {
    const failure = providerErrorEvent(emptyAssistantMessage(wire), error).error;
    expect(toAgentErrorView(readPiTerminalError(failure)!).failure?.reasonCode).toBe('rate_limit');
    expect(planPiOverflowCompaction(failure, limit)).toBe('no-overflow');
  });

  test('ignores overflow words in request echoes even when Pi would match the raw message', () => {
    const failure = providerErrorEvent(emptyAssistantMessage(wire), {
      message: '400: {"error":{"message":"Invalid request","input":"too many tokens"}}',
    }).error;
    expect(isContextOverflow(failure)).toBe(true);
    expect(planPiOverflowCompaction(failure, limit)).toBe('no-overflow');
  });

  test.each([
    ['User input too long', 'Invalid request', undefined, {}],
    ['Invalid request', 'User input too long', undefined, {}],
    ['Invalid request', 'Context window exceeded', undefined, {}],
    ['input too long', 'Invalid request', 'tools[0].function.description', undefined],
    ['User input too long', 'The image is too large', undefined, false],
  ] as const)(
    'plans recovery for HTTP 400 with message %j, body message %j, and param %j',
    (message, bodyMessage, param, expected) => {
      const plan = planPiOverflowCompaction(
        {
          ...emptyAssistantMessage(wire),
          stopReason: 'error',
          errorMessage: message,
          diagnostics: [
            {
              type: 'provider_response_failure',
              timestamp: 1,
              error: { code: 'invalid_request_error', message },
              details: {
                status: 400,
                body: {
                  error: {
                    type: 'invalid_request_error',
                    message: bodyMessage,
                    ...(param ? { param } : {}),
                  },
                },
              },
            },
          ],
        },
        limit,
      );
      expect(plan).toEqual(expected);
    },
  );

  test('aligns pi-ai overflow detection for User input too long without matching tool inputs', () => {
    expect(
      isContextOverflow(
        {
          ...emptyAssistantMessage(wire),
          stopReason: 'error',
          errorMessage: '400 User input too long',
        },
        wire.contextWindow,
      ),
    ).toBe(true);
    expect(
      isContextOverflow(
        {
          ...emptyAssistantMessage(wire),
          stopReason: 'error',
          errorMessage: '400 tool input too long',
        },
        wire.contextWindow,
      ),
    ).toBe(false);
  });
});

describe('Pi request payload compaction', () => {
  test('retries the same chat history after a streamed throttle over HTTP 200', async () => {
    const requestId = 'throttled-question';
    let attempts = 0;
    const { runtime, sent, records } = await fixture((body) => {
      if (body.includes(requestId) && ++attempts === 1) {
        const error = { code: 'rate_limit_exceeded', message: 'Too many tokens' };
        return new Response(`data: ${JSON.stringify({ error })}\n\n`, {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return chatReply('Answer');
    });
    try {
      await submitAndWait(runtime, 'Older history');
      expect((await submitAndWait(runtime, requestId)).status).toBe('completed');
      expect(attempts).toBe(2);
      expect(summaryRequests(sent)).toHaveLength(0);
      expect(sent.at(-1)).toContain('Older history');
      const decision = records.find(
        (record) =>
          record.context.requestId === requestId &&
          record.name === 'pi.compaction_decision' &&
          record.status === 'ok',
      );
      expect(decision?.attributes['pi.compaction.decision']).toBe('no_overflow');
    } finally {
      await runtime.close();
    }
  });

  test('drops the older 3.09 MiB image and sends the rebuilt request with the current 0.95 MiB image', async () => {
    const { runtime, sent, records } = await fixture();
    try {
      expect((await submitAndWait(runtime, 'First image', lane, [image('A', 3.09)])).status).toBe(
        'completed',
      );
      expect(
        (
          await submitAndWait(runtime, 'current-question', lane, [
            { type: 'text', text: '私密问题' },
            image('B', 0.95),
          ])
        ).status,
      ).toBe('completed');

      expect(summaryRequests(sent)).toHaveLength(1);
      expect(Buffer.byteLength(sent[0]!, 'utf8')).toBeGreaterThan(3 * 1024 * 1024);
      expect(Buffer.byteLength(sent.at(-1)!, 'utf8')).toBeLessThan(limit);
      expect(sent.at(-1)).toContain('Retained history');
      expect(sent.at(-1)).toContain('私密问题');
      expect(sent.at(-1)).toContain('data:image/png;base64,BBBB');
      expect(sent.at(-1)).not.toContain('data:image/png;base64,AAAA');
      expect(sent).toHaveLength(3);

      const turnTraces = records.filter(
        (record) => record.context.requestId === 'current-question',
      );
      const rejected = turnTraces.find(
        (record) => record.name === 'pi.generate_content' && record.status === 'error',
      );
      expect(rejected?.attributes['gen_ai.request.payload_bytes']).toBeGreaterThan(limit);
      const firstPlan = turnTraces.find(
        (record) => record.name === 'pi.compaction_decision' && record.status === 'ok',
      );
      expect(firstPlan?.attributes).toEqual({
        'pi.compaction.decision': 'payload_too_large',
        'pi.compaction.keep_recent_bytes': limit / 4,
      });
      const sentRequest = turnTraces.find(
        (record) => record.name === 'pi.generate_content' && record.status === 'ok',
      );
      expect(sentRequest?.attributes['gen_ai.request.payload_bytes']).toBe(
        Buffer.byteLength(sent.at(-1)!, 'utf8'),
      );
      expect(JSON.stringify(turnTraces)).not.toContain('私密问题');
    } finally {
      await runtime.close();
    }
  });

  test.each(['Invalid provider parameter', 'Context window capacity exceeded'])(
    'delegates %s to Pi without forcing a summary or resending the question',
    async (message) => {
      const { runtime, sent, records } = await fixture((body) =>
        body.includes('rejected-question')
          ? rejected(400, 'invalid_request_error', message)
          : chatReply('Answer'),
      );
      try {
        await submitAndWait(runtime, 'Older history');
        expect((await submitAndWait(runtime, 'rejected-question')).status).toBe('failed');
        expect(sent).toHaveLength(2);
        const decision = records.find(
          (record) => record.name === 'pi.compaction_decision' && record.status === 'ok',
        );
        expect(decision?.context.requestId).toBe('rejected-question');
        expect(decision?.attributes).toEqual({ 'pi.compaction.decision': 'delegate' });
      } finally {
        await runtime.close();
      }
    },
  );

  test('escalates when the recent turn and current input still exceed the local wire limit', async () => {
    const { runtime, sent } = await fixture((body) => {
      if (!isSummaryRequest(body)) return chatReply('Answer');
      return chatReply(body.includes('Mild summary') ? 'Aggressive summary' : 'Mild summary');
    });
    try {
      expect((await submitAndWait(runtime, 'Old image', lane, [image('A', 2.5)])).status).toBe(
        'completed',
      );
      expect((await submitAndWait(runtime, 'Recent image', lane, [image('B', 0.85)])).status).toBe(
        'completed',
      );
      expect((await submitAndWait(runtime, 'Current image', lane, [image('C', 3.25)])).status).toBe(
        'completed',
      );

      const summaries = summaryRequests(sent);
      expect(summaries).toHaveLength(2);
      expect(summaries[0]).toContain('Old image');
      expect(summaries[0]).not.toContain('Recent image');
      expect(summaries[1]).toContain('Mild summary');
      expect(summaries[1]).toContain('Recent image');
      expect(summaries[1]).not.toContain('Old image');
      expect(summaries.every((body) => !body.includes('Current image'))).toBe(true);

      const rebuilt = sent.at(-1)!;
      expect(rebuilt).toContain('Aggressive summary');
      expect(rebuilt).toContain('Current image');
      expect(rebuilt).toContain('data:image/png;base64,CCCC');
      expect(rebuilt).not.toMatch(/Mild summary|Old image|Recent image|base64,(?:AAAA|BBBB)/);
      expect(sent.filter((body) => body.includes('Current image'))).toEqual([rebuilt]);
      expect(sent).toHaveLength(5);
      expect(sent.every((body) => Buffer.byteLength(body, 'utf8') < limit)).toBe(true);
    } finally {
      await runtime.close();
    }
  });

  test.each(['completed', 'failed'] as const)(
    'escalates after an upstream 413 on the mild retry and then settles %s',
    async (status) => {
      const { runtime, sent } = await fixture((body) => {
        if (isSummaryRequest(body)) {
          return chatReply(body.includes('Mild summary') ? 'Aggressive summary' : 'Mild summary');
        }
        if (
          body.includes('Upstream current') &&
          (status === 'failed' || !body.includes('Aggressive summary'))
        ) {
          return body.includes('Mild summary')
            ? rejected(413, 'request_too_large', 'Gateway size limit')
            : rejected(400, 'payload_too_large', 'Gateway size limit');
        }
        return chatReply('Answer');
      });
      try {
        await submitAndWait(runtime, 'Upstream old');
        await submitAndWait(runtime, 'Upstream recent');
        expect((await submitAndWait(runtime, 'Upstream current')).status).toBe(status);

        const summaries = summaryRequests(sent);
        expect(summaries).toHaveLength(2);
        expect(summaries[0]).toContain('Upstream old');
        expect(summaries[0]).not.toContain('Upstream recent');
        expect(summaries[1]).toContain('Mild summary');
        expect(summaries[1]).toContain('Upstream recent');
        const requests = sent.filter((body) => body.includes('Upstream current'));
        expect(requests).toHaveLength(3);
        expect(requests[0]).toContain('Upstream old');
        expect(requests[1]).toContain('Mild summary');
        expect(requests[1]).toContain('Upstream recent');
        expect(requests[2]).toContain('Aggressive summary');
        expect(requests[2]).not.toContain('Upstream recent');
        expect(sent.every((body) => Buffer.byteLength(body, 'utf8') < limit)).toBe(true);
      } finally {
        await runtime.close();
      }
    },
  );

  test('reports the summary quota failure after an upstream payload overflow', async () => {
    const { runtime, sent } = await fixture((body) => {
      if (isSummaryRequest(body)) return rejected(403, 'new_api_error', 'Insufficient quota');
      if (body.includes('Overflowing question'))
        return rejected(413, 'payload_too_large', 'Gateway size limit');
      return chatReply('Answer');
    });
    try {
      expect((await submitAndWait(runtime, 'Older history')).status).toBe('completed');
      const turn = await submitAndWait(runtime, 'Overflowing question');
      expect(turn).toMatchObject({
        status: 'failed',
        error: { origin: 'provider', code: 'new_api_error', context: { statusCode: 403 } },
      });
      expect(toAgentErrorView(turn.error!).failure?.reasonCode).toBe('quota');
      expect(sent).toHaveLength(3);
      expect(sent[1]).toContain('Overflowing question');
      expect(summaryRequests(sent)).toEqual([sent[2]]);
    } finally {
      await runtime.close();
    }
  });

  test('reports the original payload error when the summary itself cannot fit', async () => {
    const { runtime, sent } = await fixture((body) => {
      if (isSummaryRequest(body)) return rejected(413, 'payload_too_large', 'Summary size limit');
      if (body.includes('Overflowing question'))
        return rejected(413, 'payload_too_large', 'Gateway size limit');
      return chatReply('Answer');
    });
    try {
      expect((await submitAndWait(runtime, 'Older history')).status).toBe('completed');
      const turn = await submitAndWait(runtime, 'Overflowing question');
      expect(turn.status).toBe('failed');
      expect(turn.error?.message).toContain('Gateway size limit');
      expect(summaryRequests(sent).length).toBeGreaterThan(0);
      expect(sent.filter((body) => body.includes('Overflowing question'))).toHaveLength(1);
    } finally {
      await runtime.close();
    }
  });

  test('keeps token context overflow to one compaction even when prior history remains', async () => {
    const { runtime, sent } = await fixture((body) => {
      if (isSummaryRequest(body)) return chatReply('Token history summary');
      if (body.includes('Token current')) {
        return rejected(400, 'context_length_exceeded', 'Maximum context length exceeded');
      }
      return chatReply('Answer');
    });
    try {
      await submitAndWait(runtime, 'Token old');
      await submitAndWait(runtime, 'Token recent', lane, [
        { type: 'text', text: 'recent text '.repeat(12_000) },
      ]);
      expect((await submitAndWait(runtime, 'Token current')).status).toBe('failed');
      expect(summaryRequests(sent)).toHaveLength(1);
      expect(sent.filter((body) => body.includes('Token current'))).toHaveLength(2);
      expect(sent.at(-1)).toContain('Token history summary');
      expect(sent.at(-1)).toContain('Token recent');
    } finally {
      await runtime.close();
    }
  });

  test.each([0, 1])(
    'fails an oversized current turn after compacting %i prior turns',
    async (priorTurns) => {
      const { runtime, sent } = await fixture();
      const startedCompaction = jest.fn();
      const observation = await runtime.observe(lane, (event) => {
        if (event.type === 'context.updated' && event.status === 'compacting') startedCompaction();
      });
      try {
        if (priorTurns) await submitAndWait(runtime, 'Older history');
        const turn = await submitAndWait(runtime, 'Still too large', lane, [image('C', 4.01)]);
        expect(turn.status).toBe('failed');
        expect(turn.error?.message).toContain('Request payload too large');
        expect(startedCompaction).toHaveBeenCalledTimes(priorTurns);
        expect(summaryRequests(sent)).toHaveLength(priorTurns);
        expect(sent).toHaveLength(priorTurns * 2);
        expect(sent.every((body) => Buffer.byteLength(body, 'utf8') < limit)).toBe(true);
      } finally {
        await observation.unsubscribe();
        await runtime.close();
      }
    },
  );

  test('scopes overflow recovery to the failed task across sessions sharing a model and across later tasks', async () => {
    const summarizing = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let recovered = false;
    const { runtime, sent } = await fixture(async (body) => {
      if (body.includes('Write a conversation summary')) {
        if (body.includes('A old')) {
          summarizing.resolve();
          await release.promise;
          return chatReply('A summary');
        }
        return chatReply(body.includes('A overflow') ? 'Second A summary' : 'B summary');
      }
      if (
        body.includes('A overflow') ||
        (body.includes('A later') && !body.includes('Second A summary'))
      )
        return rejected(400, 'payload_too_large', 'Gateway size limit');
      if (body.includes('B overflow') && !recovered) {
        recovered = true;
        return rejected(413, 'request_too_large', 'Gateway size limit');
      }
      return chatReply('Answer');
    });
    const other = runtimeLane('same-model-session');
    try {
      await runtime.ensureConversation({ lane: other, revision: 0, configuration });
      await submitAndWait(runtime, 'A old');
      await submitAndWait(runtime, 'B old', other);
      const failed = submitAndWait(runtime, 'A overflow');
      await summarizing.promise;
      expect(await runtime.compactContext(other, new AbortController().signal)).toBe('unchanged');
      expect((await submitAndWait(runtime, 'B ordinary', other)).status).toBe('completed');
      expect(sent.at(-1)).toContain('B old');
      release.resolve();
      expect((await failed).status).toBe('failed');

      expect((await submitAndWait(runtime, 'B overflow', other)).status).toBe('completed');
      expect(sent.at(-1)).toContain('B summary');
      expect(sent.at(-1)).not.toContain('A summary');

      expect((await submitAndWait(runtime, 'A later')).status).toBe('completed');
      expect(sent.at(-1)).toContain('Second A summary');
      expect(summaryRequests(sent)).toHaveLength(3);
    } finally {
      release.resolve();
      await runtime.close();
    }
  });

  test('leaves a prefixed single-image 413 terminal without summarizing history', async () => {
    const { runtime, sent } = await fixture((body) =>
      body.includes('Oversized attachment')
        ? rejected(413, 'image_too_large', 'The image is too large')
        : chatReply('Answer'),
    );
    try {
      await submitAndWait(runtime, 'Older history');
      const turn = await submitAndWait(runtime, 'Oversized attachment');
      expect(turn.status).toBe('failed');
      expect(turn.error?.message).toMatch(/image is too large/i);
      expect(turn.error?.context?.statusCode).toBe(413);
      expect(sent).toHaveLength(2);
    } finally {
      await runtime.close();
    }
  });

  test('chunks oversized summary input and checks the size of every transmitted chunk', async () => {
    const budget = 24_000;
    const { runtime, sent } = await fixture(undefined, budget);
    try {
      for (let index = 0; index < 4; index++) {
        const result = await submitAndWait(runtime, `Chunk ${index}`, lane, [
          { type: 'text', text: 'summary source '.repeat(625) },
        ]);
        expect(result.status).toBe('completed');
      }
      expect(summaryRequests(sent).length).toBeGreaterThan(1);
      for (const body of sent) expect(Buffer.byteLength(body, 'utf8')).toBeLessThan(budget);
    } finally {
      await runtime.close();
    }
  });
});

describe('Pi serialized request limit', () => {
  async function responses(
    fetch: Parameters<typeof bindPiStream>[1]['fetch'],
    providerId?: string,
    readResponsesPdf?: Parameters<typeof bindPiStream>[1]['readResponsesPdf'],
  ) {
    return bindPiStream(
      {
        ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES),
        loadStreamSimple: async () => streamResponses as PiStreamFn,
      },
      {
        apiKey: 'fixture',
        fetch,
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
        providerId,
        readResponsesPdf,
        shouldStream: true,
      },
    );
  }

  const model: Model<Api> = { ...wire, api: 'openai-responses', reasoning: true };

  const pdfFailures = [
    { errorCode: 'attachment_model_unsupported', pdfData: 'JVBERg==' },
    { errorCode: 'attachment_unavailable', pdfData: undefined },
  ];

  test.each(pdfFailures)('recovers after PDF $errorCode', async ({ errorCode, pdfData }) => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const queuedSettled = Promise.withResolvers<void>();
    const sent: string[] = [];
    const readPdf = jest.fn(async () => {
      started.resolve();
      await release.promise;
      return pdfData;
    });
    const stream = await responses(
      async (_url, init) => {
        const body = String(init?.body);
        sent.push(body);
        if (body.includes('"type":"input_file"')) {
          return rejected(400, 'invalid_value', "Invalid value: 'input_file'.");
        }
        const events = [
          {
            type: 'response.output_item.done',
            output_index: 0,
            item: {
              id: 'msg-1',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Answered', annotations: [] }],
            },
          },
          { type: 'response.completed', response: { id: 'resp-1', status: 'completed' } },
        ];
        return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      },
      undefined,
      readPdf,
    );
    const runtime = await startRuntime(model, stream);
    const observation = await runtime.observe(lane, (event) => {
      if (
        event.type === 'turn.updated' &&
        event.turn.identity.requestId === 'queued' &&
        (event.turn.status === 'completed' || event.turn.status === 'failed')
      )
        queuedSettled.resolve();
    });
    try {
      const first = submitAndWait(runtime, 'Read report', lane, [
        {
          type: 'text-attachment',
          inlinePdf: true,
          fileEntryId: '00000000-0000-7000-8000-000000000001',
          revision: 42,
          mediaType: 'application/pdf',
          name: 'report.pdf',
          text: 'Managed PDF: report.pdf',
          truncated: false,
          trust: 'untrusted-user-content',
          attachmentReport: {
            mode: 'provider-document',
            sourceTruncated: false,
            requestTruncated: false,
          },
        },
      ]);
      await started.promise;
      const queued = await runtime.submit(lane, {
        requestId: 'queued',
        turnId: 'turn-queued',
        userMessageId: 'user-queued',
        assistantMessageId: 'answer-queued',
        createdAt: 2,
        input: [{ type: 'text', text: 'Queued question' }],
        metadata: {},
      });
      expect(queued.status).toBe('queued');
      release.resolve();
      expect(await first).toMatchObject({
        status: 'failed',
        error: { code: errorCode },
      });
      await queuedSettled.promise;
      expect((await runtime.message(lane, 'answer-queued'))?.turn.status).toBe('completed');
      expect((await submitAndWait(runtime, 'Later question')).status).toBe('completed');

      expect(sent).toHaveLength(pdfData ? 3 : 2);
      if (pdfData) expect(sent[0]).toContain('"type":"input_file"');
      const followUps = sent.slice(-2);
      expect(followUps[0]).toContain('Queued question');
      expect(followUps[1]).toContain('Later question');
      for (const body of followUps) {
        expect(body).toContain('Read report');
        expect(body).not.toContain('"type":"input_file"');
        expect(body).not.toContain('data:application/pdf;base64,');
      }
      expect(readPdf).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      await observation.unsubscribe();
      await runtime.close();
    }
  });

  test('lets Hugging Face send a request whose oversized historical reasoning is removed', async () => {
    const fetch = jest.fn(
      async (_url: unknown, _init?: RequestInit) =>
        new Response(
          [
            {
              type: 'response.output_item.added',
              output_index: 0,
              item: { id: 'msg-1', type: 'message', role: 'assistant', content: [] },
            },
            {
              type: 'response.output_text.delta',
              output_index: 0,
              content_index: 0,
              delta: 'Sent',
            },
            {
              type: 'response.output_item.done',
              output_index: 0,
              item: {
                id: 'msg-1',
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Sent', annotations: [] }],
              },
            },
            { type: 'response.completed', response: { id: 'resp-1', status: 'completed' } },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(''),
          {
            headers: { 'Content-Type': 'text/event-stream' },
          },
        ),
    );
    const stream = await responses(fetch, 'huggingface');
    const assistant = {
      ...emptyAssistantMessage(model),
      stopReason: 'stop' as const,
      usage: { ...emptyAssistantMessage(model).usage, input: 10, totalTokens: 10 },
      content: [
        { type: 'thinking' as const, thinking: '界'.repeat(1_500_000) },
        { type: 'text' as const, text: 'Previous answer' },
      ],
    };
    expect(Buffer.byteLength(JSON.stringify(assistant), 'utf8')).toBeGreaterThan(limit);
    const runtime = await startRuntime(model, (wireModel, context, options) => {
      if (!context.messages.some((message) => message.role === 'assistant')) {
        const source = new AssistantMessageEventStream();
        source.push({ type: 'done', reason: 'stop', message: assistant });
        source.end();
        return source;
      }
      return stream(wireModel, context, options);
    });
    try {
      expect((await submitAndWait(runtime, 'First question')).status).toBe('completed');
      const next = await submitAndWait(runtime, 'Next question');
      expect({ status: next.status, error: next.error }).toEqual({
        status: 'completed',
        error: null,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const body = String(fetch.mock.calls[0]![1]?.body);
      expect(Buffer.byteLength(body, 'utf8')).toBeLessThan(limit);
      expect(body).toContain('Previous answer');
      expect(body).toContain('Next question');
      expect(body).not.toContain('界');
    } finally {
      await runtime.close();
    }
  });

  test('blocks a request when DeepSeek file expansion makes the wire JSON too large', async () => {
    const fetch = jest.fn(async () => new Response(null, { status: 200 }));
    const upload = jest.fn(async () => 'provider-file-id');
    const stream = withPiDeepseekFiles(await responses(fetch), upload);
    const file: PiProviderDocument = {
      type: 'text',
      text: '界'.repeat(1_500_000),
      cherryProviderDocument: {
        fileEntryId: '019c20b7-2a46-7410-a7ec-f3e793035607' as NonNullable<
          PiProviderDocument['cherryProviderDocument']
        >['fileEntryId'],
        mediaType: 'application/pdf',
      },
    };
    let placeholderBytes = 0;
    const source = await stream(
      model,
      normalizeContext({ messages: [{ role: 'user', content: [file], timestamp: 1 }] }),
      {
        maxPayloadBytes: limit,
        onPayload: (payload) => {
          placeholderBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
        },
      },
    );
    expect((await source.result()).errorMessage).toContain('Request payload too large');
    expect(placeholderBytes).toBeGreaterThan(0);
    expect(placeholderBytes).toBeLessThan(limit);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('applies the serialized request limit after expanding an inline PDF', async () => {
    const fetch = jest.fn(async () => new Response(null, { status: 200 }));
    const readPdf = jest.fn(async () => 'JVBE'.repeat(1_024));
    const stream = await responses(fetch, undefined, readPdf);
    const file: PiProviderDocument = {
      type: 'text',
      text: 'Managed PDF: report.pdf',
      cherryProviderDocument: {
        fileEntryId: '019c20b7-2a46-7410-a7ec-f3e793035607' as NonNullable<
          PiProviderDocument['cherryProviderDocument']
        >['fileEntryId'],
        mediaType: 'application/pdf',
        inlinePdfName: 'report.pdf',
      },
    };

    const source = await stream(
      model,
      normalizeContext({ messages: [{ role: 'user', content: [file], timestamp: 1 }] }),
      { maxPayloadBytes: 2_048 },
    );

    expect((await source.result()).errorMessage).toContain('Request payload too large');
    expect(readPdf).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Pi multi-image payload budget fitting', () => {
  test('water-fills image budgets so small images stay untouched and large ones share remaining room', () => {
    expect(allocateImagePayloadBudgets([50_000, 3_000_000, 3_000_000], 3_500_000)).toEqual([
      50_000, 1_725_000, 1_725_000,
    ]);
    expect(allocateImagePayloadBudgets([2_800_000, 2_800_000, 2_800_000], 3_600_000)).toEqual([
      1_200_000, 1_200_000, 1_200_000,
    ]);
  });

  test('fits 3 large photos in a single turn under the 4 MiB payload ceiling without triggering compaction or 413', async () => {
    const prepare = jest.fn(
      async (bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => {
        const marker = String.fromCharCode(bytes[0] ?? 65);
        const fittedChars = Math.floor(Math.min(limits.maxBytes, 900_000) / 4) * 4;
        return {
          data: marker.repeat(fittedChars),
          mimeType: 'image/jpeg',
        };
      },
    );
    const { runtime, sent } = await fixture(undefined, undefined, { prepare });
    try {
      const turn = await submitAndWait(runtime, 'Analyze three photos', lane, [
        image('Q', 2.9),
        image('U', 2.9),
        image('Y', 2.9),
      ]);
      expect(turn.status).toBe('completed');
      expect(summaryRequests(sent)).toHaveLength(0);
      expect(sent).toHaveLength(1);
      expect(Buffer.byteLength(sent[0]!, 'utf8')).toBeLessThan(limit);
      expect(prepare).toHaveBeenCalledTimes(3);
      for (const [, , limits] of prepare.mock.calls) {
        expect(limits.maxBytes).toBeGreaterThan(1_000_000);
        expect(limits.maxBytes).toBeLessThan(1_300_000);
      }
      expect(sent[0]).toContain('data:image/jpeg;base64,');
    } finally {
      await runtime.close();
    }
  });

  test('defers to overflow compaction when many historical images would drop quality below the multi-turn floor, then fits the current turn', async () => {
    const prepare = jest.fn(
      async (_bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => ({
        data: 'Z'.repeat(Math.floor(limits.maxBytes / 4) * 4),
        mimeType: 'image/jpeg',
      }),
    );
    // 18 historical images + 2 current images -> 20 images total (~180 KiB each < 256 KiB multi-turn floor)
    const historicalImages = Array.from({ length: 18 }, () => ({
      type: 'image' as const,
      data: 'A'.repeat(400_000),
      mimeType: 'image/jpeg',
    }));
    const currentImages = [
      { type: 'image' as const, data: 'B'.repeat(2_800_000), mimeType: 'image/jpeg' },
      { type: 'image' as const, data: 'C'.repeat(2_800_000), mimeType: 'image/jpeg' },
    ];
    const deferred = await fitPiRequestImagesToPayloadBudget(
      [
        { role: 'user', content: historicalImages, timestamp: 1 },
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'Noted' }],
          api: 'openai-completions',
          provider: 'provider',
          model: 'wire-model',
          usage: emptyAssistantMessage(wire).usage,
          stopReason: 'stop',
          timestamp: 2,
        },
        { role: 'user', content: currentImages, timestamp: 3 },
      ],
      { maxPayloadBytes: limit, processor: { prepare } },
    );
    expect(deferred).toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();

    // After compaction removes historical images, only a small summary precedes the current turn.
    const fitted = await fitPiRequestImagesToPayloadBudget(
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'Summary of earlier turns.' }],
          timestamp: 2,
        },
        { role: 'user', content: currentImages, timestamp: 3 },
      ],
      { maxPayloadBytes: limit, processor: { prepare } },
    );
    expect(fitted).toBeDefined();
    expect(prepare).toHaveBeenCalledTimes(2);
    const serialized = JSON.stringify(fitted);
    expect(Buffer.byteLength(serialized, 'utf8')).toBeLessThan(limit);
  });

  test('preserves original user images when the image processor cannot re-encode them', async () => {
    const prepare = jest.fn(async () => undefined);
    const messages = [
      {
        role: 'user' as const,
        content: [
          { type: 'image' as const, data: 'A'.repeat(2_500_000), mimeType: 'image/gif' },
          { type: 'image' as const, data: 'B'.repeat(2_500_000), mimeType: 'image/gif' },
        ],
        timestamp: 1,
      },
    ];
    const result = await fitPiRequestImagesToPayloadBudget(messages, {
      maxPayloadBytes: limit,
      processor: { prepare },
    });
    expect(result).toBeUndefined();
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  test('reallocates remaining budget to compressible JPEGs when an animated GIF cannot be re-encoded', async () => {
    const prepare = jest.fn(
      async (_bytes: Uint8Array, mimeType: string, limits: { readonly maxBytes: number }) => {
        if (mimeType === 'image/gif') return undefined;
        return {
          data: 'J'.repeat(Math.floor(limits.maxBytes / 4) * 4),
          mimeType: 'image/jpeg',
        };
      },
    );
    const messages = [
      {
        role: 'user' as const,
        content: [
          { type: 'image' as const, data: 'G'.repeat(3_000_000), mimeType: 'image/gif' },
          { type: 'image' as const, data: 'A'.repeat(1_000_000), mimeType: 'image/jpeg' },
          { type: 'image' as const, data: 'B'.repeat(1_000_000), mimeType: 'image/jpeg' },
        ],
        timestamp: 1,
      },
    ];
    const fitted = await fitPiRequestImagesToPayloadBudget(messages, {
      maxPayloadBytes: limit,
      processor: { prepare },
    });
    expect(fitted).toBeDefined();
    expect(Buffer.byteLength(JSON.stringify(fitted), 'utf8')).toBeLessThan(limit);
    const parts = fitted![0]!.content as { type: string; data: string; mimeType: string }[];
    expect(parts[0]!.data).toHaveLength(3_000_000);
    expect(parts[1]!.data.length).toBeLessThan(500_000);
    expect(parts[2]!.data.length).toBeLessThan(500_000);
  });

  test('treats oversized processor output exceeding maxBytes as fixed and reallocates remaining slots', async () => {
    let call = 0;
    const prepare = jest.fn(
      async (_bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => {
        call += 1;
        if (call === 1) {
          // Slightly smaller than original (2.5M) yet still exceeds limits.maxBytes.
          return { data: 'X'.repeat(2_400_000), mimeType: 'image/jpeg' };
        }
        return {
          data: 'Y'.repeat(Math.floor(limits.maxBytes / 4) * 4),
          mimeType: 'image/jpeg',
        };
      },
    );
    const fitted = await fitPiRequestImagesToPayloadBudget(
      [
        {
          role: 'user' as const,
          content: [
            { type: 'image' as const, data: 'A'.repeat(2_500_000), mimeType: 'image/jpeg' },
            { type: 'image' as const, data: 'B'.repeat(2_500_000), mimeType: 'image/jpeg' },
          ],
          timestamp: 1,
        },
      ],
      { maxPayloadBytes: limit, processor: { prepare } },
    );
    expect(fitted).toBeDefined();
    expect(Buffer.byteLength(JSON.stringify(fitted), 'utf8')).toBeLessThan(limit);
  });

  test('does not mistake a large first-turn system prompt for compactable history', async () => {
    const prepare = jest.fn(
      async (_bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => ({
        data: 'K'.repeat(Math.floor(limits.maxBytes / 4) * 4),
        mimeType: 'image/jpeg',
      }),
    );
    const thirteenImages = Array.from({ length: 13 }, () => ({
      type: 'image' as const,
      data: 'A'.repeat(400_000),
      mimeType: 'image/jpeg',
    }));
    for (const hasCompactableHistory of [undefined, false] as const) {
      prepare.mockClear();
      const fitted = await fitPiRequestImagesToPayloadBudget(
        [
          { role: 'system', content: 'S'.repeat(450_000), timestamp: 0 },
          { role: 'user', content: thirteenImages, timestamp: 1 },
        ],
        { maxPayloadBytes: limit, hasCompactableHistory, processor: { prepare } },
      );
      expect(fitted).toBeDefined();
      expect(prepare).toHaveBeenCalledTimes(13);
      expect(Buffer.byteLength(JSON.stringify(fitted), 'utf8')).toBeLessThan(limit);
    }
  });

  test('fits images around an expanded Responses inline PDF in a single pass without double-reading', async () => {
    const sent: string[] = [];
    const pdfBase64 = 'P'.repeat(2_796_204);
    const readPdf = jest.fn(async () => pdfBase64);
    const prepare = jest.fn(
      async (_bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => ({
        data: 'I'.repeat(Math.floor(limits.maxBytes / 4) * 4),
        mimeType: 'image/jpeg',
      }),
    );
    const stream = await bindPiStream(
      {
        ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES),
        loadStreamSimple: async () => streamResponses as PiStreamFn,
      },
      {
        apiKey: 'fixture',
        fetch: async (_url, init) => {
          sent.push(String(init?.body));
          const events = [
            {
              type: 'response.output_item.done',
              output_index: 0,
              item: {
                id: 'msg-1',
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Done', annotations: [] }],
              },
            },
            { type: 'response.completed', response: { id: 'resp-pdf-img', status: 'completed' } },
          ];
          return new Response(
            events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
            { headers: { 'Content-Type': 'text/event-stream' } },
          );
        },
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
        readResponsesPdf: readPdf,
        shouldStream: true,
      },
    );
    const pdfPart = {
      type: 'text' as const,
      text: '[PDF: report.pdf]',
      cherryProviderDocument: {
        fileEntryId: '00000000-0000-7000-8000-000000000001',
        mediaType: 'application/pdf',
        inlinePdfName: 'report.pdf',
      },
    };
    const source = await stream(
      { ...wire, api: 'openai-responses', reasoning: true },
      normalizeContext({
        messages: [
          {
            role: 'user',
            content: [
              pdfPart,
              { type: 'image', data: 'A'.repeat(1_000_000), mimeType: 'image/jpeg' },
              { type: 'image', data: 'B'.repeat(1_000_000), mimeType: 'image/jpeg' },
            ],
            timestamp: 1,
          },
        ],
      }),
      {
        maxPayloadBytes: limit,
        payloadBudget: { processor: { prepare }, hasCompactableHistory: false },
      },
    );
    const message = await source.result();
    expect(message.stopReason).toBe('stop');
    expect(readPdf).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('"type":"input_file"');
    expect(Buffer.byteLength(sent[0]!, 'utf8')).toBeLessThan(limit);
  });

  test('tightens image payload budget monotonically when an upstream gateway rejects below 4 MiB with 413', async () => {
    const gatewayCap = 2_800_000;
    const prepare = jest.fn(
      async (bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => {
        const marker = String.fromCharCode(bytes[0] ?? 65);
        return {
          data: marker.repeat(Math.floor(limits.maxBytes / 4) * 4),
          mimeType: 'image/jpeg',
        };
      },
    );
    const { runtime, sent } = await fixture(
      (body) => {
        if (isSummaryRequest(body)) return chatReply('Retained history');
        if (Buffer.byteLength(body, 'utf8') > gatewayCap) {
          return rejected(413, 'payload_too_large', 'Gateway payload limit exceeded');
        }
        return chatReply('Answer');
      },
      undefined,
      { prepare },
    );
    try {
      const first = await submitAndWait(runtime, 'First turn', lane, [image('A', 0.2)]);
      expect(first.status).toBe('completed');
      sent.length = 0;

      const second = await submitAndWait(runtime, 'Three photos vs 2.8MB gateway', lane, [
        image('Q', 2.5),
        image('U', 2.5),
        image('Y', 2.5),
      ]);
      expect(second.status).toBe('completed');
      const modelRequests = sent.filter((body) => !isSummaryRequest(body));
      expect(modelRequests.length).toBeGreaterThanOrEqual(2);
      const sizes = modelRequests.map((body) => Buffer.byteLength(body, 'utf8'));
      expect(sizes[0]).toBeGreaterThan(gatewayCap);
      for (let i = 1; i < sizes.length; i += 1) {
        expect(sizes[i]!).toBeLessThan(sizes[i - 1]!);
      }
      expect(sizes.at(-1)!).toBeLessThanOrEqual(gatewayCap);
    } finally {
      await runtime.close();
    }
  });

  test('never falls back to larger original images when a 413 retry budget leaves negative room after inline PDFs', async () => {
    const sent: string[] = [];
    const pdfBase64 = 'P'.repeat(2_520_000);
    const readPdf = jest.fn(async () => pdfBase64);
    const prepare = jest.fn(
      async (_bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => ({
        data: 'I'.repeat(Math.floor(limits.maxBytes / 4) * 4),
        mimeType: 'image/jpeg',
      }),
    );
    const stream = await bindPiStream(
      {
        ...resolvePiApiAdapter(ENDPOINT_TYPE.OPENAI_RESPONSES),
        loadStreamSimple: async () => streamResponses as PiStreamFn,
      },
      {
        apiKey: 'fixture',
        fetch: async (_url, init) => {
          sent.push(String(init?.body));
          const events = [
            {
              type: 'response.output_item.done',
              output_index: 0,
              item: {
                id: 'msg-1',
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Done', annotations: [] }],
              },
            },
            { type: 'response.completed', response: { id: 'resp-pdf-retry', status: 'completed' } },
          ];
          return new Response(
            events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
            { headers: { 'Content-Type': 'text/event-stream' } },
          );
        },
        headers: {},
        maxRetries: 0,
        maxTokens: 256,
        readResponsesPdf: readPdf,
        shouldStream: true,
      },
    );
    const pdfPart = {
      type: 'text' as const,
      text: '[PDF: report.pdf]',
      cherryProviderDocument: {
        fileEntryId: '00000000-0000-7000-8000-000000000002',
        mediaType: 'application/pdf',
        inlinePdfName: 'report.pdf',
      },
    };
    const rejectedFirstBytes = 3_800_000;
    const tightenedRetryCeiling = Math.floor(rejectedFirstBytes * 0.75); // 2_850_000; after 10% safety margin + 2.52 MB PDF, targetImageBytes <= 0
    const source = await stream(
      { ...wire, api: 'openai-responses', reasoning: true },
      normalizeContext({
        messages: [
          {
            role: 'user',
            content: [
              pdfPart,
              { type: 'image', data: 'A'.repeat(750_000), mimeType: 'image/jpeg' },
              { type: 'image', data: 'B'.repeat(750_000), mimeType: 'image/jpeg' },
            ],
            timestamp: 1,
          },
        ],
      }),
      {
        maxPayloadBytes: limit,
        payloadBudget: {
          processor: { prepare },
          targetPayloadBytes: tightenedRetryCeiling,
          lastRejectedBytes: rejectedFirstBytes,
          hasCompactableHistory: true,
        },
      },
    );
    const message = await source.result();
    expect(message.stopReason).toBe('stop');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
    expect(Buffer.byteLength(sent[0]!, 'utf8')).toBeLessThan(rejectedFirstBytes);
  });

  test('cleans up per-task payload limit state after terminal errors and non-compactable 413s', async () => {
    const first = await fixture(() => rejected(400, 'invalid_request_error', 'Bad request'));
    try {
      const limitsMap = (first.runtime as unknown as { taskPayloadLimits: Map<number, unknown> })
        .taskPayloadLimits;
      const failed400 = await submitAndWait(first.runtime, 'Trigger 400', lane);
      expect(failed400.status).toBe('failed');
      expect(limitsMap.size).toBe(0);
    } finally {
      await first.runtime.close();
    }

    const second = await fixture(() => rejected(413, 'payload_too_large', 'Too large'));
    try {
      const limitsMap = (second.runtime as unknown as { taskPayloadLimits: Map<string, unknown> })
        .taskPayloadLimits;
      const failed413 = await submitAndWait(second.runtime, 'Trigger 413 without history', lane);
      expect(failed413.status).toBe('failed');
      expect(limitsMap.size).toBe(0);
    } finally {
      await second.runtime.close();
    }

    // Summarization 403 after a 413 ends the generation task directly via beforeCompact failure;
    // taskPayloadLimits must still be cleared immediately.
    const third = await fixture((body) => {
      if (isSummaryRequest(body)) return rejected(403, 'quota', 'Summary forbidden');
      if (body.includes('Trigger compaction 403'))
        return rejected(413, 'payload_too_large', 'Too large');
      return chatReply('Answer');
    });
    try {
      const limitsMap = (third.runtime as unknown as { taskPayloadLimits: Map<string, unknown> })
        .taskPayloadLimits;
      expect((await submitAndWait(third.runtime, 'Earlier history', lane)).status).toBe(
        'completed',
      );
      const failedSummary = await submitAndWait(third.runtime, 'Trigger compaction 403', lane);
      expect(failedSummary.status).toBe('failed');
      expect(limitsMap.size).toBe(0);
    } finally {
      await third.runtime.close();
    }
  });

  test('applies single-turn floor per image under negative budget even when small+large images sum below N*floor', async () => {
    const prepare = jest.fn(
      async (_bytes: Uint8Array, _mimeType: string, limits: { readonly maxBytes: number }) => ({
        data: 'F'.repeat(Math.floor(limits.maxBytes / 4) * 4),
        mimeType: 'image/jpeg',
      }),
    );
    const smallImage = 'S'.repeat(4 * 1024);
    const aboveFloorImage = 'L'.repeat(48 * 1024);
    const fitted = await fitPiRequestImagesToPayloadBudget(
      [
        {
          role: 'user',
          content: [
            { type: 'image', data: smallImage, mimeType: 'image/jpeg' },
            { type: 'image', data: aboveFloorImage, mimeType: 'image/jpeg' },
          ],
          timestamp: 1,
        },
      ],
      {
        maxPayloadBytes: 2_850_000,
        extraNonImageBytes: 2_700_000, // negative targetImageBytes after safety margin
        lastRejectedBytes: 3_800_000,
        hasCompactableHistory: true,
        processor: { prepare },
      },
    );
    expect(fitted).toBeDefined();
    expect(prepare).toHaveBeenCalledTimes(1);
    const parts = fitted![0]!.content as { type: string; data: string }[];
    expect(parts[0]!.data).toHaveLength(smallImage.length);
    expect(parts[1]!.data.length).toBeLessThan(aboveFloorImage.length);
    expect(parts[1]!.data.length).toBeLessThanOrEqual(32 * 1024);
  });
});
