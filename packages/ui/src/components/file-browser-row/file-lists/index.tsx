import { LegendList, type LegendListProps, type LegendListRef } from '@legendapp/list/react-native';
import { type Ref, use, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { CONTENT_WIDTH_CLASSES } from '../../../layout/content-width';
import { layoutSpacing } from '../../../layout/spacing';
import { ScrollInteractionBoundary } from '../../scroll-interaction/scroll-interaction-boundary';
import { FileCollectionMenuContext } from '../file-collection-menu-context';

export type FileListProps<T> = Pick<
  LegendListProps<T>,
  | 'extraData'
  | 'keyExtractor'
  | 'getItemType'
  | 'ListEmptyComponent'
  | 'ListFooterComponent'
  | 'onEndReached'
  | 'onScrollBeginDrag'
  | 'testID'
> & {
  data: readonly T[];
  renderItem: NonNullable<LegendListProps<T>['renderItem']>;
  ref?: Ref<LegendListRef>;
};

// Rows can grow with the user's text size. These are estimates, never fixed heights.
const rowEstimates = { attachments: 72, workspace: 56, destination: 64 };

export function TreeList<T>({
  mode,
  ...props
}: FileListProps<T> & { mode: keyof typeof rowEstimates }) {
  return (
    <LegendList
      {...props}
      contentContainerStyle={mode === 'attachments' ? styles.attachments : styles.folders}
      estimatedItemSize={rowEstimates[mode]}
      {...(mode !== 'destination' && {
        maintainVisibleContentPosition: false,
        nestedScrollEnabled: true,
      })}
      onEndReachedThreshold={mode === 'attachments' ? 0.5 : undefined}
      recycleItems
      style={styles.list}
    />
  );
}

function Separator() {
  return <View className="h-px bg-border-subtle" />;
}

export function CollectionList<T>({
  bottomInset,
  onScrollBeginDrag,
  ...props
}: FileListProps<T> & { bottomInset: number }) {
  const menuHost = use(FileCollectionMenuContext);
  const listStyle = useResolveClassNames(`${CONTENT_WIDTH_CLASSES.wide} flex-1 self-center`);
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: bottomInset,
      paddingHorizontal: layoutSpacing.pageGutter,
    }),
    [bottomInset],
  );
  const handleScrollBeginDrag = useCallback<NonNullable<FileListProps<T>['onScrollBeginDrag']>>(
    (event) => {
      menuHost?.close();
      onScrollBeginDrag?.(event);
    },
    [menuHost, onScrollBeginDrag],
  );
  return (
    <ScrollInteractionBoundary onScrollBeginDrag={handleScrollBeginDrag}>
      {(scrollHandlers) => (
        <LegendList
          {...props}
          {...scrollHandlers}
          alwaysBounceVertical={false}
          contentContainerStyle={contentContainerStyle}
          contentInsetAdjustmentBehavior="never"
          estimatedItemSize={rowEstimates.attachments}
          ItemSeparatorComponent={Separator}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={false}
          onEndReachedThreshold={0.7}
          recycleItems
          showsVerticalScrollIndicator={false}
          style={listStyle}
        />
      )}
    </ScrollInteractionBoundary>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  folders: { paddingBottom: layoutSpacing.listBottomPadding },
  attachments: {
    paddingBottom: layoutSpacing.pageGutter,
    paddingHorizontal: layoutSpacing.sheetGutter,
  },
});
