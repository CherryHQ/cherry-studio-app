import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { memo, useCallback, useRef, useMemo, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  View,
  Text,
  Pressable,
} from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { cn } from '../../../utils';
import { pressSurface } from '../../../utils/press-surface';
import { Button } from '../../button';
import { Spinner } from '../../loading/spinner';
import { Typography } from '../../typography';

export type DirectoryItem = { id: string; preview: string };
type DirectoryLabels = {
  loadingLabel: string;
  locale?: string;
  moreLabel: string;
  noText: string;
  retryLabel: string;
  rowLabel: (number: string, preview: string) => string;
};
const MAX_LIST_HEIGHT = 300;

const ESTIMATED_ROW_HEIGHT = 44;
const LOAD_MORE_ROW_HEIGHT = 48;
const LOAD_MORE_ROW_STYLE = { height: LOAD_MORE_ROW_HEIGHT } as const;
const LOAD_MORE_ITEM_KEY = '__chat-turn-directory-load-more__';
const TOP_LOAD_THRESHOLD = 0.2;
const LIST_SCROLL_INDICATOR_INSETS = { top: 4, bottom: 12, right: 0 } as const;
type TurnListItem =
  | { kind: 'load-more' }
  | { kind: 'turn'; turn: DirectoryItem; turnIndex: number; select: (progress?: number) => void };

const turnListItemKey = (item: TurnListItem) =>
  item.kind === 'load-more' ? LOAD_MORE_ITEM_KEY : item.turn.id;
const turnListItemType = (item: TurnListItem) => item.kind;

function shouldRestoreTurnPosition(item: TurnListItem): boolean {
  return item.kind === 'turn';
}

const MAINTAIN_TURN_LIST_POSITION = {
  data: true,
  shouldRestorePosition: shouldRestoreTurnPosition,
} as const;

type TurnRowExtraData = DirectoryLabels & {
  currentTurnId?: string;
  isFetchNextPageError: boolean;
  isFetchingNextPage: boolean;
  loadMore(): void;
  numbersFromLatest: boolean;

  rowCount: number;
  totalCount?: number;
};
const LoadMoreRow = memo(function LoadMoreRow({ extraData }: { extraData: TurnRowExtraData }) {
  return (
    <View className="items-center justify-center" style={LOAD_MORE_ROW_STYLE}>
      {extraData.isFetchingNextPage ? (
        <Spinner
          accessibilityLabel={extraData.loadingLabel}
          accessibilityRole="progressbar"
          size="sm"
        />
      ) : (
        <Button onPress={extraData.loadMore} size="sm" variant="ghost">
          {extraData.isFetchNextPageError ? extraData.retryLabel : extraData.moreLabel}
        </Button>
      )}
    </View>
  );
});

const DirectoryRow = memo(function DirectoryRow({
  extraData,
  index,
  item,
  select,
}: {
  extraData: TurnRowExtraData;
  index: number;
  item: DirectoryItem;
  select: (progress?: number) => void;
}) {
  const { locale, noText, numbersFromLatest, rowCount, rowLabel, totalCount } = extraData;
  const turnNumber = (totalCount ?? rowCount) - (rowCount - 1 - index);
  const number = (numbersFromLatest ? rowCount - index : turnNumber).toLocaleString(locale);
  const preview = item.preview || noText;
  const current = item.id === extraData.currentTurnId;
  const targetProgress =
    totalCount !== undefined && totalCount > 1 ? (turnNumber - 1) / (totalCount - 1) : undefined;

  return (
    <Pressable
      accessibilityLabel={rowLabel(number, preview)}
      accessibilityRole="button"
      accessibilityState={{ selected: current }}
      className={cn(
        'min-h-11 flex-row items-center gap-2 py-2 pr-4 pl-2.5 active:bg-secondary',
        pressSurface.panel.itemRadiusClassName,
        current && 'bg-secondary',
      )}
      onPress={() => select(targetProgress)}
    >
      <Text
        className={cn(
          'min-w-6 shrink-0 text-xs tabular-nums',
          current ? 'font-semibold text-primary' : 'text-muted-foreground',
        )}
        numberOfLines={1}
      >
        {numbersFromLatest ? `−${number}` : number}
      </Text>
      <Typography.Compact
        emphasis={current ? 'strong' : undefined}
        fit="remaining"
        tone="popover"
        numberOfLines={1}
      >
        {preview}
      </Typography.Compact>
    </Pressable>
  );
});

function renderTurnListItem({ extraData, item }: LegendListRenderItemProps<TurnListItem>) {
  const data = extraData as TurnRowExtraData;
  if (item.kind === 'load-more') {
    return <LoadMoreRow extraData={data} />;
  }
  return (
    <DirectoryRow extraData={data} index={item.turnIndex} item={item.turn} select={item.select} />
  );
}

