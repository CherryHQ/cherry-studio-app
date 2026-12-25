import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import MicOffIcon from '@cherrystudio/app-icons/icons/mic-off';
import PhoneOffIcon from '@cherrystudio/app-icons/icons/phone-off';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type EntryExitAnimationFunction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../../haptics';
import { Inline } from '../../../layout/content-stack';
import { toolbarMetrics } from '../../../layout/toolbar-metrics';
import { duration, easing, spring } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { useThemeColor } from '../../../utils/use-theme-color';
import { Button } from '../../button';
import { Spinner } from '../../loading/spinner';
import { PlaybackWaveform } from '../../progress/playback-waveform';
import { Surface } from '../../surface';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import type { RealtimeVoiceFloatingPillProps } from '../realtime-voice.types';

const PILL_TOP_GAP = 6;
const PILL_BOTTOM_CLEARANCE = 140;
const pillTiming = { duration: duration.fast, easing: easing.sheet };

const pillEnter: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateY: -8 }, { scale: 0.96 }] },
    animations: {
      opacity: withTiming(1, pillTiming),
      transform: [{ translateY: withTiming(0, pillTiming) }, { scale: withTiming(1, pillTiming) }],
    },
  };
};

const pillExit: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    animations: {
      opacity: withTiming(0, pillTiming),
      transform: [
        { translateY: withTiming(-8, pillTiming) },
        { scale: withTiming(0.96, pillTiming) },
      ],
    },
  };
};

export function RealtimeVoiceFloatingPill({
  title,
  statusLine,
  phase,
  muted,
  ready,
  labels,
  onExpand,
  onToggleMute,
  onEnd,
}: RealtimeVoiceFloatingPillProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reducedMotion = useLiveReducedMotion();
  const primaryColor = useThemeColor('primary');

  const baseTop = insets.top + toolbarMetrics.rowHeight + PILL_TOP_GAP;
  const maxTranslateY = Math.max(0, windowHeight - baseTop - insets.bottom - PILL_BOTTOM_CLEARANCE);

  const offsetY = useSharedValue(0);
  const startY = useSharedValue(0);

  const panGesture = Gesture.Pan()
    .minDistance(6)
    .onBegin(() => {
      startY.set(offsetY.get());
    })
    .onUpdate((event) => {
      const next = Math.max(0, Math.min(maxTranslateY, startY.get() + event.translationY));
      offsetY.set(next);
    })
    .onEnd(() => {
      const clamped = Math.max(0, Math.min(maxTranslateY, offsetY.get()));
      offsetY.set(reducedMotion ? clamped : withSpring(clamped, spring.settle));
    });

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: offsetY.get() }],
  }));

  const isConnecting = phase === 'connecting' || phase === 'reconnecting' || phase === 'ending';
  const motion = reducedMotion ? {} : { entering: pillEnter, exiting: pillExit };

  return (
    <Animated.View
      className="absolute right-4 left-4 z-40"
      pointerEvents="box-none"
      style={[{ top: baseTop }, dragStyle]}
      testID="realtime-voice-floating-pill"
      {...motion}
    >
      <GestureDetector gesture={panGesture}>
        <View className="w-full max-w-120 self-center rounded-full shadow-md">
          <Surface interactive shape="pill">
            <View className="flex-row items-center gap-2.5 rounded-full border border-border pr-2 pl-2.5">
              <View
                className={`size-8 shrink-0 items-center justify-center rounded-full ${
                  muted ? 'bg-destructive/15' : 'bg-primary/10'
                }`}
              >
                {isConnecting ? (
                  <Spinner color={primaryColor} size="sm" />
                ) : muted ? (
                  <Glyph icon={MicOffIcon} size="inline" tone="destructive" />
                ) : (
                  <PlaybackWaveform playing={ready} />
                )}
              </View>

              <Pressable
                accessibilityHint={title}
                accessibilityLabel={labels.expand}
                accessibilityRole="button"
                className="min-w-0 flex-1 py-2 active:opacity-75"
                onPress={() => {
                  haptics.light();
                  onExpand();
                }}
                testID="realtime-voice-expand"
              >
                <Inline gap="tight">
                  <Typography.Compact emphasis="medium" fit="compress" numberOfLines={1}>
                    {title}
                  </Typography.Compact>
                  <Glyph icon={ChevronRightIcon} size="caption" tone="muted" fixed />
                </Inline>
                <Typography.Caption format="numeric" numberOfLines={1} tone="muted">
                  {statusLine}
                </Typography.Caption>
              </Pressable>

              <Inline gap="snug" size="fixed">
                <Button
                  accessibilityLabel={muted ? labels.unmute : labels.mute}
                  disabled={!ready}
                  haptic="light"
                  icon={
                    muted ? (
                      <MicOffIcon className="text-destructive-foreground" size={14} />
                    ) : (
                      <MicIcon className="text-foreground" size={14} />
                    )
                  }
                  onPress={onToggleMute}
                  shape="pill"
                  size="xs"
                  testID="realtime-pill-mute"
                  variant={muted ? 'destructive' : 'secondary'}
                />
                <Button
                  accessibilityLabel={labels.end}
                  disabled={phase === 'ending'}
                  haptic="medium"
                  icon={<PhoneOffIcon className="text-destructive-foreground" size={14} />}
                  onPress={onEnd}
                  shape="pill"
                  size="xs"
                  testID="realtime-pill-end"
                  variant="destructive"
                />
              </Inline>
            </View>
          </Surface>
        </View>
      </GestureDetector>
    </Animated.View>
  );
}
