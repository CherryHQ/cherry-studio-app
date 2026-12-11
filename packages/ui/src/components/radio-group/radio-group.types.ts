import type { ReactNode } from 'react';
import type { Insets, StyleProp, ViewStyle } from 'react-native';

export type RadioGroupProps<TValue = string> = {
  accessibilityLabel?: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  onValueChange: (value: TValue) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  value: TValue;
};

export type RadioGroupItemState = {
  selected: boolean;
  disabled: boolean;
};

export type RadioGroupItemProps<TValue = string> = {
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
