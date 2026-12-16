import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type AccessibilityActionEvent,
  I18nManager,
  type LayoutChangeEvent,
  Platform,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { cn, useCommittedCallback } from '../../../utils';
import type { SliderControlProps } from './slider-control.types';

const ACCESSIBILITY_ACTIONS = [{ name: 'decrement' }, { name: 'increment' }] as const;
const THUMB_SIZE = 24;
// Resolve pan ownership at 8dp (before the sidebar drawer's 16dp threshold) by
// dominant axis so horizontal-leaning drags claim the scrub while vertical-leaning
// drags fail immediately and yield to parent scroll views.
const PAN_SLOP = 8;

function clamp(value: number, min: number, max: number) {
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
  const isWeb = Platform.OS === 'web';
  const lastEmittedRef = useRef(value);
  const dragOrigin = useSharedValue<{ x: number; y: number } | null>(null);
  const panResolved = useSharedValue(false);
  const panActive = useSharedValue(false);
  const activationX = useSharedValue<number | null>(null);
  const liftX = useSharedValue<number | null>(null);

  useLayoutEffect(() => {
    lastEmittedRef.current = value;
  }, [value]);

  const emitFromX = useCommittedCallback((x: number) => {
    if (disabled) {
      return;
    }

    const nextValue = valueFromTrackX(x, trackWidth, min, max, step, I18nManager.isRTL);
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
    const nextWidth = event.nativeEvent.layout.width;
    setTrackWidth((current) => (current === nextWidth ? current : nextWidth));
  }, []);

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (disabled || max <= min) {
      return;
    }

    const { actionName } = event.nativeEvent;
    if (actionName !== 'decrement' && actionName !== 'increment') {
      return;
    }

    const direction = actionName === 'increment' ? 1 : -1;
    const nextValue = clamp(Number((value + direction * step).toPrecision(12)), min, max);
    if (nextValue !== value) {
      onValueChange(nextValue);
    }
  };

  const gesture = useMemo(() => {
    const panBase = Gesture.Pan().enabled(!disabled).maxPointers(1);
    // On Web, out-of-bounds moves only reach onTouchesMove after activation, so use
    // built-in directional offsets (vertical page scroll is owned by touchAction="pan-y").
    // On Android, resolve ownership manually by dominant axis at 8dp so horizontal-leaning
    // drags beat the 16dp sidebar drawer while vertical-leaning drags yield to scroll views.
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
        scheduleOnRN(emitFromX, startX ?? event.x);
      })
      .onUpdate((event) => {
        'worklet';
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
    isWeb,
    liftX,
    panActive,
    panResolved,
    resetLastEmitted,
  ]);

  const percent = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
  const percentNow = Math.round(percent * 100);
  const effectiveTrackWidth = Math.max(0, trackWidth - THUMB_SIZE);
  const thumbOffset = percent * effectiveTrackWidth;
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
          className="h-1.5 w-full overflow-hidden rounded-full bg-primary/10"
          pointerEvents="none"
        >
          <View className="h-full rounded-full bg-primary" style={fillStyle} />
        </View>
        {trackWidth > 0 ? (
          <View
            className="absolute size-6 rounded-full bg-background p-0.5"
            pointerEvents="none"
            style={{ start: thumbOffset }}
          >
            <View className="flex-1 rounded-full bg-primary" />
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
}
