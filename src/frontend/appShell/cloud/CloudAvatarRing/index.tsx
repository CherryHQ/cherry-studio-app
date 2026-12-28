import { AvatarRing } from '@cherrystudio/ui/components';
import type { PropsWithChildren } from 'react';
const artwork = require('@/assets/subscription-avatar-ring.svg');

export function CloudAvatarRing(
  props: PropsWithChildren<{ active: boolean; ratio?: number; size?: number }>,
) {
  return <AvatarRing {...props} artwork={artwork} />;
}
