import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import type { RemoteMessageView } from '@/shared/contracts/remoteAgent';

import type { ResourceRead } from '../../contracts';
import { remoteInput } from '../createRemoteConversationSession';
import {
  createRemoteMessageProjectionCache,
  pendingSubmission,
  remoteConversationFailure,
  undeliveredMessage,
  remoteAvailability,
  remoteMessage,
  remoteTranscriptMessage,
} from '../remoteConversationViews';

const resource = (id: string): ResourceRead => ({
  kind: 'deferred',
  key: id,
  read: async () => ({ kind: 'text', text: id, complete: true }),
});

test('native remote sources reach the common citation resolver without opening tool details', () => {
  const message: RemoteMessageView = {
    id: 'answer',
    version: '1',
    role: 'assistant',
    state: 'success',
    parts: [
      { id: 'text', kind: 'text', text: 'Claim [cite:s1]', complete: true, state: 'completed' },
      {
        id: 'source',
        kind: 'presentation',
        part: {
          id: 'source',
          type: 'source-url',
          sourceId: 's1',
          url: 'https://example.com/page',
          title: 'Page',
        },
      },
    ],
  };
  const row = remoteMessage(message, resource);
  const citations = resolveMessageCitations(row.display.data.parts ?? []);
  expect(citations.sourceNumberById.get('s1')).toBe(1);
  expect(citations.textByPartIndex.get(0)?.markdown).toContain(
    'cite:https%3A%2F%2Fexample.com%2Fpage',
  );
  expect(row.display.data.partKeys).toEqual(['answer:text:0', 'source']);
});

it.each(['no-location', 'discovery-unavailable', 'unreachable'] as const)(
  'preserves %s while offline and reconnecting, then clears it when connected',
  (reason) => {
    expect(remoteAvailability({ status: 'offline', reason }, false)).toEqual({
      state: 'disabled',
      reason,
    });
    expect(remoteAvailability({ status: 'connecting', reason }, false)).toEqual({
      state: 'disabled',
      reason,
    });
    expect(remoteAvailability({ status: 'ready', reason }, false)).toEqual({ state: 'enabled' });
    expect(remoteAvailability({ status: 'offline', reason }, true)).toEqual({
      state: 'disabled',
      reason: 'retired',
    });
  },
);

it('keeps the same provider failure in message presentation and exported history without duplicating data parts', () => {
  const failure = {
    message: 'Subscription required',
    retryable: false,
    failure: {
      version: 1 as const,
      reasonCode: 'permission' as const,
      source: { layer: 'provider' as const },
      context: { statusCode: 403 },
    },
  };
  const message: RemoteMessageView = {
    id: 'failed',
    version: '3',
    role: 'assistant',
    state: 'error',
    failure,
    parts: [{ id: 'legacy-error', kind: 'data', name: 'data-error', resource: 'resource' }],
  };
  const view = remoteMessage(message, resource);
  expect(view.display).toMatchObject({
    status: 'error',
    data: {
      parts: [
        {
          type: 'data-error',
          data: {
            code: 'EXECUTION_FAILED',
            reasonCode: 'permission',
            message: failure.message,
            context: { statusCode: 403 },
          },
        },
      ],
    },
  });
  expect(view.display.data.parts).toHaveLength(1);
  expect(remoteTranscriptMessage(message)).toMatchObject({
    status: 'error',
    parts: [{ type: 'data-error', data: { code: 'EXECUTION_FAILED', ...failure } }],
  });
});

it('maps command previews onto projected dynamic-tool titles while preserving original tool names', () => {
  const view = remoteMessage(
    {
      id: 'reply',
      version: '1',
      role: 'assistant',
      state: 'success',
      parts: [
        {
          id: 'cmd-1',
          kind: 'tool',
          callId: 'cmd-1',
          name: 'bash',
          preview: 'git status',
          state: 'completed',
          output: 'output-ref',
        },
      ],
    },
    resource,
  );

  expect(view.display.data.parts).toEqual([
    {
      type: 'dynamic-tool',
      toolCallId: 'cmd-1',
      toolName: 'bash',
      title: 'git status',
      input: undefined,
      state: 'output-available',
      output: undefined,
    },
  ]);
  expect(view.tools).toEqual([
    expect.objectContaining({ key: 'cmd-1', title: 'bash', state: 'completed' }),
  ]);
});

