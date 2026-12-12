import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { useCallback, useLayoutEffect, useMemo } from 'react';
import { I18nManager, Pressable, Text } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  clamp,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../haptics';
import { useLiveReducedMotion } from '../../motion-preferences';
import { spring } from '../../motion/tokens';
import { cn } from '../../utils';

export type SlideToConfirmProps = {
  label: string;
  confirmAccessibilityLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  tone?: 'default' | 'destructive';
  testID?: string;
};

const CONFIRM_THRESHOLD = 0.8;
const PAN_SLOP = 8;
const RETURN_SPRING = {
  ...spring.settle,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
};
const TRACK_CLASSES = 'min-h-14 justify-center overflow-hidden rounded-full px-12 py-2';
const THUMB_CLASSES =
  'absolute inset-y-0 start-0 w-12 items-center justify-center rounded-full border-4 border-secondary';

/**
 * Queues confirmation and haptics once per drag at the first threshold crossing.
 * Vertical movement yields to scrolling.
 */
export function SlideToConfirm({
  label,
  confirmAccessibilityLabel,
  onConfirm,
  disabled = false,
  tone = 'default',
  testID,
}: SlideToConfirmProps) {
  const reducedMotion = useLiveReducedMotion({ pendingValue: false });
  const canSlide = !disabled && !reducedMotion;
  const direction = I18nManager.isRTL ? -1 : 1;
  const trackWidth = useSharedValue(0);
  const thumbWidth = useSharedValue(0);
  const position = useSharedValue(0);
  const returningAfterConfirm = useSharedValue(false);
  const drag = useSharedValue({ start: 0, confirmed: false });
  const travel = useDerivedValue(() =>
    thumbWidth.get() > 0 ? Math.max(0, trackWidth.get() - thumbWidth.get()) : 0,
  );

  useLayoutEffect(() => {
    if (!canSlide) position.set(0);
  }, [canSlide, position]);

  const confirm = useCallback(() => {
    haptics.medium();
    onConfirm();
  }, [onConfirm]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canSlide)
        .activeOffsetX(direction * PAN_SLOP)
        .failOffsetY([-PAN_SLOP, PAN_SLOP])
        .onStart(() => {
          'worklet';
          cancelAnimation(position);
          if (returningAfterConfirm.get()) {
            position.set(0);
            returningAfterConfirm.set(false);
          }
          drag.set({ start: position.get(), confirmed: false });
        })
        .onUpdate(({ translationX }) => {
          'worklet';
          const distance = travel.get();
          const { start, confirmed } = drag.get();
          if (distance === 0 || confirmed) return;
          const next = clamp(start + direction * translationX, 0, distance);
          if (next >= distance * CONFIRM_THRESHOLD) {
            drag.set({ start, confirmed: true });
            returningAfterConfirm.set(true);
            position.set(distance);
            scheduleOnRN(confirm);
          } else {
            position.set(next);
          }
        })
        .onEnd(({ velocityX }, success) => {
          'worklet';
          if (position.get() === 0) return;
          if (drag.get().confirmed) {
            position.set(
              withSpring(0, RETURN_SPRING, (finished) => {
                'worklet';
                if (finished) returningAfterConfirm.set(false);
              }),
            );
          } else {
            const velocity = success ? direction * velocityX : 0;
            position.set(withSpring(0, { ...RETURN_SPRING, velocity }));
          }
        }),
    [canSlide, confirm, direction, drag, position, returningAfterConfirm, travel],
  );
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: direction * clamp(position.get(), 0, travel.get()) }],
  }));
  const fill = tone === 'destructive' ? 'bg-destructive' : 'bg-primary';
  const foreground =
    tone === 'destructive' ? 'text-destructive-foreground' : 'text-primary-foreground';
  const trackFill = reducedMotion ? fill : 'bg-secondary';
  const trackText = reducedMotion ? foreground : 'text-foreground';
  const iconStyle = { transform: [{ scaleX: direction }] };
  const activate = disabled ? undefined : confirm;

  return (
    <GestureDetector gesture={pan}>
      <Pressable
        accessibilityActions={
          disabled ? undefined : [{ name: 'activate', label: confirmAccessibilityLabel }]
        }
        accessibilityLabel={confirmAccessibilityLabel}
        accessibilityRole="button"
        className={cn(TRACK_CLASSES, trackFill, disabled && 'opacity-50')}
        disabled={disabled}
        onAccessibilityAction={activate}
        onAccessibilityTap={activate}
        onLayout={({ nativeEvent }) => trackWidth.set(nativeEvent.layout.width)}
        onPress={reducedMotion ? activate : undefined}
        testID={testID}
      >
        <Text className={cn('text-center font-medium', trackText)}>
          {reducedMotion ? confirmAccessibilityLabel : label}
        </Text>
        {!reducedMotion && (
          <Animated.View
            className={cn(THUMB_CLASSES, fill)}
            onLayout={({ nativeEvent }) => thumbWidth.set(nativeEvent.layout.width)}
            pointerEvents="none"
            style={thumbStyle}
          >
            <ChevronRightIcon className={cn('size-5', foreground)} style={iconStyle} />
          </Animated.View>
        )}
      </Pressable>
    </GestureDetector>
  );
}
