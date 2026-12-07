import { File } from 'expo-file-system';

import type { FileEntryService } from '@/backend/data/services/FileEntryService';
import type { AiContentLabel } from '@/shared/data/types/aiContent';
import type { FileEntry } from '@/shared/data/types/file';
import { imageMediaTypeFromExtension } from '@/shared/utils/imageFileTypes';

import { readSourceAiContent } from './aiContentMetadata';
import { createInternalEntryWithPreview } from './filePreviewStorage';
import { discardNormalizedImage, normalizeImportedImage } from './importedImageNormalization';

/** Reads an import source's AI content declaration using explicit or file-inferred media type. */
export async function readImportedSourceAiContent(
  input: { mediaType?: string; uri: string },
  signal?: AbortSignal,
): Promise<AiContentLabel | null> {
  const source = new File(input.uri);
  return await readSourceAiContent(
    {
      uri: input.uri,
      mediaType:
        input.mediaType ||
        source.type ||
        imageMediaTypeFromExtension(source.extension?.replace(/^\./, '')),
    },
    signal,
  );
}

/**
 * Copies a transient picker, camera, or share URI into managed storage as an imported file.
 * An oversized still image is re-encoded here, once, so the managed file is already what a model
 * request can carry; nothing downstream resizes it again.
 */
export async function importManagedFile(
  entries: Pick<FileEntryService, 'create' | 'delete'>,
  input: {
    aiContentLabel?: AiContentLabel | null;
    folderId?: string | null;
    mediaType?: string;
    name?: string;
    uri: string;
  },
  signal?: AbortSignal,
): Promise<FileEntry> {
  signal?.throwIfAborted();
  const { aiContentLabel: presetAiContentLabel, ...sourceInput } = input;
  const normalized = await normalizeImportedImage(sourceInput);
  try {
    // Only a re-encoded image loses its source declaration; other imports copy their bytes.
    const aiContentLabel =
      presetAiContentLabel !== undefined
        ? presetAiContentLabel
        : normalized
          ? await readImportedSourceAiContent(sourceInput, signal)
          : undefined;
    signal?.throwIfAborted();
    return await createInternalEntryWithPreview(
      entries,
      {
        ...sourceInput,
        ...normalized,
        provenance: 'imported',
        aiContentLabel,
        source: 'uri',
      },
      signal,
    );
  } finally {
    if (normalized) discardNormalizedImage(normalized);
  }
}
