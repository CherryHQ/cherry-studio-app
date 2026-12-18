import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { cn } from '../../utils';
import { TactilePressable } from '../tactile-pressable';

export type VersionStepperProps = {
  /** 1-based index of the active sibling version (1..total). */
  current: number;
  /** Total sibling versions; renders nothing when <= 1 (Rest = Silent). */
  total: number;
  /** Localized accessible label for the step counter (e.g. "Version 2 of 3"). */
  pageLabel: string;
  /** Optional locale-formatted counter text (defaults to `${current}/${total}`). */
  countLabel?: string;
  /** Localized accessible label for stepping to the previous version. */
  previousLabel: string;
  /** Localized accessible label for stepping to the next version. */
  nextLabel: string;
  /** Called after selection haptic when stepping backward. */
  onPrevious?: () => void;
  /** Called after selection haptic when stepping forward. */
  onNext?: () => void;
  /** Disables both controls while keeping the indicator visible. */
  disabled?: boolean;
  /** Base testID; derives `${testID}-navigation`, `-previous`, `-next`, `-count`. */
  testID?: string;
  previousTestID?: string;
  nextTestID?: string;
  countTestID?: string;
};

function StepButton({
  accessibilityLabel,
  disabled,
  direction,
  onPress,
  testID,
}: {
  accessibilityLabel: string;
  disabled: boolean;
  direction: 'previous' | 'next';
  onPress?: () => void;
  testID?: string;
}) {
  const Icon = direction === 'previous' ? ChevronLeftIcon : ChevronRightIcon;
  const handlePress = () => {
    if (disabled || !onPress) return;
    haptics.selection();
    onPress();
  };

  return (
    <TactilePressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={cn(disabled && 'opacity-40')}
      disabled={disabled}
      hitSlop={6}
      onPress={handlePress}
      testID={testID}
    >
      {({ pressed }) => (
        <View
          className={cn(
            'size-8 items-center justify-center rounded-full',
            !disabled && pressed && 'bg-secondary',
          )}
        >
          <Icon className="size-3.5 text-muted-foreground" />
        </View>
      )}
    </TactilePressable>
  );
}

/**
 * Restrained monochrome inline version stepper (`‹ 2/3 ›`) for `MessageActions`.
 * Renders nothing when `total <= 1` (Rest = Silent).
 */
export function VersionStepper({
  current,
  total,
  pageLabel,
  countLabel,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  disabled = false,
  testID,
  previousTestID,
  nextTestID,
  countTestID,
}: VersionStepperProps) {
  if (!Number.isFinite(total) || total <= 1) {
    return null;
  }

  const safeTotal = Math.trunc(total);
  const safeCurrent = Math.min(Math.max(Math.trunc(current), 1), safeTotal);
  const canPrevious = !disabled && safeCurrent > 1 && Boolean(onPrevious);
  const canNext = !disabled && safeCurrent < safeTotal && Boolean(onNext);

  return (
    <View
      className="flex-row items-center gap-0.5"
      testID={testID ? `${testID}-navigation` : undefined}
    >
      <StepButton
        accessibilityLabel={previousLabel}
        direction="previous"
        disabled={!canPrevious}
        onPress={onPrevious}
        testID={previousTestID ?? (testID ? `${testID}-previous` : undefined)}
      />
      <Text
        accessibilityLabel={pageLabel}
        accessibilityLiveRegion="polite"
        className="min-w-7 text-center font-mono text-xs text-muted-foreground tabular-nums"
        testID={countTestID ?? (testID ? `${testID}-count` : undefined)}
      >
        {countLabel ?? `${safeCurrent}/${safeTotal}`}
      </Text>
      <StepButton
        accessibilityLabel={nextLabel}
        direction="next"
        disabled={!canNext}
        onPress={onNext}
        testID={nextTestID ?? (testID ? `${testID}-next` : undefined)}
      />
    </View>
  );
}