it('keeps tools in process order without putting deferred input/output values into the shared renderer', () => {
  const message: RemoteMessageView = {
    id: 'reply',
    version: '1',
    role: 'assistant',
    state: 'success',
    parts: [
      { id: 'r', kind: 'reasoning', text: 'Plan', complete: true, state: 'completed' },
      {
        id: 'call1',
        kind: 'tool',
        callId: 'call1',
        name: 'read_file',
        state: 'completed',
        input: 'input-ref',
        output: 'output-ref',
      },
      { id: 't', kind: 'text', text: 'Found the file', complete: true, state: 'completed' },
      {
        id: 'call2',
        kind: 'tool',
        callId: 'call2',
        name: 'edit_file',
        state: 'failed',
        output: 'error-ref',
      },
      { id: 'last', kind: 'text', text: 'Final answer', complete: true, state: 'completed' },
    ],
  };
  const projected = remoteMessage(message, resource);
  expect(projected.display.data.partKeys).toEqual([
    'reply:reasoning:0',
    'call1',
    'reply:text:2',
    'call2',
    'reply:text:4',
  ]);
  expect(projected.display.data.parts?.map((part) => part.type)).toEqual([
    'reasoning',
    'dynamic-tool',
    'text',
    'dynamic-tool',
    'text',
  ]);
  expect(projected.display.data.parts?.[1]).toMatchObject({
    state: 'output-available',
    input: undefined,
    output: undefined,
  });
  expect(projected.display.data.parts?.[3]).toMatchObject({ state: 'output-error' });
  expect(JSON.stringify(projected.display)).not.toMatch(/input-ref|output-ref|error-ref/);
  expect(projected.tools?.[0].output).toMatchObject({ kind: 'deferred', key: 'output-ref' });
});

it('keeps part keys when committed history renames the live text parts', () => {
  const live: RemoteMessageView = {
    id: 'reply',
    version: '3',
    role: 'assistant',
    state: 'success',
    parts: [
      { id: 'stream-r', kind: 'reasoning', text: 'Plan', complete: true, state: 'completed' },
      { id: 'call', kind: 'tool', callId: 'call', name: 'read_file', state: 'completed' },
      { id: 'stream-t', kind: 'text', text: 'Done', complete: true, state: 'completed' },
    ],
  };
  const persisted: RemoteMessageView = {
    ...live,
    version: '4',
    parts: [
      { ...live.parts[0], id: 'reply:0' },
      { ...live.parts[1], id: 'call' },
      { ...live.parts[2], id: 'reply:2' },
    ] as RemoteMessageView['parts'],
  };
  expect(remoteMessage(persisted, resource).display.data.partKeys).toEqual(
    remoteMessage(live, resource).display.data.partKeys,
  );
});

it('preserves trailing live prose and keeps metadata-only files out of local file identifiers', () => {
  const projected = remoteMessage(
    {
      id: 'reply',
      version: '2',
      role: 'assistant',
      state: 'streaming',
      parts: [
        { id: 'call', kind: 'tool', callId: 'call', name: 'read_file', state: 'streaming' },
        { id: 'text', kind: 'text', text: 'Still working', complete: true, state: 'streaming' },
        {
          id: 'file',
          kind: 'file',
          name: 'result.png',
          mediaType: 'image/png',
          resource: 'pc-file',
        },
      ],
    },
    resource,
  );
  expect(projected.display.data.partKeys).toEqual(['call', 'reply:text:1', 'file']);
  expect(projected.display.data.parts?.[0]).toMatchObject({ state: 'input-streaming' });
  expect(projected.attachments?.[0]).toMatchObject({
    key: 'file',
    name: 'result.png',
    mediaType: 'image/png',
  });
  expect(projected.display.data.parts?.[2]).toEqual({
    type: 'file',
    filename: 'result.png',
    mediaType: 'image/png',
    url: 'pc-file',
  });
  expect(JSON.stringify(projected.display)).not.toContain('fileEntryId');
});

