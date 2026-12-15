import { fromByteArray } from 'base64-js';
import { fetch as expoFetch } from 'expo/fetch';

import { TeamAgentError, type TeamAgent, type TeamChatView } from '@/shared/contracts/teamAgent';

import { createEnterpriseTeamAdapter } from '../createEnterpriseTeamAdapter';

const employeeId = '11111111-1111-4111-8111-111111111111';
const agentId = '22222222-2222-4222-8222-222222222222';
const sessionId = '33333333-3333-4333-8333-333333333333';
const id = JSON.stringify([employeeId, agentId]);
const target = { agentId: id, sessionId };
const submission = { requestId: '44444444-4444-4444-8444-444444444444', input: 'hello' };
const mockRequest = jest.fn<
  Promise<{ data: unknown }>,
  [{ method: string; path: string; body?: unknown; signal?: AbortSignal }]
>();
jest.mock('../../enterpriseApi', () => ({ createEnterpriseRequest: () => mockRequest }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

async function fixture(
  runtimeKind: string,
  idempotentSubmit: boolean,
  messages: unknown[] = [],
  options: {
    token?: () => Promise<string>;
    refuse?: (token: string) => Promise<void>;
    reportRejected?: () => void;
    isCurrent?: () => boolean;
    portraitId?: number | string | null;
    employeeStatus?: TeamAgent['status'];
    agentStatus?: TeamAgent['status'];
    runtimeStopped?: boolean;
    channel?: boolean;
    pending?: TeamChatView['pending'];
    run?: { requestId: string; state: 'running' };
  } = {},
) {
  let submits = 0;
  mockRequest.mockReset();
  jest.mocked(expoFetch).mockReset();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (path === '/ai-employees')
      return {
        data: [
          {
            id: employeeId,
            name: 'Employee',
            runtimeKind,
            status: options.employeeStatus ?? 'ready',
            runtimeStatus: options.runtimeStopped ? 'stopped' : 'running',
            agents: [
              {
                id: agentId,
                name: 'Agent',
                description: '',
                status: options.agentStatus ?? 'ready',
                kind: 'main',
                portraitId: options.portraitId ?? null,
              },
            ],
          },
        ],
      };
    if (path.endsWith('/sessions'))
      return {
        data: { sessions: [{ id: sessionId, channel: options.channel ?? false, canDelete: true }] },
      };
    if (path.endsWith('/inputs') && method === 'POST') {
      if (++submits === 1) throw new TeamAgentError('offline');
      return { data: { requestId: submission.requestId, state: 'running' } };
    }
    if (path.includes('/inputs/'))
      return { data: { requestId: submission.requestId, state: 'missing' } };
    return {
      data: {
        messages,
        pending: options.pending ?? [],
        run: options.run ?? null,
        canApprove: true,
        idempotentSubmit,
      },
    };
  });
  const adapter = createEnterpriseTeamAdapter({
    getEnterpriseContext: () =>
      options.isCurrent?.() === false
        ? null
        : {
            key: 'context',
            profileId: 'profile',
            address: 'https://example.com',
            name: undefined,
          },
    createEnterpriseSession: () => ({
      getProductToken: options.token ?? (async () => 'token'),
      refuseProductToken: options.refuse ?? (async () => {}),
      reportRejected: options.reportRejected ?? (() => {}),
    }),
    subscribe: () => () => {},
  });
  const connection = adapter.current()!;
  await connection.listAgents(new AbortController().signal);
  return connection;
}

it('retries an absent Astra input with exactly the original id only when idempotency is declared', async () => {
  const connection = await fixture('astra', true);
  mockRequest.mockClear();
  const { signal } = new AbortController();
  await expect(connection.submit(target, submission, signal)).resolves.toBe('accepted');
  expect(mockRequest).toHaveBeenCalledTimes(5);
  expect(mockRequest.mock.calls.every(([request]) => request.signal === signal)).toBe(true);
  const writes = mockRequest.mock.calls.filter(([request]) => request.method === 'POST');
  expect(writes.map(([request]) => request.body)).toEqual([submission, submission]);
});

it.each([
  ['hermes', true],
  ['astra', false],
])(
  'keeps uncertain %s submissions without automatically sending another POST',
  async (kind, idempotent) => {
    const connection = await fixture(kind as string, idempotent as boolean);
    await expect(connection.submit(target, submission, new AbortController().signal)).resolves.toBe(
      'unknown',
    );
    expect(mockRequest.mock.calls.filter(([request]) => request.method === 'POST')).toHaveLength(1);
  },
);

it.each(['preflight', 'post', 'recovery'] as const)(
  'retires an aborted submission during %s without any further requests',
  async (phase) => {
    const connection = await fixture('astra', true);
    const controller = new AbortController();
    const original = mockRequest.getMockImplementation()!;
    mockRequest.mockClear();
    mockRequest.mockImplementation(async (request) => {
      const { method, path, signal } = request;
      const abort =
        phase === 'preflight'
          ? path.startsWith(`/ai-employees/${employeeId}/agents/${agentId}/sessions/${sessionId}?`)
          : phase === 'post'
            ? method === 'POST'
            : path.endsWith(`/inputs/${submission.requestId}`);
      if (abort) {
        controller.abort();
        signal?.throwIfAborted();
      }
      return original(request);
    });

    await expect(connection.submit(target, submission, controller.signal)).rejects.toMatchObject({
      code: 'retired',
    });
    expect(mockRequest).toHaveBeenCalledTimes({ preflight: 2, post: 3, recovery: 4 }[phase]);
  },
);

it('uses the server creation time for Astra and falls back to the legacy Hermes field', async () => {
  const { signal } = new AbortController();
  const createdAt = '2026-01-02T03:04:05.000Z';
  const legacyCreatedAt = '2025-01-02T03:04:05.000Z';
  for (const [kind, fields, expected] of [
    ['astra', { createdAt }, createdAt],
    ['hermes', { createdAt, created_at: legacyCreatedAt }, createdAt],
    ['hermes', { created_at: legacyCreatedAt }, legacyCreatedAt],
  ] as const) {
    const connection = await fixture(kind, false);
    mockRequest.mockResolvedValueOnce({ data: { sessions: [{ id: sessionId, ...fields }] } });
    await expect(connection.listSessions(id, signal)).resolves.toMatchObject([
      { createdAt: expected },
    ]);
  }
});

