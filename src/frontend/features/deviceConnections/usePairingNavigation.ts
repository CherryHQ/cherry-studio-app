import { useCurrentRouteInfo, usePreventRemove, useRouter } from 'expo-router';
import { useState } from 'react';

import { resolveNavDestination } from '@/frontend/appShell/navigationShell/state';

import {
  type DeviceConnectionsBaseRoute,
  pairingCancelDestination,
} from './pairingCancelDestination';

/** A retained device stack still owns its return path while another tab is active. */
export function useDeviceConnectionsBaseRoute(): DeviceConnectionsBaseRoute {
  const pathname = useCurrentRouteInfo()?.pathname;
  return pathname && resolveNavDestination(pathname) === 'devices'
    ? '/devices'
    : '/settings/device-connections';
}

/** Scan and pairing occupy one transient slot above the page that opened them. */
export function usePairingNavigation({
  connectionId,
  isMissingConnection = false,
}: {
  connectionId?: string;
  isMissingConnection?: boolean;
}) {
  const router = useRouter();
  const baseRoute = useDeviceConnectionsBaseRoute();
  const [leaving, setLeaving] = useState(false);
  const cancel: () => void = () => {
    if (isMissingConnection) {
      setLeaving(true);
      allowLeave();
      router.dismissTo(baseRoute);
    } else if (router.canGoBack()) router.back();
    else router.replace(pairingCancelDestination(connectionId, baseRoute));
  };
  // A removed repair source must not be exposed by native back either.
  const allowLeave = usePreventRemove(isMissingConnection && !leaving, cancel);
  return { baseRoute, cancel };
}
