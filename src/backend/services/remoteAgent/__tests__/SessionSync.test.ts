import type { AgentProjection } from '@cherrystudio/remote-protocol/agent';

import type { DesktopNotification } from '@/backend/services/desktopConnections/DesktopSession';
import { RemoteTransportError } from '@/backend/services/desktopConnections/remoteErrors';

import { RemoteAgentError } from '../RemoteAgentError';
import type { AgentRequest } from '../remoteContent';
import { SessionSync } from '../SessionSync';
import { createCheckpointFixture } from './_checkpointFixture';

const projection = (): AgentProjection => ({
  cursor: { sessionId: 's', streamEpoch: 'epoch', seq: '0' },
  session: {
    sessionId: 's',
    agentId: 'a',
    workspaceId: 'w',
    title: 'Session',
    updatedAt: '2026-09-22T00:00:00.000Z',
    historyRevision: '1',
    idleRevision: '1',
  },
  messages: {},
  parts: {},
  executions: {},
  interactions: {},
  tombstones: [],
});
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const executionFailure = {
  message: 'Subscription required',
  retryable: false,
  failure: {
    version: 1 as const,
    reasonCode: 'permission' as const,
    source: { layer: 'provider' as const },
  },
};
function setup(
  state = projection(),
  readContent?: () => Promise<Uint8Array>,
  initialProjection?: AgentProjection,
) {
  const { page, descriptor } = createCheckpointFixture(state);
  let subscription = 0;
  let notify: (notification: DesktopNotification) => void = () => {};
  const order: string[] = [];
  const request = jest.fn(async (method: string, params: any, _signal?: AbortSignal) => {
    order.push(method);
    switch (method) {
      case 'agent.sessions.subscribe':
        return {
          subscriptionId: `sub-${++subscription}`,
          mode: 'checkpoint',
          reason: 'initial',
          checkpoint: descriptor,
        };
      case 'agent.checkpoints.read':
        return page;
      case 'agent.subscriptions.activate':
        return { subscriptionId: params.subscriptionId, status: 'active' };
      case 'agent.subscriptions.ack':
        return { acknowledged: params.cursor };
      case 'agent.subscriptions.close':
        return { closed: true };
      case 'agent.interactions.list':
        return { items: [], nextCursor: null };
      default:
        throw new Error(method);
    }
  });
  const publish = jest.fn((value: AgentProjection, current: boolean) => {
    order.push(`publish:${value.cursor.seq}:${current}`);
  });
  const failed = jest.fn();
  const disconnect = jest.fn();
  const refresh = jest.fn(async () => undefined);
  const sync = new SessionSync(
    's',
    {
      disconnect,
      refresh,
      closeSubscription: (subscriptionId, signal) =>
        request('agent.subscriptions.close', { subscriptionId }, signal),
      request: request as AgentRequest,
      readContent,
      onNotification: (listener) => {
        notify = listener;
        return () => {
          notify = () => {};
        };
      },
    },
    publish,
    failed,
    initialProjection,
  );
  return {
    sync,
    request,
    publish,
    failed,
    disconnect,
    refresh,
    order,
    page,
    notify: (value: DesktopNotification) => notify(value),
    descriptor,
  };
}
function batch(seq = '1', subscriptionId = 'sub-1', streamEpoch = 'epoch') {
  return {
    method: 'agent.events',
    params: {
      sessionId: 's',
      streamEpoch,
      subscriptionId,
      events: [
        {
          seq,
          kind: 'message.created',
          payload: {
            messageId: 'm',
            revision: '1',
            role: 'assistant',
            status: 'pending',
            partIds: [],
          },
        },
      ],
    },
  };
}

