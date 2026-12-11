import type { AgentMessagePart, AgentMessageView } from '@/shared/contracts/agent';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { AgentSessionMessagePage } from '@/shared/data/api/schemas/agentSessionMessages';

import { createLocalCitationReader } from '../localCitationReader';

const message = (id: string, parts: AgentMessagePart[] = []): AgentMessageView => ({
  id,
  role: 'assistant',
  sessionId: 'session',
  turnId: 'turn',
  status: 'success',
  createdAt: '2026-09-24T00:00:00.000Z',
  updatedAt: '2026-09-24T00:00:00.000Z',
  parts,
  stats: null,
  modelId: null,
  inferenceSnapshot: null,
});
const source = (id: string, title = id) => ({ id, title, url: `https://example.com/${title}` });
const sourceMessage = (id: string, title = id) =>
  message(id, [
    { type: 'source-url', id: 'part', sourceId: id, title, url: source(id, title).url },
  ]);

function fixture() {
  const get = jest.fn();
  return { get, read: createLocalCitationReader({ get }, 'session') };
}

it('caches exact and older summaries per anchor and revision as citation IDs grow', async () => {
  const { get, read } = fixture();
  const anchor = { ...message('target'), status: 'streaming' as const };
  const first = 'a1b2c3d4-1';
  const second = 'a1b2c3d4-2';
  get
    .mockResolvedValueOnce({ items: [anchor, sourceMessage(first)], nextCursor: 'older' })
    .mockResolvedValueOnce({ items: [sourceMessage(second)] })
    .mockResolvedValueOnce({ items: [message('other'), sourceMessage(first, 'other')] })
    .mockResolvedValueOnce({ items: [anchor, sourceMessage(first, 'updated')] });
  const signal = new AbortController().signal;

  await expect(read(anchor.id, [first], signal, 1)).resolves.toEqual([source(first)]);
  await expect(read(anchor.id, [first, second], signal, 1)).resolves.toEqual([
    source(first),
    source(second),
  ]);
  await expect(read(anchor.id, [second], signal, 1)).resolves.toEqual([source(second)]);
  expect(get.mock.calls.map(([, { query }]) => query)).toEqual([
    { aroundMessageId: 'target', aroundMode: 'exact', limit: 50 },
    { cursor: 'older', direction: 'older', limit: 50 },
  ]);

  await expect(read('other', [first], signal, 1)).resolves.toEqual([source(first, 'other')]);
  await expect(read(anchor.id, [first], signal, 1)).resolves.toEqual([source(first)]);
  await expect(read(anchor.id, [first], signal, 2)).resolves.toEqual([source(first, 'updated')]);
  expect(get).toHaveBeenCalledTimes(4);
});

it.each(['missing-error', 'missing-page'])(
  'falls back to the saved head for an exact %s',
  async (reason) => {
    const { get, read } = fixture();
    const id = 'a1b2c3d4-1';
    if (reason === 'missing-error')
      get.mockRejectedValueOnce(DataApiErrorFactory.notFound('AgentSessionMessage', 'target'));
    else get.mockResolvedValueOnce({ items: [sourceMessage(id, 'unconfirmed')] });
    get.mockResolvedValueOnce({ items: [sourceMessage(id)] });
    const signal = new AbortController().signal;

    await expect(read('target', [id], signal, 1)).resolves.toEqual([source(id)]);
    await expect(read('target', [id], signal, 1)).resolves.toEqual([source(id)]);
    expect(get.mock.calls.map(([, { query }]) => query)).toEqual([
      { aroundMessageId: 'target', aroundMode: 'exact', limit: 50 },
      { limit: 50 },
    ]);
  },
);

it('refreshes a provisional fallback once its anchor persists at the same history revision', async () => {
  const { get, read } = fixture();
  const id = 'a1b2c3d4-1';
  const signal = new AbortController().signal;
  get
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [sourceMessage(id, 'fallback')] })
    .mockResolvedValueOnce({ items: [message('target'), sourceMessage(id, 'confirmed')] });

  await expect(read('target', [id], signal, 1, 2, true)).resolves.toEqual([source(id, 'fallback')]);
  await expect(read('target', [id], signal, 1, 2, false)).resolves.toEqual([
    source(id, 'confirmed'),
  ]);
  expect(get).toHaveBeenCalledTimes(3);
});

it('refreshes stale pages only when a lookup remains unresolved after an append', async () => {
  const { get, read } = fixture();
  const known = 'a1b2c3d4-1';
  const late = 'a1b2c3d4-2';
  const signal = new AbortController().signal;
  get
    .mockResolvedValueOnce({ items: [message('target'), sourceMessage(known)] })
    .mockResolvedValueOnce({
      items: [message('target'), sourceMessage(known), sourceMessage(late)],
    });

  await expect(read('target', [late], signal, 1, 1)).resolves.toEqual([]);
  await expect(read('target', [known], signal, 1, 2)).resolves.toEqual([source(known)]);
  expect(get).toHaveBeenCalledTimes(1);
  await expect(read('target', [late], signal, 1, 2)).resolves.toEqual([source(late)]);
  expect(get).toHaveBeenCalledTimes(2);
});

