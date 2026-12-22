import { isAssistantMessageWaiting } from '@/frontend/hooks/useCherryIpMessageState';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { deriveCherryIpStateFromMessage } from '../utils/deriveCherryIpState';

describe('deriveCherryIpStateFromMessage', () => {
  it('maps terminal statuses and justCompleted celebration state', () => {
    expect(deriveCherryIpStateFromMessage('success', [], false, false)).toBe('idle');
    expect(deriveCherryIpStateFromMessage('success', [], true, false)).toBe('success');
    expect(deriveCherryIpStateFromMessage('error', [], true, false)).toBe('error');
    expect(deriveCherryIpStateFromMessage('paused', [], false, false)).toBe('paused');
  });

  it('maps live streaming parts to thinking, searching, running, paused, and error', () => {
    expect(deriveCherryIpStateFromMessage('pending', [], false, true)).toBe('thinking');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'reasoning', text: 'hmm', state: 'streaming' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('thinking');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'reasoning', text: 'done', state: 'done' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('running');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'tool-web_search', state: 'input-available' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('searching');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [
          {
            type: 'dynamic-tool',
            toolName: 'search_docs',
            toolRef: { source: 'builtin', capabilityId: 'web_search' },
            state: 'input-available',
          },
        ] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('searching');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'tool-bash', state: 'input-available' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('running');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'tool-bash', state: 'approval-requested' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('paused');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'text', text: 'hello' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('running');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'data-error', data: { message: 'boom' } }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('error');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [
          {
            type: 'dynamic-tool',
            toolName: 'ask_user_question',
            toolCallId: 'q-1',
            state: 'input-available',
          },
        ] as unknown as CherryMessagePart[],
        false,
        true,
        true,
      ),
    ).toBe('paused');
  });
});

describe('isAssistantMessageWaiting', () => {
  const questionPart = {
    type: 'dynamic-tool',
    toolName: 'ask_user_question',
    toolCallId: 'q-1',
    state: 'input-available',
  } as unknown as CherryMessagePart;

  it('pauses when a matching pending interaction targets a tool call on the message', () => {
    expect(
      isAssistantMessageWaiting(
        { id: 'm-1', status: 'pending', parts: [questionPart] },
        {
          executions: [{ id: 't-1', state: 'running' }],
          interactions: [
            {
              id: 'q-1',
              kind: 'question',
              title: 'Choose',
              state: 'pending',
              input: { kind: 'inline', value: { kind: 'text', text: '', complete: true } },
            },
          ],
          liveMessages: [],
        },
      ),
    ).toBe(true);
  });

  it('does not pause historic messages or a running parallel branch', () => {
    expect(
      isAssistantMessageWaiting(
        { id: 'm-historic', status: 'success', parts: [questionPart] },
        {
          executions: [{ id: 't-1', state: 'awaiting-input' }],
          interactions: [
            {
              id: 'q-1',
              kind: 'question',
              title: 'Choose',
              state: 'pending',
              input: { kind: 'inline', value: { kind: 'text', text: '', complete: true } },
            },
          ],
          liveMessages: [],
        },
      ),
    ).toBe(false);

    expect(
      isAssistantMessageWaiting(
        { id: 'm-parallel', status: 'pending', parts: [] },
        {
          executions: [
            { id: 't-1', state: 'awaiting-input' },
            { id: 't-2', state: 'running' },
          ],
          interactions: [],
          liveMessages: [
            { display: { id: 'm-parallel', role: 'assistant' } } as unknown as {
              display: { id: string; role: 'assistant' };
            } as never,
          ],
        },
      ),
    ).toBe(false);

    const parallelMessages = [
      { display: { id: 'm-model-a', role: 'assistant' } },
      { display: { id: 'm-model-b', role: 'assistant' } },
    ] as unknown as Parameters<typeof isAssistantMessageWaiting>[1]['liveMessages'];

    expect(
      isAssistantMessageWaiting(
        { id: 'm-model-a', status: 'pending', parts: [] },
        {
          executions: [{ id: 't-1', assistantMessageId: 'm-model-a', state: 'awaiting-approval' }],
          interactions: [],
          liveMessages: parallelMessages,
        },
      ),
    ).toBe(true);

    expect(
      isAssistantMessageWaiting(
        { id: 'm-model-b', status: 'pending', parts: [] },
        {
          executions: [{ id: 't-1', assistantMessageId: 'm-model-a', state: 'awaiting-approval' }],
          interactions: [],
          liveMessages: parallelMessages,
        },
      ),
    ).toBe(false);

    expect(
      isAssistantMessageWaiting(
        { id: 'm-model-b', status: 'pending', parts: [] },
        {
          executions: [{ id: 't-1', state: 'awaiting-approval' }],
          interactions: [],
          liveMessages: parallelMessages,
        },
      ),
    ).toBe(false);

    expect(
      isAssistantMessageWaiting(
        { id: 'm-live', status: 'pending', parts: [] },
        {
          executions: [{ id: 't-1', state: 'awaiting-approval' }],
          interactions: [],
          liveMessages: [
            { display: { id: 'm-live', role: 'assistant' } } as unknown as {
              display: { id: string; role: 'assistant' };
            } as never,
          ],
        },
      ),
    ).toBe(true);
  });
});