it('installs a desktop checkpoint before activating and applies events before ACK', async () => {
  const test = setup();
  await test.sync.start();
  expect(test.request).toHaveBeenCalledWith(
    'agent.sessions.subscribe',
    { sessionId: 's' },
    expect.any(AbortSignal),
  );
  expect(test.order.indexOf('publish:0:false')).toBeLessThan(
    test.order.indexOf('agent.subscriptions.activate'),
  );
  expect(test.order.indexOf('agent.subscriptions.activate')).toBeLessThan(
    test.order.indexOf('publish:0:true'),
  );
  test.notify(batch());
  await settle();
  expect(test.sync.current?.cursor.seq).toBe('1');
  expect(test.order).toContain('agent.subscriptions.ack');
  expect(test.publish.mock.calls.at(-1)).toMatchObject([
    { messages: { m: { messageId: 'm' } } },
    true,
  ]);
  expect(test.failed).not.toHaveBeenCalled();
  test.sync.stop();
  await test.sync.drain();
});

function streaming() {
  const state = projection();
  state.messages.m = {
    messageId: 'm',
    revision: '1',
    role: 'assistant',
    partIds: ['p'],
    status: 'pending',
  };
  state.parts.p = {
    partId: 'p',
    revision: '1',
    kind: 'text',
    state: 'streaming',
    content: { text: '' },
  };
  return state;
}
function append(seq: number, text = 'a') {
  return {
    method: 'agent.events',
    params: {
      sessionId: 's',
      streamEpoch: 'epoch',
      subscriptionId: 'sub-1',
      events: [
        {
          seq: String(seq),
          kind: 'part.append',
          payload: {
            messageId: 'm',
            partId: 'p',
            baseRevision: String(seq),
            revision: String(seq + 1),
            offsetUtf8: String(seq - 1),
            text,
          },
        },
      ],
    },
  };
}

it('applies batches that arrive during a pending ACK without waiting for it', async () => {
  const test = setup(streaming());
  const request = test.request.getMockImplementation()!;
  const acks: (() => void)[] = [];
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.subscriptions.ack')
      await new Promise<void>((resolve) => acks.push(resolve));
    return request(method, params);
  });
  await test.sync.start();
  test.notify(append(1));
  await settle();
  test.notify(append(2));
  test.notify(append(3));
  await settle();
  // The first ACK is still in flight; later batches are applied and acknowledged together.
  expect(test.sync.current?.parts.p).toMatchObject({ content: { text: 'aaa' } });
  expect(acks).toHaveLength(1);
  acks.shift()!();
  await settle();
  expect(
    test.request.mock.calls
      .filter(([method]) => method === 'agent.subscriptions.ack')
      .map(([, params]) => params.cursor.seq),
  ).toEqual(['1', '3']);
  acks.shift()!();
  test.sync.stop();
  await test.sync.drain();
  expect(test.failed).not.toHaveBeenCalled();
});

it('presents streamed text at most once per interval and structural changes at once', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  try {
    const test = setup(streaming());
    await test.sync.start();
    const presented = () => test.publish.mock.calls.filter(([, current]) => current).length;
    const initial = presented();
    for (let seq = 1; seq <= 5; seq++) {
      test.notify(append(seq));
      await settle();
    }
    expect(test.sync.current?.parts.p).toMatchObject({ content: { text: 'aaaaa' } });
    expect(presented()).toBe(initial);
    jest.advanceTimersByTime(0);
    await settle();
    expect(presented()).toBe(initial + 1);
    expect(test.publish.mock.calls.at(-1)).toMatchObject([
      { parts: { p: { content: { text: 'aaaaa' } } } },
      true,
    ]);
    test.notify(append(6));
    await settle();
    jest.advanceTimersByTime(31);
    await settle();
    expect(presented()).toBe(initial + 1);
    jest.advanceTimersByTime(1);
    await settle();
    expect(presented()).toBe(initial + 2);
    test.notify(append(7));
    await settle();
    test.notify({
      method: 'agent.events',
      params: {
        sessionId: 's',
        streamEpoch: 'epoch',
        subscriptionId: 'sub-1',
        events: [
          {
            seq: '8',
            kind: 'message.updated',
            payload: {
              baseRevision: '1',
              message: {
                messageId: 'm',
                revision: '2',
                role: 'assistant',
                partIds: ['p'],
                status: 'success',
              },
            },
          },
        ],
      },
    });
    await settle();
    expect(presented()).toBe(initial + 3);
    expect(test.publish.mock.calls.at(-1)![0].parts.p).toMatchObject({
      content: { text: 'aaaaaaa' },
    });
    jest.advanceTimersByTime(100);
    await settle();
    expect(presented()).toBe(initial + 3);
    expect(test.publish.mock.calls.at(-1)![0].messages.m).toMatchObject({ status: 'success' });
    test.sync.stop();
    await test.sync.drain();
  } finally {
    jest.useRealTimers();
  }
});

