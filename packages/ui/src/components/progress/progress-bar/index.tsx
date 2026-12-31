import { Spinner } from '@ui/components/loading/spinner';
import { Typography } from '@ui/components/typography';
import { useAmbientMotion, useLiveReducedMotion } from '@ui/motion-preferences';
import { ambientMotion, duration, easing } from '@ui/motion/tokens';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

const PROGRESS_TRACK_WIDTH = 248;
const INDETERMINATE_PILL_WIDTH = 94;
const REDUCED_MOTION_PILL_OFFSET = (PROGRESS_TRACK_WIDTH - INDETERMINATE_PILL_WIDTH) / 2;

export type ProgressBarProps = {
  /** A missing total shows an activity indicator. A known zero is a determinate value. */
  percent: number | null;
  label: string;
} & ({ layout: 'panel'; preparingLabel: string } | { layout?: 'inline' | 'dialog' });

export function ProgressBar(props: ProgressBarProps) {
  const { label, percent } = props;
  const value =
    percent === null || !Number.isFinite(percent) ? null : Math.min(100, Math.max(0, percent));
  if (props.layout === 'panel') {
    return (
      <View className="mt-7 min-h-11 w-62 items-center">
        {value === null ? (
          <IndeterminateProgressBar label={props.preparingLabel} />
        ) : (
          <DeterminateProgressBar percent={value} title={label} />
        )}
      </View>
    );
  }
  const dialog = props.layout === 'dialog';
  if (value === null && dialog) {
    return (
      <View className="h-6 flex-row items-center gap-3">
        <Spinner size="sm" />
        <Typography.Description>{label}</Typography.Description>
      </View>
    );
  }
  return value === null ? (
    <View className="h-8 items-center justify-center">
      <Spinner accessibilityLabel={label} size="sm" />
    </View>
  ) : (
    <View
      accessibilityLabel={label}
      accessibilityLiveRegion={dialog ? undefined : 'polite'}
      accessibilityRole="progressbar"
      accessibilityValue={{ max: 100, min: 0, now: value }}
      className={dialog ? 'h-6 flex-row items-center gap-3' : 'flex-row items-center gap-3'}
    >
      <View className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
        <View className="h-full rounded-full bg-foreground" style={{ width: `${value}%` }} />
      </View>
      <Text className="w-10 text-right text-sm tabular-nums text-muted-foreground">{value}%</Text>
    </View>
  );
}

/** Each phase owns its shared value. Switching to a known total unmounts the looping pill. */
function IndeterminateProgressBar({ label }: { label: string }) {
  const canAnimate = useAmbientMotion(true);
  const offset = useSharedValue(
    canAnimate ? -INDETERMINATE_PILL_WIDTH : REDUCED_MOTION_PILL_OFFSET,
  );

  useEffect(() => {
    if (!canAnimate) {
      cancelAnimation(offset);
      offset.value = REDUCED_MOTION_PILL_OFFSET;
      return;
    }

    offset.value = -INDETERMINATE_PILL_WIDTH;
    offset.value = withRepeat(
      withTiming(PROGRESS_TRACK_WIDTH, {
        duration: ambientMotion.pulseDuration,
        easing: easing.inOut,
      }),
      -1,
      false,
      undefined,
      ReduceMotion.Never,
    );
    return () => cancelAnimation(offset);
  }, [canAnimate, offset]);

  const pillStyle = useAnimatedStyle(() => ({
    opacity: canAnimate ? 1 : 0.72,
    transform: [{ translateX: offset.value }],
  }));

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      className="w-full items-center"
    >
      <View className="h-1.5 w-62 overflow-hidden rounded-full bg-secondary">
        <Animated.View className="h-full w-23.5 rounded-full bg-foreground" style={pillStyle} />
      </View>
      <Text className="mt-2.5 text-center text-xs font-medium text-muted-foreground">{label}</Text>
    </View>
  );
}

function DeterminateProgressBar({ percent, title }: { percent: number; title: string }) {
  const reducedMotion = useLiveReducedMotion();
  const offset = useSharedValue(-PROGRESS_TRACK_WIDTH * (1 - percent / 100));

  useEffect(() => {
    const targetOffset = -PROGRESS_TRACK_WIDTH * (1 - percent / 100);
    if (reducedMotion) {
      cancelAnimation(offset);
      offset.value = targetOffset;
      return;
    }
    offset.value = withTiming(targetOffset, {
      duration: duration.instant,
      easing: easing.linear,
      reduceMotion: ReduceMotion.Never,
    });
  }, [offset, percent, reducedMotion]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.value }],
  }));

  return (
    <View
      accessible
      accessibilityLabel={title}
      accessibilityLiveRegion="polite"
      accessibilityRole="progressbar"
      accessibilityValue={{ max: 100, min: 0, now: percent }}
      className="w-full items-center"
    >
      <View className="h-1.5 w-62 overflow-hidden rounded-full bg-secondary">
        <Animated.View className="h-full w-62 rounded-full bg-foreground" style={fillStyle} />
      </View>
      <Text className="mt-2.5 text-center text-xs font-medium tabular-nums text-muted-foreground">
        {percent}%
      </Text>
    </View>
  );
}
