import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import {
  type RemoteFollowupActions,
  useRemoteFollowups,
} from '@/frontend/appShell/conversation/remote';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import type { RemoteFollowupItem, RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

type BusyFollowupItem = { id: string; kind: 'submit' | 'remove' | 'take-back' };
type ScopedBusyFollowup = { sessionId?: string; item: BusyFollowupItem };

export type RemoteQueueComposerSnapshot = {
  draft: string;
  attachments: readonly unknown[];
  isSubmitting: boolean;
};

/**
 * Co-located controller hook for `RemoteInputQueue`: owns queue expand/preview state,
 * in-flight mutation locking, steer/withdraw/take-back/reorder orchestration, draft-conflict
 * confirmation, and error toasts.
 */
export function useRemoteFollowupQueue({
  sessionId,
  activeExecutionId,
  summary,
  actions,
  getComposerSnapshot,
  hasComposerDraft,
  isComposerSubmitting = false,
  onTakeBack,
}: {
  sessionId?: string;
  activeExecutionId?: string;
  summary?: RemoteFollowupSummary;
  actions?: RemoteFollowupActions;
  getComposerSnapshot?: () => RemoteQueueComposerSnapshot;
  hasComposerDraft?: () => boolean;
  isComposerSubmitting?: boolean;
  onTakeBack?: (text: string) => void;
}) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(true);
  const [previewState, setPreviewState] = useState<{
    sessionId?: string;
    id: string;
    retainedItem?: RemoteFollowupItem;
  } | null>(null);
  if (previewState && previewState.sessionId !== sessionId) {
    setPreviewState(null);
  }
  const [busyState, setBusyState] = useState<ScopedBusyFollowup | null>(null);
  const busyItem = busyState && busyState.sessionId === sessionId ? busyState.item : null;
  const busyLocksRef = useRef(new Set<string>());
  const withdrawnKeysRef = useRef(new Set<string>());
  const latestRef = useRef({ mounted: true, sessionId });
  useLayoutEffect(() => {
    latestRef.current = { mounted: true, sessionId };
    return () => {
      latestRef.current.mounted = false;
    };
  }, [sessionId]);

  const visible = Boolean(sessionId && summary && summary.count > 0 && actions);
  const query = useRemoteFollowups(sessionId, summary?.revision, visible);
  const isCompleteSnapshot =
    query.isCompleteSnapshot ??
    Boolean(!query.isPlaceholderData && !query.hasNextPage && query.items.length > 0);
  useAutoLoadNextPage({
    needsMore: visible && Boolean(query.hasNextPage) && !query.isPlaceholderData,
    hasNextPage: Boolean(query.hasNextPage),
    isFetching: Boolean(query.isFetching),
    hasError: Boolean(query.isError),
    progress: query.data,
    fetchNextPage: () => {
      void query.fetchNextPage?.({ cancelRefetch: false });
    },
  });
  const items = query.items;
  const canSteer = Boolean((query.canSteer ?? summary?.canSteer) && activeExecutionId);
  const activePreview = previewState?.sessionId === sessionId ? previewState : null;
  const previewItem: RemoteFollowupItem | undefined = activePreview
    ? (items.find((item) => item.followupId === activePreview.id) ?? activePreview.retainedItem)
    : undefined;

  const notifyFailure = useCallback(() => {
    toast.show({ label: t('remoteAgent.followups.actionFailed'), variant: 'danger' });
  }, [t, toast]);

  const handleSteer = useCallback(
    async (item: RemoteFollowupItem) => {
      const targetSessionId = sessionId;
      if (!actions || !activeExecutionId || !targetSessionId) return;
      if (busyLocksRef.current.has(targetSessionId)) return;
      busyLocksRef.current.add(targetSessionId);
      setBusyState({ sessionId: targetSessionId, item: { id: item.followupId, kind: 'submit' } });
      try {
        const result = await actions.steer.execute({
          followupId: item.followupId,
          expectedRevision: item.revision,
          expectedExecutionId: activeExecutionId,
        });
        if (result.state !== 'applied') notifyFailure();
        else {
          if (latestRef.current.mounted && latestRef.current.sessionId === targetSessionId) {
            setPreviewState(null);
          }
          void query.refetch();
        }
      } finally {
        busyLocksRef.current.delete(targetSessionId);
        setBusyState((current) => (current?.sessionId === targetSessionId ? null : current));
      }
    },
    [actions, activeExecutionId, notifyFailure, query, sessionId],
  );

  const handleWithdraw = useCallback(
    async (item: RemoteFollowupItem, takeBack = false) => {
      const targetSessionId = sessionId;
      if (!actions || !targetSessionId) return;
      const beforeComposer = getComposerSnapshot?.();
      if (takeBack && (beforeComposer?.isSubmitting || isComposerSubmitting)) return;
      if (busyLocksRef.current.has(targetSessionId)) return;
      const itemKey = `${targetSessionId}:${item.followupId}`;
      const alreadyWithdrawn = withdrawnKeysRef.current.has(itemKey);
      if (alreadyWithdrawn) {
        if (takeBack && item.text && item.attachments.length === 0) {
          onTakeBack?.(item.text);
        }
        withdrawnKeysRef.current.delete(itemKey);
        setPreviewState((current) => (current?.id === item.followupId ? null : current));
        return;
      }
      busyLocksRef.current.add(targetSessionId);
      setBusyState({
        sessionId: targetSessionId,
        item: { id: item.followupId, kind: takeBack ? 'take-back' : 'remove' },
      });
      try {
        const result = await actions.withdraw.execute({
          followupId: item.followupId,
          expectedRevision: item.revision,
        });
        if (result.state !== 'applied') notifyFailure();
        else {
          if (latestRef.current.mounted && latestRef.current.sessionId === targetSessionId) {
            if (takeBack && item.text && item.attachments.length === 0) {
              const afterComposer = getComposerSnapshot?.();
              if (
                beforeComposer &&
                afterComposer &&
                (afterComposer.isSubmitting ||
                  afterComposer.draft !== beforeComposer.draft ||
                  afterComposer.attachments !== beforeComposer.attachments)
              ) {
                // Keep the withdrawn message in the open preview so retrying restores locally.
                withdrawnKeysRef.current.add(itemKey);
                setPreviewState({
                  sessionId: targetSessionId,
                  id: item.followupId,
                  retainedItem: item,
                });
                toast.show({ label: t('chat.queue.draftChanged'), variant: 'danger' });
                void query.refetch();
                return;
              }
              onTakeBack?.(item.text);
            }
            setPreviewState((current) => (current?.id === item.followupId ? null : current));
          }
          void query.refetch();
        }
      } finally {
        busyLocksRef.current.delete(targetSessionId);
        setBusyState((current) => (current?.sessionId === targetSessionId ? null : current));
      }
    },
    [
      actions,
      getComposerSnapshot,
      isComposerSubmitting,
      notifyFailure,
      onTakeBack,
      query,
      sessionId,
      t,
      toast,
    ],
  );

  const handleTakeBack = useCallback(
    (item: RemoteFollowupItem) => {
      const targetSessionId = sessionId;
      if (!actions || !targetSessionId || busyLocksRef.current.has(targetSessionId)) return;
      const composer = getComposerSnapshot?.();
      if (composer?.isSubmitting || isComposerSubmitting) return;
      const hasDraft = composer
        ? composer.draft.length > 0 || composer.attachments.length > 0
        : Boolean(hasComposerDraft?.());
      if (hasDraft) {
        alert.confirm({
          title: t('chat.queue.draftConflict'),
          confirmLabel: t('chat.queue.replaceDraft'),
          cancelLabel: t('chat.queue.cancelTakeBack'),
          role: 'destructive',
          onConfirm: () => {
            if (latestRef.current.mounted && latestRef.current.sessionId === targetSessionId) {
              void handleWithdraw(item, true);
            }
          },
        });
        return;
      }
      void handleWithdraw(item, true);
    },
    [
      actions,
      alert,
      getComposerSnapshot,
      handleWithdraw,
      hasComposerDraft,
      isComposerSubmitting,
      sessionId,
      t,
    ],
  );

  const { fetchNextPage, hasNextPage, refetch } = query;
  const handlePromoteToTop = useCallback(
    async (fromIndex: number) => {
      const targetSessionId = sessionId;
      if (
        !actions ||
        !targetSessionId ||
        busyLocksRef.current.has(targetSessionId) ||
        !isCompleteSnapshot ||
        fromIndex <= 0 ||
        fromIndex >= items.length
      ) {
        return;
      }
      const expectedOrder = items.map((item) => item.followupId);
      const nextOrder = [...expectedOrder];
      const [moved] = nextOrder.splice(fromIndex, 1);
      if (!moved) return;
      nextOrder.unshift(moved);
      busyLocksRef.current.add(targetSessionId);
      setBusyState({ sessionId: targetSessionId, item: { id: moved, kind: 'submit' } });
      try {
        const result = await actions.reorder.execute({ expectedOrder, order: nextOrder });
        if (result.state !== 'applied') notifyFailure();
        else void refetch();
      } finally {
        busyLocksRef.current.delete(targetSessionId);
        setBusyState((current) => (current?.sessionId === targetSessionId ? null : current));
      }
    },
    [actions, isCompleteSnapshot, items, notifyFailure, refetch, sessionId],
  );

  const handleItemSubmit = useCallback(
    (item: RemoteFollowupItem, index: number) => {
      if (canSteer) void handleSteer(item);
      else if (index > 0) void handlePromoteToTop(index);
    },
    [canSteer, handlePromoteToTop, handleSteer],
  );

  const toggleExpanded = useCallback(() => setExpanded((previous) => !previous), []);
  const openPreview = useCallback((id: string) => setPreviewState({ sessionId, id }), [sessionId]);
  const closePreview = useCallback(() => setPreviewState(null), []);
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const isLoadMoreError =
    query.isLoadMoreError ?? Boolean(query.isFetchNextPageError && hasNextPage && items.length > 0);
  const isRefreshError =
    query.isRefreshError ??
    Boolean(
      items.length > 0 && (query.isRefetchError || (query.isError && !query.isFetchNextPageError)),
    );
  const retryInlineError = useCallback(() => {
    if (isLoadMoreError) void fetchNextPage?.({ cancelRefetch: false });
    else void refetch();
  }, [fetchNextPage, isLoadMoreError, refetch]);

  const canTakeBackItem = useCallback(
    (item: RemoteFollowupItem) =>
      Boolean(onTakeBack && item.text.trim() && item.attachments.length === 0),
    [onTakeBack],
  );
  const isSessionMutationBusy = Boolean(
    (actions?.steer.availability.state === 'disabled' &&
      actions.steer.availability.reason === 'busy') ||
    (actions?.reorder.availability.state === 'disabled' &&
      actions.reorder.availability.reason === 'busy') ||
    (actions?.withdraw.availability.state === 'disabled' &&
      actions.withdraw.availability.reason === 'busy'),
  );
  const isQueueBusy = Boolean(busyItem || isSessionMutationBusy);
  const previewBusyItem =
    previewItem && busyItem?.id === previewItem.followupId ? busyItem : undefined;
  const previewLoadingAction: 'primary' | 'remove' | 'none' = previewBusyItem
    ? previewBusyItem.kind === 'remove'
      ? 'remove'
      : 'primary'
    : 'none';

  return {
    busyItem,
    canPromote: isCompleteSnapshot,
    canSteer,
    canTakeBackItem,
    closePreview,
    count: isCompleteSnapshot
      ? items.length || summary?.count || 0
      : Math.max(items.length, summary?.count ?? 0),
    expanded,
    handleItemSubmit,
    handleSteer,
    handleTakeBack,
    handleWithdraw,
    hasInlineError: isLoadMoreError || isRefreshError,
    isError: Boolean(query.isError && items.length === 0),
    isLoading: Boolean(query.isLoading && items.length === 0),
    isQueueBusy,
    items,
    openPreview,
    previewBusy: Boolean(isComposerSubmitting || isQueueBusy),
    previewLoadingAction,
    previewItem,
    retry,
    retryInlineError,
    toggleExpanded,
    visible,
  };
}