it('keeps one materialized object for unchanged deferred text across presentations', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  try {
    const state = streaming();
    state.messages.done = {
      messageId: 'done',
      revision: '1',
      role: 'assistant',
      partIds: ['long'],
      status: 'success',
    };
    state.parts.long = {
      partId: 'long',
      revision: '1',
      kind: 'text',
      state: 'completed',
      content: {
        ref: {
          contentId: 'long',
          revision: '1',
          byteLength: '4',
          mediaType: 'text/plain',
          sha256: 'a'.repeat(64),
        },
      },
    };
    const test = setup(state, async () => new TextEncoder().encode('long'));
    await test.sync.start();
    const presented = () => test.publish.mock.calls.filter(([, current]) => current);
    const initial = presented().at(-1)![0].parts.long;
    expect(initial).toMatchObject({ content: { text: 'long' } });

    test.notify(append(1));
    await settle();
    jest.advanceTimersByTime(100);
    await settle();
    const next = presented().at(-1)![0];
    expect(next.parts.p).toMatchObject({ content: { text: 'a' } });
    expect(next.parts.long).toBe(initial);
    test.sync.stop();
    await test.sync.drain();
  } finally {
    jest.useRealTimers();
  }
});

it('applies events arriving during activation after installing the checkpoint', async () => {
  const test = setup();
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.subscriptions.activate') test.notify(batch());
    return request(method, params);
  });
  await test.sync.start();
  await settle();
  expect(test.sync.current?.cursor.seq).toBe('1');
  expect(test.publish.mock.calls.at(-1)).toMatchObject([
    { messages: { m: { messageId: 'm' } } },
    true,
  ]);
  expect(test.request).toHaveBeenCalledWith(
    'agent.subscriptions.ack',
    { subscriptionId: 'sub-1', cursor: { sessionId: 's', streamEpoch: 'epoch', seq: '1' } },
    expect.anything(),
  );
  test.sync.stop();
  await test.sync.drain();
});

it('rebuilds after restart from the latest desktop checkpoint including terminal failures', async () => {
  const first = setup();
  await first.sync.start();
  first.notify(batch());
  await settle();
  expect(first.sync.current?.messages.m).toBeDefined();
  first.sync.stop();
  await first.sync.drain();

  // The desktop changed while the phone was away: its latest snapshot replaces all old state.
  const state = projection();
  state.cursor = { ...state.cursor, streamEpoch: 'new-epoch', seq: '8' };
  state.session.title = 'Changed on PC';
  state.executions.e = {
    executionId: 'e',
    status: 'failed',
    messageId: 'm',
    durable: true,
    failure: executionFailure,
    history: { historyRevision: '1', messageRevision: '1' },
  };
  const restarted = setup(state);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = restarted.request.getMockImplementation()!;
  restarted.request.mockImplementation(async (method, params) => {
    if (method === 'agent.checkpoints.read') await wait;
    return request(method, params);
  });
  const starting = restarted.sync.start();
  await settle();
  expect(restarted.publish).not.toHaveBeenCalled();
  release();
  await starting;
  expect(restarted.request).toHaveBeenCalledWith(
    'agent.sessions.subscribe',
    { sessionId: 's' },
    expect.any(AbortSignal),
  );
  expect(restarted.sync.current).toMatchObject({
    cursor: state.cursor,
    session: { title: 'Changed on PC' },
    messages: {},
    executions: { e: { status: 'failed', failure: executionFailure } },
  });
  expect(restarted.publish.mock.calls.at(-1)![1]).toBe(true);
  restarted.sync.stop();
  await restarted.sync.drain();
});

