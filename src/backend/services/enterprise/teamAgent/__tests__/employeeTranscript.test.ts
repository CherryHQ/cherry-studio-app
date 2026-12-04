import type { EmployeeChatStreamEvent, EmployeeView } from '../employeeProtocol';
import {
  type EmployeeTranscript,
  prependHistoryPage,
  reduceEmployeeChatEvent,
} from '../employeeTranscript';

function makeView(overrides: Partial<EmployeeView> = {}): EmployeeView {
  return {
    messages: [],
    pending: [],
    run: null,
    canApprove: true,
    idempotentSubmit: true,
    ...overrides,
  };
}

function makeMessage(
  id: string,
  role: 'user' | 'assistant',
  parts: EmployeeView['messages'][number]['parts'],
  extra: Partial<EmployeeView['messages'][number]> = {},
): EmployeeView['messages'][number] {
  return { id, role, parts, ...extra };
}

it('ignores incremental events before an initial reset snapshot', () => {
  const event: EmployeeChatStreamEvent = {
    type: 'live',
    live: { messageId: 'a1', turnId: 't1', stepId: 's1', parts: [] },
  };
  expect(reduceEmployeeChatEvent(undefined, event)).toBeUndefined();
});

it('bumps generation on cold or disjoint resets and stitches contiguous reconnect resets', () => {
  const m1 = makeMessage('m1', 'user', [{ type: 'text', text: 'hi' }]);
  const m2 = makeMessage('m2', 'assistant', [{ type: 'text', text: 'hello' }]);
  const m3 = makeMessage('m3', 'user', [{ type: 'text', text: 'follow up' }]);

  const initial = reduceEmployeeChatEvent(undefined, {
    type: 'reset',
    view: makeView({ before: '5', cursor: '10', messages: [m1, m2] }),
  })!;
  expect(initial.generation).toBe(1);

  const stitched = reduceEmployeeChatEvent(initial, {
    type: 'reset',
    view: makeView({ before: '11', cursor: '12', messages: [m2, m3] }),
  })!;
  expect(stitched.generation).toBe(1);
  expect(stitched.before).toBe('5');
  expect(stitched.cursor).toBe('12');
  expect(stitched.messages).toEqual([m1, m2, m3]);

  const disjoint = reduceEmployeeChatEvent(stitched, {
    type: 'reset',
    view: makeView({ before: '20', cursor: '25', messages: [m3] }),
  })!;
  // m3 is present at index 2 of stitched, so slice(0, 2) + [m3] keeps generation 1; test truly disjoint:
  expect(disjoint.generation).toBe(1);

  const m4 = makeMessage('m4', 'user', [{ type: 'text', text: 'new branch' }]);
  const truncatedReset = reduceEmployeeChatEvent(disjoint, {
    type: 'reset',
    view: makeView({ before: '30', cursor: '35', messages: [m4] }),
  })!;
  expect(truncatedReset.generation).toBe(2);
  expect(truncatedReset.before).toBe('30');
  expect(truncatedReset.messages).toEqual([m4]);
});

it('ignores stale entryId events and merges message parts by partId while clearing live', () => {
  const initial: EmployeeTranscript = {
    ...makeView({
      cursor: '10',
      live: {
        messageId: 'a1',
        turnId: 't1',
        stepId: 's1',
        parts: [{ partId: 'p1', type: 'text', text: 'draft' }],
      },
      messages: [
        makeMessage('a1', 'assistant', [
          { partId: 'p1', type: 'text', text: 'old', state: 'streaming' },
        ]),
      ],
    }),
    generation: 1,
  };

  const stale = reduceEmployeeChatEvent(initial, {
    type: 'message',
    entryId: '10',
    messages: [makeMessage('a1', 'assistant', [{ type: 'text', text: 'stale' }])],
  });
  expect(stale).toBe(initial);

  const updated = reduceEmployeeChatEvent(initial, {
    type: 'message',
    entryId: '11',
    run: { requestId: 'r1', state: 'running' },
    messages: [
      makeMessage('a1', 'assistant', [
        { partId: 'p1', type: 'text', text: 'committed', state: 'done' },
        { partId: 'p2', type: 'reasoning', text: 'thought', state: 'done' },
      ]),
    ],
  })!;
  expect(updated.cursor).toBe('11');
  expect(updated.live).toBeNull();
  expect(updated.run).toEqual({ requestId: 'r1', state: 'running' });
  expect(updated.messages[0].parts).toEqual([
    { partId: 'p1', type: 'text', text: 'committed', state: 'done' },
    { partId: 'p2', type: 'reasoning', text: 'thought', state: 'done' },
  ]);
});

