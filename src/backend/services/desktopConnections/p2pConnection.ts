import { dialP2p, p2pStun, type P2pPeer } from '@cherrystudio/remote-transport/p2p';

import { transportLogger } from './transportLogger';

export async function openP2pConnection(
  url: string,
  desktop: string,
  deviceId: string,
  identity: Uint8Array,
  signal: AbortSignal,
) {
  const { RTCPeerConnection } = await import('react-native-webrtc');
  signal.throwIfAborted();
  const native = new RTCPeerConnection({ iceServers: [{ urls: p2pStun }] });
  const stream = await dialP2p(
    native as unknown as P2pPeer,
    url,
    desktop,
    deviceId,
    identity,
    transportLogger.forComponent('remote-p2p'),
    signal,
  );
  return {
    stream,
    candidates: async () => {
      const stats = await native.getStats();
      const selected = [...stats.values()].find(
        (row) => row.type === 'transport' && row.selectedCandidatePairId,
      );
      const pair = selected
        ? stats.get(selected.selectedCandidatePairId)
        : [...stats.values()].find(
            (row) => row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded',
          );
      return {
        local: pair && stats.get(pair.localCandidateId)?.candidateType,
        remote: pair && stats.get(pair.remoteCandidateId)?.candidateType,
      };
    },
  };
}
