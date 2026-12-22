import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { useEffect, useState } from 'react';
import { type LayoutChangeEvent, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useAmbientMotion, useLiveReducedMotion } from '../../motion-preferences';
import { ambientMotion, duration, easing } from '../../motion/tokens';
import { cn } from '../../utils';
import { Typography } from '../typography';
import { ProgressRing, type ProgressRingTone } from './progress-ring';
import { type ProgressStepItem, ProgressSteps } from './progress-steps';

export type ProgressStageCardProps = {
  barLabel?: string;
  barAside?: string;
  showBar?: boolean;
  percent: number | null;
  ringLabel: string;
  ringDetail?: string;
  tone?: ProgressRingTone;
  steps: readonly ProgressStepItem[];
  notice?: string;
  testID?: string;
};

function StageLinearBar({
  label,
  aside,
  percent,
  tone,
}: {
  label?: string;
  aside?: string;
  percent: number | null;
  tone: ProgressRingTone;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const clamped =
    percent === null || !Number.isFinite(percent)
      ? null
      : Math.min(100, Math.max(0, Math.round(percent)));
  const isIndeterminate = clamped === null;
  const fillClass =
    tone === 'success' ? 'bg-success' : tone === 'warning' ? 'bg-warning' : 'bg-primary';

  const handleLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next > 0 && next !== trackWidth) {
      setTrackWidth(next);
    }
  };

  return (
    <View className="gap-2">
      {label || aside ? (
        <View className="flex-row items-center justify-between gap-3">
          {label ? (
            <Typography.Caption emphasis="medium" fit="remaining" tone="default">
              {label}
            </Typography.Caption>
          ) : (
            <View />
          )}
          {aside ? (
            <Typography.Caption fit="shrink" format="numeric" tone="muted">
              {aside}
            </Typography.Caption>
          ) : null}
        </View>
      ) : null}
      <View
        accessible
        accessibilityLabel={label}
        accessibilityLiveRegion="polite"
        accessibilityRole="progressbar"
        accessibilityValue={clamped === null ? undefined : { min: 0, max: 100, now: clamped }}
        className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
        onLayout={handleLayout}
      >
        {trackWidth > 0 ? (
          isIndeterminate ? (
            <StageIndeterminatePill fillClass={fillClass} trackWidth={trackWidth} />
          ) : (
            <StageDeterminateFill fillClass={fillClass} percent={clamped} trackWidth={trackWidth} />
          )
        ) : null}
      </View>
    </View>
  );
}

function StageDeterminateFill({
  fillClass,
  percent,
  trackWidth,
}: {
  fillClass: string;
  percent: number;
  trackWidth: number;
}) {
  const reducedMotion = useLiveReducedMotion();
  const offset = useSharedValue(-trackWidth * (1 - percent / 100));

  useEffect(() => {
    const targetOffset = -trackWidth * (1 - percent / 100);
    if (reducedMotion) {
      cancelAnimation(offset);
      offset.set(targetOffset);
      return;
    }
    offset.set(
      withTiming(targetOffset, {
        duration: duration.fast,
        easing: easing.settle,
        reduceMotion: ReduceMotion.Never,
      }),
    );
    return () => cancelAnimation(offset);
  }, [offset, percent, reducedMotion, trackWidth]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.get() }],
  }));

  return (
    <Animated.View
      className={cn('h-full rounded-full', fillClass)}
      style={[{ width: trackWidth }, fillStyle]}
    />
  );
}

function StageIndeterminatePill({
  fillClass,
  trackWidth,
}: {
  fillClass: string;
  trackWidth: number;
}) {
  const canAnimate = useAmbientMotion(true);
  const pillWidth = Math.max(48, Math.round(trackWidth * 0.36));
  const restOffset = (trackWidth - pillWidth) / 2;
  const offset = useSharedValue(canAnimate ? -pillWidth : restOffset);

  useEffect(() => {
    if (!canAnimate) {
      cancelAnimation(offset);
      offset.set(restOffset);
      return;
    }
    offset.set(-pillWidth);
    offset.set(
      withRepeat(
        withTiming(trackWidth, {
          duration: ambientMotion.pulseDuration,
          easing: easing.inOut,
        }),
        -1,
        false,
        undefined,
        ReduceMotion.Never,
      ),
    );
    return () => cancelAnimation(offset);
  }, [canAnimate, offset, pillWidth, restOffset, trackWidth]);

  const pillStyle = useAnimatedStyle(() => ({
    opacity: canAnimate ? 1 : 0.72,
    transform: [{ translateX: offset.get() }],
  }));

  return (
    <Animated.View
      className={cn('h-full rounded-full', fillClass)}
      style={[{ width: pillWidth }, pillStyle]}
    />
  );
}

/**
 * Unified multi-stage progress card combining a top linear bar, a centered
 * circular ring, a connected step timeline, and an optional inline error notice.
 */
export function ProgressStageCard({
  barLabel,
  barAside,
  showBar = true,
  percent,
  ringLabel,
  ringDetail,
  tone = 'default',
  steps,
  notice,
  testID,
}: ProgressStageCardProps) {
  return (
    <View
      className="gap-5 rounded-3xl border border-border-subtle border-continuous bg-card p-5"
      testID={testID}
    >
      {showBar ? (
        <StageLinearBar aside={barAside} label={barLabel} percent={percent} tone={tone} />
      ) : null}

      <View className="items-center py-1">
        <ProgressRing
          detail={ringDetail}
          label={ringLabel}
          percent={percent}
          size="lg"
          tone={tone}
        />
      </View>

      <View className="h-px bg-border-subtle" />

      <ProgressSteps steps={steps} variant="embedded" />

      {notice ? (
        <View className="flex-row items-start gap-2.5 rounded-2xl border border-error-border bg-error-subtle px-3.5 py-3">
          <CircleAlertIcon accessible={false} className="mt-0.5 size-4 shrink-0 text-error" />
          <Text className="flex-1 text-sm leading-5 text-error-subtle-foreground">{notice}</Text>
        </View>
      ) : null}
    </View>
  );
}
