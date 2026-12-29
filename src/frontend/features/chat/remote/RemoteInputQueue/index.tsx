import { BottomSheet, Button, InputQueue, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { memo } from 'react';

import type { RemoteFollowupActions } from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

import { useRemoteFollowupQueue } from './useRemoteFollowupQueue';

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
  const queue = useRemoteFollowupQueue({
    actions,
    activeExecutionId,
    onTakeBack,
    sessionId,
    summary,
  });

  if (!queue.visible || !summary) return null;

  const { previewItem } = queue;

  return (
    <>
      <InputQueue
        expanded={queue.expanded}
        onToggle={queue.toggleExpanded}
        testID="remote-input-queue"
        title={`${t('chat.queue.title')} (${queue.count})`}
        toggleTestID="remote-input-queue-toggle"
      >
        {queue.items.map((item, index) => {
          const text = item.text.trim();
          const attachments = item.attachments.map((attachment) => attachment.filename).join(' · ');
          const submitLabel = queue.canSteer ? t('chat.queue.steer') : t('chat.queue.preview');
          return (
            <InputQueue.Item
              key={item.followupId}
              detail={text ? attachments || undefined : undefined}
              loading={queue.busyItem?.id === item.followupId ? queue.busyItem.kind : undefined}
              position={index + 1}
              preview={{
                label: t('chat.queue.openPreview', { position: index + 1 }),
                onPress: () => queue.openPreview(item.followupId),
                testID: `remote-queue-preview-${item.followupId}`,
              }}
              remove={{
                label: t('chat.queue.remove', { position: index + 1 }),
                onPress: () => void queue.handleWithdraw(item),
                testID: `remote-queue-remove-${item.followupId}`,
              }}
              submit={{
                label: submitLabel,
                onPress: () => queue.handleItemSubmit(item, index),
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
              {queue.canTakeBackPreview ? (
                <Button
                  accessibilityLabel={t('chat.queue.takeBack')}
                  disabled={queue.previewBusy}
                  loading={queue.previewBusy}
                  onPress={() => void queue.handleWithdraw(previewItem, true)}
                  testID="remote-queue-take-back"
                >
                  {t('chat.queue.takeBack')}
                </Button>
              ) : queue.canSteer ? (
                <Button
                  accessibilityLabel={t('chat.queue.steer')}
                  disabled={queue.previewBusy}
                  loading={queue.previewBusy}
                  onPress={() => void queue.handleSteer(previewItem)}
                  testID="remote-queue-preview-steer"
                >
                  {t('chat.queue.steer')}
                </Button>
              ) : null}
              <Button
                accessibilityLabel={t('common.remove')}
                disabled={queue.previewBusy}
                onPress={() => void queue.handleWithdraw(previewItem)}
                testID="remote-queue-detail-remove"
                variant="ghost"
              >
                {t('common.remove')}
              </Button>
            </ContentStack>
          ) : undefined
        }
        onClose={queue.closePreview}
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
