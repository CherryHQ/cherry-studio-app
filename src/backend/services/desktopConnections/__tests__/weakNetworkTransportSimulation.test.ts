import type { RemoteAuthorization } from '@cherrystudio/remote-protocol';
import { connectSecureChannel, type SecureChannel } from '@cherrystudio/remote-transport';
import { AppState, type AppStateStatus } from 'react-native';

import type { DesktopConnectionRow } from '@/backend/data/db/schemas';

import { DesktopConnectionManager } from '../DesktopConnectionManager';
import { DesktopSession } from '../DesktopSession';
import { openWebSocketStream } from '../remoteSocket';

jest.mock('expo-linking', () => ({ resolveScheme: () => 'cherrystudio-dev' }));
jest.mock('@cherrystudio/remote-transport', () => ({ connectSecureChannel: jest.fn() }));
jest.mock('../remoteCrypto', () => ({ remoteCrypto: {} }));
jest.mock('../remoteSocket', () => ({
  ...jest.requireActual('../remoteSocket'),
  openWebSocketStream: jest.fn(),
}));
jest.mock('../DesktopDiscovery', () => ({
  DesktopDiscovery: class {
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

describe('weak-network transport integration (DesktopSession + DesktopConnectionManager)', () => {
  const realSessionConnect = DesktopSession.connect.bind(DesktopSession);
  let connectSpy: jest.SpyInstance;
  let manager: DesktopConnectionManager;
  let appState: (state: AppStateStatus) => void;
  const signal = () => new AbortController().signal;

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
    const row: DesktopConnectionRow = {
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
    manager = new DesktopConnectionManager();
    manager.configure({
      getRow: jest.fn(async () => row),
      updateStatus: jest.fn(async () => undefined),
      updateLearnedEndpoints: jest.fn(async () => row.learnedEndpoints),
    });
    await manager._doInit();
  });

  afterEach(async () => {
    await manager._doStop();
    await manager._doDestroy();
    connectSpy.mockRestore();
    jest.useRealTimers();
  });

  it('detects a dead socket on foreground resume via real ping probe and reconnects cleanly', async () => {
    let pingDead = false;
    let connections = 0;
    const makeChannel = () => {
      connections++;
      const current = connections;
      return createFakeChannel({
        'connection.hello': () => ({
          protocolVersion: 1,
          agentFailureVersion: 1,
          limits: {},
          heartbeatMs: 20_000,
        }),
        'connection.authenticate': () => ({
          authorization: { grants },
          accessToken: `tok-${current}`,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          deviceId: 'device-1',
        }),
        'connection.ping': () =>
          current === 1 && pingDead ? NO_REPLY : { serverTime: new Date().toISOString() },
      });
    };
    jest.mocked(connectSecureChannel).mockImplementation(async () => makeChannel());

    const lease = await manager.retain('desktop-1', 'agent', signal());
    const first = await lease.ready(signal());
    expect(connections).toBe(1);

    appState('background');
    pingDead = true;
    appState('active');
    await jest.advanceTimersByTimeAsync(4_000);
    await jest.advanceTimersByTimeAsync(1_200);

    const recovered = await lease.ready(signal());
    expect(recovered).not.toBe(first);
    expect(connections).toBeGreaterThanOrEqual(2);
    lease.release();
  });
});
