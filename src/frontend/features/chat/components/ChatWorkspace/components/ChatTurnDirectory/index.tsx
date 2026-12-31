import { TurnDirectory, useTurnDirectory, useToast } from '@cherrystudio/ui/components';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type { HistoryPosition } from '@/frontend/appShell/conversation/remote';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import type { MessageListHandle } from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import type { ChatTurn, ChatTurnNavigator } from '../../chatTurns';

export const MAX_TRIGGER_TICKS = TurnDirectory.maxTicks;

export function ChatTurnDirectory({
  navigator,
  getCurrentTurnId,
  bottomAccessoryHeight,
  contentBottomInset,
  contentTopInset,
  dockLift,
  keyboardOffset,
  scrollProgress,
  scrollToMessage,
  turnCount,
}: {
  navigator: ChatTurnNavigator;
  getCurrentTurnId?: () => string | undefined;
  bottomAccessoryHeight: SharedValue<number>;
  contentBottomInset: number;
  contentTopInset: number;
  dockLift?: SharedValue<number>;
  keyboardOffset: number;
  scrollProgress: SharedValue<number>;
  scrollToMessage: MessageListHandle['scrollToMessage'];
  turnCount?: number;
}) {
  const { t } = useI18n();
  const { toast } = useToast();

  const directory = useTurnDirectory(scrollProgress, getCurrentTurnId);
  const { close, isOpen, select } = directory;
  useFocusedBackPress(close, isOpen);

  const selectTurn = useCallback(
    (turn: ChatTurn, progress?: number) =>
      select(progress, async () => {
        const result = await navigator.jump(turn, scrollToMessage);
        if (result === 'unavailable') toast.show({ label: t('chat.history.messageUnavailable') });
        if (result === 'retryable')
          toast.show({ label: t('chat.turns.jumpFailed'), variant: 'danger' });
        return result === undefined || result === 'restored';
      }),
    [navigator, scrollToMessage, select, t, toast],
  );
  return (
    <TurnDirectory
      bottomAccessoryHeight={bottomAccessoryHeight}
      contentBottomInset={contentBottomInset}
      contentTopInset={contentTopInset}
      controller={directory}
      dockLift={dockLift}
      keyboardOffset={keyboardOffset}
      title={t('chat.turns.title')}
      turnCount={turnCount}
      idPrefix="chat-turn-directory"
    >
      <ChatTurnDirectoryPanel
        key={navigator.scope}
        currentTurnId={directory.currentTurnId}
        navigator={navigator}
        onClose={close}
        onSelect={selectTurn}
      />
    </TurnDirectory>
  );
}

function ChatTurnDirectoryPanel({
  navigator,
  currentTurnId,
  onClose,
  onSelect,
}: {
  navigator: ChatTurnNavigator;
  currentTurnId?: string;
  onClose(): void;
  onSelect(turn: ChatTurn, targetProgress?: number): Promise<void>;
}) {
  const { locale, t, format } = useI18n();
  const turns = useInfiniteQuery({
    queryKey: navigator.queryKey,
    initialPageParam: undefined as HistoryPosition | undefined,
    queryFn: ({ pageParam, signal }) => navigator.read(pageParam, signal),
    getNextPageParam: (last, _pages, _previous, positions) => {
      const next = last.next;
      return next && !positions.some((position) => position?.cursor === next.cursor)
        ? next
        : undefined;
    },
    staleTime: navigator.numbersFromLatest ? Infinity : 60_000,
    retry: false,
  });
  const rows = useMemo(() => {
    const byId = new Map<string, ChatTurn>();
    for (const page of turns.data?.pages ?? []) {
      for (const item of page.items) {
        if (byId.has(item.id)) continue;
        byId.set(
          item.id,
          !item.preview && item.scheduledTask
            ? {
                ...item,
                preview: item.scheduledTask.name
                  ? t('chat.scheduledTaskMarker.named', { task: item.scheduledTask.name })
                  : t('chat.scheduledTaskMarker.unnamed'),
              }
            : item,
        );
      }
    }
    return [...byId.values()].toReversed();
  }, [t, turns.data?.pages]);
  const { fetchNextPage, hasNextPage, isFetching } = turns;
  const knownTotalCount = turns.data?.pages[0]?.totalCount;
  const totalCount =
    knownTotalCount !== undefined
      ? Math.max(knownTotalCount, rows.length)
      : hasNextPage
        ? undefined
        : rows.length;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, hasNextPage, isFetching]);
  const listKey = useMemo(
    () => JSON.stringify([navigator.queryKey, currentTurnId]),
    [navigator.queryKey, currentTurnId],
  );

  const numbersFromLatest = Boolean(navigator.numbersFromLatest) && totalCount === undefined;
  const labels = useMemo(
    () => ({
      loadingLabel: t('chat.history.loading'),
      locale,
      moreLabel: t('common.more'),
      noText: t('chat.turns.noText'),
      retryLabel: t('common.retry'),
      rowLabel: (number: string, preview: string) =>
        t(numbersFromLatest ? 'chat.turns.rowFromLatest' : 'chat.turns.row', { number, preview }),
    }),
    [locale, numbersFromLatest, t],
  );
  const selectTurn = useCallback(
    (turn: ChatTurn, progress?: number) => {
      // A stale page still identifies the message, but its active branch may have changed.
      void onSelect(
        turns.isStale && turn.activeNodeId ? { ...turn, activeNodeId: undefined } : turn,
        progress,
      );
    },
    [onSelect, turns.isStale],
  );

  return (
    <TurnDirectory.Panel
      title={t('chat.turns.title')}
      testID="chat-turn-directory"
      count={totalCount !== undefined && totalCount > 0 ? format.number(totalCount) : undefined}
      closeLabel={t('common.close')}
      onClose={onClose}
      status={
        turns.isPending
          ? { kind: 'loading', label: labels.loadingLabel }
          : turns.isError && rows.length === 0
            ? {
                kind: 'error',
                label: t('chat.history.loadFailed'),
                retryLabel: labels.retryLabel,
                onRetry: () => void turns.refetch(),
              }
            : rows.length === 0 && !turns.hasNextPage
              ? { kind: 'empty', label: t('chat.turns.empty') }
              : undefined
      }
    >
      <TurnDirectory.List
        key={listKey}
        currentTurnId={currentTurnId}
        labels={labels}
        hasNextPage={Boolean(turns.hasNextPage)}
        isFetchNextPageError={turns.isFetchNextPageError}
        isFetchingNextPage={turns.isFetchingNextPage}
        listKey={listKey}
        loadMore={loadMore}
        numbersFromLatest={numbersFromLatest}
        onSelect={selectTurn}
        rows={rows}
        totalCount={totalCount}
      />
    </TurnDirectory.Panel>
  );
}
