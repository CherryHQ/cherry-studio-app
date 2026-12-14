import { type ReactNode, useMemo } from 'react';
import { ScrollView, type ScrollViewProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '../utils';
import { layoutGaps, type LayoutGap } from './content-stack';

export type ScrollPageProps = Pick<
  ScrollViewProps,
  'contentInsetAdjustmentBehavior' | 'keyboardDismissMode' | 'keyboardShouldPersistTaps' | 'testID'
> & {
  children?: ReactNode;
  /** Height of persistent chrome overlaying this page, in addition to the native header. */
  topClearance?: number;
  layout?: 'standard' | 'overview';
  gap?: LayoutGap;
  fill?: boolean;
};

const verticalPadding = 20;

export function ScrollPage({
  children,
  contentInsetAdjustmentBehavior = 'automatic',
  fill,
  gap,
  layout = 'standard',
  topClearance = 0,
  ...scrollProps
}: ScrollPageProps) {
  const { bottom } = useSafeAreaInsets();
  const overview = layout === 'overview';
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: bottom + (overview ? 24 : verticalPadding),
      paddingTop: (overview ? 0 : verticalPadding) + topClearance,
    }),
    [bottom, overview, topClearance],
  );
  return (
    <ScrollView
      {...scrollProps}
      alwaysBounceVertical={false}
      className={overview ? undefined : 'flex-1'}
      contentContainerClassName={
        cn(!overview && 'px-4', fill && 'flex-grow', !overview && gap && layoutGaps[gap]) ||
        undefined
      }
      contentContainerStyle={contentContainerStyle}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      showsVerticalScrollIndicator={false}
    >
      {overview ? (
        <View className={cn('px-4 pt-3', layoutGaps[gap ?? 'section'])}>{children}</View>
      ) : (
        children
      )}
    </ScrollView>
  );
}
