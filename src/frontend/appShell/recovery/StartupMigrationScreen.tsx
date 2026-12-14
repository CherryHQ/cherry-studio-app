import { Image, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { ambientMotion, duration, easing } from '@cherrystudio/ui/motion';
import { useAmbientMotion, useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { use, useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { getAppLogo } from '@/frontend/appShell/branding';
import { useStartupReadyAfterFrames } from '@/frontend/appShell/startup';
import i18n from '@/frontend/i18n';

const PROGRESS_TRACK_WIDTH = 248;
const INDETERMINATE_PILL_WIDTH = 94;
const REDUCED_MOTION_PILL_OFFSET = (PROGRESS_TRACK_WIDTH - INDETERMINATE_PILL_WIDTH) / 2;

const FALLBACK_COPY = {
  'recovery.migrating.description':
    'Optimizing your conversations and data. Keep Cherry Studio open while this finishes.',
  'recovery.migrating.preparing': 'Preparing local database…',
  'recovery.migrating.resumeHint': 'Progress is saved safely if interrupted.',
  'recovery.migrating.title': 'Updating local data',
} as const;

function translate(key: keyof typeof FALLBACK_COPY) {
  return i18n.isInitialized ? i18n.t(key) : FALLBACK_COPY[key];
}

export function StartupMigrationScreen({
  progress,
}: {
  progress: { completed: number; total: number };
}) {
  const reportReady = useStartupReadyAfterFrames();
  const insets = use(SafeAreaInsetsContext) ?? { bottom: 0, left: 0, right: 0, top: 0 };
  const { theme } = useUniwind();
  const logo = getAppLogo(theme === 'dark' ? 'dark' : 'light');

  const title = translate('recovery.migrating.title');
  const description = translate('recovery.migrating.description');
  const preparingLabel = translate('recovery.migrating.preparing');
  const resumeHint = translate('recovery.migrating.resumeHint');

  const percent =
    progress.total > 0
      ? Math.min(100, Math.max(0, Math.floor((progress.completed / progress.total) * 100)))
      : null;

  return (
    <View
      className="flex-1 bg-background px-8"
      onLayout={reportReady}
      style={{ paddingBottom: Math.max(insets.bottom, 16), paddingTop: insets.top }}
    >
      <ContentStack align="center" justify="center" size="fill">
        <View className="w-full -translate-y-3.5 items-center">
          <View className="mb-6 size-18 overflow-hidden rounded-3xl border border-border">
            <Image
              accessibilityIgnoresInvertColors
              className="size-full"
              contentFit="cover"
              source={logo}
            />
          </View>
          <ContentStack align="center" gap="compact">
            <Typography.SubsectionTitle align="center">{title}</Typography.SubsectionTitle>
            <Text className="max-w-71 text-center text-sm text-muted-foreground">
              {description}
            </Text>
          </ContentStack>
          <View className="mt-7 min-h-11 w-62 items-center">
            <MigrationProgressIndicator
              percent={percent}
              preparingLabel={preparingLabel}
              title={title}
            />
          </View>
        </View>
      </ContentStack>
      <View className="items-center pb-2">
        <Text className="max-w-72 text-center text-xs text-muted-foreground">{resumeHint}</Text>
      </View>
    </View>
  );
}

/**
 * UI-thread migration progress indicator triggered while long database upgrades run during boot.
 * Owned by `StartupMigrationScreen`; cancels cleanly on unmount/transition to determinate state
 * and degrades to static centered pill (indeterminate) or immediate jumps under Reduce Motion.
 */
function MigrationProgressIndicator({
  percent,
  preparingLabel,
  title,
}: {
  percent: number | null;
  preparingLabel: string;
  title: string;
}) {
  if (percent === null) {
    return <IndeterminateProgressBar label={preparingLabel} />;
  }
  return <DeterminateProgressBar percent={percent} title={title} />;
}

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
