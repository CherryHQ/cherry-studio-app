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
  ['another parameter', 400, 'tools'],
  ['output limit', 400, 'max_completion_tokens'],
  ['another status', 422, 'reasoning_effort'],
  ['absent effort', 400, 'reasoning_effort'],
  ['aborted', 400, 'reasoning_effort'],
  ['already streamed', 400, 'reasoning_effort'],
  ['terminal content', 400, 'reasoning_effort'],
  ['other protocol', 400, 'reasoning_effort'],
] as const)('keeps the original failure for %s', async (scenario, status, param) => {
  const controller = new AbortController();
  const stream = jest.fn<ReturnType<PiStreamFn>, Parameters<PiStreamFn>>(
    (requestModel, _context, options) => {
      if (scenario !== 'absent effort')
        options?.shouldOmitReasoningEffort?.(model.id, 'high', false);
      const source = new AssistantMessageEventStream();
      const partial = emptyAssistantMessage(requestModel);
      source.push({ type: 'start', partial });
      if (scenario === 'already streamed') {
        source.push({ type: 'text_delta', contentIndex: 0, delta: 'Hi', partial });
      }
      if (scenario === 'terminal content') partial.content.push({ type: 'text', text: 'Hi' });
      if (scenario === 'aborted') controller.abort();
      source.push(
        providerErrorEvent(partial, { status, body: { error: { param } }, message: 'Rejected' }),
      );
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
  expect((await result.result()).errorMessage).toBe('Rejected');
  expect(stream).toHaveBeenCalledTimes(1);
});

test('discards empty events from the rejected attempt and forwards the final failure once', async () => {
  const calls: (boolean | undefined)[] = [];
  const stream: PiStreamFn = (requestModel, _context, options) => {
    const partial = emptyAssistantMessage(requestModel);
    const source = new AssistantMessageEventStream();
    const omit =
      options?.omitReasoningEffort ??
      options?.shouldOmitReasoningEffort?.(model.id, 'medium', true);
    calls.push(omit);
    source.push({ type: 'start', partial });
    source.push({ type: 'text_start', contentIndex: 0, partial });
    source.push(
      providerErrorEvent(partial, {
        status: 400,
        body: { error: { param: 'reasoning_effort' } },
        message: omit ? 'Final failure' : 'Initial failure',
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
  expect(calls).toEqual([false, true]);
});
