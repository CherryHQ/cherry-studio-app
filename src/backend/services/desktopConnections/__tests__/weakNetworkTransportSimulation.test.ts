import type { RemoteAuthorization } from '@cherrystudio/remote-protocol';
import { connectSecureChannel, type SecureChannel } from '@cherrystudio/remote-transport';
import { AppState, type AppStateStatus } from 'react-native';

import type { DesktopConnectionRow } from '@/backend/data/db/schemas';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import type { KeepAliveCoordinator } from '@/backend/services/keepAlive/KeepAliveCoordinator';

import { DesktopConnectionManager } from '../DesktopConnectionManager';
import type { DiscoveryEvent } from '../DesktopEndpointResolver';
import { DesktopSession } from '../DesktopSession';
import { RemoteConnectionNotificationRuntime } from '../RemoteConnectionNotificationRuntime';
import { openWebSocketStream } from '../remoteSocket';

let mockDiscoveryReceive: (event: DiscoveryEvent) => void;

jest.mock('expo-linking', () => ({ resolveScheme: () => 'cherrystudio-dev' }));
jest.mock('@cherrystudio/remote-transport', () => ({ connectSecureChannel: jest.fn() }));
jest.mock('../remoteCrypto', () => ({ remoteCrypto: {} }));
jest.mock('../remoteSocket', () => ({
  ...jest.requireActual('../remoteSocket'),
  openWebSocketStream: jest.fn(),
}));
jest.mock('../DesktopDiscovery', () => ({
  DesktopDiscovery: class {
    constructor(receive: (event: DiscoveryEvent) => void) {
      mockDiscoveryReceive = receive;
    }
    setActive() {}
    browse() {
      return () => {};
    }
  },
}));
jest.mock('../deviceIdentity', () => ({
  loadDeviceIdentity: jest.fn(async () => new Uint8Array(32)),
}));

const NO_REPLY = Symbol('no-reply');
const grants: RemoteAuthorization['grants'] = [{ domain: 'agent', grantId: 'agent-1' }];

