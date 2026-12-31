import { createContext, type ReactElement, use, useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';

import { haptics } from '../../haptics';
import { cn } from '../../utils/cn';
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

type SegmentProps<Value extends RadioGroupValue> = {
  accessibilityLabel: string;
  disabled?: boolean;
  allowDeselect?: boolean;
  options: readonly { value: Value; label: string; accessibilityLabel?: string }[];
  value: NoInfer<Value> | undefined;
  onValueChange: (value: NoInfer<Value> | undefined) => void;
};

function Segments<Value extends RadioGroupValue>({
  accessibilityLabel,
  disabled,
  allowDeselect = false,
  options,
  value,
  onValueChange,
}: SegmentProps<Value>) {
  return (
    <RadioGroupRoot<Value>
      accessibilityLabel={accessibilityLabel}
      allowDeselect={allowDeselect}
      className={cn(
        'flex-row items-center overflow-hidden rounded-full bg-secondary p-0.5',
        disabled && 'opacity-40',
      )}
      disabled={disabled}
      options={options.map((option) => option.value)}
      value={value}
      onValueChange={onValueChange}
    >
      {(optionValue, index) => {
        const option = options[index];
        return (
          <RadioGroupItem
            key={optionValue}
            value={optionValue}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            className="active:opacity-70"
            hitSlop={{ bottom: 6, top: 6 }}
          >
            {({ selected }) => (
              <View
                className={cn(
                  'min-h-8 items-center justify-center rounded-full px-3',
                  selected && 'bg-card shadow-xs dark:bg-secondary-active',
                )}
                collapsable={false}
              >
                <Text
                  className={cn(
                    'text-xs',
                    selected
                      ? 'font-semibold text-foreground'
                      : 'font-medium text-muted-foreground',
                  )}
                  numberOfLines={1}
                >
                  {option.label}
                </Text>
              </View>
            )}
          </RadioGroupItem>
        );
      }}
    </RadioGroupRoot>
  );
}

export const RadioGroup = Object.assign(RadioGroupRoot, { Item: RadioGroupItem, Segments });

export type {
  RadioGroupItemProps,
  RadioGroupItemState,
  RadioGroupProps,
} from './radio-group.types';