it('refreshes cached session metadata once for a newly visible session', async () => {
  const connection = await fixture('astra', true);
  const { signal } = new AbortController();
  await connection.listSessions(id, signal);
  const nextId = '55555555-5555-4555-8555-555555555555';
  mockRequest.mockClear();
  mockRequest.mockResolvedValueOnce({ data: { sessions: [{ id: nextId, channel: false }] } });

  await expect(
    connection.readView({ ...target, sessionId: nextId }, signal),
  ).resolves.toMatchObject({
    canSend: true,
  });
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    `/ai-employees/${employeeId}/agents/${agentId}/sessions`,
    `/ai-employees/${employeeId}/agents/${agentId}/sessions/${nextId}?protocol=v2`,
  ]);
});

it('aborts the native fetch before cancelling the reader on a terminal snapshot', async () => {
  const connection = await fixture('astra', true);
  const run = { requestId: submission.requestId, state: 'done' };
  const frame = `data: ${JSON.stringify({
    type: 'snapshot',
    snapshot: { messages: [], pending: [], run, canApprove: false, idempotentSubmit: true },
  })}\n\n`;
  const read = jest.fn(async () => ({ done: false, value: new TextEncoder().encode(frame) }));
  const cancel = jest.fn(async () => {});
  let abortedAtCancel: boolean | undefined;
  jest.mocked(expoFetch).mockImplementationOnce(async (_url, options) => {
    cancel.mockImplementationOnce(async () => {
      abortedAtCancel = options?.signal?.aborted;
    });
    return {
      ok: true,
      headers: { get: () => 'text/event-stream' },
      body: { getReader: () => ({ read, cancel }) },
    } as unknown as Awaited<ReturnType<typeof expoFetch>>;
  });
  const snapshot = jest.fn();
  const { signal } = new AbortController();
  await expect(connection.watch(target, signal, snapshot)).resolves.toBe(true);

  expect(snapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      run: { id: submission.requestId, state: 'done' },
    }),
  );
  expect(read).toHaveBeenCalledTimes(1);
  expect(abortedAtCancel).toBe(true);
  expect(signal.aborted).toBe(false);
});

it('does not grant actions to an unrecognized runtime', async () => {
  const connection = await fixture('future-runtime', true);
  const view = await connection.readView(target, new AbortController().signal);
  expect(view).toMatchObject({ canSend: false, canStop: false, canRespond: false });
});

it('keeps the text history and input available alongside Astra attachments and artifacts', async () => {
  const connection = await fixture('astra', true, [
    {
      id: 'question',
      role: 'user',
      parts: [
        { type: 'text', text: 'Compare these files.' },
        { type: 'data-image', data: { id: 1 } },
        { type: 'data-file', data: { id: 2, name: 'reference.csv' } },
      ],
    },
    {
      id: 'answer',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'The report is ready.' },
        {
          type: 'data-artifact',
          data: { requestId: submission.requestId, id: sessionId, name: 'report.csv' },
        },
      ],
    },
  ]);

  const view = await connection.readView(target, new AbortController().signal);

  expect(view.messages.map(({ parts }) => parts)).toEqual([
    [
      { id: 'question:0', type: 'text', text: 'Compare these files.', state: 'done' },
      { id: 'question:1', type: 'attachment-placeholder', kind: 'image' },
      { id: 'question:2', type: 'attachment-placeholder', kind: 'file', name: 'reference.csv' },
    ],
    [
      { id: 'answer:0', type: 'text', text: 'The report is ready.', state: 'done' },
      { id: 'answer:1', type: 'attachment-placeholder', kind: 'artifact', name: 'report.csv' },
    ],
  ]);
  expect(view.canSend).toBe(true);
});

it('ignores an unknown server part without losing adjacent text or changing its ids', async () => {
  const connection = await fixture('astra', true, [
    {
      id: 'message',
      role: 'assistant',
      parts: [
        { type: 'data-future', data: { secret: 'unused' } },
        { type: 'text', text: 'Still readable' },
      ],
    },
  ]);
  const view = await connection.readView(target, new AbortController().signal);
  expect(view.messages[0].parts).toEqual([
    { id: 'message:1', type: 'text', text: 'Still readable', state: 'done' },
  ]);
});

const pending = [
  { id: 'pending', requestId: submission.requestId, kind: 'approval', text: 'Approve?' },
] as const;
it.each([
  ['channel', { channel: true, pending }],
  ['agent-not-ready', { agentStatus: 'preparing', channel: true }],
  ['awaiting-response', { pending }],
] as const)('reports %s as the reason an Astra session is read-only', async (reason, options) => {
  const connection = await fixture('astra', true, [], options);
  await expect(connection.readView(target, new AbortController().signal)).resolves.toMatchObject({
    canSend: false,
    readOnlyReason: reason,
  });
});

it('blocks Hermes channel inputs when only the chat view identifies the channel', async () => {
  const connection = await fixture('hermes', false);
  const { signal } = new AbortController();
  mockRequest
    .mockResolvedValueOnce({ data: { sessions: [{ id: sessionId }] } })
    .mockResolvedValueOnce({
      data: {
        channel: true,
        messages: [],
        pending: [],
        run: null,
        canApprove: false,
        idempotentSubmit: false,
      },
    });
  await expect(connection.readView(target, signal)).resolves.toMatchObject({
    canSend: false,
    readOnlyReason: 'channel',
  });
  await expect(connection.submit(target, submission, signal)).resolves.toBe('rejected');
  expect(mockRequest.mock.calls.some(([request]) => request.method === 'POST')).toBe(false);
});

it('keeps running and answerable approval states quiet', async () => {
  const connection = await fixture('hermes', false, [], {
    pending,
    run: { requestId: submission.requestId, state: 'running' },
  });
  const view = await connection.readView(target, new AbortController().signal);
  expect(view).toMatchObject({ canSend: false, canRespond: true, canStop: true });
  expect(view.readOnlyReason).toBeUndefined();
});