function createFakeChannel(handlers: Record<string, (params: any) => unknown>) {
  const inbox: unknown[] = [];
  const waiters: ((value: unknown) => void)[] = [];
  const deliver = (value: unknown) => {
    const waiter = waiters.shift();
    if (waiter) waiter(value);
    else inbox.push(value);
  };
  const channel: SecureChannel & { closed: boolean } = {
    remoteIdentity: '12D3KooWDesktop',
    protocolVersion: 1,
    offeredVersions: [1],
    closed: false,
    async read() {
      if (inbox.length) return inbox.shift();
      return new Promise((resolve) => waiters.push(resolve));
    },
    async write(value: unknown) {
      const request = value as { id: unknown; method: string; params: unknown };
      const handler = handlers[request.method];
      queueMicrotask(() => {
        const result = handler ? handler(request.params) : undefined;
        if (result === NO_REPLY) return;
        deliver({ jsonrpc: '2.0', id: request.id, result });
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

describe('weak-network transport simulations (real DesktopSession + DesktopConnectionManager)', () => {
  const realSessionConnect = DesktopSession.connect.bind(DesktopSession);
  let connectSpy: jest.SpyInstance;
  let manager: DesktopConnectionManager;
  let appState: (state: AppStateStatus) => void;
  let row: DesktopConnectionRow;
  let updateStatus: jest.Mock;
  let disconnectedIntents: Set<string>;

  beforeEach(async () => {
    jest.clearAllMocks();
    connectSpy = jest
      .spyOn(DesktopSession, 'connect')
      .mockImplementation((options) =>
        realSessionConnect({ ...options, secure: connectSecureChannel }),
      );
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    AppState.currentState = 'active';
    jest.mocked(AppState.addEventListener).mockImplementation((_event, listener) => {
      appState = listener;
      return { remove: jest.fn() };
    });
    jest.mocked(openWebSocketStream).mockImplementation(async () => ({ abort() {} }) as never);
    disconnectedIntents = new Set();
    row = {
      id: 'desktop-1',
      name: 'Studio Desktop',
      alias: null,
      relay: null,
      deviceId: 'device-1',
      desktopIdentity: '12D3KooWDesktop',
      learnedEndpoints: [],
      configuredEndpoints: [{ host: '192.168.1.2', port: 23333, security: 'ws' }],
      grants,
      status: 'paired',
      lastFetchedAt: null,
      createdAt: 1,
      updatedAt: 1,
    };
    updateStatus = jest.fn(async (_id, input) => {
      row = { ...row, ...input };
    });
    manager = new DesktopConnectionManager();
    manager.configure(
      {
        getRow: jest.fn(async () => row),
        updateStatus,
        updateLearnedEndpoints: jest.fn(async (_id, endpoints) => endpoints),
      },
      {
        isDisconnected: (id) => disconnectedIntents.has(id),
        setDisconnected: (id, value) => {
          if (value) disconnectedIntents.add(id);
          else disconnectedIntents.delete(id);
        },
      },
    );
    await manager._doInit();
  });

  afterEach(async () => {
    connectSpy.mockRestore();
    await manager._doStop();
    await manager._doDestroy();
    jest.useRealTimers();
  });

  it('recovers from Wi-Fi to cellular switch in ~4s via socket probe instead of freezing 80s', async () => {
    let blackHoleFirst = false;
    const firstChannel = createFakeChannel({
      'connection.hello': () => ({
        protocolVersion: 1,
        limits: { recordBytes: 65_536 },
        heartbeatMs: 20_000,
      }),
      'connection.authenticate': (params) => ({
        ...params,
        authorization: { grants },
        accessToken: 't1',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
      'connection.ping': ({ nonce }) =>
        blackHoleFirst ? NO_REPLY : { nonce, serverTime: new Date().toISOString() },
    });
    const secondChannel = createFakeChannel({
      'connection.hello': () => ({
        protocolVersion: 1,
        limits: { recordBytes: 65_536 },
        heartbeatMs: 20_000,
      }),
      'connection.authenticate': (params) => ({
        ...params,
        authorization: { grants },
        accessToken: 't2',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
      'connection.ping': ({ nonce }) => ({ nonce, serverTime: new Date().toISOString() }),
    });
    jest
      .mocked(connectSecureChannel)
      .mockResolvedValueOnce(firstChannel)
      .mockResolvedValueOnce(secondChannel);

    const lease = await manager.retain(row.id, 'agent', new AbortController().signal);
    const firstSession = await lease.ready(new AbortController().signal);
    expect(firstSession.isOpen).toBe(true);

    // Wi-Fi drops to 5G: old LAN TCP socket silently black-holes traffic.
    blackHoleFirst = true;
    mockDiscoveryReceive({ type: 'network' });

    // Probe detects dead socket at 3s and reconnects shortly after (~4s total, far below 80s).
    await jest.advanceTimersByTimeAsync(4_500);
    expect(firstSession.isOpen).toBe(false);
    const recovered = await lease.ready(new AbortController().signal);
    expect(recovered).not.toBe(firstSession);
    expect(recovered.isOpen).toBe(true);
    lease.release();
  });

  it('avoids refresh storms and catalog cache wipes under +15 min phone clock skew', async () => {
    let refreshes = 0;
    const channel = createFakeChannel({
      'connection.hello': () => ({
        protocolVersion: 1,
        limits: { recordBytes: 65_536 },
        heartbeatMs: 20_000,
      }),
      'connection.authenticate': (params) => ({
        ...params,
        authorization: { grants },
        accessToken: 't1',
        expiresAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      }),
      'connection.refresh': () => {
        refreshes++;
        return {
          authorization: { grants },
          accessToken: `t-${refreshes + 1}`,
          expiresAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        };
      },
      'connection.ping': ({ nonce }) => ({
        nonce,
        serverTime: new Date(Date.now() - 15 * 60_000).toISOString(),
      }),
    });
    jest.mocked(connectSecureChannel).mockResolvedValueOnce(channel);

    const lease = await manager.retain(row.id, 'agent', new AbortController().signal);
    await lease.ready(new AbortController().signal);
    const initialWrites = updateStatus.mock.calls.length;

    // 10 minutes elapse: exactly 1 timely refresh, ZERO 1 Hz storm, ZERO redundant DB writes.
    await jest.advanceTimersByTimeAsync(600_000);
    expect(refreshes).toBe(1);
    expect(updateStatus).toHaveBeenCalledTimes(initialWrites);
    expect(lease.getSnapshot().status).toBe('ready');
    lease.release();
  });

  it('auto-reconnects after Android foreground-service interruption without persisting user disconnect', async () => {
    let interrupted!: () => void;
    const notifications = jest.fn(async () => {});
    const noticeRuntime = new RemoteConnectionNotificationRuntime(
      manager,
      {
        acquire: (_tag: string, onInterrupt: () => void) => {
          interrupted = onInterrupt;
          return { release: jest.fn() };
        },
      } as unknown as KeepAliveCoordinator,
      {
        connectionNotices: { setRemoteConnections: notifications },
        translate: (key: string) => key,
        subscribeActions: () => () => {},
      } as unknown as BackgroundActivityEnvironment,
    );
    await noticeRuntime._doInit();

    const makeChannel = () =>
      createFakeChannel({
        'connection.hello': () => ({
          protocolVersion: 1,
          limits: { recordBytes: 65_536 },
          heartbeatMs: 20_000,
        }),
        'connection.authenticate': (params) => ({
          ...params,
          authorization: { grants },
          accessToken: 'tok',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
        'connection.ping': ({ nonce }) => ({ nonce, serverTime: new Date().toISOString() }),
      });
    jest
      .mocked(connectSecureChannel)
      .mockResolvedValueOnce(makeChannel())
      .mockResolvedValueOnce(makeChannel());

    const lease = await manager.retain(row.id, 'agent', new AbortController().signal);
    await lease.ready(new AbortController().signal);

    // App goes to background, then Android OS stops foreground service.
    appState('background');
    interrupted();
    expect(disconnectedIntents.has(row.id)).toBe(false);
    expect(lease.getSnapshot()).toEqual({ status: 'suspended' });
    expect(manager.getPersistentConnections()).toEqual([]);

    // User returns to foreground -> auto-reconnects seamlessly!
    appState('active');
    const reconnected = await lease.ready(new AbortController().signal);
    expect(reconnected.isOpen).toBe(true);
    expect(manager.getPersistentConnections()).toHaveLength(1);

    lease.release();
    await noticeRuntime._doStop();
  });
});
