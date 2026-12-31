import { View } from 'react-native';

import { cn } from '../../utils/cn';
import type { CardContainerProps, CardPadding } from './card-container.types';

export const CARD_PADDING_CLASSES = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-5',
} as const satisfies Record<CardPadding, string>;

export function CardContainer({
  bordered,
  className,
  padding = 'md',
  ...props
}: CardContainerProps) {
  return (
    <View
      {...props}
      className={cn(
        'bg-card rounded-2xl',
        bordered && 'border border-border-subtle',
        CARD_PADDING_CLASSES[padding],
        className,
      )}
    />
  );
}

export type { CardContainerProps, CardPadding } from './card-container.types';