it.each([
  ['ready', {}],
  ['failed', { employeeStatus: 'failed', runtimeStopped: true }],
  ['failed', { agentStatus: 'failed' }],
  ['stopped', { runtimeStopped: true }],
  ['preparing', { agentStatus: 'preparing' }],
] as const)('projects %s from employee, runtime and agent readiness', async (status, options) => {
  const connection = await fixture('astra', true, [], options);
  await expect(connection.listAgents(new AbortController().signal)).resolves.toEqual([
    expect.objectContaining({ status, canCreateSession: status === 'ready' }),
  ]);
});

function unauthorizedStream() {
  const cancel = jest.fn(async () => {});
  const response = { ok: false, status: 401, body: { cancel } };
  jest
    .mocked(expoFetch)
    .mockResolvedValueOnce(response as unknown as Awaited<ReturnType<typeof expoFetch>>);
  return cancel;
}

it('rotates the refused private token and retries SSE immediately with the new token', async () => {
  let token = 'old';
  const refuse = jest.fn(async () => {
    token = 'rotated';
  });
  const connection = await fixture('astra', true, [], { token: async () => token, refuse });
  const cancel = unauthorizedStream();
  const view = { messages: [], pending: [], run: null, canApprove: false, idempotentSubmit: true };
  const frame = new TextEncoder().encode(
    `data: ${JSON.stringify({ type: 'snapshot', snapshot: view })}\n\n`,
  );
  jest.mocked(expoFetch).mockResolvedValueOnce({
    ok: true,
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader: () => ({
        read: async () => ({ done: false, value: frame }),
        cancel: async () => {},
      }),
    },
  } as unknown as Awaited<ReturnType<typeof expoFetch>>);
  const snapshot = jest.fn();
  await connection.watch(target, new AbortController().signal, snapshot);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(refuse).toHaveBeenCalledWith('old');
  expect(jest.mocked(expoFetch).mock.calls.map(([, init]) => init?.headers)).toEqual([
    {
      Authorization: 'Bearer old',
      Accept: 'text/event-stream',
      'Cache-Control': 'no-store, no-cache',
      Pragma: 'no-cache',
    },
    {
      Authorization: 'Bearer rotated',
      Accept: 'text/event-stream',
      'Cache-Control': 'no-store, no-cache',
      Pragma: 'no-cache',
    },
  ]);
  expect(snapshot).toHaveBeenCalledWith(expect.objectContaining({ run: null, canSend: true }));
});

it('reports a second SSE 401 as signed-out and ends the retry', async () => {
  const refuse = jest.fn(async () => {});
  const reportRejected = jest.fn();
  const connection = await fixture('astra', true, [], { refuse, reportRejected });
  const first = unauthorizedStream();
  const second = unauthorizedStream();
  await expect(
    connection.watch(target, new AbortController().signal, jest.fn()),
  ).rejects.toMatchObject({
    code: 'signed-out',
    status: 401,
  });
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(refuse).toHaveBeenCalledTimes(1);
  expect(reportRejected).toHaveBeenCalledTimes(1);
  expect(expoFetch).toHaveBeenCalledTimes(2);
});

it('does not reopen SSE after refusing a cloud SaaS token retires the login', async () => {
  let current = true;
  const refuse = jest.fn(async () => {
    current = false;
  });
  const connection = await fixture('astra', true, [], { refuse, isCurrent: () => current });
  const cancel = unauthorizedStream();
  await expect(
    connection.watch(target, new AbortController().signal, jest.fn()),
  ).rejects.toMatchObject({
    code: 'retired',
  });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(refuse).toHaveBeenCalledWith('token');
  expect(expoFetch).toHaveBeenCalledTimes(1);
});

it('skips null portraits, deduplicates reads, and reloads only when portraitId changes', async () => {
  const options = { portraitId: null as number | null };
  const connection = await fixture('astra', true, [], options);
  const { signal } = new AbortController();
  const original = mockRequest.getMockImplementation()!;
  const first = new TextEncoder().encode('RIFF0000WEBP1');
  const second = new TextEncoder().encode('RIFF0000WEBP2');
  const load = jest.fn(async () => ({ data: (options.portraitId === 1 ? first : second).buffer }));
  mockRequest.mockImplementation((request) =>
    request.path.endsWith('/portrait') ? load() : original(request),
  );
  await expect(connection.readPortrait(id, signal)).resolves.toBeUndefined();
  expect(load).not.toHaveBeenCalled();

  options.portraitId = 1;
  await expect(connection.listAgents(signal)).resolves.toEqual([
    expect.objectContaining({ portraitKey: '1' }),
  ]);
  const uri = `data:image/webp;base64,${btoa('RIFF0000WEBP1')}`;
  await expect(
    Promise.all([connection.readPortrait(id, signal), connection.readPortrait(id, signal)]),
  ).resolves.toEqual([uri, uri]);
  await connection.listAgents(signal);
  await expect(connection.readPortrait(id, signal)).resolves.toBe(uri);
  expect(load).toHaveBeenCalledTimes(1);

  options.portraitId = 2;
  await connection.listAgents(signal);
  await expect(connection.readPortrait(id, signal)).resolves.toBe(
    `data:image/webp;base64,${btoa('RIFF0000WEBP2')}`,
  );
  expect(load).toHaveBeenCalledTimes(2);
  options.portraitId = null;
  await connection.listAgents(signal);
  await expect(connection.readPortrait(id, signal)).resolves.toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
});

