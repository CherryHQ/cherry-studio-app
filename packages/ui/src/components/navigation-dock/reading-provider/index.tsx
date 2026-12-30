import { type PropsWithChildren, useLayoutEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { NavigationReadingContext } from '../../../layout/reading-dock';

/** Share the playhead across the native screen stack and its sibling navigation chrome. */
export function ReadingProvider({
  children,
  enabled,
  expandLabel,
}: PropsWithChildren<{ enabled: boolean; expandLabel: string }>) {
  const requested = useSharedValue(false);
  const progress = useSharedValue(0);
  // The row owns its glass. Disabling the screen's control leaves that glass
  // hidden in place so switching tabs doesn't allocate another native surface.
  const supported = Platform.OS === 'ios' || Platform.OS === 'android';
  const value = useMemo(
    () => (supported ? { enabled, requested, progress, expandLabel } : null),
    [enabled, expandLabel, progress, requested, supported],
  );

  useLayoutEffect(() => {
    if (!enabled || !supported) {
      requested.set(false);
      progress.set(0);
    }
  }, [enabled, progress, requested, supported]);

  return <NavigationReadingContext value={value}>{children}</NavigationReadingContext>;
}
