import type { LucideIconProps } from '@cherrystudio/app-icons';
import CalendarIcon from '@cherrystudio/app-icons/icons/calendar';
import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import MapPinIcon from '@cherrystudio/app-icons/icons/map-pin';
import { Glyph } from '@cherrystudio/ui/components';
import type { ComponentType } from 'react';

import type { PermissionKind } from '@/frontend/hooks/devicePermission/permissionConfig';

type AndroidPermissionPresentation =
  | { readonly visible: false }
  | {
      readonly visible: true;
      readonly order: number;
      readonly icon: ComponentType<LucideIconProps>;
    };

const androidPermissionPresentation = {
  location: { visible: true, order: 0, icon: MapPinIcon },
  calendar: { visible: true, order: 1, icon: CalendarIcon },
  camera: { visible: true, order: 2, icon: CameraIcon },
  health: { visible: false },
  reminders: { visible: false },
} as const satisfies Record<PermissionKind, AndroidPermissionPresentation>;

export const visiblePermissionKinds: readonly PermissionKind[] = (
  Object.keys(androidPermissionPresentation) as PermissionKind[]
)
  .filter((kind) => androidPermissionPresentation[kind].visible)
  .sort((left, right) => {
    const leftEntry = androidPermissionPresentation[left];
    const rightEntry = androidPermissionPresentation[right];
    return (leftEntry.visible ? leftEntry.order : 0) - (rightEntry.visible ? rightEntry.order : 0);
  });

export function PermissionListLeading({ kind }: { kind: PermissionKind }) {
  const entry = androidPermissionPresentation[kind] as AndroidPermissionPresentation;
  return entry.visible ? <Glyph icon={entry.icon} size="control" /> : null;
}
