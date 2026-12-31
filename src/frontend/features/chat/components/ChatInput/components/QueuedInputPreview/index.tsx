import { Typography, InputQueue } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import { useComposerIsSubmitting } from '@/frontend/components/Composer';
import {
  FileEntryPreview,
  useOpenFileEntry,
  useResolvedFile,
} from '@/frontend/components/FileEntryPreview';
import { useI18n } from '@/frontend/i18n';
import type { AgentQueuedInput } from '@/shared/contracts/agent';
import type { FileEntryId } from '@/shared/data/types/file';

import { messageQuoteLine } from '../../../../quotes/MessageQuotePreview';
import { QueuedInputPreviewSheetFrame, useRetainedFocusedItem } from '../QueuedInputPreviewSheet';

export function QueuedInputPreview({
  input,
  pending,
  onClose,
  onRemove,
  onTakeBack,
}: {
  input?: AgentQueuedInput;
  pending: boolean;
  onClose: () => void;
  onRemove: () => void;
  onTakeBack: () => void;
}) {
  const { clearRetained, displayed, open } = useRetainedFocusedItem(input);
  if (!displayed) return null;

  return (
    <LocalQueuedInputPreviewSheet
      displayedInput={displayed}
      open={open}
      pending={pending}
      onClose={onClose}
      onClosed={clearRetained}
      onRemove={onRemove}
      onTakeBack={onTakeBack}
    />
  );
}

function LocalQueuedInputPreviewSheet({
  displayedInput,
  open,
  pending,
  onClose,
  onClosed,
  onRemove,
  onTakeBack,
}: {
  displayedInput: AgentQueuedInput;
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onClosed: () => void;
  onRemove: () => void;
  onTakeBack: () => void;
}) {
  const { t } = useI18n();
  const isSubmitting = useComposerIsSubmitting();

  return (
    <QueuedInputPreviewSheetFrame
      open={open}
      pending={pending || isSubmitting}
      primaryAction={{
        label: t('chat.queue.takeBack'),
        onPress: onTakeBack,
        testID: 'queue-take-back',
      }}
      onClose={onClose}
      onClosed={onClosed}
      onRemove={onRemove}
    >
      {displayedInput.userMessage.parts.map((part) =>
        part.type === 'text' ? (
          <ContentStack key={part.id} gap="compact">
            {part.text ? <Typography.Body selectable>{part.text}</Typography.Body> : null}
            {part.quotes ? (
              <Typography.Description selectable>
                {messageQuoteLine(part, t)}
              </Typography.Description>
            ) : null}
          </ContentStack>
        ) : part.type === 'file' ? (
          <QueuedInputAttachment key={part.id} entryId={part.fileEntryId} onClose={onClose} />
        ) : null,
      )}
    </QueuedInputPreviewSheetFrame>
  );
}

function QueuedInputAttachment({
  entryId,
  onClose,
}: {
  entryId: FileEntryId;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { data } = useResolvedFile(entryId);
  const { openFileEntry } = useOpenFileEntry();
  return (
    <InputQueue.Attachment
      accessibilityLabel={t('chat.queue.previewAttachment', {
        name: data?.entry.filename ?? t('chat.queue.message'),
      })}
      disabled={!data}
      onPress={() => {
        if (data && openFileEntry(data) === 'pane') onClose();
      }}
      testID={`queue-attachment-${entryId}`}
    >
      <FileEntryPreview entryId={entryId} variant="attachment" />
    </InputQueue.Attachment>
  );
}