it('publishes a failure before deferred text finishes and keeps it visible if that resource cannot be read', async () => {
  const state = projection();
  state.executions.e = {
    executionId: 'e',
    status: 'failed',
    messageId: 'm',
    durable: false,
    failure: executionFailure,
    persistenceFailure: executionFailure,
  };
  state.messages.m = {
    messageId: 'm',
    revision: '1',
    role: 'assistant',
    partIds: ['p'],
    status: 'error',
    failure: executionFailure,
  };
  state.parts.p = {
    partId: 'p',
    revision: '1',
    kind: 'text',
    state: 'completed',
    content: {
      ref: {
        contentId: 'p',
        revision: '1',
        byteLength: '3',
        mediaType: 'text/plain',
        sha256: 'a'.repeat(64),
      },
    },
  };
  const test = setup(state);
  const original = test.request.getMockImplementation()!;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.content.read') {
      await wait;
      throw new Error('Resource expired');
    }
    return original(method, params);
  });
  const started = test.sync.start();
  await settle();
  expect(test.publish.mock.calls.at(-1)).toMatchObject([
    { executions: { e: { failure: executionFailure } } },
    false,
  ]);
  release();
  await started;
  expect(test.failed).not.toHaveBeenCalled();
  expect(test.publish.mock.calls.at(-1)![0].messages.m).toMatchObject({
    status: 'error',
    failure: executionFailure,
  });
  test.sync.stop();
  await test.sync.drain();
});

it('uses the desktop checkpoint cursor and ignores duplicate and retired-subscription events', async () => {
  const state = projection();
  state.cursor.seq = '1';
  const test = setup(state);
  await test.sync.start();
  expect(test.request).toHaveBeenCalledWith(
    'agent.sessions.subscribe',
    { sessionId: 's' },
    expect.any(AbortSignal),
  );
  test.notify(batch('1'));
  test.notify(batch('2', 'old-subscription'));
  await settle();
  expect(test.sync.current?.cursor.seq).toBe('1');
  expect(test.sync.current?.messages).toEqual({});
  test.sync.stop();
  await test.sync.drain();
});

it.each(['gap', 'epoch', 'reset'])('re-prepares without a cursor after %s', async (reason) => {
  const test = setup(projection());
  await test.sync.start();
  test.notify(
    reason === 'reset'
      ? {
          method: 'agent.subscriptions.resetRequired',
          params: { subscriptionId: 'sub-1', reason: 'RESET_REQUIRED' },
        }
      : batch(reason === 'gap' ? '3' : '1', 'sub-1', reason === 'epoch' ? 'another' : 'epoch'),
  );
  await settle();
  expect(
    test.request.mock.calls.findLast(([method]) => method === 'agent.sessions.subscribe')?.[1],
  ).toEqual({ sessionId: 's' });
  expect(test.request).toHaveBeenCalledWith(
    'agent.subscriptions.close',
    { subscriptionId: 'sub-1' },
    expect.any(AbortSignal),
  );
  expect(test.sync.current?.cursor.seq).toBe('0');
  test.sync.stop();
  await test.sync.drain();
});

it('does not close a retired subscription twice after a checkpoint reset fails', async () => {
  const test = setup();
  await test.sync.start();
  const failure = new Error('Desktop rejected close');
  test.request.mockRejectedValueOnce(failure);
  test.notify({
    method: 'agent.subscriptions.resetRequired',
    params: { subscriptionId: 'sub-1', reason: 'RESET_REQUIRED' },
  });
  await settle();
  expect(test.failed).toHaveBeenCalledWith(failure);
  test.sync.stop();
  await test.sync.drain();
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.subscriptions.close'),
  ).toHaveLength(1);
});

