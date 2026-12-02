import { openP2pDataChannel } from '@cherrystudio/remote-transport/p2p';

import type { DesktopSession } from '../DesktopSession';
import { preferP2p } from '../p2pConnection';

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

    close() {}
  },
}));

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
