import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { cancelAnimation, ReduceMotion, useSharedValue } from 'react-native-reanimated';

import { duration, easing } from '../../motion/tokens';
import { useLiveReducedTransparency } from '../../transparency-preferences';

export type GlassLensPhase = 'idle' | 'active' | 'settling';

export const LENS_BLOOM_TIMING = {
  duration: duration.loupeBloom,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

export const LENS_SETTLE_TIMING = {
  duration: duration.loupeSettle,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

/**
 * Shared lifecycle hook for transient interactive Skia `GlassLens` overlays.
 *
 * Motion contract:
 * - Purpose: give direct touch feedback during drags, scrubs, and controlled state toggles.
 * - Trigger: caller invokes `startLens()`/`endLens()` around gestures or `pulseLens()` on swaps.
 * - Owner: `packages/ui/src/materials/glass-lens` (shared by `Switch`, `Slider`, `Tabs`, `SlideToConfirm`).
 * - Interruption: re-entering `active` or `settling` cancels the previous unmount timeout; unmount
 *   cancels any in-flight `lensProgress` animation.
 * - Fallbacks: under Reduce Motion or Reduce Transparency, `canUseLens` becomes `false`, phase
 *   resets immediately during render, `lensProgress` resets to `0`, and zero Skia canvases mount.
 */
export function useGlassLensPhase({
  enabled,
  reducedMotion,
}: {
  enabled: boolean;
  reducedMotion: boolean;
}) {
  const reducedTransparency = useLiveReducedTransparency();
  const canUseLens = enabled && !reducedMotion && !reducedTransparency;
  const [lensPhase, setLensPhase] = useState<GlassLensPhase>('idle');
  const lensProgress = useSharedValue(0);

  if (!canUseLens && lensPhase !== 'idle') {
    setLensPhase('idle');
  }

  useLayoutEffect(() => {
    if (!canUseLens) {
      cancelAnimation(lensProgress);
      lensProgress.set(0);
    }
  }, [canUseLens, lensProgress]);

  useEffect(() => {
    if (lensPhase !== 'settling') return;
    const timer = setTimeout(
      () => setLensPhase('idle'),
      duration.loupeBloom + duration.loupeSettle + 40,
    );
    return () => clearTimeout(timer);
  }, [lensPhase]);

  useEffect(() => {
    return () => {
      cancelAnimation(lensProgress);
    };
  }, [lensProgress]);

  const startLens = useCallback(() => {
    if (canUseLens) {
      setLensPhase('active');
    }
  }, [canUseLens]);

  const endLens = useCallback(() => {
    setLensPhase((current) => (current === 'idle' ? current : 'settling'));
  }, []);

  const pulseLens = useCallback(() => {
    if (canUseLens) {
      setLensPhase('settling');
    }
  }, [canUseLens]);

  return {
    canUseLens,
    endLens,
    lensActive: canUseLens && lensPhase !== 'idle',
    lensPhase,
    lensProgress,
    pulseLens,
    setLensPhase,
    startLens,
  };
}
