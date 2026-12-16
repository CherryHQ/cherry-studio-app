import type { LucideIconProps } from '@cherrystudio/app-icons';
import CalendarIcon from '@cherrystudio/app-icons/icons/calendar';
import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import MapPinIcon from '@cherrystudio/app-icons/icons/map-pin';
import { Glyph } from '@cherrystudio/ui/components';
import type { ComponentType } from 'react';

import type { PermissionKind } from '@/frontend/hooks/devicePermission/permissionConfig';

export const visiblePermissionKinds = [
  'location',
  'calendar',
  'camera',
] as const satisfies readonly PermissionKind[];

const permissionIcons: Record<PermissionKind, ComponentType<LucideIconProps> | undefined> = {
  calendar: CalendarIcon,
  camera: CameraIcon,
  health: undefined,
  location: MapPinIcon,
  reminders: undefined,
};

export function PermissionListLeading({ kind }: { kind: PermissionKind }) {
  const Icon = permissionIcons[kind];
  return Icon ? <Glyph icon={Icon} size="control" /> : null;
}
