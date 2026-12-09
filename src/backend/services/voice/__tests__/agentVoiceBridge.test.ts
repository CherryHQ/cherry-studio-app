import type { AgentEvent, AgentProtocol } from '@/shared/contracts/agent';

import { createAgentVoiceBridge, createVoiceDelegation } from '../agentVoiceBridge';

jest.mock('@/backend/data/services/AgentSessionMessageService', () => ({
  agentSessionMessageService: {},
}));

test('streams only the submitted assistant and cancels that turn on interruption', async () => {
  const signal = new AbortController();
  const submitted = Promise.withResolvers<Parameters<AgentProtocol['submitMessage']>[0]>();
  const cancelled = Promise.withResolvers<void>();
  const unsubscribe = jest.fn();
  let emit!: (event: AgentEvent) => void;
  const agent = {
    observeSession: jest.fn(async (_sessionId, listener: typeof emit) => {
      emit = listener;
      return {
        unsubscribe,
        snapshot: {} as Awaited<ReturnType<AgentProtocol['observeSession']>>['snapshot'],
      };
    }),
    startSession: jest.fn(),
    submitMessage: jest.fn(async (input: Parameters<AgentProtocol['submitMessage']>[0]) => {
      submitted.resolve(input);
      return {
        turnId: 'admitted-turn',
        assistantMessageId: input.assistantMessageId,
        userMessageId: input.userMessageId,
      };
    }),
    cancelTurn: jest.fn(async () => cancelled.resolve()),
  };
  const responder = createAgentVoiceBridge(agent, { sessionId: 'session' });
  const response = responder.respond({
    signal: signal.signal,
    text: 'Next question',
    cutNote: 'The user heard the first sentence.',
  });
  const stream = response[Symbol.asyncIterator]();
  const result = stream.next();
  const input = await submitted.promise;
  expect(input.parts).toEqual([
    { type: 'text', text: 'The user heard the first sentence.\n\nNext question' },
  ]);
  emit({
    type: 'message.delta',
    messageId: 'other',
    delta: { op: 'text.append', partId: 'part', text: 'Ignore' },
  });
  emit({
    type: 'message.delta',
    messageId: input.assistantMessageId,
    delta: { op: 'text.append', partId: 'part', text: 'Voice reply' },
  });
  await expect(result).resolves.toMatchObject({ value: 'Voice reply', done: false });
  const waiting = stream.next();
  signal.abort(new Error('User interrupted the call.'));
  await expect(waiting).rejects.toThrow('User interrupted the call.');
  await cancelled.promise;
  expect(agent.cancelTurn).toHaveBeenCalledWith({ sessionId: 'session', turnId: 'admitted-turn' });
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test('delegation returns immediately, deduplicates call IDs and sends the finished result', async () => {
  const answer = Promise.withResolvers<string>();
  const replied = Promise.withResolvers<void>();
  const onActive = jest.fn();
  const submit = jest.fn(() => replied.resolve());
  const respond = jest.fn(async function* () {
    yield await answer.promise;
  });
  const delegate = createVoiceDelegation(
    { respond },
    new AbortController().signal,
    onActive,
    submit,
  );
  const call = {
    name: 'delegate_to_agent',
    callId: 'tool-call',
    argumentsJson: '{"task":"Summarize the file"}',
  };
  delegate(call);
  delegate(call);
  expect(onActive).toHaveBeenCalledWith({ callId: 'tool-call', task: 'Summarize the file' });
  expect(submit).not.toHaveBeenCalled();
  expect(respond).toHaveBeenCalledTimes(1);
  answer.resolve('Summary');
  await replied.promise;
  expect(submit).toHaveBeenCalledWith('tool-call', '{"text":"Summary"}');
  expect(onActive).toHaveBeenLastCalledWith(null);
});