it('rejects replay without a local baseline instead of granting current actions', async () => {
  const test = setup();
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.subscribe')
      return {
        subscriptionId: 'sub-1',
        mode: 'replay',
        fromCursor: projection().cursor,
        highWatermark: projection().cursor,
        leaseExpiresAt: test.descriptor.expiresAt,
      } as never;
    return request(method, params);
  });
  await expect(test.sync.start()).rejects.toThrow('PROTOCOL_ERROR');
  expect(test.publish).not.toHaveBeenCalled();
  expect(
    test.request.mock.calls.some(([method]) => method === 'agent.subscriptions.activate'),
  ).toBe(false);
  test.sync.stop();
  await test.sync.drain();
});

it('does not activate or install a corrupted checkpoint', async () => {
  const test = setup();
  test.page.pageDigest = 'f'.repeat(64);
  await expect(test.sync.start()).rejects.toThrow('PROTOCOL_ERROR');
  expect(test.sync.current).toBeUndefined();
  expect(
    test.request.mock.calls.some(([method]) => method === 'agent.subscriptions.activate'),
  ).toBe(false);
  test.sync.stop();
  await test.sync.drain();
});

it('suspension suppresses late events and ACK without cancelling desktop execution', async () => {
  const test = setup(projection());
  await test.sync.start();
  test.notify(batch());
  test.sync.stop();
  await test.sync.drain();
  expect(test.sync.current?.cursor.seq).toBe('0');
  expect(
    test.request.mock.calls.some(
      ([method]) => method === 'agent.executions.cancel' || method === 'agent.subscriptions.ack',
    ),
  ).toBe(false);
});

it('does not install or activate a checkpoint that finishes after suspension', async () => {
  const test = setup();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.checkpoints.read') await wait;
    return request(method, params);
  });
  const started = test.sync.start();
  await settle();
  test.sync.stop();
  release();
  await expect(started).rejects.toMatchObject({ name: 'AbortError' });
  await test.sync.drain();
  expect(test.sync.current).toBeUndefined();
  expect(test.publish).not.toHaveBeenCalled();
  expect(
    test.request.mock.calls.some(([method]) => method === 'agent.subscriptions.activate'),
  ).toBe(false);
});

it('closes the desktop subscription when its reply arrives after observation stops', async () => {
  const test = setup();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params, signal?: AbortSignal) => {
    if (method === 'agent.sessions.subscribe') await wait;
    signal?.throwIfAborted();
    return request(method, params);
  });
  const started = test.sync.start();
  await settle();
  test.sync.stop();
  release();
  await expect(started).rejects.toMatchObject({ name: 'AbortError' });
  await test.sync.drain();
  expect(test.request.mock.calls.map(([method]) => method)).toEqual([
    'agent.sessions.subscribe',
    'agent.subscriptions.close',
  ]);
  expect(test.request).toHaveBeenCalledWith(
    'agent.subscriptions.close',
    { subscriptionId: 'sub-1' },
    expect.any(AbortSignal),
  );
});

it('resumes missed events via replay cursor without reading checkpoint pages and waits for highWatermark before marking current', async () => {
  const baseline = streaming();
  const test = setup(baseline, undefined, baseline);
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.subscribe') {
      return {
        subscriptionId: 'sub-1',
        mode: 'replay',
        fromCursor: baseline.cursor,
        highWatermark: { ...baseline.cursor, seq: '2' },
        leaseExpiresAt: test.descriptor.expiresAt,
      } as never;
    }
    return original(method, params);
  });
  await test.sync.start();
  expect(test.request).toHaveBeenCalledWith(
    'agent.sessions.subscribe',
    { sessionId: 's', cursor: baseline.cursor },
    expect.any(AbortSignal),
  );
  expect(test.request.mock.calls.some(([method]) => method === 'agent.checkpoints.read')).toBe(
    false,
  );
  expect(test.publish.mock.calls.at(-1)?.[1]).toBe(false);

  test.notify(append(1, 'a'));
  await settle();
  expect(test.sync.current?.cursor.seq).toBe('1');
  expect(test.publish.mock.calls.at(-1)?.[1]).toBe(false);
  expect(test.request).toHaveBeenCalledWith(
    'agent.subscriptions.ack',
    { subscriptionId: 'sub-1', cursor: { sessionId: 's', streamEpoch: 'epoch', seq: '1' } },
    expect.any(AbortSignal),
  );

  test.notify(append(2, 'b'));
  await settle();
  expect(test.sync.current?.cursor.seq).toBe('2');
  expect(test.publish.mock.calls.at(-1)).toMatchObject([
    { parts: { p: { content: { text: 'ab' } } } },
    true,
  ]);
  expect(test.failed).not.toHaveBeenCalled();
  test.sync.stop();
  await test.sync.drain();
});