it('streams protocol=v2 deltas, patches, deduplicates queued messages, and closes on streamDone', async () => {
  const connection = await fixture('hermes', false);
  const original = mockRequest.getMockImplementation()!;
  const inputRef = {
    entryId: '11',
    partIndex: 0,
    truncated: true as const,
    totalBytes: 120,
    encoding: 'json' as const,
  };
  const outputRef = {
    entryId: '12',
    partIndex: 0,
    truncated: true as const,
    totalBytes: 240,
    encoding: 'text' as const,
  };
  mockRequest.mockImplementation(async (request) => {
    if (request.path.includes(`/sessions/${sessionId}?protocol=v2`)) {
      return {
        data: {
          messages: [{ id: 'u0', role: 'user', parts: [{ type: 'text', text: 'first' }] }],
          queued: [
            {
              id: `queued-${submission.requestId}`,
              requestId: submission.requestId,
              role: 'user',
              parts: [{ type: 'text', text: 'queued question' }],
            },
          ],
          pending: [],
          run: { requestId: submission.requestId, state: 'running' },
          canApprove: true,
          idempotentSubmit: false,
          before: '5',
          cursor: '10',
          live: null,
        },
      };
    }
    return original(request);
  });

  const initial = await connection.readView(target, new AbortController().signal);
  expect(initial.hasOlderMessages).toBe(true);
  expect(initial.messages.map(({ id }) => id)).toEqual(['u0', `queued-${submission.requestId}`]);

  const frames = [
    {
      type: 'live',
      live: {
        messageId: 'a1',
        turnId: 't1',
        stepId: 's1',
        parts: [{ partId: 'p1', type: 'text', text: 'Hel' }],
      },
    },
    {
      type: 'live-delta',
      stepId: 's1',
      deltas: [{ partIndex: 0, type: 'text', textDelta: 'lo' }],
    },
    {
      type: 'message',
      entryId: '11',
      run: { requestId: submission.requestId, state: 'done' },
      messages: [
        {
          id: 'u1',
          requestId: submission.requestId,
          role: 'user',
          parts: [{ type: 'text', text: 'queued question' }],
        },
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            { partId: 'p1', type: 'text', text: 'Hello' },
            {
              partId: 't1',
              type: 'dynamic-tool',
              toolCallId: 'call-1',
              toolName: 'read_file',
              state: 'input-available',
              input: '',
              inputRef,
            },
          ],
        },
      ],
    },
    {
      type: 'patch',
      entryId: '12',
      run: { requestId: submission.requestId, state: 'done' },
      messageId: 'a1',
      patches: [{ toolCallId: 'call-1', state: 'output-available', output: '', outputRef }],
    },
    {
      type: 'finalize',
      streamDone: true,
      run: { requestId: submission.requestId, state: 'done' },
      replies: [{ messageId: 'a1', meta: { model: 'claude' } }],
    },
  ];
  const encoder = new TextEncoder();
  let chunkIndex = 0;
  const cancel = jest.fn(async () => {});
  jest.mocked(expoFetch).mockResolvedValueOnce({
    ok: true,
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader: () => ({
        read: async () => {
          if (chunkIndex === 2) jest.advanceTimersByTime(50);
          return chunkIndex < frames.length
            ? {
                done: false,
                value: encoder.encode(`data: ${JSON.stringify(frames[chunkIndex++])}\n\n`),
              }
            : { done: true, value: undefined };
        },
        cancel,
      }),
    },
  } as unknown as Awaited<ReturnType<typeof expoFetch>>);

  const snapshots: TeamChatView[] = [];
  jest.useFakeTimers();
  try {
    await expect(
      connection.watch(target, new AbortController().signal, (view) => snapshots.push(view)),
    ).resolves.toBe(true);
  } finally {
    jest.useRealTimers();
  }

  expect(jest.mocked(expoFetch).mock.calls[0][0]).toBe(
    `https://example.com/ai-employees/${employeeId}/agents/${agentId}/sessions/${sessionId}/events?protocol=v2&after=10`,
  );
  expect(snapshots[1].messages.map(({ id }) => id)).toEqual([
    'u0',
    'a1',
    `queued-${submission.requestId}`,
  ]);
  expect(snapshots[1].messages[1]).toMatchObject({
    id: 'a1',
    status: 'streaming',
    parts: [{ type: 'text', text: 'Hello' }],
  });
  expect(snapshots[2].messages.map(({ id }) => id)).toEqual(['u0', 'u1', 'a1']);
  expect(snapshots.at(-1)?.messages.at(-1)).toMatchObject({
    id: 'a1',
    status: 'success',
    modelName: 'claude',
    tools: [
      {
        id: 'call-1',
        state: 'completed',
        inputRef: { key: '["11",0]', totalBytes: 120, encoding: 'json' },
        outputRef: { key: '["12",0]', totalBytes: 240, encoding: 'text' },
      },
    ],
  });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it.each(['abort', 'eof', 'retired'])(
  'publishes batched live text during silence and handles %s',
  async (end) => {
    jest.useFakeTimers();
    try {
      let current = true;
      const connection = await fixture('hermes', false, [], {
        isCurrent: () => current,
        run: { requestId: submission.requestId, state: 'running' },
      });
      const controller = new AbortController();
      await connection.readView(target, controller.signal);
      const delta = (textDelta: string) => ({
        type: 'live-delta',
        stepId: 'step',
        deltas: [{ partIndex: 0, type: 'text', textDelta }],
      });
      const frames = [
        {
          type: 'live',
          live: {
            messageId: 'a',
            turnId: 'turn',
            stepId: 'step',
            parts: [{ type: 'text', text: '' }],
          },
        },
        delta('A'),
        delta('B'),
        delta('C'),
        delta('D'),
        delta('E'),
      ];
      const texts: string[] = [];
      let index = 0;
      jest.mocked(expoFetch).mockResolvedValueOnce(
        eventStream({
          read: async () => {
            if (index === 3) jest.advanceTimersByTime(0);
            if (index === 5) {
              if (end === 'retired') current = false;
              jest.advanceTimersByTime(50);
            }
            if (index === frames.length) {
              if (end === 'abort') controller.abort();
              return { done: true, value: undefined };
            }
            return {
              done: false,
              value: new TextEncoder().encode(`data: ${JSON.stringify(frames[index++])}\n\n`),
            };
          },
          cancel: async () => {},
        }),
      );
      const watch = connection.watch(target, controller.signal, (view) => {
        const part = view.messages.at(-1)?.parts[0];
        if (part?.type === 'text') texts.push(part.text);
      });
      if (end === 'retired') {
        await expect(watch).rejects.toMatchObject({ code: 'retired' });
        expect(texts).toEqual(['', 'AB']);
        return;
      }
      await watch;
      jest.advanceTimersByTime(1000);
      expect(texts).toEqual(end === 'abort' ? ['', 'AB', 'ABCD'] : ['', 'AB', 'ABCD', 'ABCDE']);
    } finally {
      jest.useRealTimers();
    }
  },
);

