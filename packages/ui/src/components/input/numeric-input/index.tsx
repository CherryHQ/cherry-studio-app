import { Input } from '../control';
import type { InputTextProps } from '../input.types';

export type NumericInputProps = Pick<
  InputTextProps,
  | 'accessibilityLabel'
  | 'disabled'
  | 'invalid'
  | 'maxLength'
  | 'onBlur'
  | 'onChangeText'
  | 'onFocus'
  | 'onSubmitEditing'
  | 'placeholder'
  | 'ref'
  | 'testID'
  | 'value'
> & {
  size?: 'inline' | 'default';
};

/** Keep the draft as text. The feature decides which values may be committed and when. */
export function NumericInput({ size = 'default', ...props }: NumericInputProps) {
  return (
    <Input
      {...props}
      autoCapitalize="none"
      autoCorrect={false}
      className={size === 'inline' ? 'h-9 min-h-9 w-16 text-center' : undefined}
      inputMode="numeric"
      keyboardType="number-pad"
      returnKeyType="done"
    />
  );
}
