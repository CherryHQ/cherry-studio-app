import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { getRecordingCancelMotion } from '@ui/components/composer/utils/recording-motion';
import { Spinner } from '@ui/components/loading/spinner';
import { MorphSlot } from '@ui/components/morph-slot';
import { ActivityDot } from '@ui/components/progress/activity-dot';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { haptics } from '@ui/haptics';
import { Inline } from '@ui/layout/content-stack';
import { duration, easing } from '@ui/motion';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import type { PropsWithChildren } from 'react';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { ComposerAction } from '../composer-action';

function Primary({ children, slotKey }: PropsWithChildren<{ slotKey: string }>) {
  return (
    <MorphSlot className="size-8" slotKey={slotKey}>
      {children}
    </MorphSlot>
  );
}

type RecordingState = 'idle' | 'starting' | 'listening' | 'finishing';

function Status({ label, elapsed, testID }: { label: string; elapsed?: string; testID?: string }) {
  const listening = elapsed !== undefined;
  return (
    <Inline
      accessibilityLiveRegion="polite"
      gap="compact"
      size="compress"
      pointerEvents="none"
      testID={testID}
    >
      {listening ? <ActivityDot.Recording /> : null}
      <Typography.Body tone="muted" numberOfLines={1}>
        {label}
      </Typography.Body>
      {listening ? (
        <Typography.Body format="numeric" tone="muted">
          {elapsed}
        </Typography.Body>
      ) : null}
    </Inline>
  );
}

function Cancel({
  label,
  onCancel,
  testID,
}: {
  label: string;
  onCancel: () => void;
  testID?: string;
}) {
  const reducedMotion = useLiveReducedMotion();
  return (
    <Animated.View {...getRecordingCancelMotion(reducedMotion)}>
      <ComposerAction
        accessibilityLabel={label}
        onPress={() => {
          haptics.light();
          onCancel();
        }}
        testID={testID}
      >
        <Glyph icon={XIcon} size="control" />
      </ComposerAction>
    </Animated.View>
  );
}

/** Listening rests a little smaller and speech grows it back; the editor clips anything larger. */
const QUIET_SCALE = 0.86;

function RecordingButton({
  label,
  state,
  level,
  occluded = false,
  onStart,
  onStop,
  testID,
  busyTestID,
}: {
  label: string;
  state: RecordingState;
  level: SharedValue<number>;
  occluded?: boolean;
  onStart: () => void;
  onStop: () => void;
  testID?: string;
  busyTestID?: string;
}) {
  const isActive = state !== 'idle';
  const reducedMotion = useLiveReducedMotion();
  const glyphColor = useResolveClassNames('text-background').color;

  // Motion: while listening, the disc breathes with the input level so speaking is visibly heard.
  // It follows each level sample and settles to full size when dictation ends; with reduced motion
  // or when covered by the full-screen voice overlay, it stays still.
  const discStyle = useAnimatedStyle(() => {
    if (occluded) return { transform: [{ scale: 1 }] };
    const target =
      state === 'listening' && !reducedMotion
        ? QUIET_SCALE + Math.min(1, level.get()) * (1 - QUIET_SCALE)
        : 1;
    const scale = reducedMotion
      ? 1
      : withTiming(target, {
          duration: duration.fast / 2,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        });
    return { transform: [{ scale }] };
  });

  return (
    <ComposerAction
      accessibilityLabel={label}
      transparent
      disabled={state === 'starting' || state === 'finishing'}
      onPress={() => {
        if (isActive) {
          haptics.light();
          onStop();
        } else {
          onStart();
        }
      }}
      testID={testID}
    >
      {/* Match the 29pt circle drawn inside the 32pt send glyph. */}
      <Animated.View
        className="size-7.25 items-center justify-center rounded-full bg-foreground"
        style={discStyle}
      >
        {!occluded && state === 'finishing' ? (
          <Spinner
            color={typeof glyphColor === 'string' ? glyphColor : undefined}
            size="sm"
            testID={busyTestID}
          />
        ) : !occluded && isActive ? (
          <CheckIcon className="size-4.25 text-background" />
        ) : (
          <MicIcon className="size-4.25 text-background" />
        )}
      </Animated.View>
    </ComposerAction>
  );
}

export const RecordingControl = Object.assign(RecordingButton, { Primary, Status, Cancel });
