import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import type { AgentRuntimeSession, RuntimeEvent, RuntimeExecutionRequest } from '../../runtime';
import { checkChatModel } from '../checkChatModel';

const model = {
  id: createUniqueModelId('provider', 'chat'),
  modelId: 'chat',
  providerId: 'provider',
} as Model;

function createProbe(events: RuntimeEvent[]) {
  const requests: RuntimeExecutionRequest[] = [];
  const session: AgentRuntimeSession = {
    cancel: jest.fn(async () => undefined),
    close: jest.fn(async () => undefined),
    execute: async function* (request) {
      requests.push(request);
      yield* events;
    },
    respondApproval: jest.fn(async () => undefined),
  };
  return {
    session,
    requests,
    runtime: { open: async () => session },
    onUsage: jest.fn(async () => undefined),
  };
}

describe('chat model connection probe', () => {
  test('uses the conversation runtime with no tools or prior messages and requires a real response', async () => {
    const probe = createProbe([
      {
        type: 'part.add',
        index: 0,
        part: { id: 'answer', type: 'text', text: 'OK', state: 'done' },
      },
      { type: 'completed' },
    ]);
    const clock = jest
      .spyOn(performance, 'now')
      .mockReturnValueOnce(100.25)
      .mockReturnValueOnce(2312.6);
    // Latency is displayed as whole milliseconds.
    await expect(checkChatModel(probe.runtime, model, probe)).resolves.toEqual({
      status: 'success',
      latency: 2212,
    });
    clock.mockRestore();
    expect(probe.requests).toHaveLength(1);
    expect(probe.requests[0]).toMatchObject({
      model: { modelId: 'chat', providerId: 'provider' },
      history: [],
      tools: [],
      contextCheckpoint: null,
      options: { maxOutputTokens: 64 },
      sessionId: expect.any(String),
    });
    expect(probe.session.close).toHaveBeenCalledTimes(1);

    const empty = createProbe([{ type: 'completed' }]);
    await expect(checkChatModel(empty.runtime, model, empty)).resolves.toEqual({
      status: 'failed',
      reasonCode: 'unknown',
      issue: 'empty_response',
    });
  });

  test('passes a credential override only to the probe request', async () => {
    const probe = createProbe([
      { type: 'text.delta', partId: 'answer', text: 'OK' },
      { type: 'completed' },
    ]);
    await checkChatModel(probe.runtime, model, { ...probe, apiKeyOverride: 'probe-key' });
    await checkChatModel(probe.runtime, model, probe);
    expect(probe.requests[0].apiKeyOverride).toBe('probe-key');
    expect(probe.requests[1]).not.toHaveProperty('apiKeyOverride');
  });

  test('reserves output for mandatory reasoning and only disables it when the model allows it', async () => {
    for (const selectableEfforts of [
      ['low', 'high'],
      ['none', 'high'],
    ] as const) {
      const probe = createProbe([
        { type: 'text.delta', partId: 'answer', text: 'OK' },
        { type: 'completed' },
      ]);
      await checkChatModel(
        probe.runtime,
        {
          ...model,
          maxOutputTokens: 2048,
          reasoning: { selectableEfforts: [...selectableEfforts] },
        },
        probe,
      );
      expect(probe.requests[0].options).toEqual(
        selectableEfforts[0] === 'none'
          ? { maxOutputTokens: 64, reasoningEffort: 'none' }
          : { maxOutputTokens: 2048, reasoningEffort: 'default' },
      );
    }
  });

  test('returns a closed failure reason instead of provider diagnostics', async () => {
    const probe = createProbe([
      {
        type: 'failed',
        error: {
          code: 'invalid_api_key',
          message: 'Private provider diagnostic',
          retryable: false,
          context: { statusCode: 401, responseBody: 'Private response' },
        },
      },
    ]);
    await expect(checkChatModel(probe.runtime, model, probe)).resolves.toEqual({
      status: 'failed',
      reasonCode: 'auth',
    });
  });

  test('closes a still-running provider request when the screen cancels', async () => {
    const controller = new AbortController();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const probe = createProbe([]);
    probe.session.execute = async function* () {
      controller.abort(new Error('left-screen'));
      await waiting;
      yield { type: 'completed' };
    };
    probe.session.close = jest.fn(async () => {
      release();
    });
    await expect(
      checkChatModel(probe.runtime, model, { ...probe, signal: controller.signal }),
    ).rejects.toThrow('left-screen');
    expect(probe.session.close).toHaveBeenCalledTimes(1);
  });

  test('bounds a provider that never produces a terminal event', async () => {
    jest.useFakeTimers();
    const probe = createProbe([]);
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    probe.session.execute = async function* () {
      await waiting;
      yield { type: 'cancelled' };
    };
    probe.session.close = jest.fn(async () => {
      release();
    });
    try {
      const result = checkChatModel(probe.runtime, model, { ...probe, timeoutMs: 30 });
      await jest.advanceTimersByTimeAsync(30);
      await expect(result).resolves.toEqual({ status: 'failed', reasonCode: 'timeout' });
      expect(probe.session.close).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test.each([
    ['insufficient_quota', 429, 'quota'],
    ['CONCURRENCY_LIMITED', 429, 'provider_unavailable'],
    ['rate_limit_exceeded', 429, 'rate_limit'],
    ['forbidden', 403, 'permission'],
    ['model_not_found', 404, 'model_not_found'],
    ['network_error', undefined, 'network'],
  ] as const)('classifies a failed event with %s', async (code, statusCode, reasonCode) => {
    const probe = createProbe([
      {
        type: 'failed',
        error: { code, context: { statusCode }, message: '', retryable: false },
      },
    ]);
    await expect(checkChatModel(probe.runtime, model, probe)).resolves.toEqual({
      status: 'failed',
      reasonCode,
    });
  });

  test('keeps embedded provider facts until classification and discards the body afterwards', async () => {
    const probe = createProbe([
      {
        type: 'failed',
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests',
          retryable: true,
          context: {
            statusCode: 429,
            responseBody: '{"error":{"code":"insufficient_quota","message":"secret"}}',
          },
        },
      },
    ]);
    await expect(checkChatModel(probe.runtime, model, probe)).resolves.toEqual({
      status: 'failed',
      reasonCode: 'quota',
    });
  });

  test('a close failure cannot replace the provider failure', async () => {
    const probe = createProbe([
      {
        type: 'failed',
        error: { code: 'insufficient_quota', message: 'private', retryable: false },
      },
    ]);
    jest.mocked(probe.session.close).mockRejectedValueOnce(new Error('cleanup'));
    await expect(checkChatModel(probe.runtime, model, probe)).resolves.toEqual({
      status: 'failed',
      reasonCode: 'quota',
    });
  });

  test('also classifies exceptions thrown by the probe and closes it', async () => {
    const probe = createProbe([]);
    probe.session.execute = () => {
      throw Object.assign(new Error('secret'), { status: 403 });
    };
    await expect(checkChatModel(probe.runtime, model, probe)).resolves.toEqual({
      status: 'failed',
      reasonCode: 'permission',
    });
    expect(probe.session.close).toHaveBeenCalledTimes(1);
  });
});
