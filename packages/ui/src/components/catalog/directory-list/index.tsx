import { AnimatedLegendList, type AnimatedLegendListProps } from '@legendapp/list/reanimated';
import { SectionList, type SectionListProps } from '@legendapp/list/section-list';
import { LockedGroupSlice } from '@ui/components/locked/locked-group';
import { SectionListHeader, SectionSlice } from '@ui/components/section/section-list';
import { Sortable, type SortableItemProps } from '@ui/components/sortable';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import { rowLayoutTransition } from '@ui/motion/presets';
import type { ReactNode } from 'react';
import { StyleSheet, View, type SectionBase } from 'react-native';

import { OrderedRows, type Ordering } from '../ordered-rows';

const estimatedHeight = 56;
const styles = StyleSheet.create({ list: { flex: 1 } });
type Children = { children: ReactNode };
type DirectoryProps<T> = Pick<
  AnimatedLegendListProps<T>,
  | 'data'
  | 'renderItem'
  | 'extraData'
  | 'keyExtractor'
  | 'getItemType'
  | 'ListFooterComponent'
  | 'ListHeaderComponent'
  | 'testID'
> & { ordering?: Ordering; sortableTestID?: string };

function List<T>({ ordering, sortableTestID, ...props }: DirectoryProps<T>) {
  const reducedMotion = useLiveReducedMotion();
  return (
    <OrderedRows ordering={ordering} estimatedHeight={estimatedHeight} testID={sortableTestID}>
      {({ handlers, scroll, isDragging }) => (
        <AnimatedLegendList
          {...props}
          {...handlers}
          alwaysBounceVertical={false}
          estimatedItemSize={estimatedHeight}
          itemLayoutAnimation={reducedMotion || isDragging ? undefined : rowLayoutTransition}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={false}
          onScroll={scroll.onScroll}
          recycleItems
          ref={scroll.setRef}
          scrollEnabled={!isDragging}
          showsVerticalScrollIndicator={false}
          style={styles.list}
        />
      )}
    </OrderedRows>
  );
}

function Catalog<T, S extends SectionBase<T>>(
  props: Pick<
    SectionListProps<T, S>,
    | 'sections'
    | 'renderItem'
    | 'renderSectionHeader'
    | 'extraData'
    | 'keyExtractor'
    | 'ListEmptyComponent'
    | 'onRefresh'
    | 'refreshing'
    | 'ListFooterComponent'
    | 'testID'
  >,
) {
  return (
    <View className="-mx-4 min-h-0 flex-1">
      <SectionList<T, S>
        {...props}
        contentInsetAdjustmentBehavior="automatic"
        estimatedItemSize={estimatedHeight}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        maintainVisibleContentPosition={false}
        recycleItems
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
        style={styles.list}
      />
    </View>
  );
}

function Pane({ children, catalog, testID }: Children & { catalog?: boolean; testID?: string }) {
  return (
    <View
      testID={testID}
      className={catalog ? 'min-h-0 flex-1 gap-3 px-4 pb-5' : 'min-h-0 flex-1 pb-5'}
    >
      {children}
    </View>
  );
}

function Search({ children }: Children) {
  return <View className="px-4 pb-2">{children}</View>;
}

function Feedback({ children, inset }: Children & { inset?: boolean }) {
  return <View className={inset ? 'px-1 py-8' : 'px-4 py-8'}>{children}</View>;
}
function Footer({ children }: Children) {
  return <View className="gap-3 px-4 py-5">{children}</View>;
}
function Header({ children, standalone }: Children & { standalone?: boolean }) {
  return standalone ? (
    <View className="gap-4 px-4 pt-2">{children}</View>
  ) : (
    <Sortable.Chrome className="gap-4 px-4 pt-2 pb-4">{children}</Sortable.Chrome>
  );
}
function Chrome({ children, inset }: Children & { inset?: boolean }) {
  return <Sortable.Chrome className={inset ? 'mx-4' : undefined}>{children}</Sortable.Chrome>;
}
function Item(props: Omit<SortableItemProps, 'estimatedHeight'>) {
  return (
    <View className="mx-4">
      <Sortable.Item {...props} estimatedHeight={estimatedHeight} />
    </View>
  );
}

function Slice({
  children,
  first,
  last,
  locked,
  heading,
  overlay = false,
}: Children & {
  first: boolean;
  last: boolean;
  locked?: boolean;
  heading?: boolean;
  overlay?: boolean;
}) {
  if (locked) {
    const slice = (
      <LockedGroupSlice isFirst={first} isLast={last}>
        {heading ? <View className="px-4">{children}</View> : children}
      </LockedGroupSlice>
    );
    return heading ? <View className="mx-4">{slice}</View> : slice;
  }
  return heading ? (
    <SectionListHeader first={first}>{children}</SectionListHeader>
  ) : (
    <SectionSlice first={first} last={last} overlay={overlay}>
      {children}
    </SectionSlice>
  );
}

export const DirectoryList = Object.assign(List, {
  Catalog,
  Chrome,
  Feedback,
  Footer,
  Header,
  Item,
  Pane,
  Search,
  Slice,
});
