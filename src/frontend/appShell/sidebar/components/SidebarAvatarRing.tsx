import type { PropsWithChildren } from 'react';

import { CloudAvatarRing } from '@/frontend/appShell/cloud';

export function SidebarAvatarRing({
  active,
  children,
  ratio,
}: PropsWithChildren<{ active: boolean; ratio?: number }>) {
  return (
    <CloudAvatarRing active={active} ratio={ratio}>
      {children}
    </CloudAvatarRing>
  );
}
