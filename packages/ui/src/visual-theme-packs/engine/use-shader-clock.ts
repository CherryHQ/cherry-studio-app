import { useEffect } from 'react';
import { type SharedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';

import { useAppForeground } from '../../motion-preferences';

export const SHADER_CLOCK_WRAP_SECONDS = 1200;
export const SHADER_MAX_FRAME_DT_MS = 64;

/**
 * UI-thread shader clock shared across GPU material packs.
 * Automatically pauses when inactive, backgrounded, or under Reduce Motion, and advances on every
 * native VSync frame (`useFrameCallback` delta-time) for smooth 120Hz/165Hz+ rendering.
 */
export function useShaderClock({
  active = true,
  initialTime = 0,
  paused = false,
  reducedMotion = false,
}: {
  active?: boolean;
  initialTime?: number;
  paused?: boolean;
  reducedMotion?: boolean;
  tier?: 'interactive' | 'ambient';
}): SharedValue<number> {
  const isForeground = useAppForeground();
  const time = useSharedValue(initialTime);
  const running = active && isForeground && !paused && !reducedMotion;

  const frame = useFrameCallback((info) => {
    'worklet';
    const dtMs = Math.min(SHADER_MAX_FRAME_DT_MS, Math.max(0, info.timeSincePreviousFrame ?? 0));
    time.set((time.get() + dtMs / 1000) % SHADER_CLOCK_WRAP_SECONDS);
  }, false);

  useEffect(() => {
    frame.setActive(running);
    return () => {
      frame.setActive(false);
    };
  }, [frame, running]);

  return time;
}
