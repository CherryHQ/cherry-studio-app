import { type ReactNode, useMemo } from 'react';
import { Text, View } from 'react-native';

import { cn } from '../../utils/cn';
import { TextFieldContext, useTextFieldState } from './text-field-context';

export type TextFieldProps = {
  children?: ReactNode;
  disabled?: boolean;
  invalid?: boolean;
  label?: string;
  required?: boolean;
  testID?: string;
};

export type TextFieldLabelProps = {
  children?: ReactNode;
  testID?: string;
};

export type TextFieldDescriptionProps = TextFieldLabelProps;
export type TextFieldErrorProps = TextFieldLabelProps;

function TextFieldRoot({
  children,
  disabled = false,
  invalid = false,
  label,
  required = false,
  testID,
}: TextFieldProps) {
  const value = useMemo(() => ({ disabled, invalid, required }), [disabled, invalid, required]);

  return (
    <TextFieldContext value={value}>
      <View className="gap-1.5" testID={testID}>
        {label !== undefined ? <TextFieldLabel>{label}</TextFieldLabel> : null}
        {children}
      </View>
    </TextFieldContext>
  );
}

TextFieldRoot.displayName = 'TextField';

function TextFieldLabel({ children, testID }: TextFieldLabelProps) {
  const field = useTextFieldState();

  return (
    <Text
      className={cn('text-sm font-medium text-foreground', field?.disabled && 'opacity-40')}
      testID={testID}
    >
      {children}
      {field?.required ? <Text className="text-error"> *</Text> : null}
    </Text>
  );
}

TextFieldLabel.displayName = 'TextField.Label';

function TextFieldDescription({ children, testID }: TextFieldDescriptionProps) {
  const field = useTextFieldState();
  if (field?.invalid || !children) {
    return null;
  }

  return (
    <Text className="text-xs text-muted-foreground" testID={testID}>
      {children}
    </Text>
  );
}

TextFieldDescription.displayName = 'TextField.Description';

function TextFieldError({ children, testID }: TextFieldErrorProps) {
  if (!children) {
    return null;
  }

  return (
    <Text accessibilityRole="alert" className="text-xs text-error" testID={testID}>
      {children}
    </Text>
  );
}

TextFieldError.displayName = 'TextField.Error';

export const TextField = Object.assign(TextFieldRoot, {
  Description: TextFieldDescription,
  Error: TextFieldError,
  Label: TextFieldLabel,
});