it('falls back to checkpoint mode when replay activation rejects with RESET_REQUIRED', async () => {
  const baseline = streaming();
  const test = setup(baseline, undefined, baseline);
  const original = test.request.getMockImplementation()!;
  let subscribeCalls = 0;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.subscribe') {
      subscribeCalls++;
      if (subscribeCalls === 1) {
        return {
          subscriptionId: 'sub-replay',
          mode: 'replay',
          fromCursor: baseline.cursor,
          highWatermark: baseline.cursor,
          leaseExpiresAt: test.descriptor.expiresAt,
        } as never;
      }
      return original(method, params);
    }
    if (method === 'agent.subscriptions.activate' && params.subscriptionId === 'sub-replay') {
      throw new RemoteAgentError('RESET_REQUIRED', false, 'Replay suffix evicted');
    }
    return original(method, params);
  });
  await test.sync.start();
  expect(
    test.request.mock.calls
      .filter(([method]) => method === 'agent.sessions.subscribe')
      .map(([, params]) => params),
  ).toEqual([{ sessionId: 's', cursor: baseline.cursor }, { sessionId: 's' }]);
  expect(test.request.mock.calls.some(([method]) => method === 'agent.checkpoints.read')).toBe(
    true,
  );
  expect(test.publish.mock.calls.at(-1)?.[1]).toBe(true);
  test.sync.stop();
  await test.sync.drain();
});

it('retries transient rate-limited content reads before activation and fails sync on transport loss', async () => {
  const state = projection();
  state.messages.m = {
    messageId: 'm',
    revision: '1',
    role: 'assistant',
    partIds: ['p'],
    status: 'success',
  };
  state.parts.p = {
    partId: 'p',
    revision: '1',
    kind: 'text',
    state: 'completed',
    content: {
      ref: {
        contentId: 'large',
        revision: '1',
        byteLength: '5',
        mediaType: 'text/plain',
        sha256: 'a'.repeat(64),
      },
    },
  };
  let attempts = 0;
  const recovered = setup(state, async () => {
    attempts++;
    if (attempts === 1) throw new RemoteAgentError('RATE_LIMITED', true, 'Try again');
    return new TextEncoder().encode('hello');
  });
  await recovered.sync.start();
  expect(attempts).toBe(2);
  expect(recovered.publish.mock.calls.at(-1)?.[0].parts.p).toMatchObject({
    content: { text: 'hello' },
  });
  recovered.sync.stop();
  await recovered.sync.drain();

  const dropped = setup(state, async () => {
    throw new RemoteTransportError('closed', 'Connection closed');
  });
  await expect(dropped.sync.start()).rejects.toBeInstanceOf(RemoteTransportError);
  expect(dropped.failed).toHaveBeenCalledTimes(1);
  dropped.sync.stop();
  await dropped.sync.drain();
});

