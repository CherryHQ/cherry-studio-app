import type { TextKey } from '@/frontend/i18n';
import {
  canRequestDevicePermission,
  type DevicePermission,
  type DevicePermissionScope,
  type DevicePermissionStatus,
  HEALTH_PERMISSION_SCOPES,
  type PermissionStatuses,
  summarizeDevicePermissions,
} from '@/shared/contracts/permissions';

export const permissionKinds = ['location', 'calendar', 'reminders', 'health', 'camera'] as const;
export type PermissionKind = (typeof permissionKinds)[number];
export type PermissionAction = 'open-settings' | 'request' | 'retry';

export const permissionConfig: Record<
  PermissionKind,
  {
    permission: DevicePermission;
    scopes: readonly DevicePermissionScope[];
    requestScopes: readonly DevicePermissionScope[];
  }
> = {
  calendar: {
    permission: 'calendar',
    scopes: ['calendar.read', 'calendar.write'],
    requestScopes: ['calendar.read'],
  },
  health: {
    permission: 'health',
    scopes: HEALTH_PERMISSION_SCOPES,
    requestScopes: HEALTH_PERMISSION_SCOPES,
  },
  location: { permission: 'location', scopes: ['location.read'], requestScopes: ['location.read'] },
  reminders: {
    permission: 'reminders',
    scopes: ['reminders.read', 'reminders.write'],
    requestScopes: ['reminders.read'],
  },
  camera: { permission: 'camera', scopes: ['camera.read'], requestScopes: ['camera.read'] },
};

export function getPermissionStatus(
  kind: PermissionKind,
  statuses: PermissionStatuses,
): DevicePermissionStatus | undefined {
  const values = permissionConfig[kind].scopes.map((scope) => statuses[scope]);
  if (values.some((value) => value === undefined)) return undefined;
  const states = values as DevicePermissionStatus[];
  const first = states[0];
  if (kind === 'calendar') {
    if (
      (first?.state === 'denied' || first?.state === 'undetermined') &&
      statuses['calendar.write']?.state === 'granted'
    ) {
      return { state: 'limited', canAskAgain: statuses['calendar.read']?.canAskAgain ?? false };
    }
    return first;
  }
  if (kind !== 'health') return first;
  return summarizeDevicePermissions(permissionConfig[kind].scopes, statuses);
}

export function isPermissionSupported(kind: PermissionKind, statuses: PermissionStatuses): boolean {
  return !permissionConfig[kind].scopes.every((scope) => statuses[scope]?.reason === 'unsupported');
}

export function getPermissionAction(
  status: DevicePermissionStatus | undefined,
): PermissionAction | undefined {
  if (!status || status.reason === 'unsupported') return undefined;
  if (status.state === 'error') return 'retry';
  if (canRequestDevicePermission(status)) return 'request';
  return 'open-settings';
}

export function getPermissionStatusKey(
  kind: PermissionKind,
  status: DevicePermissionStatus,
): TextKey {
  if (status.reason) return `settings.permissions.reason.${status.reason}`;
  if (kind === 'calendar' && status.state === 'limited')
    return 'settings.permissions.calendar.addOnly';
  if (kind === 'location' && status.state === 'granted' && status.accuracy)
    return `settings.permissions.location.${status.accuracy}`;
  return `settings.permissions.status.${status.state}`;
}
