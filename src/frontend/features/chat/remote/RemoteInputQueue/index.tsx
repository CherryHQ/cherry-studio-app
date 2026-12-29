import { BottomSheet, Button, InputQueue, Typography, useToast } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { memo, useCallback, useState } from 'react';

import {
  type RemoteFollowupActions,
  useRemoteFollowups,
} from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteFollowupItem, RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

export type RemoteInputQueueProps = {
  sessionId?: string;
  activeExecutionId?: string;
  summary?: RemoteFollowupSummary;
  actions?: RemoteFollowupActions;
  onTakeBack?: (text: string) => void;
};

/**
 * In-flight follow-up queue for desktop sessions (`#30711`), reusing CherryUI `InputQueue` and
 * matching local `QueuedInputPreview` layout and actions.
 */
export const RemoteInputQueue = memo(function RemoteInputQueue({
  sessionId,
  activeExecutionId,
  summary,
  actions,
  onTakeBack,
}: RemoteInputQueueProps) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(true);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<{ id: string; kind: 'submit' | 'remove' } | null>(null);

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
          if (takeBack && item.text) onTakeBack?.(item.text);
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

  if (!visible || !summary) return null;

  const count = items.length || summary.count;
  const previewBusy = Boolean(previewItem && busyItem?.id === previewItem.followupId);

  return (
    <>
      <InputQueue
        expanded={expanded}
        onToggle={() => setExpanded((previous) => !previous)}
        testID="remote-input-queue"
        title={`${t('chat.queue.title')} (${count})`}
        toggleTestID="remote-input-queue-toggle"
      >
        {items.map((item, index) => {
          const text = item.text.trim();
          const attachments = item.attachments.map((attachment) => attachment.filename).join(' · ');
          const submitLabel = canSteer ? t('chat.queue.steer') : t('chat.queue.preview');
          return (
            <InputQueue.Item
              key={item.followupId}
              detail={text ? attachments || undefined : undefined}
              loading={busyItem?.id === item.followupId ? busyItem.kind : undefined}
              position={index + 1}
              preview={{
                label: t('chat.queue.openPreview', { position: index + 1 }),
                onPress: () => setPreviewId(item.followupId),
                testID: `remote-queue-preview-${item.followupId}`,
              }}
              remove={{
                label: t('chat.queue.remove', { position: index + 1 }),
                onPress: () => void handleWithdraw(item),
                testID: `remote-queue-remove-${item.followupId}`,
              }}
              submit={{
                label: submitLabel,
                onPress: () => {
                  if (canSteer) void handleSteer(item);
                  else if (index > 0) void handlePromoteToTop(index);
                  else setPreviewId(item.followupId);
                },
                testID: `remote-queue-submit-${item.followupId}`,
              }}
              title={text || attachments || t('chat.queue.message')}
            />
          );
        })}
      </InputQueue>

      <BottomSheet
        closeAction={{ accessibilityLabel: t('common.close') }}
        footer={
          previewItem ? (
            <ContentStack gap="compact">
              {onTakeBack && previewItem.text.trim() ? (
                <Button
                  accessibilityLabel={t('chat.queue.takeBack')}
                  disabled={previewBusy}
                  loading={previewBusy}
                  onPress={() => void handleWithdraw(previewItem, true)}
                  testID="remote-queue-take-back"
                >
                  {t('chat.queue.takeBack')}
                </Button>
              ) : canSteer ? (
                <Button
                  accessibilityLabel={t('chat.queue.steer')}
                  disabled={previewBusy}
                  loading={previewBusy}
                  onPress={() => void handleSteer(previewItem)}
                  testID="remote-queue-preview-steer"
                >
                  {t('chat.queue.steer')}
                </Button>
              ) : null}
              <Button
                accessibilityLabel={t('common.remove')}
                disabled={previewBusy}
                onPress={() => void handleWithdraw(previewItem)}
                testID="remote-queue-detail-remove"
                variant="ghost"
              >
                {t('common.remove')}
              </Button>
            </ContentStack>
          ) : undefined
        }
        onClose={() => setPreviewId(null)}
        open={Boolean(previewItem)}
        presentation="overlay"
        size="large"
        testID="remote-queue-preview-sheet"
        title={t('chat.queue.preview')}
      >
        {previewItem ? (
          <InputQueue.Preview>
            {previewItem.text.trim() ? (
              <Typography.Body selectable>{previewItem.text}</Typography.Body>
            ) : null}
            {previewItem.attachments.length > 0 ? (
              <ContentStack gap="compact">
                {previewItem.attachments.map((attachment) => (
                  <Typography.Description key={attachment.attachmentId}>
                    {attachment.filename}
                  </Typography.Description>
                ))}
              </ContentStack>
            ) : null}
          </InputQueue.Preview>
        ) : null}
      </BottomSheet>
    </>
  );
});