it('loads older history pages once per cursor and aborts cleanly on generation reset', async () => {
  const connection = await fixture('hermes', false);
  const original = mockRequest.getMockImplementation()!;
  let resetBefore = false;
  mockRequest.mockImplementation(async (request) => {
    if (request.path.endsWith(`?protocol=v2`)) {
      return {
        data: {
          messages: [{ id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'newer' }] }],
          pending: [],
          run: null,
          canApprove: true,
          idempotentSubmit: false,
          before: '100',
          cursor: '200',
        },
      };
    }
    if (request.path.endsWith(`?protocol=v2&before=100`)) {
      if (resetBefore) {
        await connection.readView(target, new AbortController().signal);
      }
      return {
        data: {
          messages: [
            { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'older' }] },
            { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'newer' }] },
          ],
          pending: [],
          run: null,
          canApprove: true,
          idempotentSubmit: false,
        },
      };
    }
    return original(request);
  });

  await connection.readView(target, new AbortController().signal);
  const older = await connection.loadOlder!(target, new AbortController().signal);
  expect(older?.messages.map(({ id }) => id)).toEqual(['m1', 'm2']);
  expect(older?.hasOlderMessages).toBe(false);
  expect(await connection.loadOlder!(target, new AbortController().signal)).toBeNull();

  await connection.readView(target, new AbortController().signal);
  resetBefore = true;
  expect(await connection.loadOlder!(target, new AbortController().signal)).toBeNull();
});

it('reads multi-chunk UTF-8 deferred tool part content and rejects corrupted chunks or refs', async () => {
  const connection = await fixture('hermes', false);
  const original = mockRequest.getMockImplementation()!;
  const chunkA = '你好';
  const chunkB = '世界';
  const totalBytes = new TextEncoder().encode(chunkA + chunkB).length;
  mockRequest.mockImplementation(async (request) => {
    if (
      request.path ===
      `/ai-employees/${employeeId}/agents/${agentId}/sessions/${sessionId}/entries/42/parts/1`
    ) {
      return {
        data: {
          entryId: '42',
          partIndex: 1,
          chunk: chunkA,
          nextCursor: String(new TextEncoder().encode(chunkA).length),
          done: false,
          totalBytes,
          encoding: 'text',
        },
      };
    }
    if (
      request.path.endsWith(`/entries/42/parts/1?cursor=${new TextEncoder().encode(chunkA).length}`)
    ) {
      return {
        data: {
          entryId: '42',
          partIndex: 1,
          chunk: chunkB,
          done: true,
          totalBytes,
          encoding: 'text',
        },
      };
    }
    if (request.path.endsWith('/entries/43/parts/0')) {
      return {
        data: {
          entryId: '43',
          partIndex: 0,
          chunk: 'bad',
          nextCursor: '999',
          done: false,
          totalBytes: 10,
          encoding: 'text',
        },
      };
    }
    return original(request);
  });

  await expect(
    connection.readPartContent!(
      target,
      { key: '["42",1]', totalBytes, encoding: 'text' },
      new AbortController().signal,
    ),
  ).resolves.toBe('你好世界');

  await expect(
    connection.readPartContent!(
      target,
      { key: 'not-valid-ref', totalBytes: 1, encoding: 'text' },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'invalid-input' });

  await expect(
    connection.readPartContent!(
      target,
      { key: '["43",0]', totalBytes: 10, encoding: 'text' },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'unsupported' });
});

it('encodes WebP, PNG, and JPEG portraits without global btoa and rejects non-image payloads', async () => {
  const originalBtoa = globalThis.btoa;
  Object.defineProperty(globalThis, 'btoa', {
    configurable: true,
    writable: true,
    value: undefined,
  });

  try {
    const pngBytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02);
    const jpegBytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10);
    const webpBytes = new TextEncoder().encode('RIFF0000WEBP');
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

    const cases = [
      {
        portraitId: 'png-1',
        bytes: pngBytes,
        expected: `data:image/png;base64,${fromByteArray(pngBytes)}`,
      },
      {
        portraitId: 'jpeg-2',
        bytes: jpegBytes,
        expected: `data:image/jpeg;base64,${fromByteArray(jpegBytes)}`,
      },
      {
        portraitId: 3,
        bytes: webpBytes,
        expected: `data:image/webp;base64,${fromByteArray(webpBytes)}`,
      },
      { portraitId: 4, bytes: svgBytes, expected: undefined },
    ] as const;

    for (const entry of cases) {
      const connection = await fixture('astra', true, [], { portraitId: entry.portraitId });
      const original = mockRequest.getMockImplementation()!;
      mockRequest.mockImplementation((request) =>
        request.path.endsWith('/portrait')
          ? Promise.resolve({ data: entry.bytes.buffer.slice(0) })
          : original(request),
      );
      await expect(connection.readPortrait(id, new AbortController().signal)).resolves.toBe(
        entry.expected,
      );
    }
  } finally {
    Object.defineProperty(globalThis, 'btoa', {
      configurable: true,
      writable: true,
      value: originalBtoa,
    });
  }
});

function eventStream(reader: Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel'>) {
  return {
    ok: true,
    headers: { get: () => 'text/event-stream' },
    body: { getReader: () => reader },
  } as unknown as Awaited<ReturnType<typeof expoFetch>>;
}

