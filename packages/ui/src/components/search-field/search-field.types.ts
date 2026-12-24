import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

export type SearchFieldVariant = 'glass' | 'surface' | 'subtle';

export type SearchFieldProps = {
  accessibilityLabel: string;
  autoFocus?: boolean;
  clearAccessibilityLabel: string;
  disabled?: boolean;
  leadingIcon?: ReactNode;
  maxLength?: number;
  onBlur?: () => void;
  onChangeText: (value: string) => void;
  onClear?: () => void;
  onFocus?: () => void;
  onSubmitEditing?: () => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  trailing?: ReactNode;
  value: string;
  variant?: SearchFieldVariant;
};
