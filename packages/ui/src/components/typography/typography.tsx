import type { ComponentPropsWithRef } from 'react';
import { Text } from 'react-native';

import { cn } from '../../utils';

export type TypographyProps = ComponentPropsWithRef<typeof Text> & { className?: string };

function Body({ className, ...props }: TypographyProps) {
  return <Text {...props} className={cn('text-base text-foreground', className)} />;
}

function Description({ className, ...props }: TypographyProps) {
  return <Text {...props} className={cn('text-sm text-muted-foreground', className)} />;
}

function Caption({ className, ...props }: TypographyProps) {
  return <Text {...props} className={cn('text-xs text-muted-foreground', className)} />;
}

function SectionTitle({ className, ...props }: TypographyProps) {
  return <Text {...props} className={cn('text-2xl font-semibold text-foreground', className)} />;
}

export const Typography = { Body, Description, Caption, SectionTitle };
