import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import {
  ActionMenu,
  Button,
  ContentState,
  ScrollShadow,
  SelectionIndicator,
  Spinner,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';
import {
  useOptionalNavigationShellLayout,
  useOptionalNavigationShellVisibility,
  usesNativeCompactTabBar,
} from '@/frontend/appShell/navigationShell/state';
import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import {
  areAllSelected,
  orderedSelection,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import {
  type PaintingBoardCard,
  usePaintingBoardCards,
  usePaintingBoards,
} from '@/frontend/data/paintings/usePaintings';
import { useSharePaintingBoards } from '@/frontend/hooks/painting';
import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { GallerySectionHeader } from './GallerySectionHeader';
import { PaintingBoardCover } from './PaintingBoardCover';
import { PaintingTemplateStrip } from './PaintingTemplateStrip';

const pageEdge = 16;
const columnGap = 10;
const wideCoverHeight = 210;
const gridCoverHeight = 196;

type BoardListExtraData = {
  active: boolean;
  columnWidth: number;
  dateFormatter: Intl.DateTimeFormat;
  onOpen: (boardId: string) => void;
  onShare: (boardId: string) => void;
  onSelect: (boardId: string) => void;
  onToggle: (boardId: string) => void;
  isEditing: boolean;
  isSharing: boolean;
  selectedIds: ReadonlySet<string>;
};

/**
 * The gallery: a compact row of templates, then every board — the latest one
 * full width so it is easy to pick up again, the rest two to a row.
 */
export function PaintingBoardList({ bottomInset }: { bottomInset: number }) {
  const { t, i18n } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const { isEditing, selectedIds } = useSelectionState();
  const { enterEditing, selectIds, toggleAll, toggleId } = useSelectionActions();
  const { share, isSharing } = useSharePaintingBoards();
  const [selectionFooterHeight, setSelectionFooterHeight] = useState(0);
  const shareBoard = useCallback(
    (id: string) => {
      void share([id]);
    },
    [share],
  );
  const selectBoard = useCallback(
    (id: string) => {
      enterEditing();
      selectIds([id]);
    },
    [enterEditing, selectIds],
  );
  const router = useRouter();
  const isFocused = useIsFocused();
  const { onLayout, width } = useLayoutWidth();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const layout = useOptionalNavigationShellLayout();
  const isDockVisible = useOptionalNavigationShellVisibility()?.isDockVisible;
  const dockClearance = layout?.restingDockClearance ?? 0;
  const effectiveBottomInset = Math.max(bottomInset, dockClearance);
  const usesAutomaticBottomInset =
    usesNativeCompactTabBar(Platform.OS) && layout?.shellMode === 'compact-dock';
  // The list already receives the safe area and visible tab bar height from UIKit.
  const nativeTabBarHeight = isDockVisible ? (layout?.restingDockHeight ?? 0) : 0;
  const paddingBottom = isEditing
    ? selectionFooterHeight + 16
    : usesAutomaticBottomInset
      ? Math.max(16, effectiveBottomInset - bottom - nativeTabBarHeight + 16)
      : effectiveBottomInset + 16;
  const isWideUnfolded = windowClass === 'wide' && !(fold && !isAcross(fold));
  const columns = isWideUnfolded ? 3 : 2;
  const galleryWidth = Math.min(width, 880);
  const horizontalInset =
    width > galleryWidth ? Math.max(pageEdge, Math.floor((width - galleryWidth) / 2)) : pageEdge;
  const contentWidth = Math.max(0, galleryWidth - pageEdge * 2);
  const columnWidth = Math.max(1, (contentWidth - columnGap * (columns - 1)) / columns);
  const backgroundColor = useThemeColor('background');
  const { backgroundColor: clearBackground } = useResolveClassNames('bg-background/0');
  const boards = usePaintingBoards();
  const { cards } = usePaintingBoardCards(boards.boards);
  const boardIds = useMemo(() => cards.map((card) => card.board.id), [cards]);
  const allSelected = areAllSelected(selectedIds, boardIds);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }),
    [language],
  );
  const openBoard = useCallback(
    (boardId: string) => router.push({ params: { boardId }, pathname: '/paintings' }),
    [router],
  );
  const latest = cards[0];
  const rest = useMemo(() => cards.slice(1), [cards]);
  const paddingHorizontal = horizontalInset - columnGap / 2;
  const contentContainerStyle = useMemo(
    () => ({ paddingBottom, paddingHorizontal }),
    [paddingBottom, paddingHorizontal],
  );
  const listHeaderStyle = useMemo(
    () => ({ marginHorizontal: -paddingHorizontal }),
    [paddingHorizontal],
  );
  const extraData = useMemo<BoardListExtraData>(
    () => ({
      active: isFocused,
      columnWidth,
      dateFormatter,
      onOpen: openBoard,
      onShare: shareBoard,
      onSelect: selectBoard,
      onToggle: toggleId,
      isEditing,
      isSharing,
      selectedIds,
    }),
    [
      columnWidth,
      dateFormatter,
      isFocused,
      openBoard,
      shareBoard,
      selectBoard,
      toggleId,
      isEditing,
      isSharing,
      selectedIds,
    ],
  );

  const header = (
    <View className="mx-auto w-full max-w-[880px] gap-8 pt-2 pb-5">
      <PaintingTemplateStrip />
      <View className="gap-3">
        <GallerySectionHeader title={t('painting.home.boards')} />
        <View className="px-4">
          {latest ? (
            <BoardCard
              card={latest}
              coverHeight={wideCoverHeight}
              extraData={extraData}
              layout="wide"
              width={contentWidth}
            />
          ) : boards.isLoading ? (
            <View className="h-32 justify-center">
              <ContentState.Loading />
            </View>
          ) : boards.error ? (
            <ContentState.Error
              primaryAction={{ children: t('common.retry'), onPress: () => void boards.refresh() }}
              title={t('painting.home.loadFailed')}
            />
          ) : (
            <View className="px-6 py-6">
              <ContentState.Empty
                icon={<EmptyIllustration scene="creation" size="section" />}
                testID="painting-boards-empty"
                title={t('painting.home.empty')}
              />
            </View>
          )}
        </View>
      </View>
    </View>
  );

  return (
    <>
      {/* Keep gallery content beneath the floating composer. */}
      <ScrollShadow
        className="flex-1"
        color={backgroundColor}
        isEnabled={!isEditing}
        size={effectiveBottomInset}
        visibility={isEditing ? 'none' : 'bottom'}
      >
        <FlashList
          key={columns}
          contentContainerStyle={contentContainerStyle}
          contentInsetAdjustmentBehavior="automatic"
          data={rest}
          extraData={extraData}
          keyExtractor={boardKey}
          ListFooterComponent={
            boards.isLoadingMore ? (
              <View className="h-16 items-center justify-center">
                <Spinner
                  accessibilityLabel={t('painting.home.loadingMore')}
                  accessibilityRole="progressbar"
                />
              </View>
            ) : null
          }
          ListHeaderComponent={header}
          ListHeaderComponentStyle={listHeaderStyle}
          numColumns={columns}
          onEndReached={boards.loadMore}
          onEndReachedThreshold={0.7}
          onLayout={onLayout}
          renderItem={renderBoardItem}
          showsVerticalScrollIndicator={false}
          testID="painting-board-list"
        />
      </ScrollShadow>
      {isEditing ? (
        <View
          className="absolute right-0 bottom-0 left-0 px-4 pt-7"
          onLayout={({ nativeEvent }) => setSelectionFooterHeight(nativeEvent.layout.height)}
          style={{ paddingBottom: Math.max(bottom, 12) }}
        >
          <LinearGradient
            colors={[clearBackground ?? 'transparent', backgroundColor, backgroundColor]}
            locations={[0, 0.38, 1]}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <View className="flex-row items-center gap-3">
            <Button
              disabled={isSharing || boardIds.length === 0}
              onPress={() => toggleAll(boardIds)}
              shape="pill"
              size="footer"
              variant="tonal"
            >
              {t(allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll')}
            </Button>
            <View className="flex-1">
              <Button
                disabled={!selectedIds.size || isSharing}
                loading={isSharing}
                onPress={() => void share(orderedSelection(selectedIds, boardIds))}
                shape="pill"
                size="footer"
              >
                {t('common.share')}
              </Button>
            </View>
          </View>
        </View>
      ) : null}
    </>
  );
}

function boardKey(card: PaintingBoardCard) {
  return card.board.id;
}

function renderBoardItem({ extraData, item }: ListRenderItemInfo<PaintingBoardCard>) {
  const data = extraData as BoardListExtraData;
  return (
    <View className="pb-5" style={{ paddingHorizontal: columnGap / 2 }}>
      <BoardCard
        card={item}
        coverHeight={gridCoverHeight}
        extraData={data}
        layout="grid"
        width={data.columnWidth}
      />
    </View>
  );
}

function BoardCard({
  card,
  coverHeight,
  extraData,
  layout,
  width,
}: {
  card: PaintingBoardCard;
  coverHeight: number;
  extraData: BoardListExtraData;
  layout: 'grid' | 'wide';
  width: number;
}) {
  const { t } = useTranslation();
  const meta = t('painting.home.boardMeta', {
    count: card.paintingCount,
    date: extraData.dateFormatter.format(new Date(card.board.updatedAt)),
  });
  const items = [
    {
      id: 'share',
      label: t('common.share'),
      disabled: extraData.isSharing,
      onPress: () => extraData.onShare(card.board.id),
    },
  ];

  return (
    <Pressable
      accessibilityActions={
        extraData.isEditing ? undefined : [{ name: 'select', label: t('library.selection.start') }]
      }
      accessibilityLabel={`${card.board.title}, ${meta}`}
      accessibilityRole={extraData.isEditing ? 'checkbox' : 'button'}
      accessibilityState={
        extraData.isEditing ? { checked: extraData.selectedIds.has(card.board.id) } : undefined
      }
      className="gap-2 active:opacity-75"
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'select' && !extraData.isEditing) {
          extraData.onSelect(card.board.id);
        }
      }}
      onLongPress={
        extraData.isEditing
          ? undefined
          : () => {
              haptics.light();
              extraData.onSelect(card.board.id);
            }
      }
      onPress={() =>
        extraData.isEditing ? extraData.onToggle(card.board.id) : extraData.onOpen(card.board.id)
      }
      testID={`painting-board-${card.board.id}`}
    >
      <View>
        <PaintingBoardCover
          active={extraData.active}
          cells={card.cells}
          height={coverHeight}
          moreCount={card.moreCount}
          width={width}
        />
        {extraData.isEditing ? (
          <View className="absolute top-3 right-3">
            <SelectionIndicator
              selected={extraData.selectedIds.has(card.board.id)}
              variant="overlay"
            />
          </View>
        ) : null}
      </View>
      <View className="gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text
            className={
              layout === 'wide'
                ? 'min-w-0 flex-1 font-semibold text-foreground text-lg'
                : 'min-w-0 flex-1 font-medium text-foreground text-base'
            }
            numberOfLines={1}
          >
            {card.board.title}
          </Text>
          {!extraData.isEditing ? (
            <ActionMenu items={items}>
              <Button
                accessibilityLabel={t('common.more')}
                icon={<EllipsisIcon size={18} />}
                size="xs"
                variant="ghost"
              />
            </ActionMenu>
          ) : null}
        </View>
        <Text className="text-muted-foreground text-xs" numberOfLines={1}>
          {meta}
        </Text>
      </View>
    </Pressable>
  );
}
