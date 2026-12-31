import type { ReactNode } from 'react';
import { View } from 'react-native';

import { cn } from '../../../utils/cn';
import { SectionCardSurface } from '../section-surface';

export type SectionListHeaderProps = { children: ReactNode; first: boolean };

export type SectionSliceProps = SectionListHeaderProps & {
  last: boolean;
  gutter?: 'page' | 'none';
  /** Mirrors the slice's card surface and edge insets inside a floating Sortable overlay. */
  overlay?: boolean;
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

export function SectionSlice({
  children,
  first,
  last,
  gutter = 'none',
  overlay = false,
}: SectionSliceProps) {
  return (
    <SectionCardSurface>
      <View
        className={cn(
          !overlay && 'overflow-hidden border-continuous bg-card',
          !overlay && gutter === 'page' && 'mx-4',
          first && (overlay ? 'pt-1' : 'rounded-t-2xl pt-1'),
          last && (overlay ? 'pb-1' : 'rounded-b-2xl pb-1'),
        )}
      >
        {children}
      </View>
    </SectionCardSurface>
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
