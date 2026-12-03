import { useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';

import { isComposerImageMediaType } from '@/frontend/components/Composer/utils/composerAttachments';
import { useOpenFileEntry } from '@/frontend/components/FileEntryPreview';
import { useApiClient } from '@/frontend/data';
import type { ResolvedFile } from '@/shared/contracts/file';

/**
 * An image a painting generated opens its painting board, focused on that
 * image, so the versions before and after it come back with it. Every other
 * file — and a generated image no painting owns, such as one an Agent made —
 * opens the file viewer.
 */
export function useOpenLibraryFile() {
  const api = useApiClient();
  const router = useRouter();
  const { openFileEntry } = useOpenFileEntry();
  const openingRef = useRef(false);

  return useCallback(
    async (file: ResolvedFile) => {
      if (openingRef.current) return;
      openingRef.current = true;
      try {
        const { entry } = file;
        if (entry.provenance === 'generated' && isComposerImageMediaType(entry.mediaType)) {
          const painting = await api.get(`/paintings/by-output/${entry.id}`).catch(() => null);
          if (painting) {
            router.push({
              pathname: '/paintings',
              params: { fileEntryId: entry.id, paintingId: painting.id },
            });
            return;
          }
        }
        // Each edit is already a new library entry; accepting it only advances the viewer.
        openFileEntry(file, () => true);
      } finally {
        openingRef.current = false;
      }
    },
    [api, openFileEntry, router],
  );
}
