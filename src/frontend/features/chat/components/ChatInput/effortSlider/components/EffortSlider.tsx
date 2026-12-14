import { haptics } from '@cherrystudio/ui/haptics';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { memo, useCallback, useState } from 'react';
import { type AccessibilityActionEvent, type LayoutChangeEvent, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';

import { useEffortSliderGesture } from '../hooks/useEffortSliderGesture';
import {
  effortSliderThumbInset,
  effortSliderThumbSize,
  effortSliderTrackHeight,
} from '../utils/effortSliderVisual';
import { EffortSliderTrack } from './EffortSliderTrack';

const unmeasuredStyle = { opacity: 0 } as const;

export type EffortSliderOption = {
  value: string;
  /** Already-translated label; the component itself has no i18n dependency. */
  label: string;
};

export type EffortSliderProps = {
  /** Ordered low → high; pass the model-dependent subset directly. */
  options: readonly EffortSliderOption[];
  value: string;
  onChange: (value: string) => void;
  onPreviewChange?: (value: string) => void;
  disabled?: boolean;
  /** Track height in dp. */
  trackHeight?: number;
  accessibilityLabel?: string;
  testID?: string;
};

/**
 * Discrete effort slider with ease-out snapping, drag magnetism, and a
 * reference-matched two-layer track.
 */
export const EffortSlider = memo(function EffortSlider({
  options,
  value,
  onChange,
  onPreviewChange,
  disabled = false,
  trackHeight = effortSliderTrackHeight,
  accessibilityLabel,
  testID,
}: EffortSliderProps) {
  const reducedMotion = useLiveReducedMotion();
  // 0 until the first onLayout lands: with travelDistance 0 the thumb/fill
  // would paint at the left edge, then teleport once measured — hide the
  // track for those frames (the panel's fade-in covers the gap).
  const [measuredWidth, setMeasuredWidth] = useState(0);

  const stopCount = options.length;
  const visualScale = trackHeight / effortSliderTrackHeight;
  const thumbCenterInset = (effortSliderThumbInset + effortSliderThumbSize / 2) * visualScale;
  const valueIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  const previewStop = useCommittedCallback((index: number) => {
    const option = options[index];
    if (option) {
      haptics.selection();
      onPreviewChange?.(option.value);
    }
  });
  const handleCommit = useCommittedCallback((index: number) => {
    const option = options[index];
    if (option && option.value !== value) onChange(option.value);
  });
  const handleCancel = useCommittedCallback(() => onPreviewChange?.(value));

  const { gesture, position, trackWidth } = useEffortSliderGesture({
    stopCount,
    initialIndex: valueIndex,
    disabled: disabled || stopCount < 2,
    reducedMotion,
    thumbCenterInset,
    onStopChange: previewStop,
    onCommit: handleCommit,
    onCancel: handleCancel,
  });

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      trackWidth.set(width);
      setMeasuredWidth((current) => (current === width ? current : width));
    },
    [trackWidth],
  );

  const handleAccessibilityAction = useCommittedCallback((event: AccessibilityActionEvent) => {
    const { actionName } = event.nativeEvent;
    if (disabled || (actionName !== 'increment' && actionName !== 'decrement')) return;
    const delta = actionName === 'increment' ? 1 : -1;
    const next = options[valueIndex + delta];
    if (next) onChange(next.value);
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled }}
        accessibilityValue={{ text: options[valueIndex]?.label ?? '' }}
        accessible
        className={disabled ? 'opacity-60' : undefined}
        onAccessibilityAction={handleAccessibilityAction}
        onLayout={handleLayout}
        style={measuredWidth === 0 ? unmeasuredStyle : undefined}
        testID={testID}
      >
        <EffortSliderTrack
          measuredWidth={measuredWidth}
          position={position}
          stopCount={stopCount}
          trackHeight={trackHeight}
        />
      </View>
    </GestureDetector>
  );
});