it('applies live-delta only when stepId matches and leaves mismatched steps untouched', () => {
  const initial: EmployeeTranscript = {
    ...makeView({
      cursor: '10',
      live: {
        messageId: 'a1',
        turnId: 't1',
        stepId: 's1',
        parts: [
          { partId: 'p0', type: 'reasoning', text: 'Think', state: 'streaming' },
          { partId: 'p1', type: 'text', text: 'Hel', state: 'streaming' },
        ],
      },
    }),
    generation: 1,
  };

  const mismatched = reduceEmployeeChatEvent(initial, {
    type: 'live-delta',
    stepId: 'other-step',
    deltas: [{ partIndex: 1, type: 'text', textDelta: '!' }],
  });
  expect(mismatched).toBe(initial);

  const appended = reduceEmployeeChatEvent(initial, {
    type: 'live-delta',
    stepId: 's1',
    deltas: [
      { partIndex: 0, type: 'reasoning', textDelta: 'ing' },
      { partIndex: 1, type: 'text', textDelta: 'lo' },
    ],
  })!;
  expect(appended.live?.parts).toEqual([
    { partId: 'p0', type: 'reasoning', text: 'Thinking', state: 'streaming' },
    { partId: 'p1', type: 'text', text: 'Hello', state: 'streaming' },
  ]);
});

it('patches dynamic-tool outputs and finalizes open tools, metadata, and artifacts', () => {
  const ref = {
    entryId: '15',
    partIndex: 0,
    truncated: true as const,
    totalBytes: 256,
    encoding: 'json' as const,
  };
  const initial: EmployeeTranscript = {
    ...makeView({
      cursor: '12',
      messages: [
        makeMessage('a1', 'assistant', [
          {
            partId: 't1',
            type: 'dynamic-tool',
            toolCallId: 'call-1',
            toolName: 'search',
            state: 'input-available',
            input: { q: 'hello' },
            inputRef: ref,
          },
          {
            partId: 't2',
            type: 'dynamic-tool',
            toolCallId: 'call-2',
            toolName: 'read',
            state: 'input-available',
            input: { path: 'a.txt' },
          },
        ]),
      ],
    }),
    generation: 1,
  };

  const patched = reduceEmployeeChatEvent(initial, {
    type: 'patch',
    entryId: '13',
    messageId: 'a1',
    patches: [
      {
        toolCallId: 'call-1',
        state: 'output-available',
        output: { ok: true },
        outputRef: { ...ref, partIndex: 1 },
      },
    ],
  })!;
  expect(patched.cursor).toBe('13');
  expect(patched.messages[0].parts[0]).toEqual({
    partId: 't1',
    type: 'dynamic-tool',
    toolCallId: 'call-1',
    toolName: 'search',
    input: { q: 'hello' },
    inputRef: ref,
    state: 'output-available',
    output: { ok: true },
    outputRef: { ...ref, partIndex: 1 },
  });

  const finalized = reduceEmployeeChatEvent(patched, {
    type: 'finalize',
    run: { requestId: 'r1', state: 'cancelled' },
    streamDone: true,
    replies: [
      {
        messageId: 'a1',
        interruptOpenTools: true,
        meta: {
          model: 'claude-4',
          timing: {
            startedAt: '2026-01-01T00:00:00Z',
            completedAt: '2026-01-01T00:00:05Z',
          },
        },
        artifacts: [{ partId: 'art-1', type: 'data-artifact', data: { name: 'out.csv' } }],
      },
    ],
  })!;
  expect(finalized.run).toEqual({ requestId: 'r1', state: 'cancelled' });
  expect(finalized.messages[0].model).toBe('claude-4');
  expect(finalized.messages[0].parts[1]).toMatchObject({
    toolCallId: 'call-2',
    state: 'output-error',
    errorText: 'interrupted',
  });
  expect(finalized.messages[0].parts[2]).toEqual({
    partId: 'art-1',
    type: 'data-artifact',
    data: { name: 'out.csv' },
  });
});

it('prepends older history pages while deduplicating loaded messages and updating before cursor', () => {
  const m1 = makeMessage('m1', 'user', [{ type: 'text', text: 'oldest' }]);
  const m2 = makeMessage('m2', 'assistant', [{ type: 'text', text: 'middle' }]);
  const m3 = makeMessage('m3', 'user', [{ type: 'text', text: 'latest' }]);
  const current: EmployeeTranscript = {
    ...makeView({
      before: '10',
      cursor: '20',
      messages: [m2, m3],
    }),
    generation: 3,
  };

  const paged = prependHistoryPage(current, {
    before: '5',
    messages: [m1, makeMessage('m2', 'assistant', [{ type: 'text', text: 'duplicate' }])],
  });
  expect(paged.generation).toBe(3);
  expect(paged.cursor).toBe('20');
  expect(paged.before).toBe('5');
  expect(paged.messages).toEqual([m1, m2, m3]);
});
