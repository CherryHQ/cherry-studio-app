import { ContentState, InputQueue, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { memo } from 'react';

import type { RemoteFollowupActions } from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import type { RemoteFollowupSummary } from '@/shared/contracts/remoteAgent';

import { QueuedInputPreviewSheet } from '../../components/ChatInput/components/QueuedInputPreviewSheet';
import { type RemoteQueueComposerSnapshot, useRemoteFollowupQueue } from './useRemoteFollowupQueue';

export type RemoteInputQueueProps = {
  sessionId?: string;
  activeExecutionId?: string;
  summary?: RemoteFollowupSummary;
  actions?: RemoteFollowupActions;
  getComposerSnapshot?: () => RemoteQueueComposerSnapshot;
  hasComposerDraft?: () => boolean;
  isComposerSubmitting?: boolean;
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
  getComposerSnapshot,
  hasComposerDraft,
  isComposerSubmitting,
  onTakeBack,
}: RemoteInputQueueProps) {
  const { t } = useI18n();
  const queue = useRemoteFollowupQueue({
    actions,
    activeExecutionId,
    getComposerSnapshot,
    hasComposerDraft,
    isComposerSubmitting,
    onTakeBack,
    sessionId,
    summary,
  });

  return (
    <>
      {queue.visible && summary ? (
        <InputQueue
          expanded={queue.expanded}
          onToggle={queue.toggleExpanded}
          testID="remote-input-queue"
          title={`${t('chat.queue.title')} (${queue.count})`}
          toggleTestID="remote-input-queue-toggle"
        >
          {queue.items.length > 0 ? (
            <>
              {queue.items.map((item, index) => {
                const text = item.text.trim();
                const attachments = item.attachments
                  .map((attachment) => attachment.filename)
                  .join(' · ');
                const submit = queue.canSteer
                  ? {
                      label: t('chat.queue.steer'),
                      onPress: () => queue.handleItemSubmit(item, index),
                      testID: `remote-queue-submit-${item.followupId}`,
                    }
                  : index > 0 && queue.canPromote
                    ? {
                        label: t('common.moveToTop'),
                        onPress: () => queue.handleItemSubmit(item, index),
                        testID: `remote-queue-submit-${item.followupId}`,
                      }
                    : undefined;
                const itemLoading =
                  queue.busyItem?.id === item.followupId
                    ? queue.busyItem.kind === 'submit'
                      ? 'submit'
                      : 'remove'
                    : undefined;
                return (
                  <InputQueue.Item
                    key={item.followupId}
                    detail={text ? attachments || undefined : undefined}
                    disabled={queue.isQueueBusy}
                    loading={itemLoading}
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
                    submit={submit}
                    title={text || attachments || t('chat.queue.message')}
                  />
                );
              })}
              {queue.hasInlineError ? (
                <ContentState.Error
                  primaryAction={{ children: t('common.retry'), onPress: queue.retryInlineError }}
                  title={t('remoteAgent.loadFailed')}
                />
              ) : null}
            </>
          ) : queue.isError ? (
            <ContentState.Error
              primaryAction={{ children: t('common.retry'), onPress: queue.retry }}
              title={t('remoteAgent.loadFailed')}
            />
          ) : queue.isLoading ? (
            <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
          ) : null}
        </InputQueue>
      ) : null}

      <QueuedInputPreviewSheet
        item={queue.previewItem}
        loadingAction={queue.previewLoadingAction}
        onClose={queue.closePreview}
        onRemove={(item) => void queue.handleWithdraw(item)}
        pending={queue.previewBusy}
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
