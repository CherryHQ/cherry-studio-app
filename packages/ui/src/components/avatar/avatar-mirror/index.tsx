import { Image } from '@ui/components/image';
import { Surface } from '@ui/components/surface';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { avatarMetrics } from '@ui/layout/avatar-metrics';
import { useAmbientMotion } from '@ui/motion-preferences';
import { ambientMotion, duration, easing, spring } from '@ui/motion/tokens';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { type ReactNode, use, useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AvatarStackContext } from '../avatar-name-pill';
import type { AvatarImageProps } from '../avatar.types';

const MIRROR_EMOJI_SCALE = 0.76;
const STACK_BARE_SEAT_OFFSET = 5;

export type AvatarMirrorContentKind = 'vector' | 'image' | 'emoji';

export type AvatarMirrorProps = {
  accessibilityLabel: string;
  active?: boolean;
  badge?: ReactNode;
  cachePolicy?: AvatarImageProps['cachePolicy'];
  children?: ReactNode;
  contentKind?: AvatarMirrorContentKind;
  emoji?: string;
  height?: number;
  onPress?: () => void;
  recyclingKey?: AvatarImageProps['recyclingKey'];
  source?: AvatarImageProps['source'];
  testID?: string;
  width?: number;
};

/**
 * Floating circular glass mirror for presenting an Agent's live persona or portrait.
 *
 * Motion treatments:
 * - Image breath: gentle 1.0 <-> 1.035 scale pulse while `active` is true so uploaded
 *   photos feel alive inside the glass; owner is `AvatarMirror`, interrupted by settling back to
 *   `1.0` via `spring.settle`, and disabled under Reduce Motion.
 * - Mirror sheen sweep: a diagonal specular highlight sweeps across the glass on tap (`onPress`),
 *   giving immediate optical feedback without blocking navigation; interrupted by restarting from
 *   the leading edge and skipped under Reduce Motion.
 */
export function AvatarMirror({
  accessibilityLabel,
  active = false,
  badge,
  cachePolicy = 'memory-disk',
  children,
  contentKind,
  emoji,
  height = avatarMetrics.mirror.height,
  onPress,
  recyclingKey,
  source,
  testID,
  width = avatarMetrics.mirror.width,
}: AvatarMirrorProps) {
  const stack = use(AvatarStackContext);
  const shadowColor = useThemeColor('constant-black');
  const resolvedContentKind =
    contentKind ?? (source ? 'image' : emoji !== undefined ? 'emoji' : 'vector');
  const mirrorUnit = Math.min(width, height);
  const canAnimate = useAmbientMotion(true);
  const sheenProgress = useSharedValue(-1);
  const imageBreath = useSharedValue(1);

  useEffect(() => {
    if (resolvedContentKind !== 'image') {
      imageBreath.set(1);
      return;
    }
    if (active && canAnimate) {
      imageBreath.set(1);
      imageBreath.set(
        withRepeat(
          withTiming(1.035, { duration: ambientMotion.pulseDuration, easing: easing.inOut }),
          -1,
          true,
          undefined,
          ReduceMotion.Never,
        ),
      );
    } else {
      imageBreath.set(
        canAnimate ? withSpring(1, { ...spring.settle, reduceMotion: ReduceMotion.Never }) : 1,
      );
    }
    return () => cancelAnimation(imageBreath);
  }, [active, canAnimate, imageBreath, resolvedContentKind]);

  useEffect(() => () => cancelAnimation(sheenProgress), [sheenProgress]);

  const triggerSheen = useCallback(() => {
    if (!canAnimate) return;
    sheenProgress.set(-1);
    sheenProgress.set(
      withSequence(
        withTiming(1, {
          duration: duration.slow,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        }),
        withTiming(-1, { duration: 0, reduceMotion: ReduceMotion.Never }),
      ),
    );
  }, [canAnimate, sheenProgress]);

  const handlePress = useCallback(() => {
    triggerSheen();
    onPress?.();
  }, [onPress, triggerSheen]);

  const imageAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: imageBreath.get() }],
  }));

  const sheenAnimatedStyle = useAnimatedStyle(() => {
    const progress = sheenProgress.get();
    return {
      opacity: progress > -1 && progress < 1 ? 0.55 : 0,
      transform: [{ translateX: progress * (width * 1.15) }, { rotate: '22deg' }],
    };
  });

  const isBareStacked = Boolean(stack && !source && resolvedContentKind !== 'image');

  const innerArtwork = isBareStacked ? (
    <View
      className="relative flex-1 items-center justify-center"
      style={[styles.bareSeat, { shadowColor }]}
    >
      {children ? (
        children
      ) : (
        <Text style={{ fontSize: Math.round(mirrorUnit * MIRROR_EMOJI_SCALE) }}>{emoji ?? ''}</Text>
      )}
    </View>
  ) : (
    <View className="relative flex-1 overflow-hidden rounded-full">
      {source ? (
        <Animated.View style={[StyleSheet.absoluteFill, imageAnimatedStyle]}>
          <Image
            accessibilityIgnoresInvertColors
            cachePolicy={cachePolicy}
            contentFit="cover"
            contentPosition="top"
            recyclingKey={recyclingKey}
            source={source}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : resolvedContentKind === 'image' ? (
        <Animated.View style={[StyleSheet.absoluteFill, imageAnimatedStyle]}>
          {children}
        </Animated.View>
      ) : children ? (
        <View className="flex-1 items-center justify-center">{children}</View>
      ) : (
        <View className="flex-1 items-center justify-center">
          <Text style={{ fontSize: Math.round(mirrorUnit * MIRROR_EMOJI_SCALE) }}>
            {emoji ?? ''}
          </Text>
        </View>
      )}

      {/* Tap specular sweep */}
      <Animated.View
        className="absolute -top-4 -bottom-4 w-7 bg-foreground/10 dark:bg-constant-white/25"
        pointerEvents="none"
        style={sheenAnimatedStyle}
      />
    </View>
  );

  const mirrorBody = (
    <View
      className={
        isBareStacked
          ? 'relative'
          : stack
            ? 'relative rounded-full shadow-xs shadow-constant-black/10 dark:shadow-constant-black/40'
            : 'relative rounded-full shadow-md'
      }
      style={{ height, width }}
    >
      {stack ? (
        innerArtwork
      ) : (
        <Surface
          interactive={Boolean(onPress)}
          shape="circle"
          style={{ height, width }}
          tone="chrome"
        >
          {innerArtwork}
        </Surface>
      )}
      {badge ? (
        <View className="absolute -right-0.5 -bottom-0.5" pointerEvents="none">
          {badge}
        </View>
      ) : null}
    </View>
  );

  if (onPress) {
    if (stack) {
      return (
        <Pressable
          accessible
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          hitSlop={8}
          onPress={handlePress}
          onPressIn={stack.handlePressIn}
          onPressOut={stack.handlePressOut}
          testID={testID}
        >
          {mirrorBody}
        </Pressable>
      );
    }

    return (
      <TactilePressable
        accessible
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        hitSlop={8}
        onPress={handlePress}
        testID={testID}
      >
        {mirrorBody}
      </TactilePressable>
    );
  }

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
      testID={testID}
    >
      {mirrorBody}
    </View>
  );
}

const styles = StyleSheet.create({
  bareSeat: {
    shadowOffset: { height: 2, width: 0 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
    transform: [{ translateY: STACK_BARE_SEAT_OFFSET }],
  },
});
