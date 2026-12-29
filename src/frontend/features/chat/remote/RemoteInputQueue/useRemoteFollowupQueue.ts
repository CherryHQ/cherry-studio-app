import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useState } from 'react';

import {
  type RemoteFollowupActions,
  useRemoteFollowups,
} from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteFollowupItem, RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

type BusyFollowupItem = { id: string; kind: 'submit' | 'remove' };

/**
 * Co-located controller hook for `RemoteInputQueue`: owns queue expand/preview state,
 * in-flight mutation locking, steer/withdraw/take-back/reorder orchestration, and error toasts.
 */
export function useRemoteFollowupQueue({
  sessionId,
  activeExecutionId,
  summary,
  actions,
  onTakeBack,
}: {
  sessionId?: string;
  activeExecutionId?: string;
  summary?: RemoteFollowupSummary;
  actions?: RemoteFollowupActions;
  onTakeBack?: (text: string) => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(true);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<BusyFollowupItem | null>(null);

  const visible = Boolean(sessionId && summary && summary.count > 0 && actions);
  const query = useRemoteFollowups(sessionId, summary?.revision, visible);
  const items = query.items;
  const canSteer = Boolean((query.canSteer ?? summary?.canSteer) && activeExecutionId);
  const previewItem: RemoteFollowupItem | undefined = previewId
    ? items.find((item) => item.followupId === previewId)
    : undefined;

  const notifyFailure = useCallback(() => {
    toast.show({ label: t('remoteAgent.followups.actionFailed'), variant: 'danger' });
  }, [t, toast]);

  const handleSteer = useCallback(
    async (item: RemoteFollowupItem) => {
      if (!actions || !activeExecutionId || busyItem) return;
      setBusyItem({ id: item.followupId, kind: 'submit' });
      try {
        const result = await actions.steer.execute({
          followupId: item.followupId,
          expectedRevision: item.revision,
          expectedExecutionId: activeExecutionId,
        });
        if (result.state !== 'applied') notifyFailure();
        else {
          setPreviewId(null);
          void query.refetch();
        }
      } finally {
        setBusyItem(null);
      }
    },
    [actions, activeExecutionId, busyItem, notifyFailure, query],
  );

  const handleWithdraw = useCallback(
    async (item: RemoteFollowupItem, takeBack = false) => {
      if (!actions || busyItem) return;
      setBusyItem({ id: item.followupId, kind: 'remove' });
      try {
        const result = await actions.withdraw.execute({
          followupId: item.followupId,
          expectedRevision: item.revision,
        });
        if (result.state !== 'applied') notifyFailure();
        else {
          setPreviewId((current) => (current === item.followupId ? null : current));
          if (takeBack && item.text && item.attachments.length === 0) onTakeBack?.(item.text);
          void query.refetch();
        }
      } finally {
        setBusyItem(null);
      }
    },
    [actions, busyItem, notifyFailure, onTakeBack, query],
  );

  const handlePromoteToTop = useCallback(
    async (fromIndex: number) => {
      if (!actions || busyItem || fromIndex <= 0 || fromIndex >= items.length) return;
      const expectedOrder = items.map((item) => item.followupId);
      const nextOrder = [...expectedOrder];
      const [moved] = nextOrder.splice(fromIndex, 1);
      if (!moved) return;
      nextOrder.unshift(moved);
      setBusyItem({ id: moved, kind: 'submit' });
      try {
        const result = await actions.reorder.execute({ expectedOrder, order: nextOrder });
        if (result.state !== 'applied') notifyFailure();
        else void query.refetch();
      } finally {
        setBusyItem(null);
      }
    },
    [actions, busyItem, items, notifyFailure, query],
  );

  const handleItemSubmit = useCallback(
    (item: RemoteFollowupItem, index: number) => {
      if (canSteer) void handleSteer(item);
      else if (index > 0) void handlePromoteToTop(index);
      else setPreviewId(item.followupId);
    },
    [canSteer, handlePromoteToTop, handleSteer],
  );

  const toggleExpanded = useCallback(() => setExpanded((previous) => !previous), []);
  const openPreview = useCallback((id: string) => setPreviewId(id), []);
  const closePreview = useCallback(() => setPreviewId(null), []);

  const canTakeBackPreview = Boolean(
    onTakeBack && previewItem && previewItem.text.trim() && previewItem.attachments.length === 0,
  );

  return {
    busyItem,
    canSteer,
    canTakeBackPreview,
    closePreview,
    count: items.length || summary?.count || 0,
    expanded,
    handleItemSubmit,
    handleSteer,
    handleWithdraw,
    items,
    openPreview,
    previewBusy: Boolean(previewItem && busyItem?.id === previewItem.followupId),
    previewItem,
    toggleExpanded,
    visible,
  };
}
