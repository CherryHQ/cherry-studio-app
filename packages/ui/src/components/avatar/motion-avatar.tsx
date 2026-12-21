import { MotionAvatarView, type MotionAvatarViewProps } from '@cherrystudio/avatar-motion/runtime';
import { memo } from 'react';

import { useAmbientMotion } from '../../motion-preferences';

export type MotionAvatarProps = MotionAvatarViewProps;

/**
 * CherryUI-owned mobile motion avatar renderer wrapping `@cherrystudio/avatar-motion/runtime`.
 * Automatically gates live Skia/Reanimated playback on OS Reduce Motion and app foreground state.
 */
export const MotionAvatar = memo(function MotionAvatar({
  animated = true,
  ...props
}: MotionAvatarProps) {
  const effectiveAnimated = useAmbientMotion(animated);
  return <MotionAvatarView {...props} animated={effectiveAnimated} />;
});
