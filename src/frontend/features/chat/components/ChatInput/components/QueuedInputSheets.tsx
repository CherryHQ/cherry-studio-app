import { BottomSheet, Button } from '@cherrystudio/ui/components';
import { useIsFocused } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { useComposerIsSubmitting } from '@/frontend/components/Composer';
import {
  FileEntryPreview,
  useOpenFileEntry,
  useResolvedFile,
} from '@/frontend/components/FileEntryPreview';
import type { AgentQueuedInput } from '@/shared/contracts/agent';
import type { FileEntryId } from '@/shared/data/types/file';

import { messageQuoteLine } from '../../../quotes/MessageQuotePreview';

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
  const focused = useIsFocused();
  const open = Boolean(input) && focused;
  const [retainedInput, setRetainedInput] = useState<AgentQueuedInput>();
  if (open && input !== retainedInput) setRetainedInput(input);
  const displayedInput = input ?? retainedInput;
  const handleClosed = useCallback(() => setRetainedInput(undefined), []);
  if (!displayedInput) return null;

  return (
    <QueuedInputPreviewSheet
      displayedInput={displayedInput}
      open={open}
      pending={pending}
      onClose={onClose}
      onClosed={handleClosed}
      onRemove={onRemove}
      onTakeBack={onTakeBack}
    />
  );
}

function QueuedInputPreviewSheet({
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
  const { t } = useTranslation();
  const isSubmitting = useComposerIsSubmitting();
  const isPending = pending || isSubmitting;

  return (
    <BottomSheet
      open={open}
      size="large"
      title={t('chat.queue.preview')}
      onClose={onClose}
      onClosed={onClosed}
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={
        <View className="gap-2">
          <Button
            accessibilityLabel={t('chat.queue.takeBack')}
            disabled={isPending}
            loading={isPending}
            onPress={onTakeBack}
            testID="queue-take-back"
          >
            {t('chat.queue.takeBack')}
          </Button>
          <Button
            accessibilityLabel={t('common.remove')}
            disabled={isPending}
            onPress={onRemove}
            variant="ghost"
            testID="queue-detail-remove"
          >
            {t('common.remove')}
          </Button>
        </View>
      }
    >
      <ScrollView contentContainerClassName="gap-4 p-5" keyboardShouldPersistTaps="handled">
        {displayedInput.userMessage.parts.map((part) =>
          part.type === 'text' ? (
            <View key={part.id} className="gap-2">
              {part.text ? (
                <Text selectable className="text-base text-foreground">
                  {part.text}
                </Text>
              ) : null}
              {part.quotes ? (
                <Text selectable className="text-sm text-muted-foreground">
                  {messageQuoteLine(part, t)}
                </Text>
              ) : null}
            </View>
          ) : part.type === 'file' ? (
            <QueuedInputAttachment key={part.id} entryId={part.fileEntryId} onClose={onClose} />
          ) : null,
        )}
      </ScrollView>
    </BottomSheet>
  );
}

function QueuedInputAttachment({
  entryId,
  onClose,
}: {
  entryId: FileEntryId;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data } = useResolvedFile(entryId);
  const { openFileEntry } = useOpenFileEntry();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('chat.queue.previewAttachment', {
        name: data?.entry.filename ?? t('chat.queue.message'),
      })}
      disabled={!data}
      onPress={() => {
        if (data && openFileEntry(data) === 'pane') onClose();
      }}
      testID={`queue-attachment-${entryId}`}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        <FileEntryPreview entryId={entryId} variant="attachment" />
      </View>
    </Pressable>
  );
}
