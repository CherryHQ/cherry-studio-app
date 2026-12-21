import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Pressable, Text, View, type ViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  clamp,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../haptics';
import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GlassLens,
  useGlassLensSnapshot,
} from '../../materials/glass-lens';
import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing, glassMotion, spring } from '../../motion/tokens';
import { cn } from '../../utils';
import { Spinner } from '../loading/spinner';
import { MorphSlot } from '../morph-slot';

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
const DEFAULT_TRACK_HEIGHT = 56;
const RETURN_SPRING = {
  ...spring.settle,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
};
const LENS_BLOOM_TIMING = {
  duration: duration.loupeBloom,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const LENS_SETTLE_TIMING = {
  duration: duration.loupeSettle,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const TRACK_CLASSES = 'min-h-14 justify-center rounded-full px-12 py-2';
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
  const cleanContentRef = useRef<ViewInstance>(null);
  const [measuredTrackWidth, setMeasuredTrackWidth] = useState(0);
  const [measuredTrackHeight, setMeasuredTrackHeight] = useState(DEFAULT_TRACK_HEIGHT);
  const [lensPhase, setLensPhase] = useState<'idle' | 'active' | 'settling'>('idle');
  const lensActive = canSlide && lensPhase !== 'idle';

  const trackWidth = useSharedValue(0);
  const trackHeight = useSharedValue(DEFAULT_TRACK_HEIGHT);
  const thumbWidth = useSharedValue(0);
  const position = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const lensProgress = useSharedValue(0);
  const velocityX = useSharedValue(0);
  const returningAfterConfirm = useSharedValue(false);
  const drag = useSharedValue({ start: 0, confirmed: false });
  const travel = useDerivedValue(() =>
    thumbWidth.get() > 0 ? Math.max(0, trackWidth.get() - thumbWidth.get()) : 0,
  );

  useEffect(() => {
    if (lensPhase !== 'settling') return;
    const timer = setTimeout(() => setLensPhase('idle'), duration.loupeSettle + 30);
    return () => clearTimeout(timer);
  }, [lensPhase]);

  useEffect(() => {
    return () => {
      cancelAnimation(lensProgress);
    };
  }, [lensProgress]);

  useLayoutEffect(() => {
    if (!canSlide) {
      isDragging.set(false);
      position.set(0);
      lensProgress.set(0);
      velocityX.set(0);
    }
  }, [canSlide, isDragging, lensProgress, position, velocityX]);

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
          lensProgress.set(withTiming(1, LENS_BLOOM_TIMING));
          scheduleOnRN(setLensPhase, 'active');
          if (returningAfterConfirm.get()) {
            position.set(0);
            returningAfterConfirm.set(false);
          }
          drag.set({ start: position.get(), confirmed: false });
        })
        .onUpdate(({ translationX, velocityX: gestureVx }) => {
          'worklet';
          const distance = travel.get();
          const { start, confirmed } = drag.get();
          if (distance === 0 || confirmed) return;
          velocityX.set(Number.isFinite(gestureVx) ? gestureVx : 0);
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
        .onEnd(({ velocityX: gestureVx }, success) => {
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
            const velocity = success ? direction * gestureVx : 0;
            position.set(withSpring(0, { ...RETURN_SPRING, velocity }));
          }
        })
        .onFinalize(() => {
          'worklet';
          isDragging.set(false);
          velocityX.set(0);
          lensProgress.set(withTiming(0, LENS_SETTLE_TIMING));
          scheduleOnRN(setLensPhase, 'settling');
        }),
    [
      canSlide,
      confirm,
      direction,
      drag,
      isDragging,
      lensProgress,
      position,
      returningAfterConfirm,
      travel,
      velocityX,
    ],
  );

  const lensSnapshot = useGlassLensSnapshot(cleanContentRef, {
    active: lensActive,
    cacheKey: `${measuredTrackWidth}-${measuredTrackHeight}-${state}-${tone}`,
    enabled: canSlide && measuredTrackWidth > 0,
  });

  const lensCenterX = useDerivedValue(() => {
    const tw = thumbWidth.get() || 48;
    const raw = clamp(position.get(), 0, travel.get()) + tw / 2;
    return direction === 1 ? raw : trackWidth.get() - raw;
  });
  const lensCenterY = useDerivedValue(() => trackHeight.get() / 2);
  const lensHalfWidth = useDerivedValue(() => {
    const lp = lensProgress.get();
    const tw = thumbWidth.get() || 48;
    const stretch = Math.min(glassMotion.lensStretchMax, Math.abs(velocityX.get()) / 3200);
    return (tw * (1 + lp * 0.16 + stretch * 0.35)) / 2;
  });
  const lensHalfHeight = useDerivedValue(() => {
    const lp = lensProgress.get();
    return (trackHeight.get() * (1 + lp * 0.06)) / 2;
  });
  const thumbStyle = useAnimatedStyle(() => {
    const lp = lensProgress.get();
    const stretch =
      lp > 0.001 ? Math.min(glassMotion.lensStretchMax, Math.abs(velocityX.get()) / 3200) : 0;
    const translateX = direction * clamp(position.get(), 0, travel.get());
    if (lp > 0.001) {
      return {
        opacity: 1 - lp * 0.55,
        transform: [{ translateX }, { scaleX: 1 + lp * 0.06 + stretch * 0.2 }],
      };
    }
    return {
      transform: [{ translateX }],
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
        onLayout={({ nativeEvent }) => {
          const { height, width } = nativeEvent.layout;
          trackWidth.set(width);
          setMeasuredTrackWidth((current) => (current === width ? current : width));
          if (height > 0) {
            trackHeight.set(height);
            setMeasuredTrackHeight((current) => (current === height ? current : height));
          }
        }}
        onPress={reducedMotion && isInteractive ? activate : undefined}
        testID={testID}
      >
        <View className="w-full justify-center" collapsable={false} ref={cleanContentRef}>
          <MorphSlot slotKey={state} variant="glass-swap">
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
          </MorphSlot>
        </View>
        {!reducedMotion && isInteractiveState && (
          <Animated.View
            className={cn(THUMB_CLASSES, fill)}
            onLayout={({ nativeEvent }) => thumbWidth.set(nativeEvent.layout.width)}
            pointerEvents="none"
            style={thumbStyle}
          >
            <ChevronRightIcon className={cn('size-5', foreground)} style={iconStyle} />
          </Animated.View>
        )}
        {lensActive && lensSnapshot ? (
          <GlassLens
            bleedX={GLASS_LENS_BLEED_X}
            bleedY={GLASS_LENS_BLEED_Y}
            centerX={lensCenterX}
            centerY={lensCenterY}
            contentHeight={measuredTrackHeight}
            contentWidth={measuredTrackWidth}
            cornerRadius={9999}
            dispersion={1.3}
            enabled={lensActive && canSlide}
            halfHeight={lensHalfHeight}
            halfWidth={lensHalfWidth}
            lensProgress={lensProgress}
            magnify={0.09}
            refract={6}
            snapshot={lensSnapshot}
            testID={testID ? `${testID}-lens` : undefined}
            velocityX={velocityX}
          />
        ) : null}
      </Pressable>
    </GestureDetector>
  );
}
