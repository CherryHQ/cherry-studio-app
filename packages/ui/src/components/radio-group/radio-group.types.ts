import type { ReactNode } from 'react';
import type { Insets, StyleProp, ViewStyle } from 'react-native';

export type RadioGroupValue = string | number;

// JSX children cannot declare a closed set of values. Narrow groups supply their options.
type RadioGroupChildren<TValue> = {
  children: ReactNode;
  options?: never;
  value: TValue | null | undefined;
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
        children: (option: NoInfer<TValue>) => ReactNode;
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
