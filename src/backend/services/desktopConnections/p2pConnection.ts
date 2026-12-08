import {
  openP2pDataChannel,
  p2pBudgetMs,
  p2pLabel,
  P2pNegotiation,
  P2pSignalError,
  p2pStun,
  type P2pPeer,
} from '@cherrystudio/remote-transport/p2p';

import { raceAbort } from '@/backend/utils/raceAbort';

import { DesktopSession, RemoteFailureError } from './DesktopSession';
import { transportLogger } from './transportLogger';

function isAuthorizationFailure(error: unknown): boolean {
  return (
    (error instanceof Error &&
      (error.name === 'UnexpectedPeerError' || error.name === 'InvalidCryptoExchangeError')) ||
    (error instanceof RemoteFailureError &&
      (error.reason === 'UNAUTHENTICATED' ||
        error.reason === 'TOKEN_EXPIRED' ||
        error.reason === 'GRANT_REVOKED' ||
        error.reason === 'FORBIDDEN'))
  );
}

export async function preferP2p(
  relay: DesktopSession,
  desktopIdentity: string,
  deviceId: string,
  identity: Uint8Array,
  roundRemainingMs: number,
  signal: AbortSignal,
): Promise<DesktopSession> {
  const stun = process.env.EXPO_PUBLIC_CHERRY_REMOTE_P2P_STUN ?? p2pStun;
  const budget = Math.min(p2pBudgetMs, roundRemainingMs - 1000);
  if (budget <= 0 || !/^stuns?:[^/\s]+$/.test(stun)) return relay;
  const attempt = new AbortController();
  const timeout = setTimeout(() => attempt.abort(new Error('P2P negotiation timed out')), budget);
  void relay.done.then(() => attempt.abort());
  const deadline = AbortSignal.any([signal, attempt.signal]);
  let peer: P2pPeer | undefined;
  let candidate: DesktopSession | undefined;
  let committing = false;
  let committed = false;
  try {
    deadline.throwIfAborted();
    const { RTCPeerConnection } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- defer native WebRTC load until P2P negotiation
      require('react-native-webrtc') as typeof import('react-native-webrtc');
    peer = new RTCPeerConnection({ iceServers: [{ urls: stun }] }) as unknown as P2pPeer;
    const negotiation = new P2pNegotiation(peer);
    const opening = openP2pDataChannel(
      peer.createDataChannel(p2pLabel, { ordered: true, protocol: p2pLabel }),
      peer,
      transportLogger.forComponent('remote-p2p'),
      'outbound',
      deadline,
    );
    void opening.catch((error: unknown) => attempt.abort(error));
    const offer = await raceAbort(peer.createOffer(), deadline);
    const sdp = await raceAbort(negotiation.describe(offer), deadline);
    const answer = await relay.request('p2p.offer', { sdp }, deadline);
    try {
      await raceAbort(peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp }), deadline);
    } catch {
      deadline.throwIfAborted();
      throw new P2pSignalError('Invalid P2P answer');
    }
    for (;;) {
      const exchange = await relay.request(
        'p2p.exchange',
        { association: answer.association, candidates: negotiation.takeCandidates() },
        deadline,
      );
      await raceAbort(negotiation.addCandidates(exchange.candidates), deadline);
      const stream = await Promise.race([
        opening,
        new Promise<undefined>((resolve) => setTimeout(resolve, 100)),
      ]);
      if (!stream) continue;
      candidate = await DesktopSession.connect({
        stream,
        address: relay.address,
        desktopIdentity,
        identity,
        signal: deadline,
      });
      await candidate.authenticate(deviceId, deadline);
      deadline.throwIfAborted();
      committing = true;
      const result = await candidate.request(
        'p2p.commit',
        { association: answer.association },
        deadline,
      );
      if (result.association !== answer.association || !candidate.isOpen)
        throw new P2pSignalError('Invalid P2P confirmation');
      committed = true;
      relay.close();
      return candidate;
    }
  } catch (error) {
    signal.throwIfAborted();
    if (committing || !relay.isOpen || isAuthorizationFailure(error)) {
      relay.close();
      throw error;
    }
    return relay;
  } finally {
    clearTimeout(timeout);
    if (!committed) {
      // Native disposal need not emit a DataChannel close event.
      attempt.abort();
      candidate?.close();
      if (!candidate) peer?.close();
    }
  }
}
