import type { MiniAppBadgeTone, MiniAppIconId } from '@cherrystudio/mini-apps';
import { NavigationDock } from '@cherrystudio/ui/components';

import { getMiniAppIconComponent } from './miniAppIcons';

export type MiniAppBadgeProps = {
  icon: MiniAppIconId;
  tone: MiniAppBadgeTone;
  size?: number;
};

/** Semantic tinted icon mark shared across More Hub tiles, Mini Apps list rows, sheets, and chat receipts. */
export function MiniAppBadge({ icon, tone, size }: MiniAppBadgeProps) {
  const Icon = getMiniAppIconComponent(icon);

  return (
    <NavigationDock.Badge
      tone={tone}
      renderIcon={({ color, size: defaultSize }) => (
        <Icon color={color} size={size ?? defaultSize} />
      )}
    />
  );
}
