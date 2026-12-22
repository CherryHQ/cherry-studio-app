import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import { Glyph, Section } from '@cherrystudio/ui/components';

import type { PermissionKind } from '@/frontend/hooks/devicePermission/permissionConfig';

type IosPermissionPresentation =
  | { readonly visible: false }
  | {
      readonly visible: true;
      readonly order: number;
      readonly leading:
        | { readonly kind: 'glyph'; readonly icon: typeof CameraIcon }
        | { readonly kind: 'image'; readonly source: number };
    };

const iosPermissionPresentation = {
  location: {
    visible: true,
    order: 0,
    leading: { kind: 'image', source: require('@/assets/permissions/ios/location.png') },
  },
  calendar: {
    visible: true,
    order: 1,
    leading: { kind: 'image', source: require('@/assets/permissions/ios/calendar.png') },
  },
  reminders: {
    visible: true,
    order: 2,
    leading: { kind: 'image', source: require('@/assets/permissions/ios/reminders.png') },
  },
  health: {
    visible: true,
    order: 3,
    leading: { kind: 'image', source: require('@/assets/permissions/ios/health.png') },
  },
  camera: {
    visible: true,
    order: 4,
    leading: { kind: 'glyph', icon: CameraIcon },
  },
} as const satisfies Record<PermissionKind, IosPermissionPresentation>;

export const visiblePermissionKinds: readonly PermissionKind[] = (
  Object.keys(iosPermissionPresentation) as PermissionKind[]
)
  .filter((kind) => iosPermissionPresentation[kind].visible)
  .sort((left, right) => {
    const leftEntry = iosPermissionPresentation[left];
    const rightEntry = iosPermissionPresentation[right];
    return (leftEntry.visible ? leftEntry.order : 0) - (rightEntry.visible ? rightEntry.order : 0);
  });

export function PermissionListLeading({ kind }: { kind: PermissionKind }) {
  const entry = iosPermissionPresentation[kind] as IosPermissionPresentation;
  if (!entry.visible) return null;
  if (entry.leading.kind === 'glyph') {
    return <Glyph icon={entry.leading.icon} size="control" />;
  }
  return <Section.LeadingImage source={entry.leading.source} />;
}
