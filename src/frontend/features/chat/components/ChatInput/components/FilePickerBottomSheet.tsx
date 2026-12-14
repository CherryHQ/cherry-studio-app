import UploadIcon from '@cherrystudio/app-icons/icons/upload';
import {
  BottomSheet,
  Button,
  TactilePressable,
  Typography,
  Glyph,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { type RefObject, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View, type ViewInstance } from 'react-native';

import { useComposerActions, useComposerAttachments } from '@/frontend/components/Composer';
import {
  type ComposerAttachmentReady,
  createReadyAttachmentDraft,
  isComposerAttachmentReady,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { useCreateFileFolder } from '@/frontend/components/FileFolderPicker';
import type { ResolvedFileEntry } from '@/frontend/hooks/file';
import type { FileEntryId } from '@/shared/data/types/file';

import { FilePickerList } from './FilePickerList';

type FilePickerBottomSheetProps = {
  allowCreateFolder?: boolean;
  maxAttachments?: number;
  onClose: () => void;
  onClosed?: () => void;
  onSelect: () => void;
  onUpload: () => void;
  open: boolean;
  returnFocusRef?: RefObject<ViewInstance | null>;
};

/** Selection belongs to the sheet, so collapsing or recycling a folder never drops its files. */
export function FilePickerBottomSheet({
  allowCreateFolder = true,
  maxAttachments,
  onClose,
  onClosed,
  onSelect,
  onUpload,
  open,
  returnFocusRef,
}: FilePickerBottomSheetProps) {
  const { t } = useTranslation();
  const attachments = useComposerAttachments();
  const { addAttachments } = useComposerActions();
  const { requestCreate, isCreating } = useCreateFileFolder(null);
  const [selection, setSelection] = useState<ReadonlyMap<FileEntryId, ComposerAttachmentReady>>(
    () => new Map(),
  );
  const attachedIds = new Set(
    attachments.flatMap((attachment) =>
      isComposerAttachmentReady(attachment) ? [attachment.fileEntryId] : [],
    ),
  );
  const selectedAttachments = [...selection.values()].filter(
    (attachment) => !attachedIds.has(attachment.fileEntryId),
  );
  const selectedIds = new Set(selection.keys());
  const remainingSlots =
    maxAttachments === undefined ? undefined : Math.max(0, maxAttachments - attachments.length);
  const isLimitReached =
    remainingSlots !== undefined && selectedAttachments.length >= remainingSlots;

  function toggleFile({ entry, uri }: ResolvedFileEntry) {
    if (!uri || attachedIds.has(entry.id)) return;
    const attachment = createReadyAttachmentDraft({ entry, uri }, `file-entry:${entry.id}`);
    setSelection((current) => {
      const next = new Map(current);
      if (next.has(entry.id)) {
        next.delete(entry.id);
        return next;
      }
      if (remainingSlots !== undefined) {
        const nextSelectedCount = [...next.values()].filter(
          (item) => !attachedIds.has(item.fileEntryId),
        ).length;
        if (nextSelectedCount >= remainingSlots) return current;
      }
      next.set(entry.id, attachment);
      return next;
    });
  }

  function addSelectedFiles() {
    const filesToAdd =
      remainingSlots === undefined
        ? selectedAttachments
        : selectedAttachments.slice(0, remainingSlots);
    if (filesToAdd.length === 0) return;
    addAttachments(filesToAdd);
    onSelect();
  }

  return (
    <BottomSheet
      onClosed={onClosed}
      footer={
        allowCreateFolder || selectedAttachments.length > 0 ? (
          <Inline align="stretch" gap="item">
            {allowCreateFolder ? (
              <ContentStack size="fill">
                <Button
                  disabled={isCreating}
                  onPress={requestCreate}
                  testID="file-picker-create-folder"
                  variant="secondary"
                >
                  {t('library.folders.create')}
                </Button>
              </ContentStack>
            ) : null}
            {selectedAttachments.length > 0 ? (
              <ContentStack size="fill">
                <Button onPress={addSelectedFiles} testID="file-picker-add">
                  {t('chat.filePicker.addSelected', { count: selectedAttachments.length })}
                </Button>
              </ContentStack>
            ) : null}
          </Inline>
        ) : undefined
      }
      onClose={onClose}
      open={open}
      presentation="overlay"
      returnFocusRef={returnFocusRef}
      sizes={['large', 'full']}
      testID="file-picker"
      title={t('chat.filePicker.title')}
      titleAlign="center"
    >
      <View className="px-5">
        <TactilePressable
          accessibilityRole="button"
          accessibilityState={{ disabled: remainingSlots === 0 }}
          className="active:opacity-60 disabled:opacity-40"
          contentClassName="min-h-14 flex-row items-center gap-4 py-2"
          disabled={remainingSlots === 0}
          onPress={onUpload}
          testID="file-picker-upload"
        >
          {/* Same width as list previews, so the label shares the filename column. */}
          <View className="size-10 items-center justify-center">
            <Glyph icon={UploadIcon} size="action" />
          </View>
          <Typography.Body fit="remaining">{t('chat.filePicker.upload')}</Typography.Body>
        </TactilePressable>
        <Text
          accessibilityRole="header"
          className="pt-4 pb-1 text-sm font-medium text-muted-foreground"
        >
          {t('chat.filePicker.recent')}
        </Text>
      </View>
      <FilePickerList
        attachedIds={attachedIds}
        isSelectionLimitReached={isLimitReached}
        onToggle={toggleFile}
        selectedIds={selectedIds}
      />
    </BottomSheet>
  );
}
