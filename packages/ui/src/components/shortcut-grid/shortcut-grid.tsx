import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View, type ViewProps } from 'react-native';
import type { GestureType } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ColumnGrid } from '../../layout/column-grid';
import { PageContainer } from '../../layout/page-container';
import { layoutSpacing } from '../../layout/spacing';
import { DockDragHandle } from '../navigation-dock/drag-handle';
import type { ScrollInteractionHandlers } from '../scroll-interaction';
import { Typography } from '../typography';

export type ShortcutGridProps = {
  children: ReactNode;
  columns?: 2 | 3;
  wide?: boolean;
  bottomClearance: number;
  trailingClearance?: number;
  emptyLabel?: string;
  hint: string;
  hintTestID?: string;
  onLayout?: ViewProps['onLayout'];
  scrollEnabled: boolean;
  scrollHandlers: ScrollInteractionHandlers;
};

function ShortcutGridRoot({
  children,
  columns,
  wide = false,
  bottomClearance,
  trailingClearance = 0,
  emptyLabel,
  hint,
  hintTestID,
  onLayout,
  scrollEnabled,
  scrollHandlers,
}: ShortcutGridProps) {
  const { bottom, left, right } = useSafeAreaInsets();
  const safeBottom = Platform.OS === 'ios' ? 0 : bottom;
  const resolvedColumns = columns ?? (wide ? 3 : 2);
  return (
    <ScrollView
      {...scrollHandlers}
      alwaysBounceVertical={false}
      className="flex-1 bg-background"
      contentContainerClassName="pt-4"
      contentContainerStyle={{
        paddingBottom: safeBottom + bottomClearance + layoutSpacing.listBottomPadding,
        paddingLeft: left + layoutSpacing.pageGutter,
        paddingRight: Math.max(right, trailingClearance) + layoutSpacing.pageGutter,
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
  idle: 'bg-card border-border-subtle active:scale-[0.98] active:opacity-85',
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

export const ShortcutGrid = Object.assign(ShortcutGridRoot, { Tile });