it.each(['100', '101', undefined])(
  'preserves stream messages when an in-flight REST view returns with cursor %s',
  async (cursor) => {
    const connection = await fixture('astra', true);
    const { signal } = new AbortController();
    await connection.listSessions(id, signal);
    const initial = {
      messages: [],
      pending: [],
      run: { requestId: submission.requestId, state: 'running' },
      canApprove: true,
      idempotentSubmit: true,
      cursor: '100',
    };
    mockRequest.mockResolvedValueOnce({ data: initial });
    await connection.readView(target, signal);

    const reading = Promise.withResolvers<void>();
    const response = Promise.withResolvers<{ data: unknown }>();
    mockRequest.mockImplementationOnce(() => {
      reading.resolve();
      return response.promise;
    });
    const lateRead = connection.readView(target, signal);
    await reading.promise;

    const firstSnapshot = Promise.withResolvers<TeamChatView>();
    const deliverNext = Promise.withResolvers<ReadableStreamReadResult<Uint8Array>>();
    const message = (entryId: string): ReadableStreamReadResult<Uint8Array> => ({
      done: false,
      value: new TextEncoder().encode(
        `data: ${JSON.stringify({
          type: 'message',
          entryId,
          messages: [{ id: entryId, role: 'user', parts: [{ type: 'text', text: entryId }] }],
        })}\n\n`,
      ),
    });
    const read = jest
      .fn(
        async (): Promise<ReadableStreamReadResult<Uint8Array>> => ({
          done: true,
          value: undefined,
        }),
      )
      .mockResolvedValueOnce(message('101'))
      .mockReturnValueOnce(deliverNext.promise);
    const snapshot = jest.fn((view: TeamChatView) => firstSnapshot.resolve(view));
    jest.mocked(expoFetch).mockResolvedValueOnce(eventStream({ read, cancel: async () => {} }));
    const watch = connection.watch(target, signal, snapshot);
    expect((await firstSnapshot.promise).messages.map(({ id }) => id)).toEqual(['101']);
    response.resolve({ data: { ...initial, cursor } });
    expect((await lateRead).messages.map(({ id }) => id)).toEqual(['101']);

    deliverNext.resolve(message('102'));
    await expect(watch).resolves.toBe(false);
    expect(snapshot.mock.lastCall?.[0].messages.map(({ id }) => id)).toEqual(['101', '102']);
    jest.mocked(expoFetch).mockResolvedValueOnce(eventStream({ read, cancel: async () => {} }));
    await connection.watch(target, signal, jest.fn());
    expect(expoFetch).toHaveBeenLastCalledWith(
      expect.stringContaining('protocol=v2&after=102'),
      expect.anything(),
    );
  },
);

it('finishes an idle SSE stream without reporting a network error and cancels the reader', async () => {
  const connection = await fixture('astra', true);
  const { signal } = new AbortController();
  await connection.listSessions(id, signal);
  jest.useFakeTimers();
  try {
    const reading = Promise.withResolvers<void>();
    const cancel = jest.fn(async () => {});
    jest.mocked(expoFetch).mockImplementationOnce(async (_url, init) => {
      const streamSignal = init!.signal!;
      return eventStream({
        read: () => {
          reading.resolve();
          return new Promise((_, reject) => {
            streamSignal.addEventListener('abort', () => reject(streamSignal.reason), {
              once: true,
            });
          });
        },
        cancel,
      });
    });
    const snapshot = jest.fn();
    const watching = expect(connection.watch(target, signal, snapshot)).resolves.toBe(false);
    await reading.promise;
    await jest.advanceTimersByTimeAsync(45_000);
    await watching;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(snapshot).not.toHaveBeenCalled();
    expect(signal.aborted).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('drops the resume cursor when a session is released', async () => {
  const connection = await fixture('astra', true);
  const { signal } = new AbortController();
  await connection.listSessions(id, signal);
  mockRequest.mockResolvedValueOnce({
    data: {
      messages: [],
      pending: [],
      run: null,
      canApprove: true,
      idempotentSubmit: true,
      cursor: '100',
    },
  });
  await connection.readView(target, signal);

  const response = eventStream({
    read: async () => ({ done: true, value: undefined }),
    cancel: async () => {},
  });
  jest.mocked(expoFetch).mockResolvedValue(response);
  await connection.watch(target, signal, jest.fn());
  expect(expoFetch).toHaveBeenLastCalledWith(
    expect.stringContaining('protocol=v2&after=100'),
    expect.anything(),
  );

  connection.releaseSession!(target);
  await connection.watch(target, signal, jest.fn());
  expect(expoFetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/events\?protocol=v2$/),
    expect.anything(),
  );
});

it('reuses projected historical message references across SSE live-delta updates', async () => {
  const connection = await fixture('hermes', false);
  const original = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation(async (request) => {
    if (request.path.includes(`/sessions/${sessionId}?protocol=v2`)) {
      return {
        data: {
          messages: [{ id: 'u0', role: 'user', parts: [{ type: 'text', text: 'question' }] }],
          pending: [],
          run: { requestId: submission.requestId, state: 'running' },
          canApprove: true,
          idempotentSubmit: false,
          cursor: '10',
          live: null,
        },
      };
    }
    return original(request);
  });

  await connection.readView(target, new AbortController().signal);

  const frames = [
    {
      type: 'live',
      live: {
        messageId: 'a1',
        turnId: 't1',
        stepId: 's1',
        parts: [{ partId: 'p1', type: 'text', text: 'Hel' }],
      },
    },
    {
      type: 'live-delta',
      stepId: 's1',
      deltas: [{ partIndex: 0, type: 'text', textDelta: 'lo' }],
    },
    {
      type: 'live-delta',
      streamDone: true,
      run: { requestId: submission.requestId, state: 'done' },
      stepId: 's1',
      deltas: [{ partIndex: 0, type: 'text', textDelta: '!' }],
    },
  ];
  const encoder = new TextEncoder();
  let chunkIndex = 0;
  jest.mocked(expoFetch).mockResolvedValueOnce(
    eventStream({
      read: async () =>
        chunkIndex < frames.length
          ? {
              done: false,
              value: encoder.encode(`data: ${JSON.stringify(frames[chunkIndex++])}\n\n`),
            }
          : { done: true, value: undefined },
      cancel: async () => {},
    }),
  );

  const snapshots: TeamChatView[] = [];
  await connection.watch(target, new AbortController().signal, (view) => snapshots.push(view));

  // streamDone supersedes the pending delta without an extra intermediate view.
  expect(snapshots).toHaveLength(2);
  expect(snapshots[1].messages[0]).toBe(snapshots[0].messages[0]);
  expect(snapshots[1].messages[1]).not.toBe(snapshots[0].messages[1]);
  expect(snapshots[1].messages[1].parts[0]).toMatchObject({ text: 'Hello!' });
});

it('seeds session metadata on createSession and reuses current readView state during submit', async () => {
  const connection = await fixture('astra', true);
  const createdId = '66666666-6666-4666-8666-666666666666';
  const createdTarget = { agentId: id, sessionId: createdId };
  mockRequest.mockClear();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (method === 'POST' && path.endsWith('/sessions')) {
      return { data: { id: createdId, channel: false, canDelete: true } };
    }
    if (path.endsWith(`/sessions/${createdId}?protocol=v2`)) {
      return {
        data: {
          messages: [],
          pending: [],
          run: null,
          canApprove: true,
          idempotentSubmit: true,
        },
      };
    }
    if (method === 'POST' && path.endsWith(`/sessions/${createdId}/inputs`)) {
      return { data: { requestId: submission.requestId, state: 'running' } };
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });

  const { signal } = new AbortController();
  const created = await connection.createSession(id, signal);
  expect(created.sessionId).toBe(createdId);

  const view = await connection.readView(createdTarget, signal);
  expect(view.canSend).toBe(true);

  await expect(connection.submit(createdTarget, submission, signal)).resolves.toBe('accepted');
  expect(mockRequest.mock.calls.map(([req]) => `${req.method} ${req.path}`)).toEqual([
    `POST /ai-employees/${employeeId}/agents/${agentId}/sessions`,
    `GET /ai-employees/${employeeId}/agents/${agentId}/sessions/${createdId}?protocol=v2`,
    `POST /ai-employees/${employeeId}/agents/${agentId}/sessions/${createdId}/inputs`,
  ]);
});

it('falls back to GET /sessions when Astra createSession omits channel metadata', async () => {
  const connection = await fixture('astra', true);
  const createdId = '77777777-7777-4777-8777-777777777777';
  const createdTarget = { agentId: id, sessionId: createdId };
  mockRequest.mockClear();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (method === 'POST' && path.endsWith('/sessions')) {
      return { data: { id: createdId } };
    }
    if (method === 'GET' && path.endsWith('/sessions')) {
      return { data: { sessions: [{ id: createdId, channel: false, canDelete: true }] } };
    }
    return {
      data: {
        messages: [],
        pending: [],
        run: null,
        canApprove: true,
        idempotentSubmit: true,
      },
    };
  });

  const { signal } = new AbortController();
  await connection.createSession(id, signal);
  const view = await connection.readView(createdTarget, signal);
  expect(view.canSend).toBe(true);
  expect(mockRequest.mock.calls.map(([req]) => `${req.method} ${req.path}`)).toEqual([
    `POST /ai-employees/${employeeId}/agents/${agentId}/sessions`,
    `GET /ai-employees/${employeeId}/agents/${agentId}/sessions`,
    `GET /ai-employees/${employeeId}/agents/${agentId}/sessions/${createdId}?protocol=v2`,
  ]);
});