export function DirectoryList<T extends DirectoryItem>({
  currentTurnId,
  hasNextPage,
  isFetchNextPageError,
  isFetchingNextPage,
  labels,
  listKey,
  loadMore,
  numbersFromLatest,
  onSelect,
  rows,
  totalCount,
}: {
  currentTurnId?: string;
  hasNextPage: boolean;
  isFetchNextPageError: boolean;
  isFetchingNextPage: boolean;
  labels: DirectoryLabels;
  listKey: string;
  loadMore(): void;
  numbersFromLatest: boolean;
  onSelect(item: T, targetProgress?: number): void;
  rows: readonly T[];
  totalCount?: number;
}) {
  const items = useMemo<TurnListItem[]>(() => {
    const turnItems: TurnListItem[] = rows.map((turn, turnIndex) => ({
      kind: 'turn',
      turn,
      turnIndex,
      // Bind the rendered turn, never a position that can shift while history prepends.
      select: (progress) => onSelect(turn, progress),
    }));
    return hasNextPage ? [{ kind: 'load-more' }, ...turnItems] : turnItems;
  }, [hasNextPage, rows, onSelect]);
  // Capture alignment only at mount. Older pages may prepend while the reader is scrolling.
  const [initialScrollIndex] = useState(() => {
    if (!currentTurnId) return;
    const index = items.findIndex((item) => item.kind === 'turn' && item.turn.id === currentTurnId);
    return index < 0 ? undefined : { index, viewPosition: 0.5 };
  });
  const contentStyle = useResolveClassNames(pressSurface.panel.containerPaddingClassName);
  const verticalPadding =
    Number(contentStyle.paddingTop ?? contentStyle.paddingVertical ?? contentStyle.padding ?? 0) +
    Number(contentStyle.paddingBottom ?? contentStyle.paddingVertical ?? contentStyle.padding ?? 0);
  const minListHeight = Math.min(
    MAX_LIST_HEIGHT,
    rows.length * ESTIMATED_ROW_HEIGHT + verticalPadding + (hasNextPage ? LOAD_MORE_ROW_HEIGHT : 0),
  );
  const [measuredListHeight, setMeasuredListHeight] = useState<number | null>(null);
  const hasLoadedRef = useRef(false);
  const latestContentHeightRef = useRef(0);
  const userScrolledRef = useRef(false);
  const commitMeasuredHeight = useCallback((height: number) => {
    if (!Number.isFinite(height) || height <= 0) return;
    const clamped = Math.min(MAX_LIST_HEIGHT, Math.ceil(height));
    setMeasuredListHeight((current) => (current === clamped ? current : clamped));
  }, []);
  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      latestContentHeightRef.current = height;
      if (hasLoadedRef.current) commitMeasuredHeight(height);
    },
    [commitMeasuredHeight],
  );
  const handleLoad = useCallback(() => {
    hasLoadedRef.current = true;
    if (latestContentHeightRef.current > 0) {
      commitMeasuredHeight(latestContentHeightRef.current);
    }
  }, [commitMeasuredHeight]);
  const handleScrollBeginDrag = useCallback(() => {
    userScrolledRef.current = true;
  }, []);
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (
        !hasLoadedRef.current ||
        !userScrolledRef.current ||
        isFetchNextPageError ||
        !hasNextPage
      ) {
        return;
      }
      const { contentOffset, layoutMeasurement } = event.nativeEvent;
      if (contentOffset.y <= layoutMeasurement.height * TOP_LOAD_THRESHOLD) {
        loadMore();
      }
    },
    [hasNextPage, isFetchNextPageError, loadMore],
  );
  const listHeight =
    measuredListHeight === null
      ? minListHeight
      : Math.min(MAX_LIST_HEIGHT, Math.max(minListHeight, measuredListHeight));
  const listStyle = useMemo(
    () => ({ height: listHeight, maxHeight: MAX_LIST_HEIGHT, width: '100%' as const }),
    [listHeight],
  );
  const listExtraData = useMemo<TurnRowExtraData>(
    () => ({
      ...labels,
      currentTurnId,
      isFetchNextPageError,
      isFetchingNextPage,
      loadMore,
      numbersFromLatest,

      rowCount: rows.length,
      totalCount,
    }),
    [
      currentTurnId,
      isFetchNextPageError,
      isFetchingNextPage,
      labels,
      loadMore,
      numbersFromLatest,
      rows.length,
      totalCount,
    ],
  );

  return (
    <LegendList
      automaticallyAdjustsScrollIndicatorInsets={false}
      className="shrink"
      contentContainerStyle={contentStyle}
      data={items}
      dataKey={listKey}
      estimatedItemSize={ESTIMATED_ROW_HEIGHT}
      extraData={listExtraData}
      getItemType={turnListItemType}
      initialScrollAtEnd={!initialScrollIndex}
      initialScrollIndex={initialScrollIndex}
      keyboardShouldPersistTaps="always"
      keyExtractor={turnListItemKey}
      maintainVisibleContentPosition={MAINTAIN_TURN_LIST_POSITION}
      onContentSizeChange={handleContentSizeChange}
      onLoad={handleLoad}
      onScroll={handleScroll}
      onScrollBeginDrag={handleScrollBeginDrag}
      recycleItems
      renderItem={renderTurnListItem}
      scrollEventThrottle={16}
      scrollIndicatorInsets={LIST_SCROLL_INDICATOR_INSETS}
      style={listStyle}
    />
  );
}
