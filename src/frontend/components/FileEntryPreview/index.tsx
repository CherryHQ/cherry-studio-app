import {
  FileAttachmentPreview,
  FilePreview,
  type FilePreviewOperation,
  type FilePreviewVariant,
  type FilePreviewTransfer,
  AttachmentImage,
  FilePlaceholder,
} from '@cherrystudio/ui/components';
import { fileBrowserMetrics } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback } from 'react';

import type { ReplacePreviewImage } from '@/frontend/appShell/imagePreview';
import type { ResolvedFileEntry } from '@/frontend/hooks/file';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { FileEntry, FileEntryId } from '@/shared/data/types/file';

import { FileEntryImage } from './FileEntryImage';
import { useOpenFileEntry } from './hooks/useOpenFileEntry';
import { useResolvedFile } from './hooks/useResolvedFile';
import { fileEntryPreviewKind, toFilePreviewFile } from './utils/fileEntryPresentation';

const logger = loggerService.withContext('FileEntryPreview');

/** Use the row's already-resolved entry so that loading a page never issues a second lookup. */
export function FileEntryIcon({
  item,
  inline = false,
}: {
  item: ResolvedFileEntry;
  inline?: boolean;
}) {
  const size = inline ? fileBrowserMetrics.inlinePreview : fileBrowserMetrics.preview;
  return item.isPreviewLoading ? (
    <FilePlaceholder size={size} variant="icon" />
  ) : (
    <EntryPreview
      entry={item.entry}
      entryId={item.entry.id}
      previewUri={item.previewUri}
      size={size}
      uri={item.uri}
      variant="icon"
    />
  );
}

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
    return <FilePlaceholder size={size} variant={variant} />;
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
  const { t } = useI18n();
  const { data, entry, isLoading } = useResolvedFile(entryId);

  if (isLoading) {
    return <FilePlaceholder.Attachment aspectRatio={initialAspectRatio} />;
  }

  if (!data) {
    if (entry && fileEntryPreviewKind(entry) === 'image') {
      return (
        <AttachmentImage
          unavailable
          initialAspectRatio={initialAspectRatio}
          label={entry.filename}
          failureLabel={t('fileViewer.previewFailed')}
        />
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
  onOpen?: (file: ResolvedFile) => void;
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
      onPress={
        onOpen
          ? () => {
              if (entry && uri) onOpen({ entry, uri });
            }
          : undefined
      }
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
  const { t } = useI18n();
  const handleError = useCallback(
    (error: Error, operation: FilePreviewOperation) => {
      logger.warn('File preview operation failed', error, { fileEntryId: entryId, operation });
    },
    [entryId],
  );

  return { handleError, t };
}

export { FileEntryImage, useImagePreview } from './FileEntryImage';
export { useOpenFileEntry } from './hooks/useOpenFileEntry';
export { useResolvedFile } from './hooks/useResolvedFile';
export {
  canPreviewDocument,
  fileEntryExtensionLabel,
  fileEntryPreviewKind,
  isMiniAppFileEntry,
  resolveFilePresentation,
  type FileEntryKind,
  type FileEntryPresentation,
} from './utils/fileEntryPresentation';
