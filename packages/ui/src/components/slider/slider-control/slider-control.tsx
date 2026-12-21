import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type AccessibilityActionEvent,
  I18nManager,
  type LayoutChangeEvent,
  Platform,
  StyleSheet,
  View,
  type ViewInstance,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GlassLens,
  useGlassLensSnapshot,
} from '../../../materials/glass-lens';
import { duration, easing, glassMotion } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { cn, useCommittedCallback } from '../../../utils';
import type { SliderControlProps } from './slider-control.types';

const ACCESSIBILITY_ACTIONS = [{ name: 'decrement' }, { name: 'increment' }] as const;
const THUMB_SIZE = 24;
const DEFAULT_TRACK_HEIGHT = 48;
// Resolve pan ownership at 8dp (before the sidebar drawer's 16dp threshold) by
// dominant axis so horizontal-leaning drags claim the scrub while vertical-leaning
// drags fail immediately and yield to parent scroll views.
const PAN_SLOP = 8;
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

function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.min(max, Math.max(min, value));
}

function snapToStep(raw: number, min: number, max: number, step: number) {
  if (max <= min) {
    return min;
  }

  const clamped = clamp(raw, min, max);
  if (!(step > 0)) {
    return clamped;
  }

  const stepped = min + Math.round((clamped - min) / step) * step;
  return clamp(Number(stepped.toPrecision(12)), min, max);
}

function valueFromTrackX(
  x: number,
  trackWidth: number,
  min: number,
  max: number,
  step: number,
  isRTL: boolean,
) {
  const effectiveWidth = trackWidth - THUMB_SIZE;
  if (effectiveWidth <= 0 || max <= min) {
    return undefined;
  }

  const leadingOffset = isRTL ? trackWidth - x - THUMB_SIZE / 2 : x - THUMB_SIZE / 2;
  const ratio = clamp(leadingOffset / effectiveWidth, 0, 1);
  return snapToStep(min + ratio * (max - min), min, max, step);
}

