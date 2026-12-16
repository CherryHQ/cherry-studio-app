import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

export type AccordionVariant = 'pills' | 'tiles';

type AccordionBaseProps = {
  children?: ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  variant?: AccordionVariant;
};

export type AccordionSingleProps = AccordionBaseProps & {
  collapsible?: boolean;
  defaultValue?: string | null;
  onValueChange?: (value: string | null) => void;
  type?: 'single';
  value?: string | null;
};

export type AccordionMultipleProps = AccordionBaseProps & {
  defaultValue?: readonly string[];
  onValueChange?: (value: readonly string[]) => void;
  type: 'multiple';
  value?: readonly string[];
};

export type AccordionProps = AccordionSingleProps | AccordionMultipleProps;

export type AccordionItemProps = {
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  testID?: string;
  value: string;
};

export type AccordionTriggerProps = {
  children?: ReactNode;
  className?: string;
  subtitle?: string;
  testID?: string;
};

export type AccordionContentProps = {
  children?: ReactNode;
  className?: string;
  testID?: string;
};
