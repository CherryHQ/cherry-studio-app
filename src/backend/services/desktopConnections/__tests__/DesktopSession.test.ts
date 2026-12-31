import { connectSecureChannel, type SecureChannel } from '@cherrystudio/remote-transport';
import type { MessageStream } from '@libp2p/interface';

import { DesktopSession, RemoteFailureError, RemoteTransportError } from '../DesktopSession';

jest.mock('@cherrystudio/remote-transport', () => ({ connectSecureChannel: jest.fn() }));
jest.mock('../remoteSocket', () => ({
  ...jest.requireActual('../remoteSocket'),
  openWebSocketStream: jest.fn(),
}));

const NO_REPLY = Symbol('no reply');
type Handler = (params: unknown) => unknown;

/** In-memory desktop: scripted JSON-RPC replies plus a hook to push notifications. */
function fakeChannel(handlers: Record<string, Handler>) {
  const inbox: unknown[] = [];
  const waiters: ((value: unknown) => void)[] = [];
  const deliver = (value: unknown) => {
    const waiter = waiters.shift();
    if (waiter) waiter(value);
    else inbox.push(value);
  };
  const channel: SecureChannel & { deliver: (value: unknown) => void; closed: boolean } = {
    remoteIdentity: '12D3KooWDesktop',
    protocolVersion: 1,
    offeredVersions: [1],
    closed: false,
    deliver,
    async read() {
      if (inbox.length) return inbox.shift();
      return new Promise((resolve) => waiters.push(resolve));
    },
    async write(value: unknown) {
      const request = value as { id: unknown; method: string; params: unknown };
      const handler = handlers[request.method];
      queueMicrotask(() => {
        try {
          const result = handler ? handler(request.params) : undefined;
          if (result === NO_REPLY) return;
          deliver({ jsonrpc: '2.0', id: request.id, result });
        } catch (error) {
          deliver({
            jsonrpc: '2.0',
            id: request.id,
            error: {
              code: (error as { code?: number }).code ?? 1000,
              message: (error as Error).message,
              data: (error as { data?: unknown }).data,
            },
          });
        }
      });
    },
    async close() {
      channel.closed = true;
      deliver(undefined);
    },
    abort() {
      channel.closed = true;
    },
  };
  return channel;
}

const hello = {
  'connection.hello': () => ({
    protocolVersion: 1,
    limits: { recordBytes: 65_536 },
    heartbeatMs: 20_000,
  }),
};
const options = (channels: Record<string, ReturnType<typeof fakeChannel>>) => {
  const [address, channel] = Object.entries(channels)[0];
  jest.mocked(connectSecureChannel).mockResolvedValueOnce(channel);
  return {
    address,
    secure: connectSecureChannel,
    stream: { abort: jest.fn() } as unknown as MessageStream,
    desktopIdentity: '12D3KooWDesktop',
    identity: new Uint8Array(32),
    signal: new AbortController().signal,
  };
};

