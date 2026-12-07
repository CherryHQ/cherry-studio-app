import {
  FileAttachmentPreview,
  FilePreview,
  type FilePreviewOperation,
  type FilePreviewVariant,
  type FilePreviewTransfer,
} from '@cherrystudio/ui/components';
import { type ReactNode, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import type { ReplacePreviewImage } from '@/frontend/appShell/imagePreview';
import type { ResolvedFile } from '@/shared/contracts/file';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { FileEntry, FileEntryId } from '@/shared/data/types/file';

import { FileEntryImage } from './FileEntryImage';
import { FileEntryAttachmentSkeleton, FileEntrySkeleton } from './FileEntrySkeleton';
import { useOpenFileEntry } from './hooks/useOpenFileEntry';
import { useResolvedFile } from './hooks/useResolvedFile';
import { fileEntryPreviewKind, toFilePreviewFile } from './utils/fileEntryPresentation';

const logger = loggerService.withContext('FileEntryPreview');

/** Reads the entry by id, then its URI. */
export function FileEntryPreview({
  badge,
  entryId,
  size,
  iconSize,
  variant,
  transfer,
  onImageReplace,
}: {
  badge?: ReactNode;
  entryId: FileEntryId;
  size?: number;
  iconSize?: number;
  variant?: FilePreviewVariant;
  transfer?: FilePreviewTransfer;
  /** Explicitly enables editing for this caller; ordinary file previews stay read-only. */
  onImageReplace?: ReplacePreviewImage;
}) {
  const { data, isLoading } = useResolvedFile(entryId);
  const { openFileEntry } = useOpenFileEntry();

  if (isLoading) {
    return <FileEntrySkeleton size={size} variant={variant} />;
  }

  return (
    <EntryPreview
      badge={badge}
      entry={data?.entry}
      entryId={entryId}
      size={size}
      iconSize={iconSize}
      uri={data?.uri}
      variant={variant}
      transfer={transfer}
      onOpen={(file) => openFileEntry(file, onImageReplace)}
    />
  );
}

/** Assistant artifacts render images directly; other files retain their result row. */
export function FileEntryAttachment({
  initialAspectRatio,
  entryId,
}: {
  initialAspectRatio?: number;
  entryId: FileEntryId;
}) {
  const { t } = useTranslation();
  const { data, entry, isLoading } = useResolvedFile(entryId);

  if (isLoading) {
    return <FileEntryAttachmentSkeleton aspectRatio={initialAspectRatio} />;
  }

  if (!data) {
    if (entry && fileEntryPreviewKind(entry) === 'image') {
      return (
        <View
          className="w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-secondary p-4"
          style={{ aspectRatio: initialAspectRatio ?? 1 }}
        >
          <Text className="text-base text-foreground">{entry.filename}</Text>
          <Text className="text-sm text-muted-foreground">{t('fileViewer.previewFailed')}</Text>
        </View>
      );
    }
    return null;
  }

  if (fileEntryPreviewKind(data.entry) === 'image') {
    return (
      <FileEntryImage
        entry={data.entry}
        initialAspectRatio={initialAspectRatio}
        key={data.entry.id}
        uri={data.uri}
      />
    );
  }

  return <EntryAttachment entry={data.entry} uri={data.uri} />;
}

/**
 * Same preview for a caller that already holds the entry and its resolved URI.
 */
export function LoadedFileEntryPreview({
  badge,
  entry,
  previewUri,
  size,
  iconSize,
  uri,
  variant,
}: {
  badge?: ReactNode;
  entry: FileEntry;
  previewUri: string | undefined;
  size?: number;
  iconSize?: number;
  uri: string | undefined;
  variant?: FilePreviewVariant;
}) {
  const { openFileEntry } = useOpenFileEntry();
  return (
    <EntryPreview
      badge={badge}
      entry={entry}
      entryId={entry.id}
      previewUri={previewUri}
      size={size}
      iconSize={iconSize}
      uri={uri}
      variant={variant}
      onOpen={openFileEntry}
    />
  );
}

function EntryPreview({
  badge,
  entry,
  entryId,
  previewUri,
  size,
  iconSize,
  uri,
  variant,
  transfer,
  onOpen,
}: {
  badge?: ReactNode;
  entry: FileEntry | undefined;
  entryId: FileEntryId;
  previewUri?: string;
  size?: number;
  iconSize?: number;
  uri: string | undefined;
  variant?: FilePreviewVariant;
  transfer?: FilePreviewTransfer;
  onOpen: (file: ResolvedFile) => void;
}) {
  const { handleError, t } = useFileEntryPreviewError(entryId);
  const file = entry && uri ? toFilePreviewFile(entry, uri, previewUri) : null;

  return (
    <FilePreview
      badge={badge}
      file={file}
      labels={{
        openWith: t('filePreview.openWith'),
        unavailable: t('filePreview.unavailable'),
      }}
      onError={handleError}
      onPress={() => {
        if (entry && uri) onOpen({ entry, uri });
      }}
      size={size}
      iconSize={iconSize}
      variant={variant}
      transfer={transfer}
    />
  );
}

function EntryAttachment({ entry, uri }: ResolvedFile) {
  const { handleError, t } = useFileEntryPreviewError(entry.id);
  const { openFileEntry } = useOpenFileEntry();

  return (
    <FileAttachmentPreview
      categoryLabel={t('filePreview.document')}
      file={toFilePreviewFile(entry, uri)}
      labels={{
        openWith: t('filePreview.openWith'),
        unavailable: t('filePreview.unavailable'),
      }}
      onError={handleError}
      onPress={() => openFileEntry({ entry, uri })}
    />
  );
}

function useFileEntryPreviewError(entryId: FileEntryId) {
  const { t } = useTranslation();
  const handleError = useCallback(
    (error: Error, operation: FilePreviewOperation) => {
      logger.warn('File preview operation failed', error, { entryId, operation });
    },
    [entryId],
  );

  return { handleError, t };
}
