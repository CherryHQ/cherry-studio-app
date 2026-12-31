import type { LucideIconComponent } from '@cherrystudio/app-icons';
import { LegendList, type LegendListProps, type LegendListRef } from '@legendapp/list/react-native';
import {
  ScrollInteractionBoundary,
  type ScrollInteractionHandlers,
} from '@ui/components/scroll-interaction';
import { SectionSeparator, SectionSlice } from '@ui/components/section/section-list';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import {
  Sortable,
  type SortableGroupProps,
  type SortableItemProps,
  useSortableScrollController,
} from '@ui/components/sortable';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { PageContainer } from '@ui/layout/page-container';
import { useReadingWidthConstrained } from '@ui/layout/reading-frame';
import { layoutSpacing } from '@ui/layout/spacing';
import { supportsLiquidGlass } from '@ui/materials/glass-capability';
import { cn } from '@ui/utils/cn';
import { pressSurface } from '@ui/utils/press-surface';
import { type ReactNode, type Ref, useMemo } from 'react';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { SafeAreaView } from 'react-native-screens/experimental';

// Virtualization, auto-scroll and the drag overlay must begin with the same estimate.
const estimatedHeight = 65;
type ListProps<T> = Pick<
  LegendListProps<T>,
  'extraData' | 'keyExtractor' | 'ListEmptyComponent' | 'ListHeaderComponent' | 'testID'
> & {
  data: readonly T[];
  bottomInset: number;
  renderItem: NonNullable<LegendListProps<T>['renderItem']>;
};

type ListInteraction<T> = ScrollInteractionHandlers &
  Pick<LegendListProps<T>, 'onScroll' | 'scrollEnabled'> & {
    ref?: Ref<LegendListRef>;
  };

function List<T>({ bottomInset, ...props }: ListProps<T> & ListInteraction<T>) {
  const content = useMemo(
    () => ({
      paddingBottom: bottomInset,
      paddingHorizontal: layoutSpacing.pageGutter,
      paddingTop: layoutSpacing.listTopPadding,
    }),
    [bottomInset],
  );
  return (
    <LegendList
      {...props}
      alwaysBounceVertical={false}
      contentContainerStyle={content}
      contentInsetAdjustmentBehavior="automatic"
      estimatedItemSize={estimatedHeight}
      maintainVisibleContentPosition={false}
      recycleItems
      showsVerticalScrollIndicator={false}
      style={styles.list}
    />
  );
}

type OrderedProps<T> = ListProps<T> & {
  group?: Pick<SortableGroupProps, 'groupId' | 'itemIds' | 'onReorder'>;
};

function Ordered<T>({ group, testID, ...props }: OrderedProps<T>) {
  const scroll = useSortableScrollController<LegendListRef>();
  return (
    <Sortable.Root scrollController={scroll.controller} testID={testID}>
      {({ isDragging }) => (
        <ScrollInteractionBoundary>
          {(handlers) => (
            <>
              {group ? <Sortable.Group {...group} estimatedItemHeight={estimatedHeight} /> : null}
              <List<T>
                {...handlers}
                {...props}
                onScroll={scroll.onScroll}
                ref={scroll.setRef}
                scrollEnabled={!isDragging}
              />
            </>
          )}
        </ScrollInteractionBoundary>
      )}
    </Sortable.Root>
  );
}

function Item(props: Omit<SortableItemProps, 'estimatedHeight'>) {
  return (
    <PageContainer gutter="none" maxWidth="reading">
      <Sortable.Item {...props} estimatedHeight={estimatedHeight} />
    </PageContainer>
  );
}

function Controls({ children }: { children: ReactNode }) {
  const wide = useReadingWidthConstrained();
  const controls = (
    <PageContainer className="pt-2 pb-2" maxWidth="reading">
      {children}
    </PageContainer>
  );

  // Only the transparent module header overlaps fixed controls. Follow the native screen's
  // top inset as search expands and collapses, leaving the list's automatic insets alone.
  if (wide || !supportsLiquidGlass()) return controls;
  return (
    <SafeAreaView edges={{ top: true }} style={styles.controls}>
      {controls}
    </SafeAreaView>
  );
}