it.each(['missing-error', 'missing-page'])(
  'does not start a fallback when the exact %s arrives after cancellation',
  async (reason) => {
    const { get, read } = fixture();
    let complete!: () => void;
    get.mockImplementationOnce(
      () =>
        new Promise<AgentSessionMessagePage>((resolve, reject) => {
          complete =
            reason === 'missing-error'
              ? () => reject(DataApiErrorFactory.notFound('AgentSessionMessage', 'target'))
              : () => resolve({ items: [] });
        }),
    );
    const controller = new AbortController();
    const lookup = read('target', ['lookup'], controller.signal);
    controller.abort();
    complete();

    await expect(lookup).rejects.toBe(controller.signal.reason);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][1].signal.aborted).toBe(true);
  },
);

it('cancels a head fallback and propagates other API errors without retrying', async () => {
  const { get, read } = fixture();
  let started!: () => void;
  const fallbackStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  get.mockResolvedValueOnce({ items: [] }).mockImplementationOnce((_url, { signal }) => {
    started();
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const controller = new AbortController();
  const lookup = read('target', ['lookup'], controller.signal);
  await fallbackStarted;
  controller.abort();
  await expect(lookup).rejects.toBe(controller.signal.reason);
  expect(get.mock.calls[1][1].signal.aborted).toBe(true);

  const failure = new Error('Storage unavailable');
  get.mockRejectedValueOnce(failure);
  await expect(read('target', ['lookup'], new AbortController().signal)).rejects.toBe(failure);
  expect(get).toHaveBeenCalledTimes(3);
});

it('shares one exact in-flight lookup across different citation IDs with independent cancellation', async () => {
  const { get, read } = fixture();
  let resolve!: (page: AgentSessionMessagePage) => void;
  get.mockImplementationOnce(
    () =>
      new Promise<AgentSessionMessagePage>((done) => {
        resolve = done;
      }),
  );
  const stopped = new AbortController();
  const remaining = new AbortController();
  const removeStopped = jest.spyOn(stopped.signal, 'removeEventListener');
  const removeRemaining = jest.spyOn(remaining.signal, 'removeEventListener');
  const first = read('target', ['a1b2c3d4-1'], stopped.signal);
  const id = 'a1b2c3d4-2';
  const second = read('target', [id], remaining.signal);
  stopped.abort();
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0][1].signal.aborted).toBe(false);

  resolve({ items: [message('target'), sourceMessage(id)] });
  await expect(first).rejects.toBe(stopped.signal.reason);
  await expect(second).resolves.toEqual([source(id)]);
  expect(removeStopped).toHaveBeenCalledWith('abort', expect.any(Function));
  expect(removeRemaining).toHaveBeenCalledWith('abort', expect.any(Function));
});

it('reads only citation parts and preserves wrapper, skeleton, and native-source precedence', async () => {
  const { get, read } = fixture();
  const tool = {
    id: 'tool',
    type: 'dynamic-tool',
    toolCallId: 'call',
    toolRef: { source: 'builtin', capabilityId: 'tool_call' },
    toolName: 'tool_call',
    title: 'Tool',
    state: 'output-available',
  } as const;
  const duplicate = 'a1b2c3d4-1';
  const earlier = message('older', [
    {
      ...tool,
      input: { name: 'kb_read' },
      output: {
        artifacts: [],
        value: { id: 'knowledge', title: 'Knowledge', pageContent: 'Do not retain this body' },
      },
    },
    {
      ...tool,
      toolName: 'tool_invoke',
      input: { name: 'mcp__cherry-tools__web_fetch' },
      output: {
        artifacts: [],
        value: {
          metadata: { serverId: 'cherry-tools' },
          content: { results: [source(duplicate, 'tool')] },
        },
      },
    },
    {
      ...tool,
      toolName: 'mcp__cherry-tools__web_search',
      output: {
        $deferredToolResult: { partId: 'tool' },
        skeleton: [source('skeletal')],
      },
    },
    Object.defineProperty({ ...tool, toolName: 'mcp__other__web_search' }, 'output', {
      get() {
        throw new Error('Unrelated tool output was read');
      },
    }),
    {
      type: 'reasoning',
      id: 'reason',
      state: 'done',
      get text(): never {
        throw new Error('Reasoning text was read');
      },
    },
    { type: 'source-url', id: 'native', sourceId: duplicate, url: 'https://example.com/native' },
  ]);
  Object.defineProperty(earlier, 'inferenceSnapshot', {
    get() {
      throw new Error('Display model was read');
    },
  });
  get.mockResolvedValueOnce({ items: [message('target'), earlier] });
  await expect(
    read('target', [duplicate, 'knowledge', 'skeletal'], new AbortController().signal),
  ).resolves.toEqual([
    source(duplicate, 'tool'),
    { id: 'knowledge', title: 'Knowledge' },
    source('skeletal'),
  ]);
});
