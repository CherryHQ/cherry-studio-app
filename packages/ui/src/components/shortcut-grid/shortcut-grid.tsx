import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import type { GestureType } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ColumnGrid } from '../../layout/column-grid';
import { PageContainer } from '../../layout/page-container';
import { layoutSpacing } from '../../layout/spacing';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { DockDragHandle } from '../navigation-dock/drag-handle';
import type { ScrollInteractionHandlers } from '../scroll-interaction';
import { Typography } from '../typography';

const THREE_COLUMN_MIN_CONTENT_WIDTH = 560;

/** Resolves 2- or 3-column grid layout from actual host width, max column cap, and font scale. */
export function resolveShortcutGridColumns({
  containerWidth,
  fontScale,
  horizontalPadding,
  maxColumns = 3,
  wide,
}: {
  containerWidth: number;
  fontScale: number;
  horizontalPadding: number;
  maxColumns?: 2 | 3;
  wide: boolean;
}): 2 | 3 {
  if (maxColumns < 3) return 2;
  if (containerWidth > 0) {
    const effectiveWidth = (containerWidth - horizontalPadding) / Math.max(1, fontScale);
    return effectiveWidth >= THREE_COLUMN_MIN_CONTENT_WIDTH ? 3 : 2;
  }
  return wide ? 3 : 2;
}

export type ShortcutGridProps = {
  children: ReactNode;
  maxColumns?: 2 | 3;
  wide: boolean;
  bottomClearance: number;
  trailingClearance?: number;
  emptyLabel?: string;
  secondaryTitle?: string;
  secondaryChildren?: ReactNode;
  hint: string;
  hintTestID?: string;
  scrollEnabled: boolean;
  scrollHandlers: ScrollInteractionHandlers;
};

function ShortcutGridRoot({
  children,
  maxColumns = 3,
  wide,
  bottomClearance,
  trailingClearance = 0,
  emptyLabel,
  secondaryTitle,
  secondaryChildren,
  hint,
  hintTestID,
  scrollEnabled,
  scrollHandlers,
}: ShortcutGridProps) {
  const { bottom, left, right } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const { onLayout, width: containerWidth } = useLayoutWidth();
  const safeBottom = Platform.OS === 'ios' ? 0 : bottom;
  const paddingLeft = left + layoutSpacing.pageGutter;
  const paddingRight = Math.max(right, trailingClearance) + layoutSpacing.pageGutter;
  const resolvedColumns = resolveShortcutGridColumns({
    containerWidth,
    fontScale,
    horizontalPadding: paddingLeft + paddingRight,
    maxColumns,
    wide,
  });
  return (
    <ScrollView
      {...scrollHandlers}
      alwaysBounceVertical={false}
      className="flex-1 bg-background"
      contentContainerClassName="pt-4"
      contentContainerStyle={{
        paddingBottom: safeBottom + bottomClearance + layoutSpacing.listBottomPadding,
        paddingLeft,
        paddingRight,
      }}
      contentInsetAdjustmentBehavior="automatic"
      onLayout={onLayout}
      scrollEnabled={scrollEnabled}
      showsVerticalScrollIndicator={false}
    >
      <PageContainer className="pb-2" gutter="none" maxWidth="reading">
        <ColumnGrid
          columns={resolvedColumns}
          gap="group"
          empty={
            emptyLabel ? (
              <View className="items-center justify-center py-16">
                <Text className="text-center text-sm leading-6 text-muted-foreground">
                  {emptyLabel}
                </Text>
              </View>
            ) : undefined
          }
        >
          {children}
        </ColumnGrid>
        {secondaryChildren ? (
          <View className="mt-6 gap-3">
            {secondaryTitle ? (
              <Typography.Caption emphasis="medium" tone="subtle">
                {secondaryTitle}
              </Typography.Caption>
            ) : null}
            <ColumnGrid columns={resolvedColumns} gap="group">
              {secondaryChildren}
            </ColumnGrid>
          </View>
        ) : null}
        <Text
          className="mt-8 text-center text-xs leading-5 text-muted-foreground"
          testID={hintTestID}
        >
          {hint}
        </Text>
      </PageContainer>
    </ScrollView>
  );
}

export type ShortcutTileProps = {
  gesture: GestureType;
  icon: ReactNode;
  label: string;
  onPress: () => void;
  state?: 'idle' | 'armed' | 'dragged';
  testID?: string;
};

const tileStates = {
  dragged: 'bg-secondary/40 border-border-strong border-dashed opacity-35',
  armed: 'bg-popover border-border-selected scale-[0.98] shadow-md',
  idle: 'bg-card border-border-subtle active:opacity-80',
};

function Tile({ gesture, icon, label, onPress, state = 'idle', testID }: ShortcutTileProps) {
  return (
    <DockDragHandle gesture={gesture}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        className={`min-h-29 w-full grow flex-col items-start justify-between rounded-3xl border-continuous border p-4 ${tileStates[state]}`}
        onPress={onPress}
        testID={testID}
      >
        <Typography.Body emphasis="medium" numberOfLines={2}>
          {label}
        </Typography.Body>
        {/* Compensate for the 24x24 viewBox inner margin so the glyph's left edge aligns with the title. */}
        <View className="-ml-0.5">{icon}</View>
      </Pressable>
    </DockDragHandle>
  );
}

export type ShortcutStaticTileProps = {
  icon: ReactNode;
  label: string;
  subtitle?: string;
  onPress: () => void;
  testID?: string;
};

function StaticTile({ icon, label, subtitle, onPress, testID }: ShortcutStaticTileProps) {
  return (
    <Pressable
      accessibilityLabel={subtitle ? `${label}, ${subtitle}` : label}
      accessibilityRole="button"
      className="min-h-29 w-full grow flex-col items-start justify-between rounded-3xl border-continuous border border-border-subtle bg-card p-4 active:opacity-80"
      onPress={onPress}
      testID={testID}
    >
      <View className="w-full gap-0.5">
        <Typography.Body emphasis="medium" numberOfLines={2}>
          {label}
        </Typography.Body>
        {subtitle ? (
          <Typography.Caption tone="subtle" numberOfLines={1}>
            {subtitle}
          </Typography.Caption>
        ) : null}
      </View>
      <View className="-ml-0.5">{icon}</View>
    </Pressable>
  );
}

export const ShortcutGrid = Object.assign(ShortcutGridRoot, { StaticTile, Tile });
