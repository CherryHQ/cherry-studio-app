import { useLayoutEffect, useRef } from 'react';
import { Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { useCommittedCallback } from '../../utils';
import { SliderControl } from './slider-control/slider-control';
import type { SliderProps } from './slider.types';

const flexibleControlStyle = { flex: 1, minWidth: 0 } as const;

export function Slider({
  accessibilityLabel,
  disabled = false,
  max = 100,
  maximumValueLabel,
  min = 0,
  minimumValueLabel,
  onValueChange,
  step = 1,
  style,
  testID,
  value,
}: SliderProps) {
  const lastValueRef = useRef(value);
  useLayoutEffect(() => {
    lastValueRef.current = value;
  }, [value]);

  const handleValueChange = useCommittedCallback((nextValue: number) => {
    if (disabled || nextValue === lastValueRef.current) {
      return;
    }
    lastValueRef.current = nextValue;
    haptics.selection({ continuous: true });
    onValueChange(nextValue);
  });

  const hasValueLabels = Boolean(minimumValueLabel || maximumValueLabel);
  const slider = (
    <SliderControl
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      max={max}
      min={min}
      onValueChange={handleValueChange}
      step={step}
      style={hasValueLabels ? flexibleControlStyle : style}
      testID={testID}
      value={value}
    />
  );

  if (!hasValueLabels) {
    return slider;
  }

  return (
    <View className="flex-row items-center gap-3" style={style}>
      {minimumValueLabel ? (
        <Text className="text-foreground text-sm">{minimumValueLabel}</Text>
      ) : null}
      {slider}
      {maximumValueLabel ? (
        <Text className="text-foreground text-sm">{maximumValueLabel}</Text>
      ) : null}
    </View>
  );
}

export type { SliderProps } from './slider.types';