describe('DesktopSession', () => {
  it('preserves the task filter when reading result conversations', async () => {
    const list = jest.fn(() => ({
      items: [
        {
          sessionId: 'result',
          agentId: 'a',
          workspaceId: 'w',
          title: 'Report',
          updatedAt: '2026-11-12T01:00:00.000Z',
          historyRevision: '1',
        },
      ],
      nextCursor: null,
    }));
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
      'agent.sessions.list': list,
      'agent.tasks.list': () => ({
        items: [
          {
            taskId: 'task',
            agentId: 'a',
            name: 'Report',
            status: 'active',
            trigger: { kind: 'cron', expr: '0 9 * * *' },
            nextRunAt: null,
            createdAt: '2026-11-12T01:00:00.000Z',
            updatedAt: '2026-11-12T01:00:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    });
    const session = await DesktopSession.connect(options({ desktop: channel }));
    try {
      const tasks = await session.request('agent.tasks.list', { agentId: 'a' });
      const results = await session.request('agent.sessions.list', {
        agentId: 'a',
        taskId: tasks.items[0].taskId,
      });
      expect(list).toHaveBeenCalledWith({ agentId: 'a', taskId: 'task' });
      expect(results.items[0].sessionId).toBe('result');
    } finally {
      session.close();
    }
  });

  it('reports unavailable task catalog or run history without closing an older desktop connection', async () => {
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
      'agent.tasks.list': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.tasks.runs.list': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.agents.list': () => ({ items: [], nextCursor: null }),
    });
    const session = await DesktopSession.connect(options({ desktop: channel }));
    try {
      await expect(session.request('agent.tasks.list', {})).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(
        session.request('agent.tasks.runs.list', { taskId: 'task-1' }),
      ).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(session.request('agent.agents.list', {})).resolves.toMatchObject({ items: [] });
      expect(session.isOpen).toBe(true);
    } finally {
      session.close();
    }
  });

  it('degrades opt-in agent/session control RPCs on older desktops via -32601 without closing the connection', async () => {
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
      'agent.agents.get': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.sessions.setModel': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.sessions.update': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.catalog.sync': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.followups.list': () => {
        throw Object.assign(new Error('Method not found'), { code: -32601 });
      },
      'agent.agents.list': () => ({ items: [], nextCursor: null }),
    });
    const session = await DesktopSession.connect(options({ desktop: channel }));
    try {
      await expect(session.request('agent.agents.get', { agentId: 'a1' })).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(
        session.request('agent.sessions.setModel', { sessionId: 's1', model: null }),
      ).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(
        session.request('agent.sessions.update', { sessionId: 's1', pinned: true }),
      ).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(session.request('agent.catalog.sync', {})).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(
        session.request('agent.followups.list', { sessionId: 's1' }),
      ).rejects.toMatchObject({
        reason: 'UPGRADE_REQUIRED',
      });
      await expect(session.request('agent.agents.list', {})).resolves.toMatchObject({ items: [] });
      expect(session.isOpen).toBe(true);
    } finally {
      session.close();
    }
  });

  it('keeps optional Agent capabilities local to each connection', async () => {
    for (const version of [1, undefined]) {
      const channel = fakeChannel({
        'connection.hello': () => ({
          ...hello['connection.hello'](),
          ...(version === undefined
            ? {}
            : {
                agentAvatarsVersion: version,
                agentMessageSummariesVersion: version,
                agentInteractionFormsVersion: version,
              }),
        }),
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      try {
        expect(session.agentMessageSummariesVersion).toBe(version);
        expect(session.agentInteractionFormsVersion).toBe(version);
        expect(session.agentAvatarsVersion).toBe(version);
      } finally {
        session.close();
      }
    }
  });

  it('sends only a lowercase avatar digest and accepts additional fields in a bounded reply', async () => {
    const digest = 'a'.repeat(64);
    const result = {
      digest,
      mediaType: 'image/webp',
      dataBase64: 'YQ==',
      byteLength: 1,
      extra: true,
    };
    const read = jest.fn(() => result);
    const channel = fakeChannel({
      'connection.hello': () => ({
        ...hello['connection.hello'](),
        agentFailureVersion: 1,
        agentAvatarsVersion: 1,
      }),
      'agent.avatars.read': read,
    });
    const session = await DesktopSession.connect(options({ desktop: channel }));
    try {
      const extraParams = { digest, sessionId: 's' };
      await expect(session.request('agent.avatars.read', extraParams)).rejects.toThrow();
      await expect(
        session.request('agent.avatars.read', { digest: digest.toUpperCase() }),
      ).rejects.toThrow();
      expect(read).not.toHaveBeenCalled();
      await expect(session.request('agent.avatars.read', { digest })).resolves.toEqual(result);
      expect(read).toHaveBeenCalledWith({ digest });

      read.mockReturnValueOnce({ ...result, dataBase64: 'a'.repeat(60_001) });
      await expect(session.request('agent.avatars.read', { digest })).rejects.toThrow();
      read.mockReturnValueOnce({ ...result, byteLength: 45_001 });
      await expect(session.request('agent.avatars.read', { digest })).rejects.toThrow();
    } finally {
      session.close();
    }
  });

  it('keeps binary acknowledgements separate from RPC and bounds unacknowledged data', async () => {
    const channel = fakeChannel({
      'connection.hello': () => ({
        ...hello['connection.hello'](),
        protocolVersion: 1,
        agentUploadsVersion: 1,
      }),
      'connection.ping': ({ nonce }: any) => ({ nonce, serverTime: new Date().toISOString() }),
    });
    Object.assign(channel, { protocolVersion: 1, offeredVersions: [1] });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
    const rpcWrite = channel.write.bind(channel);
    const chunks: any[] = [];
    channel.write = async (value: any) => {
      if (value.kind === 'upload') {
        chunks.push(value);
        return;
      }
      await rpcWrite(value);
    };
    const input = {
      uploadId: 'upload',
      writerEpoch: '1',
      offset: '0',
      bytes: new Uint8Array(1024 * 1024),
    };
    const signal = new AbortController().signal;
    try {
      const first = session.sendUploadChunk(input, signal);
      const second = session.sendUploadChunk({ ...input, offset: '1048576' }, signal);
      await expect(session.sendUploadChunk(input, signal)).rejects.toMatchObject({
        reason: 'RESOURCE_EXHAUSTED',
      });
      await expect(
        session.request('connection.ping', { nonce: 'responsive' }),
      ).resolves.toMatchObject({ nonce: 'responsive' });
      const ack = (chunk: any) =>
        channel.deliver({
          jsonrpc: '2.0',
          method: 'agent.uploads.ack',
          params: {
            ok: true,
            requestId: chunk.requestId,
            uploadId: chunk.uploadId,
            writerEpoch: chunk.writerEpoch,
            committedOffset: String(Number(chunk.offset) + chunk.bytes.length),
          },
        });
      ack(chunks[1]);
      ack(chunks[0]);
      await expect(first).resolves.toMatchObject({ committedOffset: '1048576' });
      await expect(second).resolves.toMatchObject({ committedOffset: '2097152' });
      const disconnected = session.sendUploadChunk(input, signal);
      session.close();
      await expect(disconnected).rejects.toThrow();
    } finally {
      session.close();
    }
  });

  it('adopts pairing approval so address sync does not authenticate an already authenticated channel', async () => {
    const authorization = { grants: [{ domain: 'configuration', grantId: 'grant-1' }] };
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    const channel = fakeChannel({
      ...hello,
      'pairing.get': () => ({
        status: 'approved',
        deviceId: 'device-1',
        authorization,
        accessToken: 'token',
        expiresAt,
      }),
    });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
    try {
      expect(session.currentAuthorization).toBeUndefined();
      await session.request('pairing.get', { claimId: 'claim' });
      expect(session.currentAuthorization).toEqual(authorization);
    } finally {
      session.close();
    }
  });

  it('reads VPN addresses through the published address handoff contract', async () => {
    const snapshot = {
      desktopIdentity: '12D3KooWDesktop',
      endpoints: [
        { host: '100.64.0.2', port: 23335, security: 'ws' },
        { host: 'fd7a:115c:a1e0::2', port: 23335, security: 'ws' },
      ],
    };
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), connectionEndpointsVersion: 1 }),
      'connection.endpoints': (params) => {
        expect(params).toEqual({ domain: 'agent' });
        return snapshot;
      },
    });
    const session = await DesktopSession.connect(options({ '100.64.0.2': channel }));
    try {
      await expect(session.request('connection.endpoints', { domain: 'agent' })).resolves.toEqual(
        snapshot,
      );
    } finally {
      session.close();
    }
  });

  it('keeps old desktops connected while requiring an upgrade only for address handoff', async () => {
    const channel = fakeChannel({
      ...hello,
      'connection.ping': ({ nonce }: any) => ({ nonce, serverTime: '2026-09-29T00:00:00Z' }),
    });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
    await expect(
      session.request('connection.endpoints', { domain: 'agent' }),
    ).rejects.toMatchObject({ reason: 'UPGRADE_REQUIRED' });
    await expect(
      session.request('connection.ping', { nonce: 'still-connected' }),
    ).resolves.toMatchObject({ nonce: 'still-connected' });
    expect(session.isOpen).toBe(true);
    session.close();
  });
  it('blocks unsupported Agent contracts without disconnecting configuration access', async () => {
    const channel = fakeChannel({
      ...hello,
      'configuration.export.prepare': () => ({
        exportId: 'export',
        byteLength: '2',
        sha256: 'a'.repeat(64),
        expiresAt: '2026-09-23T00:00:00Z',
      }),
      'connection.ping': ({ nonce }: any) => ({ nonce, serverTime: '2026-09-23T00:00:00Z' }),
    });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
    await expect(session.request('agent.agents.list', {})).rejects.toMatchObject({
      reason: 'UPGRADE_REQUIRED',
    });
    expect(session.isOpen).toBe(true);
    await expect(session.request('configuration.export.prepare', {})).resolves.toMatchObject({
      exportId: 'export',
    });
    await expect(session.request('connection.ping', { nonce: 'ok' })).resolves.toMatchObject({
      nonce: 'ok',
    });
    session.close();
  });

  it('accepts Agent methods only when the desktop advertises the failure contract', async () => {
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
      'agent.agents.list': () => ({ items: [], nextCursor: null }),
    });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
    await expect(session.request('agent.agents.list', {})).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    session.close();
  });
  it('leaves a Noise identity mismatch as an address failure, without inventing an authorization rejection', async () => {
    const mismatch = Object.assign(new Error('Wrong peer'), { name: 'UnexpectedPeerError' });
    jest.mocked(connectSecureChannel).mockRejectedValueOnce(mismatch);
    const stream = { abort: jest.fn() } as unknown as MessageStream;
    await expect(
      DesktopSession.connect({
        secure: connectSecureChannel,
        stream,
        address: '192.168.1.2',
        desktopIdentity: '12D3KooWDesktop',
        identity: new Uint8Array(32),
        signal: new AbortController().signal,
      }),
    ).rejects.toBe(mismatch);
  });

  it('turns desktop failures into typed errors and validates results against the protocol schema', async () => {
    const channel = fakeChannel({
      ...hello,
      'connection.ping': () => {
        throw Object.assign(new Error('Hello is required'), {
          data: { reason: 'INVALID_CONNECTION_STATE', message: 'Hello is required' },
        });
      },
      'pairing.get': () => ({ status: 'nonsense' }),
    });
    const session = await DesktopSession.connect(options({ '192.168.1.2': channel }));
    await expect(session.request('connection.ping', { nonce: 'n' })).rejects.toBeInstanceOf(
      RemoteFailureError,
    );
    await expect(session.request('connection.ping', { nonce: 'n' })).rejects.toMatchObject({
      reason: 'INVALID_CONNECTION_STATE',
    });
    await expect(session.request('pairing.get', { claimId: 'c' })).rejects.toThrow();
    session.close();
  });

  it('dispatches notifications and rejects in-flight requests when the channel drops', async () => {
    const channel = fakeChannel({ ...hello, 'connection.ping': () => NO_REPLY });
    const session = await DesktopSession.connect(options({ '192.168.1.2': channel }));
    const received: unknown[] = [];
    session.onNotification((notification) => received.push(notification));
    channel.deliver({ jsonrpc: '2.0', method: 'agent.events', params: { seq: '1' } });
    const pending = session.request('connection.ping', { nonce: 'n' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toEqual([{ jsonrpc: '2.0', method: 'agent.events', params: { seq: '1' } }]);

    await channel.close();
    const error = await pending.catch((value: unknown) => value);
    expect(error).toBeInstanceOf(RemoteTransportError);
    expect(error).toMatchObject({ kind: 'closed', message: 'Connection closed' });
    expect(error).not.toBeInstanceOf(RemoteFailureError);
    expect(session.isOpen).toBe(false);
    await expect(session.request('connection.ping', { nonce: 'n' })).rejects.toThrow();
  });

  it('keeps a timed-out Agent command uncertain instead of inventing a desktop rejection', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      const channel = fakeChannel({
        'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
        'connection.ping': () => NO_REPLY,
        'agent.commands.get': () => NO_REPLY,
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      const settled = session.request('agent.commands.get', { commandId: 'c1' }).then(
        () => 'resolved',
        (error: unknown) => error,
      );
      await jest.advanceTimersByTimeAsync(60_001);
      const error = await settled;
      expect(error).toBeInstanceOf(RemoteTransportError);
      expect(error).toMatchObject({ kind: 'timeout' });
      session.close();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a healthy channel open while local requests fill the in-flight budget', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      const pings: unknown[] = [];
      const channel = fakeChannel({
        'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
        'connection.ping': (params) => {
          pings.push(params);
          return { nonce: (params as { nonce: string }).nonce, serverTime: '2026-10-02T00:00:00Z' };
        },
        'agent.commands.get': () => NO_REPLY,
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      const pending = Array.from({ length: 16 }, (_, index) =>
        session.request('agent.commands.get', { commandId: `c${index}` }).catch(() => undefined),
      );
      await expect(
        session.request('agent.commands.get', { commandId: 'over-budget' }),
      ).rejects.toMatchObject({ reason: 'RESOURCE_EXHAUSTED' });

      await jest.advanceTimersByTimeAsync(20_000);
      expect(pings).toHaveLength(1);
      expect(session.isOpen).toBe(true);
      session.close();
      await Promise.all(pending);
    } finally {
      jest.useRealTimers();
    }
  });

  it('spreads request bursts so no second exceeds either desktop request budget', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      const listedAt: number[] = [];
      const readAt: number[] = [];
      const content = { contentId: 'content-1', revision: '1', offset: '0' };
      const channel = fakeChannel({
        'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
        'agent.agents.list': () => {
          listedAt.push(Date.now());
          return { items: [], nextCursor: null };
        },
        'agent.content.read': () => {
          readAt.push(Date.now());
          return { ...content, dataBase64: '', nextOffset: '0', eof: true, sha256: 'a'.repeat(64) };
        },
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      const started = Date.now();
      const burst = (count: number, send: () => Promise<unknown>) =>
        Array.from({ length: 8 }, async () => {
          for (let sent = 0; sent < count; sent++) await send();
        });
      const work = [
        ...burst(15, () => session.request('agent.agents.list', {})),
        ...burst(70, () =>
          session.request('agent.content.read', { sessionId: 's1', ...content, maxBytes: 24_576 }),
        ),
      ];
      await jest.advanceTimersByTimeAsync(10_000);
      await Promise.all(work);

      // The desktop drops the connection above 64 requests a second, or 512 content reads.
      expect(listedAt).toHaveLength(120);
      for (let index = 0; index + 48 < listedAt.length; index++)
        expect(listedAt[index + 48] - listedAt[index]).toBeGreaterThanOrEqual(1000);
      expect(listedAt[119] - started).toBeLessThanOrEqual(3000);
      expect(readAt).toHaveLength(560);
      for (let index = 0; index + 496 < readAt.length; index++)
        expect(readAt[index + 496] - readAt[index]).toBeGreaterThanOrEqual(1000);
      // Content reads spend their own budget, so history lists do not slow them down.
      expect(readAt[479]).toBe(started);
      expect(readAt[559] - started).toBe(1000);
      session.close();
    } finally {
      jest.useRealTimers();
    }
  });

  it('treats a refused heartbeat as proof of life and a lost one as a dead channel', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      let reply: 'refuse' | 'drop' = 'refuse';
      const channel = fakeChannel({
        ...hello,
        'connection.ping': () => {
          if (reply === 'drop') return NO_REPLY;
          throw Object.assign(new Error('Too many requests'), {
            data: { reason: 'RESOURCE_EXHAUSTED', message: 'Too many requests' },
          });
        },
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      await jest.advanceTimersByTimeAsync(20_000);
      expect(session.isOpen).toBe(true);

      reply = 'drop';
      await jest.advanceTimersByTimeAsync(80_000);
      expect(session.isOpen).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports a failed record write as transport loss, and a desktop verdict as a failure', async () => {
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
      'agent.commands.get': () => {
        throw Object.assign(new Error('Unknown command'), {
          data: { reason: 'NOT_FOUND', message: 'Unknown command' },
        });
      },
    });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
    await expect(session.request('agent.commands.get', { commandId: 'c1' })).rejects.toMatchObject({
      name: 'RemoteFailureError',
      reason: 'NOT_FOUND',
    });
    const write = channel.write;
    channel.write = async () => {
      throw new Error('socket write failed');
    };
    const error = await session
      .request('agent.commands.get', { commandId: 'c2' })
      .catch((value: unknown) => value);
    expect(error).toBeInstanceOf(RemoteTransportError);
    expect(error).toMatchObject({ kind: 'send-failed', message: 'socket write failed' });
    channel.write = write;
    session.close();
  });

  it('authenticates with the device id only and remembers the desktop grants', async () => {
    const grants = [{ domain: 'agent', grantId: 'g1' }];
    const channel = fakeChannel({
      ...hello,
      'connection.authenticate': (params) => ({
        ...(params as object),
        authorization: { grants },
        accessToken: 'token',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
    });
    const session = await DesktopSession.connect(options({ '192.168.1.2': channel }));
    await expect(session.authenticate('device-1')).resolves.toEqual({ grants });
    expect(session.currentAuthorization).toEqual({ grants });
    session.close();
  });

  it('prevents 1 Hz refresh storms when the phone clock is far ahead of Desktop', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      const grants = [{ domain: 'agent', grantId: 'g1' }];
      let refreshes = 0;
      const channel = fakeChannel({
        ...hello,
        'connection.ping': ({ nonce }: any) => ({
          nonce,
          serverTime: new Date(Date.now() - 15 * 60_000).toISOString(),
        }),
        'connection.authenticate': (params) => ({
          ...(params as object),
          authorization: { grants },
          accessToken: 'token-1',
          // Desktop wall clock is 15 min behind phone clock -> expiresAt appears 5 min in the past!
          expiresAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        }),
        'connection.refresh': () => {
          refreshes++;
          return {
            authorization: { grants },
            accessToken: `token-${refreshes + 1}`,
            expiresAt: new Date(Date.now() - 5 * 60_000).toISOString(),
          };
        },
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      await session.authenticate('device-1');
      await jest.advanceTimersByTimeAsync(10_000);
      expect(refreshes).toBe(0);
      await jest.advanceTimersByTimeAsync(530_000);
      expect(refreshes).toBe(1);
      session.close();
    } finally {
      jest.useRealTimers();
    }
  });

  it('still refreshes before Desktop expiry when the phone clock lags behind Desktop', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      const grants = [{ domain: 'agent', grantId: 'g1' }];
      let refreshes = 0;
      const channel = fakeChannel({
        ...hello,
        'connection.ping': ({ nonce }: any) => ({
          nonce,
          serverTime: new Date(Date.now() + 5 * 60_000).toISOString(),
        }),
        'connection.authenticate': (params) => ({
          ...(params as object),
          authorization: { grants },
          accessToken: 'token-1',
          // Phone clock lags 5 min behind Desktop -> expiresAt appears 15 min in the future!
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        }),
        'connection.refresh': () => {
          refreshes++;
          return {
            authorization: { grants },
            accessToken: `token-${refreshes + 1}`,
            expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          };
        },
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      await session.authenticate('device-1');
      await jest.advanceTimersByTimeAsync(540_000);
      expect(refreshes).toBe(1);
      session.close();
    } finally {
      jest.useRealTimers();
    }
  });

  it('probes half-open sockets quickly and proactively refreshes after OS sleep on refreshIfNeeded', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    try {
      const grants = [{ domain: 'agent', grantId: 'g1' }];
      let refreshes = 0;
      let dropPings = false;
      const channel = fakeChannel({
        ...hello,
        'connection.ping': ({ nonce }: any) =>
          dropPings ? NO_REPLY : { nonce, serverTime: new Date().toISOString() },
        'connection.authenticate': (params) => ({
          ...(params as object),
          authorization: { grants },
          accessToken: 'token-1',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
        'connection.refresh': () => {
          refreshes++;
          return {
            authorization: { grants },
            accessToken: `token-${refreshes + 1}`,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          };
        },
      });
      const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));
      await session.authenticate('device-1');

      // Simulate OS sleep advancing wall clock past refresh threshold without firing timer.
      jest.setSystemTime(Date.now() + 550_000);
      await Promise.all([session.refreshIfNeeded(), session.refreshIfNeeded()]);
      expect(refreshes).toBe(1);

      // Healthy probe keeps socket open; black-holed probe closes socket within 3s (not 80s).
      await expect(session.probe(3_000)).resolves.toBe(true);
      expect(session.isOpen).toBe(true);

      dropPings = true;
      const deadProbe = session.probe(3_000);
      await jest.advanceTimersByTimeAsync(3_000);
      await expect(deadProbe).resolves.toBe(false);
      expect(session.isOpen).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('maps JSON-RPC -32602 on v0.15 additive parameters to UPGRADE_REQUIRED without misclassifying base calls', async () => {
    const channel = fakeChannel({
      'connection.hello': () => ({ ...hello['connection.hello'](), agentFailureVersion: 1 }),
      'agent.sessions.list': () => {
        throw Object.assign(new Error('Invalid params'), { code: -32602 });
      },
      'agent.sessions.create': () => {
        throw Object.assign(new Error('Invalid params'), { code: -32602 });
      },
    });
    const session = await DesktopSession.connect(options({ '10.0.0.1': channel }));

    await expect(session.request('agent.sessions.list', { search: 'hello' })).rejects.toMatchObject(
      { name: 'RemoteFailureError', reason: 'UPGRADE_REQUIRED' },
    );
    await expect(session.request('agent.sessions.list', { inTrash: true })).rejects.toMatchObject({
      name: 'RemoteFailureError',
      reason: 'UPGRADE_REQUIRED',
    });
    await expect(
      session.request('agent.sessions.create', {
        commandId: 'cmd-1',
        agentId: 'a1',
        workspaceId: 'w1',
        effort: { value: 'high' },
      }),
    ).rejects.toMatchObject({ name: 'RemoteFailureError', reason: 'UPGRADE_REQUIRED' });
    await expect(session.request('agent.sessions.list', {})).rejects.toMatchObject({
      name: 'RemoteFailureError',
      reason: 'INTERNAL',
    });
    session.close();
  });
});