it('ends streaming for each completed text part and reuses unchanged part projections', () => {
  const reasoning = {
    id: 'r',
    kind: 'reasoning' as const,
    text: 'Plan',
    complete: true,
    state: 'completed' as const,
  };
  const tool = {
    id: 'call',
    kind: 'tool' as const,
    callId: 'call',
    name: 'read_file',
    state: 'completed' as const,
    output: 'output-ref',
  };
  const tail = (text: string) => ({
    id: 'tail',
    kind: 'text' as const,
    text,
    complete: true,
    state: 'streaming' as const,
  });
  const message = (
    parts: RemoteMessageView['parts'],
    state: RemoteMessageView['state'] = 'streaming',
  ): RemoteMessageView => ({ id: 'reply', version: '1', role: 'assistant', state, parts });
  const cache = createRemoteMessageProjectionCache();
  const first = remoteMessage(message([reasoning, tool, tail('Fo')]), resource, cache);
  const next = remoteMessage(message([reasoning, tool, tail('Found')]), resource, cache);

  expect(first.display.data.parts?.[0]).toMatchObject({ type: 'reasoning', state: 'done' });
  expect(first.display.data.parts?.[2]).toMatchObject({ type: 'text', state: 'streaming' });
  expect(next.display.data.parts?.[0]).toBe(first.display.data.parts?.[0]);
  expect(next.display.data.parts?.[1]).toBe(first.display.data.parts?.[1]);
  expect(next.display.data.parts?.[2]).toMatchObject({ text: 'Found' });
  expect(next.tools).toBe(first.tools);

  const settled = remoteMessage(
    message([reasoning, tool, tail('Found')], 'success'),
    resource,
    cache,
  );
  expect(settled.display.data.parts?.[2]).toMatchObject({ state: 'done' });
});

it.each(['Agent has no model configured', 'Agent 3835ba1a has no model configured.'])(
  'normalizes the known missing-model refusal and preserves its detail (%s)',
  (message) => {
    expect(remoteConversationFailure({ code: 'TARGET_UNAVAILABLE', detail: message })).toEqual({
      code: 'agent-model-required',
      retry: 'revise-input',
      detail: { code: 'TARGET_UNAVAILABLE', message },
    });
  },
);

it.each(['No model server is reachable', 'The model is not selected for this workspace'])(
  'preserves other target failures (%s)',
  (message) => {
    expect(remoteConversationFailure({ code: 'TARGET_UNAVAILABLE', detail: message })).toEqual({
      code: 'target-unavailable',
      retry: 'revise-input',
      detail: { code: 'TARGET_UNAVAILABLE', message },
    });
  },
);

it('keeps unclassified implementation errors private', () => {
  expect(remoteConversationFailure(new Error('private implementation error'))).toEqual({
    code: 'internal',
    retry: 'none',
  });
});

it('keeps remote usage in the display and leaves absent usage unknown', () => {
  const message: RemoteMessageView = {
    id: 'm',
    version: '1',
    role: 'assistant',
    state: 'success',
    parts: [],
    usage: { totalTokens: 25, outputTokens: 0, cacheReadTokens: 10, durationMs: 200 },
  };
  expect(remoteMessage(message, resource).display.usage).toEqual(message.usage);
  expect(remoteMessage({ ...message, usage: undefined }, resource).display.usage).toBeUndefined();
});

it('renders the historical remote model identity even when the phone has no matching model', () => {
  const message: RemoteMessageView = {
    id: 'm',
    version: '1',
    role: 'assistant',
    state: 'success',
    parts: [],
    model: { modelId: 'model', providerId: 'desktop-provider', name: 'Historical model' },
  };
  expect(remoteMessage(message, resource).display.model).toEqual({
    id: 'desktop-provider::model',
    ...message.model,
  });
  expect(remoteMessage({ ...message, model: undefined }, resource).display.model).toBeUndefined();
});

