import { createContext, use, useMemo } from 'react';
import { Pressable, View } from 'react-native';

import { haptics } from '../../haptics';
import type { RadioGroupItemProps, RadioGroupProps } from './radio-group.types';

const RadioGroupContext = createContext<{
  disabled?: boolean;
  onValueChange: (value: never) => void;
  value: unknown;
} | null>(null);

function RadioGroupRoot<TValue = string>({
  children,
  disabled,
  onValueChange,
  value,
  ...viewProps
}: RadioGroupProps<TValue>) {
  const group = useMemo(
    () => ({ disabled, onValueChange, value }),
    [disabled, onValueChange, value],
  );
  return (
    <View {...viewProps} accessibilityRole="radiogroup">
      <RadioGroupContext value={group}>{children}</RadioGroupContext>
    </View>
  );
}

function RadioGroupItem<TValue = string>({
  children,
  disabled,
  value,
  ...pressableProps
}: RadioGroupItemProps<TValue>) {
  const group = use(RadioGroupContext);
  if (!group) throw new Error('RadioGroup.Item must be used within a RadioGroup.');

  const selected = Object.is(group.value, value);
  const isDisabled = Boolean(group.disabled || disabled);
  return (
    <Pressable
      {...pressableProps}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: isDisabled }}
      disabled={isDisabled}
      onPress={() => {
        if (isDisabled || selected) return;
        haptics.selection();
        group.onValueChange(value as never);
      }}
    >
      {typeof children === 'function' ? children({ selected, disabled: isDisabled }) : children}
    </Pressable>
  );
}

export const RadioGroup = Object.assign(RadioGroupRoot, { Item: RadioGroupItem });
