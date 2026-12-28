import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import type { ReactNode } from 'react';
import { Pressable } from 'react-native';

import { haptics } from '../../../haptics';
import { Inline } from '../../../layout/content-stack';
import { Typography } from '../../typography';

export type StepperProps = {
  decreaseLabel: string;
  decreaseTestID?: string;
  increaseLabel: string;
  increaseTestID?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onValueChange: (value: number) => void;
};

/** The caller owns the value and bounds. A clamped no-op never produces feedback. */
export function Stepper({
  decreaseLabel,
  decreaseTestID,
  increaseLabel,
  increaseTestID,
  min,
  max,
  step = 1,
  onValueChange,
  value,
}: StepperProps) {
  function change(offset: number) {
    const next = Math.min(max, Math.max(min, value + offset));
    if (next === value) return;
    haptics.selection();
    onValueChange(next);
  }

  return (
    <Inline gap="compact" size="fixed">
      <StepButton
        disabled={value <= min}
        label={decreaseLabel}
        onPress={() => change(-step)}
        testID={decreaseTestID}
      >
        <MinusIcon className="size-4 text-foreground" />
      </StepButton>
      <Typography.Compact align="center" className="min-w-6" format="numeric">
        {value}
      </Typography.Compact>
      <StepButton
        disabled={value >= max}
        label={increaseLabel}
        onPress={() => change(step)}
        testID={increaseTestID}
      >
        <PlusIcon className="size-4 text-foreground" />
      </StepButton>
    </Inline>
  );
}

function StepButton({
  children,
  disabled,
  label,
  onPress,
  testID,
}: {
  children: ReactNode;
  disabled: boolean;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className="size-9 items-center justify-center rounded-full bg-secondary active:opacity-70 disabled:opacity-40"
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}
