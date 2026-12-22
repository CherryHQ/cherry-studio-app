import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { useCallback, useLayoutEffect, useMemo } from 'react';
import { I18nManager, Pressable, Text, View } from 'react-native';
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
import { Spinner } from '../loading/spinner';

export type SlideToConfirmState = 'idle' | 'pending' | 'success' | 'error';

type SlideToConfirmBaseProps = {
  label: string;
  confirmAccessibilityLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  tone?: 'default' | 'destructive';
  testID?: string;
};

export type SlideToConfirmProps = SlideToConfirmBaseProps &
  (
    | {
        state?: undefined;
        pendingLabel?: never;
        successLabel?: never;
        errorLabel?: never;
        retryAccessibilityLabel?: never;
      }
    | {
        state: SlideToConfirmState;
        pendingLabel: string;
        successLabel: string;
        errorLabel: string;
        /** Gesture-free action label used by Screen Readers and Reduced Motion retry buttons. */
        retryAccessibilityLabel?: string;
      }
  );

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
 * Supports controlled async `pending | success | error` states: `pending` and `success` lock the
 * control and require explicit result labels, while `error` keeps slide, tap, and a11y retry active.
 */
export function SlideToConfirm({
  label,
  confirmAccessibilityLabel,
  onConfirm,
  disabled = false,
  tone = 'default',
  state = 'idle',
  pendingLabel,
  successLabel,
  errorLabel,
  retryAccessibilityLabel,
  testID,
}: SlideToConfirmProps) {
  const reducedMotion = useLiveReducedMotion({ pendingValue: false });
  const isInteractiveState = state === 'idle' || state === 'error';
  const isIdle = state === 'idle';
  const canSlide = isInteractiveState && !disabled && !reducedMotion;
  const isInteractive = isInteractiveState && !disabled;
  const direction = I18nManager.isRTL ? -1 : 1;
  const trackWidth = useSharedValue(0);
  const thumbWidth = useSharedValue(0);
  const position = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const returningAfterConfirm = useSharedValue(false);
  const drag = useSharedValue({ start: 0, confirmed: false });
  const travel = useDerivedValue(() =>
    thumbWidth.get() > 0 ? Math.max(0, trackWidth.get() - thumbWidth.get()) : 0,
  );

  useLayoutEffect(() => {
    if (!canSlide) {
      isDragging.set(false);
      position.set(0);
    }
  }, [canSlide, isDragging, position]);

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
          isDragging.set(true);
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
          isDragging.set(false);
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
    [canSlide, confirm, direction, drag, isDragging, position, returningAfterConfirm, travel],
  );
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: direction * clamp(position.get(), 0, travel.get()) }],
  }));
  const lensStyle = useAnimatedStyle(() => {
    const distance = travel.get();
    const progress = distance > 0 ? clamp(position.get() / distance, 0, 1) : 0;
    const active = isDragging.get() && progress > 0;
    return {
      opacity: active ? 0.35 + progress * 0.45 : 0,
      transform: [{ scaleX: active ? 1 + Math.min(progress, 0.7) * 0.16 : 1 }],
    };
  });

  const isDestructiveVisual = tone === 'destructive' || state === 'error';
  const fill = isDestructiveVisual ? 'bg-destructive' : 'bg-primary';
  const foreground = isDestructiveVisual
    ? 'text-destructive-foreground'
    : 'text-primary-foreground';
  const trackFill = reducedMotion && isInteractiveState ? fill : 'bg-secondary';
  const trackText = reducedMotion && isInteractiveState ? foreground : 'text-foreground';
  const iconStyle = { transform: [{ scaleX: direction }] };
  const activate = isInteractive ? confirm : undefined;
  const resolvedRetryAccessibilityLabel = retryAccessibilityLabel ?? confirmAccessibilityLabel;
  const activeLabel =
    state === 'pending'
      ? (pendingLabel ?? label)
      : state === 'success'
        ? (successLabel ?? label)
        : state === 'error'
          ? reducedMotion
            ? resolvedRetryAccessibilityLabel
            : (errorLabel ?? label)
          : reducedMotion
            ? confirmAccessibilityLabel
            : label;
  const resolvedAccessibilityLabel =
    state === 'pending'
      ? (pendingLabel ?? confirmAccessibilityLabel)
      : state === 'success'
        ? (successLabel ?? confirmAccessibilityLabel)
        : state === 'error'
          ? resolvedRetryAccessibilityLabel
          : confirmAccessibilityLabel;

  return (
    <GestureDetector gesture={pan}>
      <Pressable
        accessibilityActions={
          isInteractive ? [{ name: 'activate', label: resolvedAccessibilityLabel }] : undefined
        }
        accessibilityLabel={resolvedAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ busy: state === 'pending', disabled: !isInteractive }}
        className={cn(TRACK_CLASSES, trackFill, !isInteractive && 'opacity-70')}
        disabled={!isInteractive}
        onAccessibilityAction={activate}
        onAccessibilityTap={activate}
        onLayout={({ nativeEvent }) => trackWidth.set(nativeEvent.layout.width)}
        onPress={reducedMotion && isInteractive ? activate : undefined}
        testID={testID}
      >
        {isIdle ? (
          <Text className={cn('text-center font-medium', trackText)}>{activeLabel}</Text>
        ) : (
          <View className="flex-row items-center justify-center gap-2">
            {state === 'pending' ? (
              <Spinner size="sm" />
            ) : state === 'success' ? (
              <CheckIcon className="size-4 text-foreground" />
            ) : (
              <CircleAlertIcon
                className={cn('size-4', reducedMotion ? foreground : 'text-destructive')}
              />
            )}
            <Text
              className={cn(
                'text-center font-medium',
                state === 'error' && !reducedMotion ? 'text-destructive' : trackText,
              )}
            >
              {activeLabel}
            </Text>
          </View>
        )}
        {!reducedMotion && isInteractiveState && (
          <Animated.View
            className={cn(THUMB_CLASSES, fill)}
            onLayout={({ nativeEvent }) => thumbWidth.set(nativeEvent.layout.width)}
            pointerEvents="none"
            style={thumbStyle}
          >
            <Animated.View
              className="absolute inset-0 rounded-full border border-constant-white/35 bg-constant-white/20"
              style={lensStyle}
            />
            <ChevronRightIcon className={cn('size-5', foreground)} style={iconStyle} />
          </Animated.View>
        )}
      </Pressable>
    </GestureDetector>
  );
}
