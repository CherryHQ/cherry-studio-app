import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type AccessibilityActionEvent,
  I18nManager,
  type LayoutChangeEvent,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { cn, useCommittedCallback } from '../../../utils';
import type { SliderControlProps } from './slider-control.types';

const ACCESSIBILITY_ACTIONS = [{ name: 'decrement' }, { name: 'increment' }] as const;
const THUMB_SIZE = 24;
// Claim horizontal scrubs before the sidebar drawer's 16dp swipe threshold while
// yielding vertical drags to parent scroll views.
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
  const lastEmittedRef = useRef(value);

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
    const pan = Gesture.Pan()
      .enabled(!disabled)
      .runOnJS(true)
      .maxPointers(1)
      .activeOffsetX([-PAN_SLOP, PAN_SLOP])
      .failOffsetY([-PAN_SLOP, PAN_SLOP])
      .onStart(({ x }) => emitFromX(x))
      .onUpdate(({ x }) => emitFromX(x))
      .onFinalize(() => resetLastEmitted());

    const tap = Gesture.Tap()
      .enabled(!disabled)
      .runOnJS(true)
      .maxDistance(PAN_SLOP)
      .onEnd(({ x }, success) => {
        if (success) {
          emitFromX(x);
        }
      });

    return Gesture.Race(pan, tap);
  }, [disabled, emitFromX, resetLastEmitted]);

  const percent = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
  const effectiveTrackWidth = Math.max(0, trackWidth - THUMB_SIZE);
  const thumbOffset = percent * effectiveTrackWidth;
  const fillStyle =
    trackWidth > 0
      ? { width: Math.min(trackWidth, thumbOffset + THUMB_SIZE / 2) }
      : ({ width: `${percent * 100}%` } as const);

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityActions={disabled ? undefined : ACCESSIBILITY_ACTIONS}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled }}
        accessibilityValue={{
          min: 0,
          max: 100,
          now: Math.round(percent * 100),
          text: String(value),
        }}
        accessible
        className={cn('min-h-12 justify-center', disabled && 'opacity-50')}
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
