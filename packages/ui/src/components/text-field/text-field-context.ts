import { createContext, use } from 'react';

export type TextFieldState = {
  disabled: boolean;
  invalid: boolean;
  required: boolean;
};

export const TextFieldContext = createContext<TextFieldState | undefined>(undefined);

export function useTextFieldState(): TextFieldState | undefined {
  return use(TextFieldContext);
}
