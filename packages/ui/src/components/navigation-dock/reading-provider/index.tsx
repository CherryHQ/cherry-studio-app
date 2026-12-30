import { type PropsWithChildren, useCallback, useLayoutEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import {
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import {
  NavigationReadingContext,
  type ReadingDockAvailability,
} from '../../../layout/reading-dock';
import { duration, easing } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';

/** Share the playhead across the native screen stack and its sibling navigation chrome. */
export function ReadingProvider({
  children,
  enabled,
  expandLabel,
}: PropsWithChildren<{ enabled: boolean; expandLabel: string }>) {
  const requested = useSharedValue(false);
  const progress = useSharedValue(0);
  const availability = useSharedValue<ReadingDockAvailability>('blocked');
  const actions = useMemo(
    () => ({
      requestCollapse: () => requested.set(true),
      expand: () => requested.set(false),
    }),
    [requested],
  );
  const reportAvailability = useCallback(
    (next: ReadingDockAvailability) => {
      'worklet';
      availability.set(next);
    },
    [availability],
  );
  const release = useCallback(() => {
    availability.set('blocked');
    requested.set(false);
    progress.set(0);
  }, [availability, progress, requested]);

  // Keep the glass mounted when the active screen gives up the row. Only the
  // motion observer needs the live accessibility preference and scroll intent.
  const supported = Platform.OS === 'ios' || Platform.OS === 'android';
  const value = useMemo(
    () =>
      supported
        ? { enabled, expandLabel, progress, actions, row: { reportAvailability, release } }
        : null,
    [actions, enabled, expandLabel, progress, release, reportAvailability, supported],
  );

  useLayoutEffect(() => {
    if (!enabled || !supported) release();
  }, [enabled, release, supported]);

  return (
    <NavigationReadingContext value={value}>
      {children}
      {value?.enabled ? (
        <ReadingMotion availability={availability} progress={progress} requested={requested} />
      ) : null}
    </NavigationReadingContext>
  );
}

/** A temporary block preserves the scroll intent. Editing takes priority and
 * restores the strip on the faster curve. Reduced motion settles immediately. */
function ReadingMotion({
  availability,
  progress,
  requested,
}: {
  availability: SharedValue<ReadingDockAvailability>;
  progress: SharedValue<number>;
  requested: SharedValue<boolean>;
}) {
  const reducedMotion = useLiveReducedMotion();
  useAnimatedReaction(
    () => {
      const row = availability.get();
      return {
        minimize: row === 'available' && requested.get(),
        editing: row === 'editing',
        reducedMotion,
      };
    },
    (next, previous) => {
      if (
        previous &&
        next.minimize === previous.minimize &&
        next.reducedMotion === previous.reducedMotion &&
        next.editing === previous.editing
      )
        return;
      const target = Number(next.minimize);
      const remaining = Math.abs(target - progress.get());
      // Play the same curve backwards from the current frame, even on a quick reversal.
      progress.set(
        next.reducedMotion || !remaining
          ? target
          : withTiming(target, {
              duration: remaining * (next.editing ? duration.fast : duration.readingDock),
              easing: next.editing ? easing.sheet : easing.linear,
              reduceMotion: ReduceMotion.Never,
            }),
      );
    },
  );
  return null;
}
