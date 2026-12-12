import { CONTENT_WIDTH_CLASSES, layoutSpacing } from '@cherrystudio/ui/layout';
import { LegendList } from '@legendapp/list/react-native';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { type MarketplaceEntry, MarketplaceRow } from './MarketplaceRow';
import { useMarketplaceColumns } from './useMarketplaceColumns';

// A 48pt mark with 12pt above and below.
const ROW_ESTIMATED_HEIGHT = 72;

/** Every entry of one collection or search, flat and virtualized, in the same columns as sections. */
export function MarketplaceList({
  empty,
  entries,
  footer,
  header,
  onEndReached,
  testID,
}: {
  empty: ReactElement;
  entries: readonly MarketplaceEntry[];
  footer?: ReactElement | null;
  header?: ReactElement | null;
  onEndReached?: () => void;
  testID?: string;
}) {
  const { bottom } = useSafeAreaInsets();
  const dockClearance = useRootNavigationDockClearance();
  const columns = useMarketplaceColumns();
  const isCardLayout = columns >= 2;
  const listStyle = useResolveClassNames(
    isCardLayout ? `${CONTENT_WIDTH_CLASSES.gallery} flex-1 self-center` : 'flex-1',
  );
  const contentStyle = useResolveClassNames(isCardLayout ? 'px-2 pt-1' : 'pt-1');

  return (
    <LegendList
      key={columns}
      alwaysBounceVertical={false}
      contentContainerStyle={{
        ...contentStyle,
        paddingBottom: bottom + dockClearance + layoutSpacing.listBottomPadding,
      }}
      contentInsetAdjustmentBehavior="never"
      data={entries}
      estimatedItemSize={ROW_ESTIMATED_HEIGHT}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      keyExtractor={(entry) => entry.key}
      ListEmptyComponent={<View className="px-8 py-16">{empty}</View>}
      ListFooterComponent={footer ?? undefined}
      ListHeaderComponent={header ?? undefined}
      maintainVisibleContentPosition={false}
      numColumns={columns}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      recycleItems
      renderItem={({ item }) => (
        <View className={isCardLayout ? 'px-2 py-1.5' : 'px-4'}>
          <MarketplaceRow entry={item} isCard={isCardLayout} />
        </View>
      )}
      showsVerticalScrollIndicator={false}
      style={listStyle}
      testID={testID}
    />
  );
}
