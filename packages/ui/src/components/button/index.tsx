import {
  ButtonLabel,
  type ButtonLabelProps,
  type ButtonProps,
  ButtonRoot,
  type ButtonShape,
  type ButtonSize,
  type ButtonVariant,
} from './button-root';
import { ButtonStatus } from './button-status';

export type { ButtonLabelProps, ButtonProps, ButtonShape, ButtonSize, ButtonVariant };

export const Button = Object.assign(ButtonRoot, {
  Label: ButtonLabel,
  Status: ButtonStatus,
});

export type { ButtonStatusLabels, ButtonStatusProps, ButtonStatusValue } from './button-status';
