import type { ReactNode } from 'react';

export type AccordionVariant = 'pills' | 'tiles' | 'inline';

type AccordionBaseProps = {
  children?: ReactNode;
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
  /** An ordered inline step. Only draw a connector for a known adjacent step. */
  step?: { number: number; connected: boolean };
  disabled?: boolean;
  testID?: string;
  value: string;
};

export type AccordionTriggerProps = {
  children?: ReactNode;
  subtitle?: string;
  testID?: string;
};

export type AccordionContentProps = {
  children?: ReactNode;
  testID?: string;
};
