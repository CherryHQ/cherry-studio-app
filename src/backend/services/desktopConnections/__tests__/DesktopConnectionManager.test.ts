import { connectRelayStream } from '@cherrystudio/relay-client';
import { directEndpointUrl, type RemoteAuthorization } from '@cherrystudio/remote-protocol';
import { AppState, type AppStateStatus } from 'react-native';

import type { DesktopConnectionRow } from '@/backend/data/db/schemas';
import { RelayAdmissionError } from '@/shared/contracts/relayAdmission';
import type { DesktopConnectionFailure } from '@/shared/data/api/schemas/desktopConnections';

import type { DiscoveryEvent } from '../../../../../modules/remote-discovery';
import { DesktopConnectionManager } from '../DesktopConnectionManager';
import { DesktopSession, RemoteFailureError } from '../DesktopSession';
import { WebSocketOpeningError } from '../remoteErrors';
import { openWebSocketStream } from '../remoteSocket';

let mockDiscoveryReceive: (event: DiscoveryEvent) => void;
const mockDiscoverySetActive = jest.fn();
const relayAccessListeners = new Set<() => void>();
const subscribeRelayAccess = (listener: () => void) => {
  relayAccessListeners.add(listener);
  return () => {
    relayAccessListeners.delete(listener);
  };
};
const changeRelayAccess = () => {
  for (const listener of relayAccessListeners) listener();
};

jest.mock('@cherrystudio/relay-client', () => ({ connectRelayStream: jest.fn() }));
jest.mock('../relaySocket', () => ({ createRelaySocket: jest.fn() }));
jest.mock('@cherrystudio/remote-transport', () => ({}));
jest.mock('../remoteSocket', () => ({ openWebSocketStream: jest.fn() }));
jest.mock('../DesktopDiscovery', () => ({
  DesktopDiscovery: class {
    constructor(receive: (event: DiscoveryEvent) => void) {
      mockDiscoveryReceive = receive;
    }
    setActive(active: boolean) {
      mockDiscoverySetActive(active);
    }
    browse() {
      return () => {};
    }
  },
}));
jest.mock('../deviceIdentity', () => ({
  loadDeviceIdentity: jest.fn(async () => new Uint8Array(32)),
}));
jest.mock('../DesktopSession', () => ({
  ...jest.requireActual('../DesktopSession'),
  DesktopSession: { connect: jest.fn() },
}));

