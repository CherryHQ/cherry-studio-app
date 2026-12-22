import { useCallback } from 'react';
import { withThemeTransition } from 'react-native-nitro-theme-transition';

import { useLiveReducedMotion } from '../motion-preferences';

// A fade stays invisible when switching from an explicit mode to an identical system palette.
// Keep the existing duration and native settling frames for the synchronous theme commit.
const themeFade = { kind: 'fade', durationMs: 800 } as const;

/** Apply under the old screen snapshot, or immediately when the user reduces motion. */
export function useThemeTransition() {
  const reducedMotion = useLiveReducedMotion();
  return useCallback(
    (apply: () => void) => {
      if (reducedMotion) apply();
      else withThemeTransition(apply, themeFade);
    },
    [reducedMotion],
  );
}
