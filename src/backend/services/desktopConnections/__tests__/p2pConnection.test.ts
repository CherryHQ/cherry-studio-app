import { openP2pDataChannel, P2pSignalError } from '@cherrystudio/remote-transport/p2p';

import { DesktopSession, RemoteFailureError } from '../DesktopSession';
import { preferP2p } from '../p2pConnection';

const mockAddCandidates = jest.fn();
const mockPeerClose = jest.fn();
jest.mock('../DesktopSession', () => ({
  ...jest.requireActual('../DesktopSession'),
  DesktopSession: { connect: jest.fn() },
}));
jest.mock('@cherrystudio/remote-transport', () => ({}));
jest.mock('@cherrystudio/remote-transport/p2p', () => ({
  openP2pDataChannel: jest.fn(),
  p2pBudgetMs: 3000,
  p2pLabel: 'cherry-remote-v1',
  p2pStun: 'stun:stun.example.com:3478',
  P2pSignalError: class extends Error {},
  P2pNegotiation: class {
    async describe() {
      return 'offer';
    }
    takeCandidates() {
      return [];
    }
    addCandidates(candidates: unknown) {
      return mockAddCandidates(candidates);
    }
  },
}));
jest.mock('react-native-webrtc', () => ({
  RTCPeerConnection: class {
    createDataChannel() {
      return {};
    }

    async createOffer() {
      return { type: 'offer', sdp: 'offer' };
    }

    async setRemoteDescription() {}
    close() {
      mockPeerClose();
    }
  },
}));

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  mockAddCandidates.mockResolvedValue(undefined);
});
afterEach(() => jest.useRealTimers());

function relaySession() {
  const relay = {
    isOpen: true,
    address: 'wss://relay.example',
    done: new Promise<void>(() => {}),
    request: jest.fn(async (method: string) =>
      method === 'p2p.offer' ? { sdp: 'answer', association: 'association' } : { candidates: [] },
    ),
    close: jest.fn(() => {
      relay.isOpen = false;
    }),
  };
  return relay;
}
function connect(relay: ReturnType<typeof relaySession>, signal = new AbortController().signal) {
  return preferP2p(
    relay as unknown as DesktopSession,
    'desktop',
    'phone',
    new Uint8Array(32),
    5000,
    signal,
  );
}
function pendingOpening() {
  let deadline!: AbortSignal;
  jest
    .mocked(openP2pDataChannel)
    .mockImplementation((_channel, _peer, _log, _direction, signal) => {
      deadline = signal;
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
    });
  return () => deadline;
}

it('cancels a pending P2P offer and keeps the authenticated Relay when the DataChannel closes early', async () => {
  const earlyClose = new Error('DataChannel closed before opening');
  const opening = Promise.withResolvers<Awaited<ReturnType<typeof openP2pDataChannel>>>();
  const offerStarted = Promise.withResolvers<AbortSignal>();
  jest.mocked(openP2pDataChannel).mockReturnValueOnce(opening.promise);
  const relay = {
    isOpen: true,
    done: new Promise<void>(() => {}),
    async request(_method: string, _params: unknown, signal: AbortSignal) {
      const pending = new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
      offerStarted.resolve(signal);
      return pending;
    },
    close() {
      this.isOpen = false;
    },
  };

  const connection = preferP2p(
    relay as unknown as DesktopSession,
    'desktop',
    'phone',
    new Uint8Array(32),
    5000,
    new AbortController().signal,
  );
  const offerSignal = await Promise.race([
    offerStarted.promise,
    connection.then(() => {
      throw new Error('P2P returned before sending an offer');
    }),
  ]);
  opening.reject(earlyClose);

  await expect(connection).resolves.toBe(relay);
  expect(offerSignal.reason).toBe(earlyClose);
  expect(relay.isOpen).toBe(true);
});

it('preserves Relay after native ICE rejects a candidate and aborts the opening listener', async () => {
  const getDeadline = pendingOpening();
  const relay = relaySession();
  mockAddCandidates.mockRejectedValueOnce(new P2pSignalError('Native candidate rejected'));
  await expect(connect(relay)).resolves.toBe(relay);
  expect(relay.close).not.toHaveBeenCalled();
  expect(getDeadline().aborted).toBe(true);
  expect(mockPeerClose).toHaveBeenCalledTimes(1);
});

it.each(['TARGET_UNAVAILABLE', 'INTERNAL'] as const)(
  'preserves Relay after early %s and cancels native opening without a close event',
  async (reason) => {
    const getDeadline = pendingOpening();
    const relay = relaySession();
    relay.request.mockRejectedValueOnce(
      new RemoteFailureError({ reason, message: 'P2P unavailable' }),
    );
    await expect(connect(relay)).resolves.toBe(relay);
    expect(relay.close).not.toHaveBeenCalled();
    expect(getDeadline().aborted).toBe(true);
    expect(mockPeerClose).toHaveBeenCalledTimes(1);
  },
);

it.each(['UNAUTHENTICATED', 'FORBIDDEN', 'GRANT_REVOKED', 'TOKEN_EXPIRED'] as const)(
  'ends the round when P2P reports %s',
  async (reason) => {
    pendingOpening();
    const relay = relaySession();
    const failure = new RemoteFailureError({ reason, message: 'Not authorized' });
    relay.request.mockRejectedValueOnce(failure);
    await expect(connect(relay)).rejects.toBe(failure);
    expect(relay.close).toHaveBeenCalledTimes(1);
  },
);

it.each(['UnexpectedPeerError', 'InvalidCryptoExchangeError'])(
  'ends the round on %s during the P2P handshake',
  async (name) => {
    const relay = relaySession();
    jest.mocked(openP2pDataChannel).mockResolvedValue({} as never);
    const failure = Object.assign(new Error('Identity mismatch'), { name });
    jest.mocked(DesktopSession.connect).mockRejectedValueOnce(failure);
    await expect(connect(relay)).rejects.toBe(failure);
    expect(relay.close).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  'keeps only the committed session when commit succeeds = %s',
  async (succeeds) => {
    const relay = relaySession();
    let deadline!: AbortSignal;
    jest
      .mocked(openP2pDataChannel)
      .mockImplementation(async (_channel, _peer, _log, _direction, signal) => {
        deadline = signal;
        return {} as never;
      });
    const candidate = {
      isOpen: true,
      authenticate: jest.fn(async () => {}),
      request: jest.fn(),
      close: jest.fn(),
    };
    const failure = new Error('Commit acknowledgement lost');
    if (succeeds) candidate.request.mockResolvedValue({ association: 'association' });
    else candidate.request.mockRejectedValue(failure);
    jest.mocked(DesktopSession.connect).mockResolvedValueOnce(candidate as never);
    if (succeeds) {
      await expect(connect(relay)).resolves.toBe(candidate);
      expect(candidate.close).not.toHaveBeenCalled();
      expect(deadline.aborted).toBe(false);
    } else {
      await expect(connect(relay)).rejects.toBe(failure);
      expect(candidate.close).toHaveBeenCalledTimes(1);
      expect(deadline.aborted).toBe(true);
    }
    expect(relay.close).toHaveBeenCalledTimes(1);
  },
);
