import type { FilePreviewFile } from '@cherrystudio/ui/components';

import { type FileEntry, filenameExtension } from '@/shared/data/types/file';
import { isAudioMediaType } from '@/shared/utils/audioFileTypes';

export function fileEntryDisplayName(entry: Pick<FileEntry, 'filename'>): string {
  return entry.filename;
}

export function fileEntryExtensionLabel(entry: Pick<FileEntry, 'filename'>): string {
  const ext = filenameExtension(entry.filename);
  if (!ext) return '';
  if (ext.toLowerCase() === 'miniapp') return 'MINIAPP';
  return ext.slice(0, 5).toUpperCase();
}

export type FileEntryKind = 'audio' | 'document' | 'html' | 'image' | 'markdown' | 'text';

const kindByMediaType = new Map<string, FileEntryKind>([
  ['text/html', 'html'],
  ['text/markdown', 'markdown'],
  // iOS reports Markdown picked from Files under its legacy type.
  ['text/x-markdown', 'markdown'],
  ['application/json', 'text'],
  ['application/xml', 'text'],
  ['application/yaml', 'text'],
  ['application/x-yaml', 'text'],
  ['text/rtf', 'document'],
]);

/** One product vocabulary for file surfaces and their opening policy. */
export function fileEntryPreviewKind(entry: Pick<FileEntry, 'mediaType'>): FileEntryKind {
  // Media types carry parameters — `text/plain; charset=utf-8` — that the exact
  // lookup must not see.
  const mediaType = entry.mediaType.split(';')[0]?.trim().toLowerCase() ?? '';

  return (
    kindByMediaType.get(mediaType) ??
    (isAudioMediaType(mediaType) ? 'audio' : undefined) ??
    (mediaType.startsWith('image/') ? 'image' : undefined) ??
    (mediaType.startsWith('text/') ? 'text' : undefined) ??
    'document'
  );
}

const inAppDocumentMediaTypes = new Set([
  'application/pdf',
  'application/rtf',
  'text/rtf',
  'application/vnd.cherry-studio.miniapp+zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export function isMiniAppFileEntry(entry: Pick<FileEntry, 'filename' | 'mediaType'>): boolean {
  const mediaType = entry.mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    mediaType === 'application/vnd.cherry-studio.miniapp+zip' ||
    entry.filename.toLowerCase().endsWith('.miniapp')
  );
}

/** PDF, RTF, MiniApp and Office Open XML documents open in the app; other documents open with the system. */
export function canPreviewDocument(entry: Pick<FileEntry, 'filename' | 'mediaType'>): boolean {
  return (
    isMiniAppFileEntry(entry) ||
    inAppDocumentMediaTypes.has(entry.mediaType.split(';')[0]?.trim().toLowerCase() ?? '')
  );
}

export type FileEntryPresentation = {
  readonly kind: FileEntryKind;
  readonly open: 'inApp' | 'system';
  readonly viewer: 'image' | 'document' | 'text';
  readonly inline: 'image' | 'attachment';
};

/** Unified classification, opening mode, viewer route, and inline representation for a file entry. */
export function resolveFilePresentation(
  entry: Pick<FileEntry, 'filename' | 'mediaType'>,
): FileEntryPresentation {
  const kind = fileEntryPreviewKind(entry);
  const open =
    kind === 'audio' || (kind === 'document' && !canPreviewDocument(entry)) ? 'system' : 'inApp';
  const viewer =
    kind === 'image' ? 'image' : kind === 'document' || kind === 'audio' ? 'document' : 'text';
  const inline = kind === 'image' ? 'image' : 'attachment';
  return { kind, open, viewer, inline };
}

/**
 * The whole mapping from a managed entry to CherryUI's neutral descriptor, so
 * every caller classifies and labels files the same way.
 */
export function toFilePreviewFile(
  entry: Pick<FileEntry, 'id' | 'filename' | 'mediaType' | 'updatedAt'>,
  uri: string,
  previewUri?: string,
): FilePreviewFile {
  return {
    displayName: fileEntryDisplayName(entry),
    extensionLabel: fileEntryExtensionLabel(entry),
    id: entry.id,
    kind: fileEntryPreviewKind(entry),
    previewUri,
    revision: entry.updatedAt,
    uri,
  };
}
