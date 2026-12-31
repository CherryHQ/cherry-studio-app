import { type ReactNode, useMemo } from 'react';
import { Platform, ScrollView, type ScrollViewProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '../../utils/cn';
import { layoutGaps, type LayoutGap } from '../content-stack';

export type ScrollPageProps = Pick<
  ScrollViewProps,
  'contentInsetAdjustmentBehavior' | 'keyboardDismissMode' | 'keyboardShouldPersistTaps' | 'testID'
> & {
  children?: ReactNode;
  bottomClearance?: number;
  /** Height of persistent chrome overlaying this page, in addition to the native header. */
  topClearance?: number;
  layout?: 'standard' | 'overview';
  gap?: LayoutGap;
};

const verticalPadding = 20;

export function ScrollPage({
  bottomClearance = 0,
  children,
  contentInsetAdjustmentBehavior = 'automatic',
  gap,
  layout = 'standard',
  topClearance = 0,
  ...scrollProps
}: ScrollPageProps) {
  const { bottom } = useSafeAreaInsets();
  const overview = layout === 'overview';
  const safeBottom =
    Platform.OS === 'ios' && contentInsetAdjustmentBehavior === 'automatic' ? 0 : bottom;
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: safeBottom + bottomClearance + (overview ? 24 : verticalPadding),
      paddingTop: (overview ? 0 : verticalPadding) + topClearance,
    }),
    [bottomClearance, overview, safeBottom, topClearance],
  );
  return (
    <ScrollView
      {...scrollProps}
      alwaysBounceVertical={false}
      className={overview ? undefined : 'flex-1'}
      contentContainerClassName={
        cn(!overview && 'px-4', !overview && gap && layoutGaps[gap]) || undefined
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
