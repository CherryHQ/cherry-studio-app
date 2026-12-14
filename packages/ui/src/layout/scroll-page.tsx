import { type ReactNode, useMemo } from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '../utils';
import { layoutGaps, type LayoutGap } from './content-stack';

export type ScrollPageProps = Pick<
  ScrollViewProps,
  'contentInsetAdjustmentBehavior' | 'keyboardDismissMode' | 'keyboardShouldPersistTaps' | 'testID'
> & {
  children?: ReactNode;
  gap?: LayoutGap;
  fill?: boolean;
  /** Height of persistent chrome overlaying this page, in addition to the native header. */
  topClearance?: number;
};

const verticalPadding = 20;

export function ScrollPage({
  children,
  contentInsetAdjustmentBehavior = 'automatic',
  fill,
  gap,
  topClearance = 0,
  ...scrollProps
}: ScrollPageProps) {
  const { bottom } = useSafeAreaInsets();
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: bottom + verticalPadding,
      paddingTop: verticalPadding + topClearance,
    }),
    [bottom, topClearance],
  );
  return (
    <ScrollView
      {...scrollProps}
      alwaysBounceVertical={false}
      className="flex-1"
      contentContainerClassName={cn('px-4', fill && 'flex-grow', gap && layoutGaps[gap])}
      contentContainerStyle={contentContainerStyle}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}
