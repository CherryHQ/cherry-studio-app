import {
  ContentState,
  EmptyIllustration,
  Gallery,
  type GalleryCardProps,
} from '@cherrystudio/ui/components';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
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

import { PaintingTemplateStrip } from './PaintingTemplateStrip';

export function PaintingBoardList({ bottomInset }: { bottomInset: number }) {
  const { t, i18n } = useTranslation();
  const { isEditing, selectedIds } = useSelectionState();
  const { enterEditing, selectIds, toggleAll, toggleId } = useSelectionActions();
  const { share, isSharing } = useSharePaintingBoards();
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
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const layout = useOptionalNavigationShellLayout();
  const dockClearance = layout?.restingDockClearance ?? 0;
  const effectiveBottomInset = Math.max(bottomInset, dockClearance);
  const isWideUnfolded = windowClass === 'wide' && !(fold && !isAcross(fold));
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
    (boardId: string) => router.push(destinations.painting({ boardId })),
    [router],
  );
  const getCard = useCallback(
    (card: PaintingBoardCard): GalleryCardProps => {
      const { id, title, updatedAt } = card.board;
      return {
        title,
        meta: t('painting.home.boardMeta', {
          count: card.paintingCount,
          date: dateFormatter.format(new Date(updatedAt)),
        }),
        active: isFocused,
        cells: card.cells,
        moreCount: card.moreCount,
        selected: isEditing ? selectedIds.has(id) : undefined,
        selectLabel: t('library.selection.start'),
        onSelect: () => selectBoard(id),
        onPress: () => (isEditing ? toggleId(id) : openBoard(id)),
        testID: `painting-board-${id}`,
        menuLabel: t('common.more'),
        items: [
          {
            id: 'share',
            label: t('common.share'),
            disabled: isSharing,
            onPress: () => shareBoard(id),
          },
        ],
      };
    },
    [
      dateFormatter,
      isEditing,
      isFocused,
      isSharing,
      openBoard,
      selectBoard,
      selectedIds,
      shareBoard,
      t,
      toggleId,
    ],
  );
  return (
    <Gallery
      items={cards}
      getCard={getCard}
      keyExtractor={boardKey}
      title={t('painting.home.boards')}
      wide={isWideUnfolded}
      bottomInset={effectiveBottomInset}
      header={<PaintingTemplateStrip />}
      selection={
        isEditing
          ? {
              toggleDisabled: boardIds.length === 0,
              disabled: !selectedIds.size,
              applying: isSharing,
              onToggleAll: () => toggleAll(boardIds),
              onConfirm: () => void share(orderedSelection(selectedIds, boardIds)),
              confirmLabel: t('common.share'),
              toggleLabel: t(
                allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll',
              ),
            }
          : undefined
      }
      testID="painting-board-list"
      onEndReached={boards.loadMore}
      loadingMoreLabel={boards.isLoadingMore ? t('painting.home.loadingMore') : undefined}
      loading={boards.isLoading}
      error={
        boards.error ? (
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void boards.refresh() }}
            title={t('painting.home.loadFailed')}
          />
        ) : undefined
      }
      empty={
        <ContentState.Empty
          icon={<EmptyIllustration scene="creation" size="section" />}
          testID="painting-boards-empty"
          title={t('painting.home.empty')}
        />
      }
    />
  );
}

function boardKey(card: PaintingBoardCard) {
  return card.board.id;
}
