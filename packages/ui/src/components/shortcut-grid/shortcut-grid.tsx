import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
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
  wide: boolean;
  bottomClearance: number;
  emptyLabel?: string;
  hint: string;
  hintTestID?: string;
  scrollEnabled: boolean;
  scrollHandlers: ScrollInteractionHandlers;
};

function ShortcutGridRoot({
  children,
  wide,
  bottomClearance,
  emptyLabel,
  hint,
  hintTestID,
  scrollEnabled,
  scrollHandlers,
}: ShortcutGridProps) {
  const { bottom, left, right } = useSafeAreaInsets();
  const safeBottom = Platform.OS === 'ios' ? 0 : bottom;
  return (
    <ScrollView
      {...scrollHandlers}
      alwaysBounceVertical={false}
      className="flex-1 bg-background"
      contentContainerClassName="pt-3"
      contentContainerStyle={{
        paddingBottom: safeBottom + bottomClearance + layoutSpacing.listBottomPadding,
        paddingLeft: left + layoutSpacing.pageGutter,
        paddingRight: right + layoutSpacing.pageGutter,
      }}
      contentInsetAdjustmentBehavior="automatic"
      scrollEnabled={scrollEnabled}
      showsVerticalScrollIndicator={false}
    >
      <PageContainer className="pb-2" gutter="none" maxWidth="reading">
        <ColumnGrid
          columns={wide ? 3 : 2}
          gap="item"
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
          className="mt-6 text-center text-xs leading-5 text-muted-foreground"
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
        className={`min-h-16 grow flex-row items-center gap-3 rounded-3xl border-continuous border py-3 pr-4 pl-3 ${tileStates[state]}`}
        onPress={onPress}
        testID={testID}
      >
        {icon}
        <Typography.Body emphasis="medium" fit="remaining" numberOfLines={2}>
          {label}
        </Typography.Body>
      </Pressable>
    </DockDragHandle>
  );
}

export const ShortcutGrid = Object.assign(ShortcutGridRoot, { Tile });
