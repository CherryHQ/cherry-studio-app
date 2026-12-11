import type { RelayEndpoint } from '@cherrystudio/remote-protocol';

import type { RelayGrantProvider } from '@/backend/services/cloud';
import { officialRelayCloudOrigin } from '@/backend/services/cloud/officialRelayGrant';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import { RelayAdmissionError } from '@/shared/contracts/relayAdmission';

import { transportLogger } from './transportLogger';

export async function openDesktopRelayStream(
  relay: RelayEndpoint,
  signal: AbortSignal,
  getGrant?: RelayGrantProvider,
) {
  const { connectRelayStream, RelayAccessGrantError } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro loads Relay only when this route is selected.
    require('@cherrystudio/relay-client') as typeof import('@cherrystudio/relay-client');
  const { createRelaySocket } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Keep the native bridge out of direct-only startup.
    require('./relaySocket') as typeof import('./relaySocket');
  signal.throwIfAborted();
  const options = {
    origin: relay.origin,
    createSocket: createRelaySocket,
    signal,
    timeoutMs: 8000,
    log: transportLogger.forComponent('relay'),
  };
  if (!officialRelayCloudOrigin(relay.origin)) return connectRelayStream(relay.targetId, options);
  if (!getGrant) throw new RelayAdmissionError('relay-unavailable');

  const dial = async (grant: Awaited<ReturnType<RelayGrantProvider>>) => {
    if (grant.signal.aborted) throw new RelayAdmissionError('relay-sign-in-required');
    const linked = linkAbortSignals([signal, grant.signal]);
    let socket: ReturnType<typeof createRelaySocket> | undefined;
    try {
      linked.signal.throwIfAborted();
      const stream = await connectRelayStream(relay.targetId, {
        ...options,
        createSocket: (url, protocols) => (socket = createRelaySocket(url, protocols)),
        signal: linked.signal,
        accessGrant: grant.value,
      });
      if (linked.signal.aborted) stream.abort(new Error('Relay connection cancelled'));
      linked.signal.throwIfAborted();
      return stream;
    } catch (error) {
      signal.throwIfAborted();
      if (grant.signal.aborted) throw new RelayAdmissionError('relay-sign-in-required');
      if (error instanceof RelayAccessGrantError && error.reason !== 'upgrade_refused')
        throw new RelayAdmissionError('relay-unavailable');
      const status = socket?.upgradeStatus;
      // The client also wraps DNS/TCP/TLS failures as upgrade_refused. Only an HTTP 401
      // proves the grant was refused; transport failures must retain it and retry.
      if (error instanceof RelayAccessGrantError && status !== 401)
        throw new RelayAdmissionError(
          'relay-unavailable',
          status === undefined || status === 429 || status >= 500,
        );
      throw error;
    } finally {
      linked.dispose();
    }
  };

  const first = await raceAbort(getGrant(relay.origin), signal);
  try {
    return await dial(first);
  } catch (error) {
    if (!(error instanceof RelayAccessGrantError)) throw error;
    if (error.reason !== 'upgrade_refused') throw new RelayAdmissionError('relay-unavailable');
  }

  if (first.signal.aborted) throw new RelayAdmissionError('relay-sign-in-required');
  signal.throwIfAborted();
  const refreshed = await raceAbort(getGrant(relay.origin, first.value), signal);
  try {
    return await dial(refreshed);
  } catch (error) {
    if (error instanceof RelayAccessGrantError) throw new RelayAdmissionError('relay-unavailable');
    throw error;
  }
}
