import { createContext, type ReactElement, use, useMemo } from 'react';
import { Pressable, View } from 'react-native';

import { haptics } from '../../haptics';
import type { RadioGroupItemProps, RadioGroupProps, RadioGroupValue } from './radio-group.types';

const RadioGroupContext = createContext<{
  disabled?: boolean;
  select: (value: RadioGroupValue) => void;
  value: RadioGroupValue | null | undefined;
} | null>(null);

function RadioGroupRoot(props: RadioGroupProps<string> & { options?: never }): ReactElement;
function RadioGroupRoot(props: RadioGroupProps<number> & { options?: never }): ReactElement;
function RadioGroupRoot<TValue extends RadioGroupValue = string>(
  props: RadioGroupProps<TValue>,
): ReactElement;
function RadioGroupRoot<TValue extends RadioGroupValue>({
  allowDeselect,
  children,
  disabled,
  onValueChange,
  options,
  value,
  ...viewProps
}: RadioGroupProps<TValue>) {
  const group = useMemo(() => {
    function isOption(next: RadioGroupValue): next is TValue {
      return options
        ? options.some((option) => Object.is(option, next))
        : !allowDeselect && value != null && typeof next === typeof value;
    }

    return {
      disabled,
      value,
      select(next: RadioGroupValue) {
        if (!isOption(next)) return;
        if (Object.is(next, value)) {
          if (!allowDeselect) return;
          haptics.selection();
          onValueChange(undefined);
          return;
        }
        haptics.selection();
        onValueChange(next);
      },
    };
  }, [allowDeselect, disabled, onValueChange, options, value]);

  return (
    <View {...viewProps} accessibilityRole="radiogroup">
      <RadioGroupContext value={group}>
        {options ? options.map(children) : children}
      </RadioGroupContext>
    </View>
  );
}

function RadioGroupItem<TValue extends RadioGroupValue = string>({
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
        if (isDisabled) return;
        group.select(value);
      }}
    >
      {typeof children === 'function' ? children({ selected, disabled: isDisabled }) : children}
    </Pressable>
  );
}

export const RadioGroup = Object.assign(RadioGroupRoot, { Item: RadioGroupItem });
