import type { ReactNode } from 'react';
import type { Insets, StyleProp, ViewStyle } from 'react-native';

export type RadioGroupValue = string | number;

// Without options, the current value is the only way to validate an item's primitive type.
type RadioGroupChildren<TValue> = {
  allowDeselect?: false;
  children: ReactNode;
  options?: never;
  value: TValue;
};

export type RadioGroupProps<TValue extends RadioGroupValue = string> = {
  accessibilityLabel?: string;
  className?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
} & (
  | { allowDeselect?: false; onValueChange: (value: NoInfer<TValue>) => void }
  | { allowDeselect: true; onValueChange: (value: NoInfer<TValue> | undefined) => void }
) &
  (
    | {
        children: (option: NoInfer<TValue>, index: number) => ReactNode;
        options: readonly TValue[];
        value: NoInfer<TValue> | null | undefined;
      }
    | (string extends TValue ? RadioGroupChildren<string> : never)
    | (number extends TValue ? RadioGroupChildren<number> : never)
  );

export type RadioGroupItemState = {
  selected: boolean;
  disabled: boolean;
};

export type RadioGroupItemProps<TValue extends RadioGroupValue = string> = {
  accessibilityHint?: string;
  accessibilityLabel: string;
  children: ReactNode | ((state: RadioGroupItemState) => ReactNode);
  className?: string;
  disabled?: boolean;
  hitSlop?: Insets | number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  value: TValue;
};
