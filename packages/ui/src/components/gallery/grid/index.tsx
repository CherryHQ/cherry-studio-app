import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { ContentState } from '@ui/components/content-state';
import { Spinner } from '@ui/components/loading/spinner';
import { ProgressiveBlur } from '@ui/components/progressive-blur';
import { ScrollShadow } from '@ui/components/scroll-shadow';
import { SelectionActions, type SelectionActionsProps } from '@ui/components/selection-actions';
import { ContentStack } from '@ui/layout/content-stack';
import { layoutWidths } from '@ui/layout/content-width';
import { PageContainer } from '@ui/layout/page-container';
import { useLayoutWidth } from '@ui/layout/use-layout-width';
import { type ReactNode, useMemo, useState } from 'react';
import { View } from 'react-native';

import { GalleryCard, type GalleryCardProps } from '../card';
import { GalleryHeader } from '../header';

const pageEdge = 16;
const columnGap = 10;
const wideCoverHeight = 210;
const gridCoverHeight = 196;

type GridData<T> = { columnWidth: number; getCard: (item: T) => GalleryCardProps };

type GalleryProps<T> = {
  items: readonly T[];
  getCard(item: T): GalleryCardProps;
  keyExtractor(item: T): string;
  title: string;
  wide: boolean;
  bottomInset: number;
  onEndReached?(): void;
  loadingMoreLabel?: string;
  selection?: SelectionActionsProps;
  empty: ReactNode;
  loading?: boolean;
  error?: ReactNode;
  header?: ReactNode;
  testID?: string;
};

/** Feature the most recent entry and keep subsequent rows virtualized under a floating dock. */
export function GalleryGrid<T>({
  items,
  getCard,
  keyExtractor,
  title,
  wide,
  bottomInset,
  onEndReached,
  loadingMoreLabel,
  selection,
  empty,
  loading,
  error,
  header,
  testID,
}: GalleryProps<T>) {
  const [selectionFooterHeight, setSelectionFooterHeight] = useState(0);
  const { onLayout, width } = useLayoutWidth();
  const paddingBottom = (selection ? selectionFooterHeight : bottomInset) + 16;
  const columns = wide ? 3 : 2;
  const galleryWidth = Math.min(width, layoutWidths.gallery);
  const horizontalInset =
    width > galleryWidth ? Math.max(pageEdge, Math.floor((width - galleryWidth) / 2)) : pageEdge;
  const contentWidth = Math.max(0, galleryWidth - pageEdge * 2);
  const columnWidth = Math.max(1, (contentWidth - columnGap * (columns - 1)) / columns);

  const latest = items[0];
  const rest = useMemo(() => items.slice(1), [items]);
  const paddingHorizontal = horizontalInset - columnGap / 2;
  const contentContainerStyle = useMemo(
    () => ({ paddingBottom, paddingHorizontal }),
    [paddingBottom, paddingHorizontal],
  );
  const listHeaderStyle = useMemo(
    () => ({ marginHorizontal: -paddingHorizontal }),
    [paddingHorizontal],
  );

  const extraData = useMemo<GridData<T>>(() => ({ columnWidth, getCard }), [columnWidth, getCard]);
  const listHeader = (
    <PageContainer className="gap-8 pt-2 pb-5" gutter="none" maxWidth="gallery">
      {header}
      <ContentStack gap="item">
        <GalleryHeader title={title} />
        <View className="px-4">
          {latest !== undefined ? (
            <GalleryCard
              card={getCard(latest)}
              metrics={{ width: contentWidth, height: wideCoverHeight, wide: true }}
            />
          ) : loading ? (
            <View className="h-32 justify-center">
              <ContentState.Loading />
            </View>
          ) : (
            (error ?? <View className="px-6 py-6">{empty}</View>)
          )}
        </View>
      </ContentStack>
    </PageContainer>
  );
  return (
    <>
      <ProgressiveBlur.Target className="bg-background">
        {/* Keep gallery content beneath the floating composer. */}
        <ScrollShadow
          className="flex-1"
          isEnabled={!selection}
          size={bottomInset}
          visibility={selection ? 'none' : 'bottom'}
        >
          <FlashList
            key={columns}
            alwaysBounceVertical={false}
            contentContainerStyle={contentContainerStyle}
            contentInsetAdjustmentBehavior="automatic"
            data={rest}
            extraData={extraData}
            keyExtractor={keyExtractor}
            ListFooterComponent={
              loadingMoreLabel ? (
                <View className="h-16 items-center justify-center">
                  <Spinner accessibilityLabel={loadingMoreLabel} accessibilityRole="progressbar" />
                </View>
              ) : null
            }
            ListHeaderComponent={listHeader}
            ListHeaderComponentStyle={listHeaderStyle}
            numColumns={columns}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.7}
            onLayout={onLayout}
            renderItem={renderGalleryItem<T>}
            showsVerticalScrollIndicator={false}
            testID={testID}
          />
        </ScrollShadow>
      </ProgressiveBlur.Target>

      {selection ? (
        <SelectionActions {...selection} onHeightChange={setSelectionFooterHeight} />
      ) : null}
    </>
  );
}

function renderGalleryItem<T>({ extraData, item }: ListRenderItemInfo<T>) {
  const { columnWidth, getCard } = extraData as GridData<T>;
  return (
    <View className="pb-5" style={{ paddingHorizontal: columnGap / 2 }}>
      <GalleryCard
        card={getCard(item)}
        metrics={{ width: columnWidth, height: gridCoverHeight, wide: false }}
      />
    </View>
  );
}