// Android and Web share the styled control; iOS keeps its private native adapter.
export function SliderControl({
  accessibilityLabel,
  disabled = false,
  max = 100,
  min = 0,
  onValueChange,
  step = 1,
  style,
  testID,
  value,
}: SliderControlProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const [trackHeight, setTrackHeight] = useState(DEFAULT_TRACK_HEIGHT);
  const [lensPhase, setLensPhase] = useState<'idle' | 'active' | 'settling'>('idle');
  const reducedMotion = useLiveReducedMotion();
  const isWeb = Platform.OS === 'web';
  const isRTL = I18nManager.isRTL;
  const direction = isRTL ? -1 : 1;
  const cleanTrackRef = useRef<ViewInstance>(null);
  const lensActive = !reducedMotion && !disabled && !isWeb && lensPhase !== 'idle';
  const lastEmittedRef = useRef(value);
  const dragOrigin = useSharedValue<{ x: number; y: number } | null>(null);
  const panResolved = useSharedValue(false);
  const panActive = useSharedValue(false);
  const activationX = useSharedValue<number | null>(null);
  const liftX = useSharedValue<number | null>(null);
  // Stored in logical leading offset `[0, effectiveTrackWidth]` to match `thumbOffset` in LTR & RTL.
  const visualThumbOffset = useSharedValue(0);
  const lensProgress = useSharedValue(0);
  const velocityX = useSharedValue(0);

  const percent = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
  const percentNow = Math.round(percent * 100);
  const effectiveTrackWidth = Math.max(0, trackWidth - THUMB_SIZE);
  const thumbOffset = percent * effectiveTrackWidth;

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
    lastEmittedRef.current = value;
    if (!panActive.get()) {
      visualThumbOffset.set(thumbOffset);
    }
  }, [panActive, thumbOffset, value, visualThumbOffset]);

  const emitFromX = useCommittedCallback((x: number) => {
    if (disabled) {
      return;
    }

    const nextValue = valueFromTrackX(x, trackWidth, min, max, step, isRTL);
    if (nextValue === undefined || nextValue === lastEmittedRef.current) {
      return;
    }

    lastEmittedRef.current = nextValue;
    onValueChange(nextValue);
  });

  const resetLastEmitted = useCommittedCallback(() => {
    lastEmittedRef.current = value;
  });

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { height: nextHeight, width: nextWidth } = event.nativeEvent.layout;
    setTrackWidth((current) => (current === nextWidth ? current : nextWidth));
    if (nextHeight > 0) {
      setTrackHeight((current) => (current === nextHeight ? current : nextHeight));
    }
  }, []);

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (disabled || max <= min) {
      return;
    }

    const { actionName } = event.nativeEvent;
    if (actionName !== 'decrement' && actionName !== 'increment') {
      return;
    }

    const stepDirection = actionName === 'increment' ? 1 : -1;
    const nextValue = clamp(Number((value + stepDirection * step).toPrecision(12)), min, max);
    if (nextValue !== value) {
      onValueChange(nextValue);
    }
  };

  const gesture = useMemo(() => {
    const panBase = Gesture.Pan().enabled(!disabled).maxPointers(1);
    const pan = (
      isWeb
        ? panBase.activeOffsetX([-PAN_SLOP, PAN_SLOP]).failOffsetY([-PAN_SLOP, PAN_SLOP])
        : panBase
            .manualActivation(true)
            .onTouchesDown((event, stateManager) => {
              'worklet';
              if (event.numberOfTouches !== 1) {
                if (!panActive.get()) {
                  dragOrigin.set(null);
                  panResolved.set(true);
                  stateManager.fail();
                }
                return;
              }
              const touch = event.changedTouches[0] ?? event.allTouches[0];
              dragOrigin.set(touch ? { x: touch.absoluteX, y: touch.absoluteY } : null);
              panResolved.set(false);
              panActive.set(false);
              activationX.set(null);
              liftX.set(null);
            })
            .onTouchesMove((event, stateManager) => {
              'worklet';
              if (panResolved.get()) {
                return;
              }
              if (event.numberOfTouches !== 1) {
                dragOrigin.set(null);
                panResolved.set(true);
                stateManager.fail();
                return;
              }
              const origin = dragOrigin.get();
              const touch = event.changedTouches[0] ?? event.allTouches[0];
              if (!origin || !touch) {
                return;
              }
              const dx = Math.abs(touch.absoluteX - origin.x);
              const dy = Math.abs(touch.absoluteY - origin.y);
              if (Math.max(dx, dy) < PAN_SLOP) {
                return;
              }
              panResolved.set(true);
              if (dx >= dy) {
                panActive.set(true);
                activationX.set(touch.x);
                stateManager.activate();
              } else {
                dragOrigin.set(null);
                stateManager.fail();
              }
            })
    )
      .onTouchesUp((event) => {
        'worklet';
        if (!panActive.get() || event.numberOfTouches !== 0) {
          return;
        }
        const touch = event.changedTouches[0];
        if (touch) {
          liftX.set(touch.x);
        }
      })
      .onStart((event) => {
        'worklet';
        panActive.set(true);
        const startX = activationX.get();
        activationX.set(null);
        const x = startX ?? event.x;
        const maxOffset = Math.max(0, trackWidth - THUMB_SIZE);
        const leading = isRTL ? trackWidth - x - THUMB_SIZE / 2 : x - THUMB_SIZE / 2;
        visualThumbOffset.set(clamp(leading, 0, maxOffset));
        if (!reducedMotion && !isWeb) {
          lensProgress.set(withTiming(1, LENS_BLOOM_TIMING));
          scheduleOnRN(setLensPhase, 'active');
        }
        scheduleOnRN(emitFromX, x);
      })
      .onUpdate((event) => {
        'worklet';
        const maxOffset = Math.max(0, trackWidth - THUMB_SIZE);
        const leading = isRTL ? trackWidth - event.x - THUMB_SIZE / 2 : event.x - THUMB_SIZE / 2;
        visualThumbOffset.set(clamp(leading, 0, maxOffset));
        velocityX.set(event.velocityX);
        scheduleOnRN(emitFromX, event.x);
      })
      .onEnd((event, success) => {
        'worklet';
        if (success) {
          scheduleOnRN(emitFromX, liftX.get() ?? event.x);
        }
      })
      .onFinalize(() => {
        'worklet';
        dragOrigin.set(null);
        panResolved.set(false);
        panActive.set(false);
        activationX.set(null);
        liftX.set(null);
        velocityX.set(0);
        if (!reducedMotion && !isWeb) {
          lensProgress.set(withTiming(0, LENS_SETTLE_TIMING));
          scheduleOnRN(setLensPhase, 'settling');
        }
        scheduleOnRN(resetLastEmitted);
      });

    const tap = Gesture.Tap()
      .enabled(!disabled)
      .maxDistance(PAN_SLOP - 1)
      .onTouchesDown((event, stateManager) => {
        'worklet';
        if (event.numberOfTouches > 1) {
          stateManager.fail();
        }
      })
      .onTouchesUp((event, stateManager) => {
        'worklet';
        if (event.numberOfTouches > 0) {
          stateManager.fail();
        }
      })
      .onEnd((event, success) => {
        'worklet';
        if (success) {
          scheduleOnRN(emitFromX, event.x);
        }
      });

    return Gesture.Race(pan, tap);
  }, [
    activationX,
    disabled,
    dragOrigin,
    emitFromX,
    isRTL,
    isWeb,
    lensProgress,
    liftX,
    panActive,
    panResolved,
    reducedMotion,
    resetLastEmitted,
    trackWidth,
    velocityX,
    visualThumbOffset,
  ]);

  const lensSnapshot = useGlassLensSnapshot(cleanTrackRef, {
    active: lensActive,
    cacheKey: `${trackWidth}-${trackHeight}`,
    enabled: !reducedMotion && !disabled && !isWeb && trackWidth > 0,
  });

  const lensCenterX = useDerivedValue(() => {
    const offset = panActive.get() ? visualThumbOffset.get() : thumbOffset;
    const raw = offset + THUMB_SIZE / 2;
    return isRTL ? trackWidth - raw : raw;
  });
  const lensCenterY = useDerivedValue(() => trackHeight / 2);
  const lensHalfWidth = useDerivedValue(() => {
    const lp = lensProgress.get();
    const stretch = Math.min(glassMotion.lensStretchMax, Math.abs(velocityX.get()) / 3500);
    return (THUMB_SIZE * (1 + lp * 0.35 + stretch * 0.35)) / 2;
  });
  const lensHalfHeight = useDerivedValue(() => {
    const lp = lensProgress.get();
    return (THUMB_SIZE * (1 + lp * 0.16)) / 2;
  });

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    const lp = reducedMotion ? 0 : lensProgress.get();
    const offset = panActive.get() ? visualThumbOffset.get() : thumbOffset;
    const stretch =
      lp > 0.001 ? Math.min(glassMotion.lensStretchMax, Math.abs(velocityX.get()) / 3500) : 0;
    return {
      opacity: 1 - lp * 0.85,
      transform: [
        { translateX: direction * offset },
        { scaleX: 1 + lp * 0.25 + stretch * 0.2 },
        { scaleY: 1 + lp * 0.12 },
      ],
    };
  });

  const fillStyle =
    trackWidth > 0
      ? { width: Math.min(trackWidth, thumbOffset + THUMB_SIZE / 2) }
      : ({ width: `${percent * 100}%` } as const);

  return (
    <GestureDetector gesture={gesture} touchAction="pan-y">
      <View
        accessibilityActions={disabled ? undefined : ACCESSIBILITY_ACTIONS}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled }}
        accessibilityValue={{
          min: 0,
          max: 100,
          now: percentNow,
          text: String(value),
        }}
        accessible
        aria-disabled={disabled}
        aria-valuemax={isWeb ? max : 100}
        aria-valuemin={isWeb ? min : 0}
        aria-valuenow={isWeb ? value : percentNow}
        aria-valuetext={String(value)}
        className={cn('min-h-12 justify-center', disabled && 'opacity-40')}
        onAccessibilityAction={disabled ? undefined : handleAccessibilityAction}
        onLayout={handleLayout}
        style={style}
        testID={testID}
      >
        <View
          collapsable={false}
          pointerEvents="none"
          ref={cleanTrackRef}
          style={[StyleSheet.absoluteFill, styles.trackHost]}
        >
          <View className="h-1.5 w-full overflow-hidden rounded-full bg-primary/10">
            <View className="h-full rounded-full bg-primary" style={fillStyle} />
          </View>
        </View>
        {trackWidth > 0 ? (
          <Animated.View
            className="absolute start-0 size-6 rounded-full bg-background p-0.5"
            pointerEvents="none"
            style={thumbAnimatedStyle}
          >
            <View className="flex-1 rounded-full bg-primary" />
          </Animated.View>
        ) : null}
        {lensActive && lensSnapshot ? (
          <GlassLens
            bleedX={GLASS_LENS_BLEED_X}
            bleedY={GLASS_LENS_BLEED_Y}
            centerX={lensCenterX}
            centerY={lensCenterY}
            contentHeight={trackHeight}
            contentWidth={trackWidth}
            cornerRadius={9999}
            dispersion={1.4}
            enabled={lensActive && !reducedMotion}
            halfHeight={lensHalfHeight}
            halfWidth={lensHalfWidth}
            lensProgress={lensProgress}
            magnify={0.12}
            refract={6.5}
            snapshot={lensSnapshot}
            testID={testID ? `${testID}-lens` : undefined}
            velocityX={velocityX}
          />
        ) : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  trackHost: {
    justifyContent: 'center',
  },
});
