import type { Href } from 'expo-router';

import {
  destinations,
  type DeviceConnectionsBaseRoute,
} from '@/frontend/appShell/navigation/destinations';

export type { DeviceConnectionsBaseRoute };

/** A cold pairing entry without back history falls back to its connection or the list. */
export function pairingCancelDestination(
  connectionId: string | undefined,
  baseRoute: DeviceConnectionsBaseRoute = '/settings/device-connections',
): Href {
  if (connectionId) {
    return destinations.device({ connectionId }, baseRoute);
  }
  return baseRoute;
}
