import type { Model } from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import type { PiStreamFn } from '../piModelTypes';
import { withPiReasoningFallback } from '../piReasoningFallback';
import { emptyAssistantMessage, providerErrorEvent } from '../piStreamEvents';

const model: Model<'openai-completions'> = {
  api: 'openai-completions',
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'Model',
  baseUrl: 'https://relay.test',
  reasoning: true,
  input: ['text'],
  contextWindow: 4096,
  maxTokens: 256,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const context = normalizeContext({ messages: [] });

test.each([
  ['another parameter', 400, 'tools', 'high', 'Rejected'],
  ['output limit', 400, 'max_completion_tokens', 'high', 'Rejected'],
  ['another status', 422, 'reasoning_effort', 'high', 'Rejected'],
  ['absent effort without none instruction', 400, 'reasoning_effort', undefined, 'Rejected'],
  ['aborted', 400, 'reasoning_effort', 'high', 'Rejected'],
  ['already streamed', 400, 'reasoning_effort', 'high', 'Rejected'],
  ['terminal content', 400, 'reasoning_effort', 'high', 'Rejected'],
  ['other protocol', 400, 'reasoning_effort', 'high', 'Rejected'],
] as const)(
  'keeps the original failure for %s',
  async (scenario, status, param, effort, message) => {
    const controller = new AbortController();
    const stream = jest.fn<ReturnType<PiStreamFn>, Parameters<PiStreamFn>>(
      (requestModel, _context, options) => {
        if (scenario !== 'absent effort without none instruction' || effort === undefined) {
          options?.resolveReasoningEffortFallback?.(model.id, effort, false);
        }
        const source = new AssistantMessageEventStream();
        const partial = emptyAssistantMessage(requestModel);
        source.push({ type: 'start', partial });
        if (scenario === 'already streamed') {
          source.push({ type: 'text_delta', contentIndex: 0, delta: 'Hi', partial });
        }
        if (scenario === 'terminal content') partial.content.push({ type: 'text', text: 'Hi' });
        if (scenario === 'aborted') controller.abort();
        source.push(providerErrorEvent(partial, { status, body: { error: { param } }, message }));
        source.end();
        return source;
      },
    );
    const wrapped = withPiReasoningFallback(stream, scenario);
    const result = await wrapped(
      scenario === 'other protocol' ? { ...model, api: 'openai-responses' } : model,
      context,
      { signal: controller.signal },
    );
    expect((await result.result()).errorMessage).toBe(message);
    expect(stream).toHaveBeenCalledTimes(1);
  },
);

test('discards empty events from the rejected attempt and forwards the final failure once', async () => {
  const calls: (string | undefined)[] = [];
  const stream: PiStreamFn = (requestModel, _context, options) => {
    const partial = emptyAssistantMessage(requestModel);
    const source = new AssistantMessageEventStream();
    const action =
      options?.reasoningEffortFallback ??
      options?.resolveReasoningEffortFallback?.(model.id, 'medium', true);
    calls.push(action);
    source.push({ type: 'start', partial });
    source.push({ type: 'text_start', contentIndex: 0, partial });
    source.push(
      providerErrorEvent(partial, {
        status: 400,
        body: { error: { param: 'reasoning_effort' } },
        message: action ? 'Final failure' : 'Initial failure',
      }),
    );
    source.end();
    return source;
  };
  const result = await withPiReasoningFallback(stream, 'openai')(model, context, {
    reasoning: 'medium',
  });
  const events = [];
  for await (const event of result) events.push(event.type);
  expect(events).toEqual(['start', 'text_start', 'error']);
  expect((await result.result()).errorMessage).toBe('Final failure');
  expect(calls).toEqual([undefined, 'omit']);
});

test.each([undefined, 'medium'] as const)(
  'retries with reasoning_effort=none when provider requires none for tools (initial=%s)',
  async (initialEffort) => {
    const actions: (string | undefined)[] = [];
    const stream: PiStreamFn = (requestModel, _context, options) => {
      const partial = emptyAssistantMessage(requestModel);
      const source = new AssistantMessageEventStream();
      const action =
        options?.reasoningEffortFallback ??
        options?.resolveReasoningEffortFallback?.('gpt-6.3-astra-ssvip', initialEffort, true);
      actions.push(action);
      if (action === 'none') {
        source.push({ type: 'done', reason: 'stop', message: partial });
      } else {
        source.push(
          providerErrorEvent(partial, {
            status: 400,
            body: {
              message:
                "Function tools with reasoning_effort are not supported for gpt-6.3-astra in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.",
              type: 'invalid_request_error',
              param: 'reasoning_effort',
              code: null,
            },
            message: '400 Rejected',
          }),
        );
      }
      source.end();
      return source;
    };

    const wrapped = withPiReasoningFallback(stream, `dmxapi-${String(initialEffort)}`);
    const first = await wrapped(model, context, {});
    expect((await first.result()).stopReason).toBe('stop');
    const second = await wrapped(model, context, {});
    expect((await second.result()).stopReason).toBe('stop');
    expect(actions).toEqual([undefined, 'none', 'none']);
  },
);

test('falls back to omitting reasoning_effort when none is already sent and still rejected', async () => {
  const actions: (string | undefined)[] = [];
  const stream: PiStreamFn = (requestModel, _context, options) => {
    const partial = emptyAssistantMessage(requestModel);
    const source = new AssistantMessageEventStream();
    const action =
      options?.reasoningEffortFallback ??
      options?.resolveReasoningEffortFallback?.('gpt-6-sol', 'none', true);
    actions.push(action);
    if (action === 'omit') {
      source.push({ type: 'done', reason: 'stop', message: partial });
    } else {
      source.push(
        providerErrorEvent(partial, {
          status: 400,
          body: {
            error: {
              message: "Invalid reasoning_effort: set reasoning_effort to 'none'.",
              param: 'reasoning_effort',
            },
          },
          message: '400 Rejected',
        }),
      );
    }
    source.end();
    return source;
  };

  const result = await withPiReasoningFallback(stream, 'none-already-rejected')(model, context, {});
  expect((await result.result()).stopReason).toBe('stop');
  expect(actions).toEqual([undefined, 'omit']);
});

test('does not rewrite to none when error tells caller not to set reasoning_effort to none', async () => {
  const actions: (string | undefined)[] = [];
  const stream: PiStreamFn = (requestModel, _context, options) => {
    const partial = emptyAssistantMessage(requestModel);
    const source = new AssistantMessageEventStream();
    const action =
      options?.reasoningEffortFallback ??
      options?.resolveReasoningEffortFallback?.('gpt-6-sol', 'medium', true);
    actions.push(action);
    if (action === 'omit') {
      source.push({ type: 'done', reason: 'stop', message: partial });
    } else {
      source.push(
        providerErrorEvent(partial, {
          status: 400,
          body: {
            error: {
              message:
                "Invalid parameter 'reasoning_effort'. Do not set reasoning_effort to 'none'.",
              param: 'reasoning_effort',
            },
          },
          message: '400 Rejected',
        }),
      );
    }
    source.end();
    return source;
  };

  const result = await withPiReasoningFallback(stream, 'negative-none-guard')(model, context, {});
  expect((await result.result()).stopReason).toBe('stop');
  expect(actions).toEqual([undefined, 'omit']);
});

test('does not cache failed fallback and retries once with original params when stale cache is rejected', async () => {
  let attempt = 0;
  const actions: (string | undefined)[] = [];
  const stream: PiStreamFn = (requestModel, _context, options) => {
    attempt += 1;
    const partial = emptyAssistantMessage(requestModel);
    const source = new AssistantMessageEventStream();
    const action =
      options?.reasoningEffortFallback ??
      options?.resolveReasoningEffortFallback?.('gpt-6.3-astra', undefined, true);
    actions.push(action);

    // Turn 1 (attempts 1-2): initial fails asking for 'none', retry 'none' ALSO fails (must NOT cache).
    // Turn 2 (attempts 3-4): still uncached -> initial fails, retry 'none' succeeds -> cached.
    // Turn 3 (attempts 5-6): gateway changed to reject 'none' and accept original params ->
    //   cached 'none' fails, cache evicted, and request retries once in-turn with original params and succeeds.
    // Turn 4 (attempt 7): cache remains cleared, next turn succeeds immediately with original params.
    const shouldSucceed = attempt === 4 || attempt === 6 || attempt === 7;
    if (shouldSucceed) {
      source.push({ type: 'done', reason: 'stop', message: partial });
    } else {
      source.push(
        providerErrorEvent(partial, {
          status: 400,
          body: {
            message:
              "Function tools with reasoning_effort are not supported. To use function tools, set reasoning_effort to 'none'.",
            param: 'reasoning_effort',
          },
          message: '400 Rejected',
        }),
      );
    }
    source.end();
    return source;
  };

  const wrapped = withPiReasoningFallback(stream, 'cache-poison-guard');

  const first = await wrapped(model, context, {});
  expect((await first.result()).stopReason).toBe('error');

  const second = await wrapped(model, context, {});
  expect((await second.result()).stopReason).toBe('stop');

  const third = await wrapped(model, context, {});
  expect((await third.result()).stopReason).toBe('stop');

  const fourth = await wrapped(model, context, {});
  expect((await fourth.result()).stopReason).toBe('stop');

  expect(actions).toEqual([undefined, 'none', undefined, 'none', 'none', undefined, undefined]);
});

test('supports omit fallback while suppressing none fallback when supportsNoneFallback is false', async () => {
  const actions: (string | undefined)[] = [];
  const stream: PiStreamFn = (requestModel, _context, options) => {
    const partial = emptyAssistantMessage(requestModel);
    const source = new AssistantMessageEventStream();
    const action =
      options?.reasoningEffortFallback ??
      options?.resolveReasoningEffortFallback?.('minimax-m4', 'high', true, false);
    actions.push(action);
    if (action === 'omit') {
      source.push({ type: 'done', reason: 'stop', message: partial });
    } else {
      source.push(
        providerErrorEvent(partial, {
          status: 400,
          body: {
            message: "Invalid reasoning_effort. To use tools, set reasoning_effort to 'none'.",
            param: 'reasoning_effort',
          },
          message: '400 Rejected',
        }),
      );
    }
    source.end();
    return source;
  };

  const result = await withPiReasoningFallback(stream, 'custom-profile-omit-only')(
    model,
    context,
    {},
  );
  expect((await result.result()).stopReason).toBe('stop');
  expect(actions).toEqual([undefined, 'omit']);
});