const grants: RemoteAuthorization['grants'] = [
  { domain: 'configuration', grantId: 'config-1' },
  { domain: 'agent', grantId: 'agent-1' },
];
const original: DesktopConnectionRow = {
  id: 'desktop-1',
  name: 'Desktop',
  alias: null,
  relay: null,
  deviceId: 'device-1',
  desktopIdentity: 'peer1',
  learnedEndpoints: [],
  configuredEndpoints: [{ host: '192.168.1.2', port: 23333, security: 'ws' as const }],
  grants,
  status: 'paired',
  lastFetchedAt: null,
  createdAt: 1,
  updatedAt: 1,
};
const signal = () => new AbortController().signal;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function session(authorization = { grants }) {
  const done = deferred<void>();
  const listeners = new Set<(value: RemoteAuthorization) => void>();
  const channel = {
    isOpen: true,
    done: done.promise,
    currentAuthorization: authorization,
    authenticate: jest.fn(async () => authorization),
    onAuthorization: (listener: (value: RemoteAuthorization) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: jest.fn(() => {
      channel.isOpen = false;
      done.resolve();
    }),
    refresh: (value: RemoteAuthorization) => {
      channel.currentAuthorization = value;
      for (const listener of listeners) listener(value);
    },
  };
  return channel;
}

describe('DesktopConnectionManager ownership', () => {
  let manager: DesktopConnectionManager;
  let row: DesktopConnectionRow;
  let appState: (state: AppStateStatus) => void;
  const connect = jest.mocked(DesktopSession.connect);
  let store: { getRow: jest.Mock; updateStatus: jest.Mock; updateLearnedEndpoints: jest.Mock };
  beforeEach(async () => {
    jest.resetAllMocks();
    relayAccessListeners.clear();
    jest.mocked(openWebSocketStream).mockImplementation(async () => ({ abort() {} }) as never);
    jest.useFakeTimers();
    AppState.currentState = 'active';
    jest.mocked(AppState.addEventListener).mockImplementation((_event, listener) => {
      appState = listener;
      return { remove: jest.fn() };
    });
    row = { ...original, configuredEndpoints: [...original.configuredEndpoints] };
    store = {
      getRow: jest.fn(async () => row),
      updateLearnedEndpoints: jest.fn(async (_id, endpoints, expected, signal) => {
        signal.throwIfAborted();
        if (row.deviceId !== expected.deviceId) throw new Error('Pairing replaced');
        row = { ...row, learnedEndpoints: endpoints };
        return endpoints;
      }),
      updateStatus: jest.fn(async (_id, input, signal, expected) => {
        signal.throwIfAborted();
        if (
          expected &&
          (row.deviceId !== expected.deviceId ||
            row.desktopIdentity !== expected.desktopIdentity ||
            JSON.stringify(row.grants) !== JSON.stringify(expected.grants))
        )
          throw new Error('Pairing replaced');
        row = { ...row, ...input };
      }),
    };
    manager = new DesktopConnectionManager();
    manager.configure(store);
    await manager._doInit();
  });
  afterEach(async () => {
    await manager._doStop();
    await manager._doDestroy();
    jest.useRealTimers();
  });

  it('falls back to Relay after a failed direct route and keeps the pinned identity and authorization', async () => {
    row.relay = { origin: 'https://relay.example.com', targetId: 'a'.repeat(64) };
    jest.mocked(openWebSocketStream).mockRejectedValue(new Error('offline'));
    const stream = { abort: jest.fn() };
    jest.mocked(connectRelayStream).mockResolvedValue(stream as never);
    const connected = session();
    connect.mockResolvedValue(connected as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).resolves.toBe(connected);
    expect(connectRelayStream).toHaveBeenCalledWith(
      row.relay.targetId,
      expect.objectContaining({ origin: row.relay.origin }),
    );
    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining({ stream, desktopIdentity: row.desktopIdentity }),
    );
    expect(connected.authenticate).toHaveBeenCalledWith(row.deviceId, expect.any(AbortSignal));
    lease.release();
  });

  it('reserves Relay time when a direct socket never opens', async () => {
    row.relay = { origin: 'https://relay.example.com', targetId: 'a'.repeat(64) };
    let directSignal!: AbortSignal;
    jest.mocked(openWebSocketStream).mockImplementation((_url, signal) => {
      directSignal = signal;
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      );
    });
    jest.mocked(connectRelayStream).mockResolvedValue({ abort: jest.fn() } as never);
    const connected = session();
    connect.mockResolvedValue(connected as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await jest.advanceTimersByTimeAsync(5000);
    expect(directSignal.aborted).toBe(true);
    await expect(lease.ready(signal())).resolves.toBe(connected);
    expect(connectRelayStream).toHaveBeenCalledTimes(1);
    lease.release();
  });

  it('does not wait for discovery before a Relay-only dial and aborts it on background suspension', async () => {
    row.configuredEndpoints = [];
    row.relay = { origin: 'https://relay.example.com', targetId: 'a'.repeat(64) };
    let relaySignal!: AbortSignal;
    jest.mocked(connectRelayStream).mockImplementation((_target, options) => {
      relaySignal = options.signal;
      return new Promise((_resolve, reject) =>
        options.signal.addEventListener('abort', () => reject(options.signal.reason)),
      );
    });
    const lease = await manager.retain(row.id, 'configuration', signal());
    await jest.advanceTimersByTimeAsync(0);
    expect(connectRelayStream).toHaveBeenCalledTimes(1);
    expect(openWebSocketStream).not.toHaveBeenCalled();
    appState('background');
    expect(relaySignal.aborted).toBe(true);
    expect(lease.getSnapshot().status).toBe('suspended');
    lease.release();
  });

  it.each([0, 5000])(
    'recovers through late LAN discovery after Relay admission fails with %i ms spent on a stale address',
    async (directDelay) => {
      row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
      jest
        .mocked(openWebSocketStream)
        .mockImplementationOnce((_url, attemptSignal) =>
          directDelay === 0
            ? Promise.reject(new Error('Stale address'))
            : new Promise((_resolve, reject) =>
                attemptSignal.addEventListener('abort', () => reject(attemptSignal.reason)),
              ),
        );
      const getGrant = jest
        .fn()
        .mockRejectedValue(new RelayAdmissionError('relay-sign-in-required'));
      manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
      const lease = await manager.retain(row.id, 'agent', signal());
      await jest.advanceTimersByTimeAsync(directDelay);
      expect(getGrant).toHaveBeenCalledTimes(1);
      expect(lease.getSnapshot().status).toBe('connecting');

      await jest.advanceTimersByTimeAsync(1000);
      const connected = session();
      const handshake = deferred<typeof connected>();
      connect.mockReturnValueOnce(handshake.promise as never);
      mockDiscoveryReceive({
        type: 'service',
        id: 'desktop.local',
        txt: { v: '1', identity: row.desktopIdentity },
        hosts: ['10.0.0.2'],
        port: 23333,
      });
      await jest.advanceTimersByTimeAsync(20);
      const handshakeSignal = connect.mock.lastCall?.[0].signal;
      handshake.resolve(connected);
      await expect(lease.ready(signal())).resolves.toBe(connected);
      expect(openWebSocketStream).toHaveBeenLastCalledWith(
        directEndpointUrl({ host: '10.0.0.2', port: 23333, security: 'ws' }),
        expect.any(AbortSignal),
      );
      expect(handshakeSignal?.aborted).toBe(false);
      expect(connected.authenticate).toHaveBeenCalledWith(row.deviceId, expect.any(AbortSignal));
      expect(getGrant).toHaveBeenCalledTimes(1);
      expect(row.status).toBe('paired');
      lease.release();
    },
  );

  it('cancels LAN discovery after Relay admission fails when the lease is suspended', async () => {
    row.configuredEndpoints = [];
    row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
    const getGrant = jest.fn().mockRejectedValue(new RelayAdmissionError('relay-sign-in-required'));
    manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
    const lease = await manager.retain(row.id, 'configuration', signal());
    await jest.advanceTimersByTimeAsync(0);
    expect(lease.getSnapshot().status).toBe('connecting');
    appState('background');
    await jest.advanceTimersByTimeAsync(15_000);
    expect(lease.getSnapshot()).toEqual({ status: 'suspended' });
    expect(getGrant).toHaveBeenCalledTimes(1);
    expect(openWebSocketStream).not.toHaveBeenCalled();
    lease.release();
  });

  it.each([0, 20_000])(
    'retries blocked Relay admission when Cloud changes at %i ms',
    async (changeAfterMs) => {
      row.configuredEndpoints = [];
      row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
      const getGrant = jest
        .fn()
        .mockRejectedValueOnce(new RelayAdmissionError('relay-sign-in-required'))
        .mockResolvedValueOnce({ value: 'granted.signature', signal: signal() });
      manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
      expect(relayAccessListeners.size).toBe(0);
      const lease = await manager.retain(row.id, 'agent', signal());
      await jest.advanceTimersByTimeAsync(changeAfterMs);
      expect(getGrant).toHaveBeenCalledTimes(1);
      expect(relayAccessListeners.size).toBe(1);
      const connected = session();
      jest.mocked(connectRelayStream).mockResolvedValue({ abort() {} } as never);
      connect.mockResolvedValueOnce(connected as never);
      changeRelayAccess();
      await jest.advanceTimersByTimeAsync(15_000);
      await expect(lease.ready(signal())).resolves.toBe(connected);
      expect(getGrant).toHaveBeenCalledTimes(2);
      changeRelayAccess();
      await jest.advanceTimersByTimeAsync(0);
      expect(connected.close).not.toHaveBeenCalled();
      expect(getGrant).toHaveBeenCalledTimes(2);
      lease.release();
      await manager._doStop();
      expect(relayAccessListeners.size).toBe(0);
    },
  );

  it('does not undo manual disconnect when Cloud access changes', async () => {
    row.configuredEndpoints = [];
    row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
    const getGrant = jest.fn().mockRejectedValue(new RelayAdmissionError('relay-region-mismatch'));
    manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
    const lease = await manager.retain(row.id, 'agent', signal());
    await jest.advanceTimersByTimeAsync(15_000);
    manager.disconnect(row.id);
    changeRelayAccess();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(getGrant).toHaveBeenCalledTimes(1);
    expect(lease.getSnapshot()).toEqual({ status: 'suspended', reason: 'disconnected' });
    lease.release();
  });

  it('reports an official Relay entitlement denial after the discovery deadline and waits for a manual retry', async () => {
    row.configuredEndpoints = [];
    row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
    const getGrant = jest
      .fn()
      .mockRejectedValueOnce(new RelayAdmissionError('relay-entitlement-required'))
      .mockResolvedValueOnce({ value: 'granted.signature', signal: signal() });
    manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
    const lease = await manager.retain(row.id, 'agent', signal());

    const ready = expect(lease.ready(signal())).rejects.toMatchObject({
      reason: 'relay-entitlement-required',
    });
    await jest.advanceTimersByTimeAsync(15_000);
    await ready;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(lease.getSnapshot()).toMatchObject({
      status: 'offline',
      reason: 'relay-entitlement-required',
    });
    expect(getGrant).toHaveBeenCalledTimes(1);
    expect(connectRelayStream).not.toHaveBeenCalled();

    const channel = session();
    jest.mocked(connectRelayStream).mockResolvedValueOnce({ abort: jest.fn() } as never);
    connect.mockResolvedValueOnce(channel as never);
    manager.reconnect(row.id);
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(jest.mocked(connectRelayStream).mock.calls[0][1].accessGrant).toBe('granted.signature');
  });

  it('treats revoked authorization as terminal without falling back to Relay', async () => {
    row.relay = { origin: 'https://relay.example.com', targetId: 'a'.repeat(64) };
    const connected = session();
    connected.authenticate.mockRejectedValue(
      new RemoteFailureError({ reason: 'UNAUTHENTICATED', message: 'Revoked' }),
    );
    connect.mockResolvedValue(connected as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({ reason: 'UNAUTHENTICATED' });
    expect(connectRelayStream).not.toHaveBeenCalled();
    expect(row.status).toBe('needs-repair');
    lease.release();
  });

  it('keeps discovery idle until a retained desktop or temporary dial needs it', async () => {
    expect(mockDiscoverySetActive).not.toHaveBeenCalledWith(true);

    const first = session();
    connect.mockResolvedValueOnce(first as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    expect(mockDiscoverySetActive).toHaveBeenLastCalledWith(true);
    await lease.ready(signal());
    lease.release();
    expect(mockDiscoverySetActive).toHaveBeenLastCalledWith(false);

    const pairing = session();
    const dial = deferred<typeof pairing>();
    connect.mockReturnValueOnce(dial.promise as never);
    const temporary = manager.connectTemporary(
      { endpoints: row.configuredEndpoints, desktopIdentity: row.desktopIdentity },
      signal(),
    );
    expect(mockDiscoverySetActive).toHaveBeenLastCalledWith(true);
    dial.resolve(pairing);
    const connected = await temporary;
    expect(mockDiscoverySetActive).toHaveBeenLastCalledWith(false);
    connected.close();
  });

  it('reconnects over a synced VPN address after network changes clear QR hints', async () => {
    const vpn = { host: '100.64.0.2', port: 23333, security: 'ws' as const };
    row.configuredEndpoints = [];
    manager.seedLocation(row.id, row.desktopIdentity, original.configuredEndpoints);
    const first = Object.assign(session(), {
      connectionEndpointsVersion: 1,
      request: async () => ({ desktopIdentity: row.desktopIdentity, endpoints: [vpn] }),
    });
    connect.mockResolvedValueOnce(first as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).resolves.toBe(first);
    await jest.advanceTimersByTimeAsync(0);
    expect(row.learnedEndpoints).toEqual([vpn]);
    const next = session();
    connect.mockResolvedValueOnce(next as never);
    first.close();
    await jest.advanceTimersByTimeAsync(0);
    mockDiscoveryReceive({ type: 'network' });
    await jest.advanceTimersByTimeAsync(0);
    await expect(lease.ready(signal())).resolves.toBe(next);
    expect(jest.mocked(openWebSocketStream).mock.calls.map(([url]) => url)).toEqual([
      'ws://192.168.1.2:23333/v1/remote/connect',
      'ws://100.64.0.2:23333/v1/remote/connect',
    ]);
    expect(row.grants).toEqual(grants);
  });

  it('loads synced addresses on a fresh manager without discovery or another pairing', async () => {
    const vpn = { host: 'fd7a:115c:a1e0::2', port: 23333, security: 'ws' as const };
    row.configuredEndpoints = [];
    row.learnedEndpoints = [vpn];
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(jest.mocked(openWebSocketStream).mock.calls.map(([url]) => url)).toEqual([
      'ws://[fd7a:115c:a1e0::2]:23333/v1/remote/connect',
    ]);
    expect(row.learnedEndpoints).toEqual([vpn]);
  });

  it.each(['request failure', 'wrong identity'])(
    'keeps a healthy connection and saved routes after sync %s',
    async (failure) => {
      const vpn = { host: '100.64.0.2', port: 23333, security: 'ws' as const };
      row.learnedEndpoints = [vpn];
      const channel = Object.assign(session(), {
        connectionEndpointsVersion: 1,
        request: async () => {
          if (failure === 'request failure') throw new Error('Address query failed');
          return { desktopIdentity: 'other-desktop', endpoints: [] };
        },
      });
      connect.mockResolvedValueOnce(channel as never);
      const lease = await manager.retain(row.id, 'agent', signal());
      await expect(lease.ready(signal())).resolves.toBe(channel);
      await jest.advanceTimersByTimeAsync(0);
      expect(channel.isOpen).toBe(true);
      expect(lease.getSnapshot().status).toBe('ready');
      expect(row.learnedEndpoints).toEqual([vpn]);
      expect(row.status).toBe('paired');
    },
  );

  it('does not save an address response from a closed session', async () => {
    const reply = deferred<{
      desktopIdentity: string;
      endpoints: typeof original.configuredEndpoints;
    }>();
    const channel = Object.assign(session(), {
      connectionEndpointsVersion: 1,
      request: () => reply.promise,
    });
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    channel.close();
    await jest.advanceTimersByTimeAsync(0);
    reply.resolve({
      desktopIdentity: row.desktopIdentity,
      endpoints: original.configuredEndpoints,
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(row.learnedEndpoints).toEqual([]);
  });

  it('retries learned routes when discovery is unavailable instead of waiting for another scan', async () => {
    row.configuredEndpoints = [];
    row.learnedEndpoints = [{ host: '100.64.0.2', port: 23333, security: 'ws' }];
    mockDiscoveryReceive({ type: 'unavailable' });
    jest.mocked(openWebSocketStream).mockRejectedValueOnce(new Error('Network unavailable'));
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({ reason: 'unreachable' });
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(jest.mocked(openWebSocketStream).mock.calls.map(([url]) => url)).toEqual([
      'ws://100.64.0.2:23333/v1/remote/connect',
      'ws://100.64.0.2:23333/v1/remote/connect',
    ]);
  });

  it('preserves each opening failure for waiting and already-offline lease consumers', async () => {
    row.configuredEndpoints.push({ host: '192.168.1.3', port: 24444, security: 'ws' });
    mockDiscoveryReceive({ type: 'unavailable' });
    const failures: DesktopConnectionFailure[] = [
      {
        address: directEndpointUrl(row.configuredEndpoints[0]),
        kind: 'websocket',
        closeCode: 1006,
        message: "Expected HTTP 101 response but was '403 Forbidden'",
      },
      { address: directEndpointUrl(row.configuredEndpoints[1]), kind: 'timeout' },
    ];
    for (const failure of failures)
      jest.mocked(openWebSocketStream).mockRejectedValueOnce(new WebSocketOpeningError(failure));
    const lease = await manager.retain(row.id, 'configuration', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({
      reason: 'unreachable',
      connectionFailures: failures,
    });
    expect(lease.getSnapshot().status).toBe('offline');
    await expect(lease.ready(signal())).rejects.toMatchObject({ connectionFailures: failures });
  });

  it('clears opening failures after recovery before a later channel close', async () => {
    mockDiscoveryReceive({ type: 'unavailable' });
    const failure: DesktopConnectionFailure = {
      address: directEndpointUrl(row.configuredEndpoints[0]),
      kind: 'timeout',
    };
    jest.mocked(openWebSocketStream).mockRejectedValueOnce(new WebSocketOpeningError(failure));
    const lease = await manager.retain(row.id, 'configuration', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({ connectionFailures: [failure] });

    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(lease.ready(signal())).resolves.toBe(channel);
    channel.close();
    await jest.advanceTimersByTimeAsync(0);
    await expect(lease.ready(signal())).rejects.toMatchObject({ connectionFailures: [] });
  });

  it.each(['disconnect', 'background'] as const)(
    'clears opening failures when a lease is suspended by %s',
    async (action) => {
      mockDiscoveryReceive({ type: 'unavailable' });
      const failure: DesktopConnectionFailure = {
        address: directEndpointUrl(row.configuredEndpoints[0]),
        kind: 'timeout',
      };
      jest.mocked(openWebSocketStream).mockRejectedValueOnce(new WebSocketOpeningError(failure));
      const lease = await manager.retain(row.id, 'configuration', signal());
      await expect(lease.ready(signal())).rejects.toMatchObject({ connectionFailures: [failure] });

      if (action === 'disconnect') manager.disconnect(row.id);
      else appState('background');
      expect(lease.getSnapshot().status).toBe('suspended');
      await expect(lease.ready(signal())).rejects.toMatchObject({ connectionFailures: [] });
    },
  );

  it('reports missing addresses immediately when discovery is unavailable and waits for a new route', async () => {
    row.configuredEndpoints = [];
    mockDiscoveryReceive({ type: 'unavailable' });
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({ reason: 'discovery-unavailable' });
    expect(lease.getSnapshot()).toEqual({ status: 'offline', reason: 'discovery-unavailable' });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(lease.getSnapshot()).toEqual({ status: 'offline', reason: 'discovery-unavailable' });
    expect(openWebSocketStream).not.toHaveBeenCalled();

    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    row.configuredEndpoints = [{ host: '100.64.0.2', port: 23333, security: 'ws' }];
    await manager.refreshEndpoints(row.id);
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(openWebSocketStream).toHaveBeenCalledWith(
      directEndpointUrl(row.configuredEndpoints[0]),
      expect.any(AbortSignal),
    );
  });

  it('retains a missing-address reason during bounded discovery retries and recovers from a new hint', async () => {
    row.configuredEndpoints = [];
    const lease = await manager.retain(row.id, 'agent', signal());
    const ready = expect(lease.ready(signal())).rejects.toMatchObject({ reason: 'no-location' });
    await jest.advanceTimersByTimeAsync(15_000);
    await ready;
    await jest.advanceTimersByTimeAsync(1_000);
    expect(lease.getSnapshot()).toEqual({ status: 'connecting', reason: 'no-location' });

    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    manager.seedLocation(row.id, row.desktopIdentity, [original.configuredEndpoints[0]]);
    await expect(lease.ready(signal())).resolves.toBe(channel);
  });

  it('wakes a missing-address connection when automatic discovery recovers', async () => {
    row.configuredEndpoints = [];
    mockDiscoveryReceive({ type: 'unavailable' });
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({ reason: 'discovery-unavailable' });
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    mockDiscoveryReceive({
      type: 'service',
      id: 'desktop.local',
      txt: { v: '1', identity: row.desktopIdentity },
      hosts: ['10.0.0.2'],
      port: 23333,
    });
    await expect(lease.ready(signal())).resolves.toBe(channel);
  });

  it('allows bounded discovery again after a foreground transition from an unavailable network', async () => {
    row.configuredEndpoints = [];
    mockDiscoveryReceive({ type: 'unavailable' });
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).rejects.toMatchObject({ reason: 'discovery-unavailable' });
    appState('background');
    appState('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(lease.getSnapshot().status).toBe('connecting');
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    mockDiscoveryReceive({
      type: 'service',
      id: 'desktop.local',
      txt: { v: '1', identity: row.desktopIdentity },
      hosts: ['10.0.0.2'],
      port: 23333,
    });
    await expect(lease.ready(signal())).resolves.toBe(channel);
  });

  it.each([
    { host: '100.64.0.2', port: 24444, security: 'ws' as const },
    { host: 'fd00::2', port: 24444, security: 'ws' as const },
    { host: 'desktop.example', port: 443, security: 'wss' as const },
  ])(
    'tests $host independently of a healthy channel and authenticates the paired identity',
    async (endpoint) => {
      const active = session();
      const checked = session();
      connect.mockResolvedValueOnce(active as never).mockResolvedValueOnce(checked as never);
      const lease = await manager.retain(row.id, 'agent', signal());
      await lease.ready(signal());
      await manager.testEndpoint(row.id, endpoint, signal());
      expect(openWebSocketStream).toHaveBeenLastCalledWith(
        directEndpointUrl(endpoint),
        expect.any(AbortSignal),
      );
      expect(connect).toHaveBeenLastCalledWith(
        expect.objectContaining({
          address: endpoint.host,
          desktopIdentity: row.desktopIdentity,
        }),
      );
      expect(checked.authenticate).toHaveBeenCalledWith(row.deviceId, expect.any(AbortSignal));
      expect(checked.close).toHaveBeenCalled();
      expect(active.close).not.toHaveBeenCalled();
      expect(lease.getSnapshot().status).toBe('ready');
      expect(row.configuredEndpoints).toEqual(original.configuredEndpoints);
    },
  );

  it('does not report a tested address as connected when pairing authentication fails', async () => {
    const checked = session();
    checked.authenticate.mockRejectedValueOnce(
      new RemoteFailureError({ reason: 'UNAUTHENTICATED', message: 'Unknown phone' }),
    );
    connect.mockResolvedValueOnce(checked as never);
    await expect(
      manager.testEndpoint(row.id, original.configuredEndpoints[0], signal()),
    ).rejects.toMatchObject({ reason: 'UNAUTHENTICATED' });
    expect(checked.close).toHaveBeenCalled();
    expect(store.updateStatus).not.toHaveBeenCalled();
  });

  it('bounds an endpoint check that never completes its handshake', async () => {
    connect.mockImplementationOnce(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    const failed = expect(
      manager.testEndpoint(row.id, original.configuredEndpoints[0], signal()),
    ).rejects.toMatchObject({ reason: 'unreachable' });
    await jest.advanceTimersByTimeAsync(6_000);
    await failed;
  });

  it('does not reuse a healthy route when the requested address fails to open', async () => {
    const active = session();
    connect.mockResolvedValueOnce(active as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    jest.mocked(openWebSocketStream).mockRejectedValueOnce(new Error('Address unreachable'));
    await expect(
      manager.testEndpoint(row.id, { host: '100.64.0.2', port: 24444, security: 'ws' }, signal()),
    ).rejects.toMatchObject({ reason: 'unreachable' });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(active.close).not.toHaveBeenCalled();
    expect(lease.getSnapshot().status).toBe('ready');
  });

  it('rejects a check closed by backgrounding before its final pairing read completes', async () => {
    const checked = session();
    const latest = deferred<DesktopConnectionRow>();
    store.getRow.mockResolvedValueOnce(row).mockImplementationOnce(() => latest.promise);
    connect.mockResolvedValueOnce(checked as never);
    const failed = expect(
      manager.testEndpoint(row.id, original.configuredEndpoints[0], signal()),
    ).rejects.toMatchObject({ reason: 'unreachable' });
    await jest.advanceTimersByTimeAsync(0);
    appState('background');
    latest.resolve(row);
    await failed;
    expect(checked.close).toHaveBeenCalled();
  });

  it('keeps channels and pairing checks through iOS inactive overlays', async () => {
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());

    const checked = session();
    const latest = deferred<DesktopConnectionRow>();
    store.getRow.mockResolvedValueOnce(row).mockImplementationOnce(() => latest.promise);
    connect.mockResolvedValueOnce(checked as never);
    const check = manager.testEndpoint(row.id, original.configuredEndpoints[0], signal());
    await jest.advanceTimersByTimeAsync(0);
    appState('inactive');
    latest.resolve(row);
    await expect(check).resolves.toBeUndefined();
    await jest.advanceTimersByTimeAsync(30_000);
    appState('active');

    expect(channel.close).not.toHaveBeenCalled();
    expect(agent.getSnapshot().status).toBe('ready');
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it.each(['inactive', 'background', 'unknown'] as const)(
    'connects after becoming active between construction in %s and initialization',
    async (initialState) => {
      await manager._doStop();
      await manager._doDestroy();
      AppState.currentState = initialState;
      manager = new DesktopConnectionManager();
      manager.configure(store);
      // Native AppState updates before the manager subscribes, without a later change event.
      AppState.currentState = 'active';
      await manager._doInit();

      const channel = session();
      connect.mockResolvedValueOnce(channel as never);
      const lease = await manager.retain(row.id, 'agent', signal());
      await expect(lease.ready(signal())).resolves.toBe(channel);
      expect(lease.getSnapshot().status).toBe('ready');
    },
  );

  it('waits for foreground when backgrounded between construction and initialization', async () => {
    await manager._doStop();
    await manager._doDestroy();
    manager = new DesktopConnectionManager();
    manager.configure(store);
    AppState.currentState = 'background';
    await manager._doInit();

    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    expect(lease.getSnapshot().status).toBe('suspended');
    await jest.advanceTimersByTimeAsync(30_000);
    expect(connect).not.toHaveBeenCalled();
    appState('active');
    await expect(lease.ready(signal())).resolves.toBe(channel);
  });

  it('continues past a wrong Noise peer without changing grants or retiring the stable lease', async () => {
    row.configuredEndpoints.push({ host: '192.168.1.3', port: 24444, security: 'ws' });
    connect.mockRejectedValueOnce(
      Object.assign(new Error('Wrong desktop'), { name: 'UnexpectedPeerError' }),
    );
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    const scope = lease.scope;
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(lease.scope).toBe(scope);
    expect(lease.signal.aborted).toBe(false);
    expect(row.status).toBe('paired');
    expect(row.grants).toEqual(grants);
    expect(jest.mocked(openWebSocketStream).mock.calls.map(([url]) => url)).toEqual([
      'ws://192.168.1.2:23333/v1/remote/connect',
      'ws://192.168.1.3:24444/v1/remote/connect',
    ]);
  });

  it('closes a late socket after the final lease is released without waiting for idle grace', async () => {
    const opening = deferred<Awaited<ReturnType<typeof openWebSocketStream>>>();
    jest.mocked(openWebSocketStream).mockReturnValueOnce(opening.promise);
    const lease = await manager.retain(row.id, 'agent', signal());
    await jest.advanceTimersByTimeAsync(0);
    const dialSignal = jest.mocked(openWebSocketStream).mock.calls[0][1];
    lease.release();
    expect(dialSignal.aborted).toBe(true);
    let aborted = false;
    opening.resolve({
      abort() {
        aborted = true;
      },
    } as never);
    await jest.advanceTimersByTimeAsync(0);
    expect(aborted).toBe(true);
    expect(connect).not.toHaveBeenCalled();
  });

  it('uses a fresh QR location for the existing binding without another pairing handshake', async () => {
    row.configuredEndpoints = [];
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    const scope = lease.scope;
    await jest.advanceTimersByTimeAsync(0);
    manager.seedLocation(row.id, row.desktopIdentity, [
      { host: '10.2.0.4', port: 24444, security: 'ws' },
    ]);
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(lease.scope).toBe(scope);
    expect(row.deviceId).toBe('device-1');
    expect(row.grants).toEqual(grants);
  });

  it('keeps a healthy channel and business scope through network changes', async () => {
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    const scope = lease.scope;
    mockDiscoveryReceive({ type: 'network' });
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(channel.isOpen).toBe(true);
    expect(lease.scope).toBe(scope);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('cancels a dial from the old network and reconnects without retiring the lease', async () => {
    const channel = session();
    connect.mockImplementationOnce(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    const scope = lease.scope;
    await jest.advanceTimersByTimeAsync(0);
    const firstSignal = connect.mock.calls[0][0].signal;
    mockDiscoveryReceive({ type: 'network' });
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(firstSignal.aborted).toBe(true);
    expect(lease.scope).toBe(scope);
    expect(lease.signal.aborted).toBe(false);
  });

  it('publishes binding invalidation with no active lease and scopes authorization changes by domain', async () => {
    const invalidated = jest.fn();
    const unsubscribe = manager.subscribeInvalidation(invalidated);
    manager.invalidate(row.id, 'removed');
    expect(invalidated).toHaveBeenLastCalledWith({ connectionId: row.id });
    await manager.revoke(row.id, 'configuration', 'config-1');
    expect(invalidated).toHaveBeenLastCalledWith({
      connectionId: row.id,
      domain: 'configuration',
      grantId: 'config-1',
    });
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    invalidated.mockClear();
    channel.refresh({ grants: [grants[0]] });
    await jest.advanceTimersByTimeAsync(0);
    expect(invalidated).toHaveBeenCalledWith({
      connectionId: row.id,
      domain: 'agent',
      grantId: 'agent-1',
    });
    expect(lease.getSnapshot().status).toBe('retired');
    unsubscribe();
  });

  it('does not dial at startup and shares a channel without cancelling another domain on release', async () => {
    expect(connect).not.toHaveBeenCalled();
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const [agent, config] = await Promise.all([
      manager.retain(row.id, 'agent', signal()),
      manager.retain(row.id, 'configuration', signal()),
    ]);
    expect(await agent.ready(signal())).toBe(await config.ready(signal()));
    expect(connect).toHaveBeenCalledTimes(1);
    agent.release();
    await jest.advanceTimersByTimeAsync(4000);
    expect(channel.close).not.toHaveBeenCalled();
    expect(config.getSnapshot().status).toBe('ready');
    config.release();
    await jest.advanceTimersByTimeAsync(3000);
    expect(channel.close).toHaveBeenCalledTimes(1);
  });

  it('retires only the revoked domain before its persistence finishes', async () => {
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    const config = await manager.retain(row.id, 'configuration', signal());
    await agent.ready(signal());
    const write = deferred<void>();
    store.updateStatus.mockImplementationOnce(async () => write.promise);
    const revocation = manager.revoke(row.id, 'agent', agent.grantId);
    expect(agent.signal.aborted).toBe(true);
    expect(config.signal.aborted).toBe(false);
    expect(await config.ready(signal())).toBe(channel);
    expect(channel.close).not.toHaveBeenCalled();
    write.resolve();
    await revocation;
    expect(store.updateStatus).toHaveBeenLastCalledWith(
      row.id,
      {
        grants: [grants[0]],
        status: 'paired',
      },
      expect.any(AbortSignal),
      expect.objectContaining({ grants }),
    );
  });

  it('does not resurrect a revoked grant from a late refresh while keeping configuration usable', async () => {
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    const config = await manager.retain(row.id, 'configuration', signal());
    await agent.ready(signal());
    await manager.revoke(row.id, 'agent', agent.grantId);
    channel.refresh({ grants });
    await jest.advanceTimersByTimeAsync(0);
    expect(row.grants).toEqual([grants[0]]);
    await expect(manager.retain(row.id, 'agent', signal())).rejects.toMatchObject({
      reason: 'FORBIDDEN',
    });
    expect(await config.ready(signal())).toBe(channel);
  });

  it('keeps active conversation demand connected in the background and suspends after it settles', async () => {
    const first = session();
    const next = session();
    connect.mockResolvedValueOnce(first as never).mockResolvedValueOnce(next as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());
    agent.setBackgroundRequired?.(true);
    appState('background');
    expect(first.close).not.toHaveBeenCalled();
    expect(agent.getSnapshot().status).toBe('ready');
    await jest.advanceTimersByTimeAsync(30_000);
    expect(connect).toHaveBeenCalledTimes(1);
    agent.setBackgroundRequired?.(false);
    expect(first.close).toHaveBeenCalled();
    expect(agent.getSnapshot().status).toBe('suspended');
    appState('active');
    expect(await agent.ready(signal())).toBe(next);
  });

  it('resumes a background lease on the persistent session without dialing again', async () => {
    manager.enablePersistentConnections();
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const first = await manager.retain(row.id, 'agent', signal());
    await first.ready(signal());
    appState('background');
    first.release();

    const next = await manager.retain(row.id, 'agent', signal());
    expect(next.getSnapshot()).toEqual({ status: 'suspended' });
    const changed = jest.fn();
    next.subscribe(changed);
    appState('active');

    expect(next.getSnapshot()).toEqual({ status: 'ready' });
    expect(changed).toHaveBeenCalledTimes(1);
    await expect(next.ready(signal())).resolves.toBe(channel);
    expect(first.getSnapshot().status).toBe('retired');
    expect(channel.close).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('keeps a background lease retired when its grant was revoked on the open session', async () => {
    manager.enablePersistentConnections();
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());
    appState('background');
    const config = await manager.retain(row.id, 'configuration', signal());
    expect(config.getSnapshot().status).toBe('suspended');
    await manager.revoke(row.id, 'configuration', config.grantId);
    appState('active');

    expect(config.getSnapshot()).toEqual({ status: 'retired', reason: 'not-authorized' });
    await expect(config.ready(signal())).rejects.toMatchObject({ reason: 'GRANT_REVOKED' });
    await expect(agent.ready(signal())).resolves.toBe(channel);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('retires a background lease acquired mid-refresh instead of promoting an outdated grant', async () => {
    manager.enablePersistentConnections();
    const channel = session();
    connect.mockResolvedValue(channel as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());
    appState('background');

    const write = deferred<void>();
    store.updateStatus.mockImplementationOnce(async () => write.promise);
    channel.refresh({ grants: [grants[1]] });

    const staleConfig = await manager.retain(row.id, 'configuration', signal());
    expect(staleConfig.getSnapshot().status).toBe('suspended');

    appState('active');
    expect(staleConfig.getSnapshot()).toEqual({ status: 'retired', reason: 'not-authorized' });
    await expect(staleConfig.ready(signal())).rejects.toMatchObject({ reason: 'GRANT_REVOKED' });
    expect(agent.getSnapshot().status).toBe('ready');

    write.resolve();
    await jest.advanceTimersByTimeAsync(0);
    await expect(agent.ready(signal())).resolves.toBe(channel);
  });

  it('ends background demand after the desktop stays unreachable for a minute', async () => {
    const first = session();
    const next = session();
    connect.mockResolvedValueOnce(first as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());
    agent.setBackgroundRequired?.(true);
    appState('background');
    connect.mockRejectedValue(new Error('Desktop unreachable'));
    first.close();
    await jest.advanceTimersByTimeAsync(59_000);
    expect(agent.getSnapshot().status).not.toBe('suspended');
    await jest.advanceTimersByTimeAsync(1_000);
    expect(agent.getSnapshot().status).toBe('suspended');
    const attempts = connect.mock.calls.length;
    await jest.advanceTimersByTimeAsync(120_000);
    expect(connect).toHaveBeenCalledTimes(attempts);
    connect.mockReset();
    connect.mockResolvedValueOnce(next as never);
    appState('active');
    expect(await agent.ready(signal())).toBe(next);
  });

  it('does not carry hidden reconnect backoff into the first foreground retry', async () => {
    const first = session();
    const next = session();
    connect.mockResolvedValueOnce(first as never);
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());
    agent.setBackgroundRequired?.(true);
    appState('background');
    mockDiscoveryReceive({ type: 'unavailable' });
    connect.mockRejectedValue(new Error('Desktop unreachable'));
    first.close();
    await jest.advanceTimersByTimeAsync(45_000);
    const hiddenAttempts = connect.mock.calls.length;
    expect(hiddenAttempts).toBeGreaterThan(5);

    appState('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(hiddenAttempts + 1);
    connect.mockReset();
    connect.mockResolvedValueOnce(next as never);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(agent.getSnapshot().status).toBe('ready');
    expect(await agent.ready(signal())).toBe(next);
  });

  it('suspends all physical channels and reconnects retained consumers on foreground', async () => {
    const first = session();
    const next = session();
    connect.mockResolvedValueOnce(first as never).mockResolvedValueOnce(next as never);
    mockDiscoveryReceive({ type: 'unavailable' });
    const agent = await manager.retain(row.id, 'agent', signal());
    await agent.ready(signal());
    await jest.advanceTimersByTimeAsync(300_000);
    appState('background');
    expect(first.close).toHaveBeenCalled();
    expect(agent.getSnapshot().status).toBe('suspended');
    await jest.advanceTimersByTimeAsync(30_000);
    expect(connect).toHaveBeenCalledTimes(1);
    appState('active');
    expect(await agent.ready(signal())).toBe(next);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(openWebSocketStream).toHaveBeenLastCalledWith(
      directEndpointUrl(original.configuredEndpoints[0]),
      expect.any(AbortSignal),
    );
  });

  it('does not let a dial arriving after pairing replacement overwrite the new credentials', async () => {
    const dial = deferred<DesktopSession>();
    const old = session();
    connect.mockReturnValueOnce(dial.promise);
    const lease = await manager.retain(row.id, 'agent', signal());
    await jest.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(1);
    row = { ...row, deviceId: 'replacement', grants: [{ domain: 'agent', grantId: 'agent-2' }] };
    manager.invalidate(row.id);
    dial.resolve(old as never);
    await jest.advanceTimersByTimeAsync(0);
    expect(lease.signal.aborted).toBe(true);
    expect(old.close).toHaveBeenCalled();
    expect(store.updateStatus).not.toHaveBeenCalled();
    expect(row.deviceId).toBe('replacement');
  });

  it('keeps a user-started remote connection after the route releases its last lease', async () => {
    manager.enablePersistentConnections();
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    lease.release();
    appState('background');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(channel.isOpen).toBe(true);
    expect(manager.getPersistentConnections()).toEqual([
      { id: row.id, name: row.name, status: 'connected', token: expect.any(String) },
    ]);
    manager.disconnect(row.id);
    expect(channel.isOpen).toBe(false);
    expect(manager.getPersistentConnections()).toEqual([]);
    expect(row.grants).toEqual(grants);
    expect(row.status).toBe('paired');
  });

  it('refreshes notification names without interrupting the channel or changing its token', async () => {
    manager.enablePersistentConnections();
    row.name = 'desktop.local';
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    const token = manager.getPersistentConnections()[0].token;
    const changed = jest.fn();
    const unsubscribe = manager.subscribeConnections(changed);
    try {
      row = { ...row, alias: 'Work.mac' };
      await manager.refreshName(row.id);
      expect(manager.getPersistentConnections()).toEqual([
        { id: row.id, name: 'Work.mac', status: 'connected', token },
      ]);
      expect(changed).toHaveBeenCalledTimes(1);
      row = { ...row, alias: null };
      await manager.refreshName(row.id);
      expect(manager.getPersistentConnections()).toEqual([
        { id: row.id, name: 'desktop', status: 'connected', token },
      ]);
      expect(lease.getSnapshot()).toEqual({ status: 'ready' });
      expect(lease.signal.aborted).toBe(false);
      expect(channel.close).not.toHaveBeenCalled();
      expect(connect).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      lease.release();
    }
  });

  it('preserves a renamed notification when a concurrent authorization write completes', async () => {
    manager.enablePersistentConnections();
    connect.mockResolvedValueOnce(session() as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    const write = deferred<void>();
    const updateStatus = store.updateStatus.getMockImplementation()!;
    store.updateStatus.mockImplementationOnce(async (...args) => {
      await write.promise;
      return updateStatus(...args);
    });
    const revoking = manager.revoke(row.id, 'configuration', 'config-1');
    try {
      await jest.advanceTimersByTimeAsync(0);
      row = { ...row, alias: 'Work.mac' };
      await manager.refreshName(row.id);
    } finally {
      write.resolve(undefined);
      await revoking;
      lease.release();
    }
    expect(manager.getPersistentConnections()[0].name).toBe('Work.mac');
  });

  it('manual disconnect suppresses retained consumers, discovery and foreground retries until explicit reconnect', async () => {
    manager.enablePersistentConnections();
    const first = session();
    const next = session();
    connect.mockResolvedValueOnce(first as never).mockResolvedValueOnce(next as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    const firstToken = manager.getPersistentConnections()[0].token;
    lease.setBackgroundRequired?.(true);
    manager.disconnect(row.id);
    expect(lease.getSnapshot()).toEqual({ status: 'suspended', reason: 'disconnected' });
    expect(lease.signal.aborted).toBe(false);
    await expect(lease.ready(signal())).rejects.toMatchObject({ name: 'DesktopUnreachableError' });
    appState('background');
    const other = await manager.retain(row.id, 'configuration', signal());
    appState('active');
    mockDiscoveryReceive({ type: 'network' });
    await jest.advanceTimersByTimeAsync(120_000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(other.getSnapshot()).toEqual({ status: 'suspended', reason: 'disconnected' });
    await expect(other.ready(signal())).rejects.toMatchObject({ name: 'DesktopUnreachableError' });
    manager.reconnect(row.id);
    await expect(lease.ready(signal())).resolves.toBe(next);
    await expect(other.ready(signal())).resolves.toBe(next);
    expect(manager.getPersistentConnections()[0].token).not.toBe(firstToken);
    expect(row.grants).toEqual(grants);
  });

  it('preserves manual disconnect across a new manager without changing saved pairing', async () => {
    const paused = new Set<string>();
    const intents = {
      isDisconnected: (id: string) => paused.has(id),
      setDisconnected: (id: string, value: boolean) => {
        if (value) paused.add(id);
        else paused.delete(id);
      },
    };
    manager.configure(store, intents);
    manager.disconnect(row.id);
    await manager._doStop();
    await manager._doDestroy();
    manager = new DesktopConnectionManager();
    manager.configure(store, intents);
    manager.enablePersistentConnections();
    await manager._doInit();
    const lease = await manager.retain(row.id, 'agent', signal());
    expect(lease.getSnapshot()).toEqual({ status: 'suspended', reason: 'disconnected' });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(connect).not.toHaveBeenCalled();
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    manager.reconnect(row.id);
    await expect(lease.ready(signal())).resolves.toBe(channel);
    expect(paused.size).toBe(0);
    expect(row.deviceId).toBe(original.deviceId);
  });

  it('closes a late successful dial after manual disconnect instead of installing it', async () => {
    manager.enablePersistentConnections();
    const dial = deferred<DesktopSession>();
    const channel = session();
    connect.mockReturnValueOnce(dial.promise);
    const lease = await manager.retain(row.id, 'agent', signal());
    await jest.advanceTimersByTimeAsync(0);
    manager.disconnect(row.id);
    dial.resolve(channel as never);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(channel.isOpen).toBe(false);
    expect(lease.getSnapshot()).toEqual({ status: 'suspended', reason: 'disconnected' });
    expect(manager.getPersistentConnections()).toEqual([]);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it.each(['before', 'during'] as const)(
    'shares a speculative dial when notifications are enabled %s prewarm',
    async (when) => {
      const channel = session();
      const opening = deferred<typeof channel>();
      connect.mockReturnValueOnce(opening.promise as never);
      const drawer = new AbortController();
      if (when === 'before') manager.enablePersistentConnections();
      const warm = await manager.prewarmAgent(row.id, drawer.signal);
      if (when === 'during') manager.enablePersistentConnections();
      expect(manager.getPersistentConnections()).toEqual([]);
      const selected = await manager.retain(row.id, 'agent', signal());
      drawer.abort();
      opening.resolve(channel);
      expect(await selected.ready(signal())).toBe(channel);
      expect(warm?.signal.aborted).toBe(true);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(manager.getPersistentConnections()).toHaveLength(1);
      selected.release();
    },
  );

  it('does not resume a manually disconnected desktop when the drawer opens', async () => {
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const active = await manager.retain(row.id, 'agent', signal());
    await active.ready(signal());
    manager.disconnect(row.id);
    await expect(manager.prewarmAgent(row.id, signal())).resolves.toBeUndefined();
    expect(connect).toHaveBeenCalledTimes(1);
    active.release();
  });

  it('never holds a persistent connection for configuration-only requests', async () => {
    manager.enablePersistentConnections();
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'configuration', signal());
    await lease.ready(signal());
    expect(manager.getPersistentConnections()).toEqual([]);
    lease.release();
    await jest.advanceTimersByTimeAsync(3_000);
    expect(channel.isOpen).toBe(false);
  });

  it('tries each custom pairing endpoint with its own port and protocol', async () => {
    const channel = session();
    jest.mocked(openWebSocketStream).mockRejectedValueOnce(new Error('TLS endpoint unavailable'));
    connect.mockResolvedValueOnce(channel as never);
    const result = await manager.connectTemporary(
      {
        desktopIdentity: original.desktopIdentity,
        endpoints: [
          { host: 'desktop.example.com', port: 24443, security: 'wss' },
          { host: 'fd7a::2', port: 24444, security: 'ws' },
        ],
      },
      signal(),
    );
    expect(result).toBe(channel);
    expect(jest.mocked(openWebSocketStream).mock.calls.map(([url]) => url)).toEqual([
      'wss://desktop.example.com:24443/v1/remote/connect',
      'ws://[fd7a::2]:24444/v1/remote/connect',
    ]);
    expect(connect.mock.calls[0]?.[0].desktopIdentity).toBe(original.desktopIdentity);
    channel.close();
  });

  it('does not retry a failed WSS pairing endpoint over plain WS', async () => {
    jest.mocked(openWebSocketStream).mockRejectedValue(new Error('Certificate rejected'));
    await expect(
      manager.connectTemporary(
        {
          desktopIdentity: original.desktopIdentity,
          endpoints: [{ host: 'desktop.example.com', port: 443, security: 'wss' }],
        },
        signal(),
      ),
    ).rejects.toMatchObject({ name: 'DesktopUnreachableError' });
    expect(jest.mocked(openWebSocketStream).mock.calls.map(([url]) => url)).toEqual([
      'wss://desktop.example.com:443/v1/remote/connect',
    ]);
    expect(row.grants).toEqual(grants);
  });

  it('closes a temporary pairing channel returned after the caller aborted', async () => {
    const dial = deferred<DesktopSession>();
    const channel = session();
    connect.mockReturnValueOnce(dial.promise);
    const caller = new AbortController();
    const opening = manager.connectTemporary(
      { desktopIdentity: original.desktopIdentity, endpoints: original.configuredEndpoints },
      caller.signal,
    );
    const rejected = expect(opening).rejects.toMatchObject({ name: 'AbortError' });
    await jest.advanceTimersByTimeAsync(0);
    caller.abort();
    dial.resolve(channel as never);
    await rejected;
    expect(channel.close).toHaveBeenCalledTimes(1);
  });

  it('probes an open socket on network interface switch and reconnects fast when half-open', async () => {
    const first = Object.assign(session(), {
      probe: jest.fn(async () => {
        first.close();
        return false;
      }),
    });
    const next = session();
    connect.mockResolvedValueOnce(first as never).mockResolvedValueOnce(next as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await expect(lease.ready(signal())).resolves.toBe(first);

    mockDiscoveryReceive({ type: 'network' });
    expect(first.probe).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1_200);
    await expect(lease.ready(signal())).resolves.toBe(next);
    expect(connect).toHaveBeenCalledTimes(2);
    lease.release();
  });

  it('suspends persistent connections without persisting user disconnect so foreground and restart auto-reconnect', async () => {
    const paused = new Set<string>();
    const intents = {
      isDisconnected: (id: string) => paused.has(id),
      setDisconnected: (id: string, value: boolean) => {
        if (value) paused.add(id);
        else paused.delete(id);
      },
    };
    manager.configure(store, intents);
    manager.enablePersistentConnections();
    const first = session();
    const next = session();
    connect.mockResolvedValueOnce(first as never).mockResolvedValueOnce(next as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());

    appState('background');
    manager.suspendPersistent(row.id);
    expect(paused.has(row.id)).toBe(false);
    expect(first.isOpen).toBe(false);
    expect(lease.getSnapshot()).toEqual({ status: 'suspended' });
    expect(manager.getPersistentConnections()).toEqual([]);

    appState('active');
    await expect(lease.ready(signal())).resolves.toBe(next);
    expect(manager.getPersistentConnections()).toHaveLength(1);
    lease.release();
  });

  it('fast-fails non-retryable Relay admission errors within the 2s LAN discovery grace instead of stalling 15s', async () => {
    row.configuredEndpoints = [];
    row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
    const getGrant = jest.fn().mockRejectedValue(new RelayAdmissionError('relay-sign-in-required'));
    manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
    const lease = await manager.retain(row.id, 'agent', signal());
    const ready = expect(lease.ready(signal())).rejects.toMatchObject({
      reason: 'relay-sign-in-required',
    });
    await jest.advanceTimersByTimeAsync(2_000);
    await ready;
    expect(lease.getSnapshot()).toEqual({ status: 'offline', reason: 'relay-sign-in-required' });

    // Reconnecting after sign-in must clear the stale relay admission reason while connecting.
    getGrant.mockResolvedValueOnce({ value: 'granted.signature', signal: signal() });
    const pendingDial = deferred<DesktopSession>();
    jest.mocked(connectRelayStream).mockResolvedValueOnce({ abort: jest.fn() } as never);
    connect.mockReturnValueOnce(pendingDial.promise);
    changeRelayAccess();
    await jest.advanceTimersByTimeAsync(0);
    expect(lease.getSnapshot()).toEqual({ status: 'connecting' });
    const connected = session();
    pendingDial.resolve(connected as never);
    await expect(lease.ready(signal())).resolves.toBe(connected);
    lease.release();
  });

  it('skips redundant store.updateStatus writes on unchanged token refresh authorizations', async () => {
    const channel = session();
    connect.mockResolvedValueOnce(channel as never);
    const lease = await manager.retain(row.id, 'agent', signal());
    await lease.ready(signal());
    const initialWrites = store.updateStatus.mock.calls.length;

    channel.refresh({ grants });
    await jest.advanceTimersByTimeAsync(0);
    expect(store.updateStatus).toHaveBeenCalledTimes(initialWrites);

    channel.refresh({ grants: [grants[1]] });
    await jest.advanceTimersByTimeAsync(0);
    expect(store.updateStatus).toHaveBeenCalledTimes(initialWrites + 1);
    lease.release();
  });

  it('does not abort an already-discovered LAN handshake when the 2s Relay admission wait expires (M-B2)', async () => {
    row.configuredEndpoints = [];
    row.relay = { origin: 'https://cherry-studio-relay.cherryai.com', targetId: 'a'.repeat(64) };
    const getGrant = jest.fn().mockRejectedValue(new RelayAdmissionError('relay-sign-in-required'));
    manager.configureRelayGrantProvider(getGrant, subscribeRelayAccess);
    const pendingLan = deferred<DesktopSession>();
    connect.mockReturnValueOnce(pendingLan.promise);

    const lease = await manager.retain(row.id, 'agent', signal());
    const readyPromise = lease.ready(signal());
    // Relay fails immediately and enters 2s candidate wait; LAN endpoint arrives at t=1.8s.
    await jest.advanceTimersByTimeAsync(1_800);
    mockDiscoveryReceive({
      type: 'service',
      id: 'desktop.local',
      txt: { v: '1', identity: row.desktopIdentity },
      hosts: ['192.168.1.44'],
      port: 23333,
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(1);
    const lanSignal = connect.mock.calls[0][0].signal;

    // Passing t=2.3s must NOT abort the in-flight LAN handshake.
    await jest.advanceTimersByTimeAsync(500);
    expect(lanSignal.aborted).toBe(false);

    const lanSession = session();
    pendingLan.resolve(lanSession as never);
    await expect(readyPromise).resolves.toBe(lanSession);
    lease.release();
  });
});
