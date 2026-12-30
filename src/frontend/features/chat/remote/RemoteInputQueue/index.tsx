import { InputQueue, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { memo } from 'react';

import type { RemoteFollowupActions } from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

import { QueuedInputPreviewSheet } from '../../components/ChatInput/components/QueuedInputPreviewSheet';
import { useRemoteFollowupQueue } from './useRemoteFollowupQueue';

export type RemoteInputQueueProps = {
  sessionId?: string;
  activeExecutionId?: string;
  summary?: RemoteFollowupSummary;
  actions?: RemoteFollowupActions;
  hasComposerDraft?: () => boolean;
  onTakeBack?: (text: string) => void;
};

/**
 * In-flight follow-up queue for desktop sessions (`#30711`), reusing CherryUI `InputQueue` and the
 * shared `QueuedInputPreviewSheet` shell from local chat.
 */
export const RemoteInputQueue = memo(function RemoteInputQueue({
  sessionId,
  activeExecutionId,
  summary,
  actions,
  hasComposerDraft,
  onTakeBack,
}: RemoteInputQueueProps) {
  const { t } = useI18n();
  const queue = useRemoteFollowupQueue({
    actions,
    activeExecutionId,
    hasComposerDraft,
    onTakeBack,
    sessionId,
    summary,
  });

  if (!queue.visible || !summary) return null;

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

      <QueuedInputPreviewSheet
        item={queue.previewItem}
        onClose={queue.closePreview}
        onRemove={(item) => void queue.handleWithdraw(item)}
        pending={queue.previewBusy}
        presentation="overlay"
        primaryAction={(item) =>
          queue.canTakeBackItem(item)
            ? {
                label: t('chat.queue.takeBack'),
                onPress: () => queue.handleTakeBack(item),
                testID: 'remote-queue-take-back',
              }
            : queue.canSteer
              ? {
                  label: t('chat.queue.steer'),
                  onPress: () => void queue.handleSteer(item),
                  testID: 'remote-queue-preview-steer',
                }
              : undefined
        }
        removeTestID="remote-queue-detail-remove"
        renderContent={(item) => (
          <>
            {item.text.trim() ? <Typography.Body selectable>{item.text}</Typography.Body> : null}
            {item.attachments.length > 0 ? (
              <ContentStack gap="compact">
                {item.attachments.map((attachment) => (
                  <Typography.Description key={attachment.attachmentId}>
                    {attachment.filename}
                  </Typography.Description>
                ))}
              </ContentStack>
            ) : null}
          </>
        )}
        testID="remote-queue-preview-sheet"
      />
    </>
  );
});
