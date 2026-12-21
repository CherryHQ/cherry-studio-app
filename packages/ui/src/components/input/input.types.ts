import type { Ref } from 'react';
import type {
  StyleProp,
  TextInputInstance,
  TextInputProps,
  TextStyle,
  ViewStyle,
} from 'react-native';

export type InputAutoCapitalize = NonNullable<TextInputProps['autoCapitalize']>;

export type InputKeyboardType = NonNullable<TextInputProps['keyboardType']>;

export type InputReturnKeyType = NonNullable<TextInputProps['returnKeyType']>;

type InputBaseProps = Omit<
  TextInputProps,
  | 'accessibilityLabel'
  | 'autoCapitalize'
  | 'cursorColor'
  | 'keyboardType'
  | 'onChangeText'
  | 'returnKeyType'
  | 'secureTextEntry'
  | 'selectionColor'
  | 'selectionHandleColor'
  | 'style'
  | 'type'
  | 'value'
> & {
  accessibilityLabel: string;
  autoCapitalize?: InputAutoCapitalize;
  disabled?: boolean;
  invalid?: boolean;
  keyboardType?: InputKeyboardType;
  /** The value belongs to someone else: shown filled and unfocusable, explained when pressed. */
  locked?: boolean;
  onChangeText?: (value: string) => void;
  ref?: Ref<TextInputInstance>;
  returnKeyType?: InputReturnKeyType;
  value: string;
};

export type InputPasswordVisibilityAccessibilityLabels = {
  hide: string;
  show: string;
};

export type InputTextProps = InputBaseProps & {
  blurOnVisibilityToggle?: never;
  multilineMode?: 'fixed' | 'autoGrow' | 'fill';
  style?: StyleProp<TextStyle>;
  type?: 'text';
  variant?: 'outline' | 'bare';
  visibilityAccessibilityLabels?: never;
};

export type InputPasswordProps = Omit<
  InputBaseProps,
  'autoCapitalize' | 'autoCorrect' | 'multiline' | 'selection'
> & {
  blurOnVisibilityToggle?: boolean;
  style?: StyleProp<ViewStyle>;
  type: 'password';
  visibilityAccessibilityLabels: InputPasswordVisibilityAccessibilityLabels;
};

export type InputProps = InputPasswordProps | InputTextProps;
