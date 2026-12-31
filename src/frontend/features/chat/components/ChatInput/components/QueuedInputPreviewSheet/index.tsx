import { BottomSheet, Button, InputQueue } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useIsFocused } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';

import { useI18n } from '@/frontend/i18n';

export type QueuedInputPreviewPrimaryAction = {
  label: string;
  onPress: () => void;
  testID?: string;
};

/** Retains a preview item through sheet close animation while gating visibility on route focus. */
export function useRetainedFocusedItem<T>(item: T | undefined) {
  const focused = useIsFocused();
  const open = Boolean(item) && focused;
  const [retained, setRetained] = useState<T>();
  if (open && item !== retained) setRetained(item);
  const displayed = item ?? retained;
  const clearRetained = useCallback(() => setRetained(undefined), []);
  return { clearRetained, displayed, open };
}

/** Shared large preview sheet frame for local and remote queued chat inputs. */
export function QueuedInputPreviewSheetFrame({
  loadingAction,
  open,
  pending,
  presentation,
  primaryAction,
  removeTestID = 'queue-detail-remove',
  testID,
  children,
  onClose,
  onClosed,
  onRemove,
}: {
  loadingAction?: 'primary' | 'remove' | 'none';
  open: boolean;
  pending: boolean;
  presentation?: 'default' | 'overlay';
  primaryAction?: QueuedInputPreviewPrimaryAction;
  removeTestID?: string;
  testID?: string;
  children: ReactNode;
  onClose: () => void;
  onClosed: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const primaryLoading = pending && (loadingAction === undefined || loadingAction === 'primary');
  const removeLoading = pending && loadingAction === 'remove';

  return (
    <BottomSheet
      open={open}
      presentation={presentation}
      size="large"
      testID={testID}
      title={t('chat.queue.preview')}
      onClose={onClose}
      onClosed={onClosed}
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={
        <ContentStack gap="compact">
          {primaryAction ? (
            <Button
              accessibilityLabel={primaryAction.label}
              disabled={pending}
              loading={primaryLoading}
              onPress={primaryAction.onPress}
              testID={primaryAction.testID}
            >
              {primaryAction.label}
            </Button>
          ) : null}
          <Button
            accessibilityLabel={t('common.remove')}
            disabled={pending}
            loading={removeLoading}
            onPress={onRemove}
            variant="ghost"
            testID={removeTestID}
          >
            {t('common.remove')}
          </Button>
        </ContentStack>
      }
    >
      <InputQueue.Preview>{children}</InputQueue.Preview>
    </BottomSheet>
  );
}

/** Self-contained focus-retaining preview sheet for queued inputs that do not need extra hook reads. */
export function QueuedInputPreviewSheet<T>({
  item,
  loadingAction,
  pending,
  presentation,
  primaryAction,
  removeTestID,
  renderContent,
  testID,
  onClose,
  onRemove,
}: {
  item?: T;
  loadingAction?: 'primary' | 'remove' | 'none';
  pending: boolean;
  presentation?: 'default' | 'overlay';
  primaryAction?: (displayed: T) => QueuedInputPreviewPrimaryAction | undefined;
  removeTestID?: string;
  renderContent: (displayed: T) => ReactNode;
  testID?: string;
  onClose: () => void;
  onRemove: (displayed: T) => void;
}) {
  const { clearRetained, displayed, open } = useRetainedFocusedItem(item);
  if (!displayed) return null;

  return (
    <QueuedInputPreviewSheetFrame
      loadingAction={loadingAction}
      open={open}
      pending={pending}
      presentation={presentation}
      primaryAction={primaryAction?.(displayed)}
      removeTestID={removeTestID}
      testID={testID}
      onClose={onClose}
      onClosed={clearRetained}
      onRemove={() => onRemove(displayed)}
    >
      {renderContent(displayed)}
    </QueuedInputPreviewSheetFrame>
  );
}