it('retries ACK once after token refresh on TOKEN_EXPIRED without tearing down the subscription (M-B1)', async () => {
  const test = setup();
  await test.sync.start();
  const original = test.request.getMockImplementation()!;
  let ackCalls = 0;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.subscriptions.ack') {
      ackCalls++;
      if (ackCalls === 1) throw new RemoteAgentError('TOKEN_EXPIRED', true);
    }
    return original(method, params);
  });

  test.notify(batch('1'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(test.refresh).toHaveBeenCalledTimes(1);
  expect(ackCalls).toBe(2);
  expect(test.failed).not.toHaveBeenCalled();

  test.sync.stop();
  await test.sync.drain();
});

it('holds subscriptionId and retries close after refresh on TOKEN_EXPIRED during stop, disconnecting if unconfirmed (D-B1)', async () => {
  const test = setup(projection());
  await test.sync.start();
  const original = test.request.getMockImplementation()!;
  let closeCalls = 0;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.subscriptions.close') {
      closeCalls++;
      if (closeCalls === 1) throw new RemoteAgentError('TOKEN_EXPIRED', true);
    }
    return original(method, params);
  });

  test.sync.stop();
  await test.sync.drain();
  expect(test.refresh).toHaveBeenCalledTimes(1);
  expect(closeCalls).toBe(2);
  expect(test.disconnect).not.toHaveBeenCalled();

  // If retry still fails with TOKEN_EXPIRED, disconnect so Desktop drops the zombie subscription.
  const failing = setup(projection());
  await failing.sync.start();
  const failingOriginal = failing.request.getMockImplementation()!;
  failing.request.mockImplementation(async (method, params) => {
    if (method === 'agent.subscriptions.close') {
      throw new RemoteAgentError('TOKEN_EXPIRED', true);
    }
    return failingOriginal(method, params);
  });
  failing.sync.stop();
  await failing.sync.drain();
  expect(failing.disconnect).toHaveBeenCalledTimes(1);

  // If close is rejected with RESOURCE_EXHAUSTED, disconnect so Desktop drops the open subscription.
  const exhausted = setup(projection());
  await exhausted.sync.start();
  const exhaustedOriginal = exhausted.request.getMockImplementation()!;
  exhausted.request.mockImplementation(async (method, params) => {
    if (method === 'agent.subscriptions.close') {
      throw new RemoteAgentError('RESOURCE_EXHAUSTED', true);
    }
    return exhaustedOriginal(method, params);
  });
  exhausted.sync.stop();
  await exhausted.sync.drain();
  expect(exhausted.disconnect).toHaveBeenCalledTimes(1);
});

it('matches desktop interaction merge precedence for active and inactive executions (M-B4)', async () => {
  const state = projection();
  delete state.session.idleRevision;
  state.session.activeExecutionId = 'e1';
  state.executions.e1 = { executionId: 'e1', status: 'awaiting-approval', durable: false };
  state.executions['e-old'] = {
    executionId: 'e-old',
    status: 'completed',
    messageId: 'm-old',
    history: { historyRevision: '1', messageRevision: '1' },
    durable: true,
  };
  state.interactions.i1 = {
    interactionId: 'i1',
    executionId: 'e1',
    toolCallId: 'tc1',
    kind: 'decision',
    status: 'pending',
    summary: 'Run shell',
    revision: '1',
    inputDigest: 'a'.repeat(64),
  };
  state.interactions.i2 = {
    interactionId: 'i2',
    executionId: 'e-old',
    toolCallId: 'tc2',
    kind: 'decision',
    status: 'expired',
    summary: 'Old approval',
    revision: '1',
    inputDigest: 'b'.repeat(64),
  };
  const test = setup(state);
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.interactions.list') {
      return {
        items: [
          { ...state.interactions.i1, status: 'approved', revision: '2', input: { text: '{}' } },
          { ...state.interactions.i2, status: 'pending', revision: '2', input: { text: '{}' } },
        ],
        nextCursor: null,
      } as never;
    }
    return original(method, params);
  });
  await test.sync.start();
  const interactions = test.publish.mock.calls.at(-1)?.[0].interactions;
  expect(interactions?.i1.status).toBe('approved');
  expect(interactions?.i2.status).toBe('pending');
  test.sync.stop();
  await test.sync.drain();
});