it('retains file-only failed input and rejects unmanaged file identifiers', async () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  const input = {
    parts: [
      {
        type: 'file' as const,
        fileEntryId: id,
        filename: 'report.zip',
        mediaType: 'application/zip',
      },
    ],
  };
  expect(remoteInput(input)).toEqual({
    text: '',
    attachments: [{ fileEntryId: id, name: 'report.zip', mediaType: 'application/zip' }],
  });
  expect(() =>
    remoteInput({ parts: [{ ...input.parts[0], fileEntryId: 'file:///private/arbitrary' }] }),
  ).toThrow();
  expect(() => remoteInput({ parts: [] })).toThrow();
  let resent: unknown;
  const failed = undeliveredMessage(
    { status: 'rejected', attachments: remoteInput(input).attachments },
    'send' as never,
    {
      availability: { state: 'enabled' },
      execute: async (value) => {
        resent = value;
        return { state: 'pending', operationId: 'retry' as never };
      },
    },
    () => {},
  );
  expect(failed?.input).toEqual(input);
  await failed?.resend.execute(undefined);
  expect(resent).toEqual(input);
});

it('surfaces an incomplete content error instead of a blank bubble when a large part fails to load', () => {
  const emptyIncomplete = remoteMessage(
    {
      id: 'm-empty',
      version: '1',
      role: 'assistant',
      state: 'success',
      parts: [
        {
          id: 'p1',
          kind: 'text',
          text: '',
          complete: false,
          state: 'completed',
          resource: 'res-1',
        },
      ],
    },
    resource,
  );
  expect(emptyIncomplete.completeness).toBe('partial');
  expect(emptyIncomplete.display.data.parts).toEqual([
    {
      type: 'data-error',
      data: {
        code: 'MESSAGE_UNREADABLE',
        message: 'Content is not fully loaded',
        retryable: true,
      },
    },
  ]);
  expect(emptyIncomplete.display.data.partKeys).toEqual(['m-empty:incomplete']);

  const partialExcerpt = remoteMessage(
    {
      id: 'm-partial',
      version: '1',
      role: 'assistant',
      state: 'success',
      parts: [
        {
          id: 'p1',
          kind: 'text',
          text: 'Loaded prefix',
          complete: false,
          state: 'completed',
          resource: 'res-2',
        },
      ],
    },
    resource,
  );
  expect(partialExcerpt.completeness).toBe('partial');
  expect(partialExcerpt.display.data.parts).toEqual([
    { type: 'text', text: 'Loaded prefix', state: 'done' },
    {
      type: 'data-error',
      data: {
        code: 'MESSAGE_UNREADABLE',
        message: 'Content is not fully loaded',
        retryable: true,
      },
    },
  ]);

  const stillStreaming = remoteMessage(
    {
      id: 'm-stream',
      version: '1',
      role: 'assistant',
      state: 'streaming',
      parts: [
        {
          id: 'p1',
          kind: 'text',
          text: '',
          complete: false,
          state: 'streaming',
        },
      ],
    },
    resource,
  );
  expect(stillStreaming.display.data.parts).toEqual([
    { type: 'text', text: '', state: 'streaming' },
  ]);
});

it('projects pendingSubmission only for non-empty pending commands', () => {
  expect(
    pendingSubmission({ status: 'pending', text: 'Hi', userMessageId: 'u1' }, 'op-1' as never),
  ).toEqual({
    id: 'op-1',
    userMessageId: 'u1',
    input: { parts: [{ type: 'text', text: 'Hi' }] },
  });
  expect(pendingSubmission({ status: 'applied', text: 'Hi' }, 'op-1' as never)).toBeUndefined();
  expect(pendingSubmission({ status: 'pending', text: '' }, 'op-1' as never)).toBeUndefined();
});