it('reuses projected tool entries across live-delta chunks on the same streaming message', async () => {
  const connection = await fixture('hermes', false);
  const original = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation(async (request) => {
    if (request.path.includes(`/sessions/${sessionId}?protocol=v2`)) {
      return {
        data: {
          messages: [],
          pending: [],
          run: { requestId: submission.requestId, state: 'running' },
          canApprove: true,
          idempotentSubmit: false,
          cursor: '10',
          live: null,
        },
      };
    }
    return original(request);
  });

  await connection.readView(target, new AbortController().signal);

  const frames = [
    {
      type: 'message',
      entryId: '11',
      messages: [
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            {
              partId: 't1',
              type: 'dynamic-tool',
              toolCallId: 'call-1',
              toolName: 'search',
              state: 'output-available',
              input: { q: 'perf' },
              output: { hits: [1, 2] },
            },
          ],
        },
      ],
    },
    {
      type: 'live',
      live: {
        messageId: 'a1',
        turnId: 't1',
        stepId: 's2',
        parts: [{ partId: 'p2', type: 'text', text: 'Done' }],
      },
    },
    {
      type: 'live-delta',
      streamDone: true,
      run: { requestId: submission.requestId, state: 'done' },
      stepId: 's2',
      deltas: [{ partIndex: 0, type: 'text', textDelta: '!' }],
    },
  ];
  const encoder = new TextEncoder();
  let chunkIndex = 0;
  jest.mocked(expoFetch).mockResolvedValueOnce(
    eventStream({
      read: async () =>
        chunkIndex < frames.length
          ? {
              done: false,
              value: encoder.encode(`data: ${JSON.stringify(frames[chunkIndex++])}\n\n`),
            }
          : { done: true, value: undefined },
      cancel: async () => {},
    }),
  );

  const snapshots: TeamChatView[] = [];
  await connection.watch(target, new AbortController().signal, (view) => snapshots.push(view));

  expect(snapshots).toHaveLength(3);
  expect(snapshots[1].messages[0].tools[0]).toBe(snapshots[0].messages[0].tools[0]);
  expect(snapshots[2].messages[0].tools[0]).toBe(snapshots[0].messages[0].tools[0]);
});

it.each([
  ['astra', { channel: false, canDelete: true }],
  ['hermes', {}],
] as const)(
  'submits immediately after %s createSession when creation confirms sendability without preflight GET requests',
  async (runtimeKind, createExtras) => {
    const connection = await fixture(runtimeKind, runtimeKind === 'astra');
    const createdId = '88888888-8888-4888-8888-888888888888';
    const createdTarget = { agentId: id, sessionId: createdId };
    mockRequest.mockClear();
    mockRequest.mockImplementation(async ({ path, method }) => {
      if (method === 'POST' && path.endsWith('/sessions')) {
        return { data: { id: createdId, ...createExtras } };
      }
      if (method === 'POST' && path.endsWith(`/sessions/${createdId}/inputs`)) {
        return { data: { requestId: submission.requestId, state: 'running' } };
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    });

    const { signal } = new AbortController();
    const created = await connection.createSession(id, signal);
    expect(created.canSendInitial).toBe(true);
    await expect(connection.submit(createdTarget, submission, signal)).resolves.toBe('accepted');
    expect(mockRequest.mock.calls.map(([req]) => `${req.method} ${req.path}`)).toEqual([
      `POST /ai-employees/${employeeId}/agents/${agentId}/sessions`,
      `POST /ai-employees/${employeeId}/agents/${agentId}/sessions/${createdId}/inputs`,
    ]);
  },
);

it('keeps preflight capability checks when Astra createSession omits channel metadata', async () => {
  const connection = await fixture('astra', true);
  const createdId = '89898989-8989-4898-8989-898989898989';
  const createdTarget = { agentId: id, sessionId: createdId };
  mockRequest.mockClear();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (method === 'POST' && path.endsWith('/sessions')) {
      return { data: { id: createdId } };
    }
    if (method === 'GET' && path.endsWith('/sessions')) {
      return { data: { sessions: [{ id: createdId, channel: true, canDelete: false }] } };
    }
    if (method === 'GET' && path.endsWith(`/sessions/${createdId}?protocol=v2`)) {
      return {
        data: {
          messages: [],
          pending: [],
          run: null,
          canApprove: false,
          idempotentSubmit: true,
        },
      };
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });

  const { signal } = new AbortController();
  const created = await connection.createSession(id, signal);
  expect(created.canSendInitial).toBeUndefined();
  await expect(connection.submit(createdTarget, submission, signal)).resolves.toBe('rejected');
  expect(mockRequest.mock.calls.map(([req]) => `${req.method} ${req.path}`)).toEqual([
    `POST /ai-employees/${employeeId}/agents/${agentId}/sessions`,
    `GET /ai-employees/${employeeId}/agents/${agentId}/sessions`,
    `GET /ai-employees/${employeeId}/agents/${agentId}/sessions/${createdId}?protocol=v2`,
  ]);
});

