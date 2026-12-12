import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import type { CanvasRef } from '@shopify/react-native-skia';
import { useCallback, useRef } from 'react';
import {
  cancelAnimation,
  type SharedValue,
  useAnimatedReaction,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';

import { checkSpringConfig, LOGO_DRAW_SEGMENTS, logoDrawTiming } from '../utils/constants';

type UseLogoDrawProgressOptions = {
  /** Master progress the timeline drives (or only observes when controlled). */
  progress: SharedValue<number>;
  /** True when the caller supplies an external progress value. */
  controlled: boolean;
  /** Start the timeline on mount (uncontrolled mode only). */
  autoPlay: boolean;
  /** Fires once on the JS thread when the draw reaches the end. */
  onSettle: () => void;
};

/**
 * Drives the master progress: the orange phase is one ease-in-out ramp up to
 * the check segment, then a spring lands (and slightly overshoots) the green
 * check. Returns `play`, which (re)starts the timeline from zero, and
 * `finish`, which jumps it to the settled end.
 *
 * In controlled mode nothing is driven; `onSettle` fires each time the
 * external progress crosses 1 from below.
 */
export function useLogoDrawProgress({
  progress,
  controlled,
  autoPlay,
  onSettle,
}: UseLogoDrawProgressOptions) {
  const reducedMotion = useLiveReducedMotion();
  const settle = useCommittedCallback(onSettle);
  const attached = useRef(false);

  const play = useCallback(() => {
    if (controlled) {
      return;
    }
    cancelAnimation(progress);
    if (reducedMotion) {
      progress.value = 1;
      settle();
      return;
    }
    progress.value = 0;
    progress.value = withSequence(
      withTiming(LOGO_DRAW_SEGMENTS.check.from, logoDrawTiming),
      withSpring(1, checkSpringConfig, (settled) => {
        if (settled) {
          scheduleOnRN(settle);
        }
      }),
    );
  }, [controlled, progress, reducedMotion, settle]);

  const finish = useCallback(() => {
    if (controlled) {
      return;
    }
    cancelAnimation(progress);
    progress.value = 1;
    settle();
  }, [controlled, progress, settle]);

  const attachCanvas = useCallback(
    (canvas: CanvasRef | null) => {
      if (!canvas) return;
      attached.current = true;
      return () => {
        attached.current = false;
        if (!controlled) cancelAnimation(progress);
      };
    },
    [controlled, progress],
  );

  const playAttached = useCommittedCallback(() => {
    if (attached.current && autoPlay && !controlled) play();
  });
  useAnimatedReaction(
    () => ({ enabled: autoPlay && !controlled, reducedMotion }),
    ({ enabled }) => {
      if (enabled) scheduleOnRN(playAttached);
    },
  );

  useAnimatedReaction(
    () => progress.value >= 1,
    (atEnd, previous) => {
      if (controlled && atEnd && previous === false) {
        scheduleOnRN(settle);
      }
    },
  );

  return { play, finish, attachCanvas };
}