function Slice({
  first,
  last,
  overlay = false,
  children,
}: {
  first: boolean;
  last: boolean;
  overlay?: boolean;
  children: ReactNode;
}) {
  return (
    <SectionSlice first={first} last={last} overlay={overlay}>
      {!first && !overlay ? <SectionSeparator /> : null}
      {children}
    </SectionSlice>
  );
}

type Action = {
  icon: LucideIconComponent;
  label: string;
  onPress: () => void;
  testID?: string;
};
type Selection = { locked: boolean; selected: boolean; recyclingKey: string };
type RowProps = Pick<ViewProps, 'accessibilityActions' | 'onAccessibilityAction' | 'testID'> & {
  accessibilityLabel: string;
  avatar: ReactNode;
  title: string;
  mark?: ReactNode;
  description?: string;
  status?: string;
  onPress: () => void;
  action: Action;
} & ({ layout: 'split'; selection?: never } | { layout: 'sortable'; selection?: Selection });

function SecondaryAction({ action, split }: { action: Action; split: boolean }) {
  const Icon = action.icon;
  return (
    <Pressable
      accessibilityLabel={action.label}
      accessibilityRole="button"
      className={
        split
          ? 'mr-2 h-9 w-9 items-center justify-center rounded-full active:bg-foreground/10'
          : 'h-9 w-9 items-center justify-center rounded-full active:bg-foreground/10'
      }
      hitSlop={8}
      onPress={(event) => {
        event.stopPropagation();
        action.onPress();
      }}
      testID={action.testID}
    >
      <Icon className="text-muted-foreground" size={20} strokeWidth={1.8} />
    </Pressable>
  );
}

function Row({
  accessibilityLabel,
  avatar,
  title,
  mark,
  description,
  status,
  onPress,
  action,
  layout,
  selection,
  testID,
  accessibilityActions,
  onAccessibilityAction,
}: RowProps) {
  const split = layout === 'split';
  const content = (
    <>
      {avatar}
      <ContentStack gap="detail" size="remaining">
        <Inline gap={split ? 'snug' : 'compact'} size="bounded">
          <Typography.Body fit={split ? 'compress' : 'shrink'} numberOfLines={1}>
            {title}
          </Typography.Body>
          {mark}
        </Inline>
        {description !== undefined ? (
          <Typography.Description numberOfLines={1}>{description}</Typography.Description>
        ) : null}
        {status ? <Typography.Description>{status}</Typography.Description> : null}
      </ContentStack>
    </>
  );
  const primary = {
    accessibilityLabel,
    onPress,
    testID,
    accessibilityActions: selection ? undefined : accessibilityActions,
    onAccessibilityAction: selection ? undefined : onAccessibilityAction,
  };
  const secondary = <SecondaryAction action={action} split={split} />;
  if (split)
    return (
      <View className="flex-row items-center pr-2">
        <Pressable {...primary} accessibilityRole="button" className="min-w-0 flex-1 py-0.5 pl-1.5">
          {({ pressed }) => (
            <View
              className={cn(
                'flex-row items-center gap-3 px-2.5 py-2.5',
                pressSurface.card.itemRadiusClassName,
                pressed && 'bg-foreground/5',
              )}
              collapsable={false}
            >
              {content}
            </View>
          )}
        </Pressable>
        {secondary}
      </View>
    );
  return (
    <Pressable
      {...primary}
      accessibilityRole={selection ? 'checkbox' : 'button'}
      accessibilityState={
        selection ? { checked: selection.selected, disabled: selection.locked } : undefined
      }
      className={cn('w-full', pressSurface.card.itemInsetClassName)}
      disabled={!!selection?.locked}
    >
      {({ pressed }) => (
        <View
          className={cn(
            'min-w-0 flex-row items-center gap-3 px-2.5 py-2.5',
            pressSurface.card.itemRadiusClassName,
            pressed && 'bg-foreground/5',
          )}
          collapsable={false}
        >
          {content}
          {selection ? (
            <SelectionIndicator {...selection} />
          ) : (
            <Sortable.Exclusion>{secondary}</Sortable.Exclusion>
          )}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  controls: { flex: 0 },
  list: { flex: 1 },
});

export const IdentityList = Object.assign(List, { Controls, Ordered, Item, Slice, Row });