it('rejects fresh Astra recovery retry when reloaded view is no longer sendable', async () => {
  const connection = await fixture('astra', true);
  const createdId = '98989898-9898-4989-8989-989898989898';
  const createdTarget = { agentId: id, sessionId: createdId };
  let postAttempts = 0;
  mockRequest.mockClear();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (method === 'POST' && path.endsWith('/sessions')) {
      return { data: { id: createdId, channel: false, canDelete: true } };
    }
    if (method === 'POST' && path.endsWith(`/sessions/${createdId}/inputs`)) {
      postAttempts++;
      throw new Error('network reset');
    }
    if (
      method === 'GET' &&
      path.endsWith(`/sessions/${createdId}/inputs/${submission.requestId}`)
    ) {
      return { data: { requestId: submission.requestId, state: 'missing' } };
    }
    if (method === 'GET' && path.endsWith(`/sessions/${createdId}?protocol=v2`)) {
      return {
        data: {
          channel: true,
          messages: [],
          pending: [],
          run: null,
          canApprove: true,
          idempotentSubmit: true,
        },
      };
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });

  const { signal } = new AbortController();
  await connection.createSession(id, signal);
  await expect(connection.submit(createdTarget, submission, signal)).resolves.toBe('rejected');
  expect(postAttempts).toBe(1);
});

it('does not allow an older out-of-order readView without cursors to overwrite a newer transcript cache', async () => {
  const connection = await fixture('astra', true);
  const oldRead = Promise.withResolvers<{ data: unknown }>();
  const newRead = Promise.withResolvers<{ data: unknown }>();
  let viewCalls = 0;
  mockRequest.mockClear();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (method === 'GET' && path.endsWith('/sessions')) {
      return { data: { sessions: [{ id: sessionId, channel: false, canDelete: true }] } };
    }
    if (method === 'GET' && path.endsWith(`/sessions/${sessionId}?protocol=v2`)) {
      viewCalls++;
      return viewCalls === 1 ? oldRead.promise : newRead.promise;
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });

  const { signal } = new AbortController();
  const stalePromise = connection.readView(target, signal);
  const freshPromise = connection.readView(target, signal);

  newRead.resolve({
    data: {
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'fresh' }] }],
      pending: [],
      run: { requestId: submission.requestId, state: 'running' },
      canApprove: false,
      idempotentSubmit: true,
    },
  });
  const freshView = await freshPromise;
  expect(freshView.messages.map((m) => m.id)).toEqual(['u1']);

  oldRead.resolve({
    data: {
      messages: [],
      pending: [],
      run: null,
      canApprove: false,
      idempotentSubmit: true,
    },
  });
  const staleResult = await stalePromise;
  expect(staleResult.messages.map((m) => m.id)).toEqual(['u1']);
  expect(staleResult.run?.state).toBe('running');
});

it('lazily loads view to check idempotentSubmit when a fresh Astra submit recovers from a network error', async () => {
  const connection = await fixture('astra', true);
  const createdId = '99999999-9999-4999-8999-999999999999';
  const createdTarget = { agentId: id, sessionId: createdId };
  let postAttempts = 0;
  mockRequest.mockClear();
  mockRequest.mockImplementation(async ({ path, method }) => {
    if (method === 'POST' && path.endsWith('/sessions')) {
      return { data: { id: createdId, channel: false, canDelete: true } };
    }
    if (method === 'POST' && path.endsWith(`/sessions/${createdId}/inputs`)) {
      postAttempts++;
      if (postAttempts === 1) throw new Error('network reset');
      return { data: { requestId: submission.requestId, state: 'running' } };
    }
    if (
      method === 'GET' &&
      path.endsWith(`/sessions/${createdId}/inputs/${submission.requestId}`)
    ) {
      return { data: { requestId: submission.requestId, state: 'missing' } };
    }
    if (method === 'GET' && path.endsWith(`/sessions/${createdId}?protocol=v2`)) {
      return {
        data: {
          messages: [],
          pending: [],
          run: null,
          canApprove: true,
          idempotentSubmit: true,
        },
      };
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });

  const { signal } = new AbortController();
  await connection.createSession(id, signal);
  await expect(connection.submit(createdTarget, submission, signal)).resolves.toBe('accepted');
  expect(postAttempts).toBe(2);
});

it('projects server message requestId onto TeamMessage for optimistic reconciliation', async () => {
  const connection = await fixture('astra', true);
  mockRequest.mockImplementationOnce(async () => ({
    data: { sessions: [{ id: sessionId, channel: false, canDelete: true }] },
  }));
  mockRequest.mockImplementationOnce(async () => ({
    data: {
      messages: [
        {
          id: 'u-1',
          role: 'user',
          requestId: submission.requestId,
          parts: [{ type: 'text', text: 'hello' }],
        },
      ],
      pending: [],
      run: { requestId: submission.requestId, state: 'running' },
      canApprove: true,
      idempotentSubmit: true,
    },
  }));

  const view = await connection.readView(target, new AbortController().signal);
  expect(view.messages[0]).toMatchObject({
    id: 'u-1',
    role: 'user',
    requestId: submission.requestId,
  });
});
