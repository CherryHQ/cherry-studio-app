import type { ReactNode } from 'react';
import { View } from 'react-native';

import { cn } from '../../utils';

export type SectionListHeaderProps = { children: ReactNode; first: boolean };

export type SectionSliceProps = SectionListHeaderProps & {
  last: boolean;
  gutter?: 'page' | 'none';
};

export type SectionSeparatorProps = {
  hidden?: boolean;
  inset?: 'content' | 'leading' | 'row' | 'none';
  testID?: string;
};

/** The list supplies item boundaries. The section owns the curve, title and divider insets. */
export function SectionListHeader({ children, first }: SectionListHeaderProps) {
  return <View className={cn('px-7 pb-1', first ? 'pt-2' : 'pt-6')}>{children}</View>;
}

export function SectionSlice({ children, first, last, gutter = 'none' }: SectionSliceProps) {
  return (
    <View
      className={cn(
        'overflow-hidden border-continuous bg-card',
        gutter === 'page' && 'mx-4',
        first && 'rounded-t-2xl pt-1',
        last && 'rounded-b-2xl pb-1',
      )}
    >
      {children}
    </View>
  );
}

const insets = { none: '', content: 'mx-3', leading: 'ml-11 mr-3', row: 'mx-4' };

export function SectionSeparator({
  hidden,
  inset = 'row',
  testID = 'section-separator',
}: SectionSeparatorProps) {
  return (
    <View
      className={cn(insets[inset], 'h-px bg-border-subtle', hidden && 'opacity-0')}
      testID={testID}
    />
  );
}
