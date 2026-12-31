import { LegendList, type LegendListProps } from '@legendapp/list/react-native';
import { Sortable, type SortableItemProps } from '@ui/components/sortable';
import { layoutSpacing } from '@ui/layout/spacing';
import { StyleSheet } from 'react-native';

import { Actions, Empty, Filters, GroupLabel, Locked, Pane, Warning } from '../compact-chrome';
import { CompactRow } from '../compact-row';
import { OrderedRows, type Ordering } from '../ordered-rows';

const estimatedHeight = 60;
const styles = StyleSheet.create({
  list: { flex: 1 },
  contentContainer: { flexGrow: 1 },
  listContent: { paddingBottom: layoutSpacing.listBottomPadding },
});

type Common<T> = Pick<
  LegendListProps<T>,
  'data' | 'extraData' | 'getItemType' | 'keyExtractor' | 'renderItem'
>;
function List<T>({
  bottomInset,
  ordering,
  ...props
}: Common<T> &
  Pick<LegendListProps<T>, 'ListEmptyComponent'> & { bottomInset: number; ordering?: Ordering }) {
  return (
    <OrderedRows ordering={ordering} estimatedHeight={estimatedHeight}>
      {({ handlers: scrollHandlers, scroll, isDragging }) => (
        <LegendList
          {...props}
          {...scrollHandlers}
          automaticallyAdjustsScrollIndicatorInsets
          contentContainerStyle={[styles.contentContainer, { paddingBottom: bottomInset }]}
          contentInsetAdjustmentBehavior="automatic"
          estimatedItemSize={estimatedHeight}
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

function Preview<T>(
  props: Common<T> & Pick<LegendListProps<T>, 'ListHeaderComponent' | 'ListFooterComponent'>,
) {
  return (
    <LegendList
      {...props}
      alwaysBounceVertical={false}
      contentContainerStyle={styles.listContent}
      contentInsetAdjustmentBehavior="automatic"
      drawDistance={320}
      estimatedItemSize={estimatedHeight}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={false}
      recycleItems
      showsVerticalScrollIndicator={false}
      style={styles.list}
    />
  );
}

function Item(props: Omit<SortableItemProps, 'estimatedHeight'>) {
  return <Sortable.Item {...props} estimatedHeight={estimatedHeight} />;
}

export const CompactList = Object.assign(List, {
  Actions,
  Empty,
  Filters,
  GroupLabel,
  Item,
  Locked,
  Pane,
  Preview,
  Row: CompactRow,
  Warning,
});
