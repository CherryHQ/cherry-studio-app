import { useMemo } from 'react';

import { useBackendModule } from '@/frontend/data';
import {
  canRequestDevicePermission,
  canUseDevicePermission,
  type DevicePermission,
  type DevicePermissionScope,
  type PermissionsModule,
} from '@/shared/contracts/permissions';

type RequestPolicy = 'inspect' | 'initial' | 'explicit';

export function createDeviceAccess(permissions: PermissionsModule) {
  const access = async (
    scope: DevicePermissionScope,
    policy: RequestPolicy,
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted();
    let status = (await permissions.getStatuses([scope]))[scope];
    signal?.throwIfAborted();
    if (
      canRequestDevicePermission(status) &&
      (policy === 'explicit' || (policy === 'initial' && status?.state === 'undetermined'))
    ) {
      status = (
        await (signal ? permissions.request([scope], signal) : permissions.request([scope]))
      )[scope];
      signal?.throwIfAborted();
    }
    const action = canUseDevicePermission(scope, status)
      ? 'granted'
      : canRequestDevicePermission(status)
        ? 'request'
        : status?.state === 'denied'
          ? 'settings'
          : 'unavailable';
    return { status, action } as const;
  };
  return {
    access,
    async scanner(requestCamera: boolean, signal: AbortSignal) {
      await permissions.requestLocalNetworkAccess(signal);
      return (await access('camera.read', requestCamera ? 'explicit' : 'initial', signal)).status;
    },
    requestScopes: (scopes: readonly DevicePermissionScope[]) => permissions.request(scopes),
    openSettings: (permission?: DevicePermission) =>
      permission ? permissions.openSystemSettings(permission) : permissions.openSystemSettings(),
    requestNotifications: () => permissions.requestNotificationPermission(),
    requestLegacyDownloadWriteAccess: () => permissions.requestLegacyDownloadWriteAccess(),
  };
}

export function useDeviceAccess() {
  const permissions = useBackendModule('permissions');
  return useMemo(() => createDeviceAccess(permissions), [permissions]);
}
