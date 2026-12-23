import { useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { isComposerImageMediaType } from '@/frontend/components/Composer/utils/composerAttachments';
import { useOpenFileEntry } from '@/frontend/components/FileEntryPreview';
import { useApiClient } from '@/frontend/data';
import type { ResolvedFile } from '@/shared/contracts/file';
import { loggerService } from '@/shared/core/logger/LoggerService';

const logger = loggerService.withContext('FileLibrary');

/**
 * An image a painting generated opens its painting board, focused on that
 * image, so the versions before and after it come back with it. Every other
 * file — and a generated image no painting owns, such as one an Agent made —
 * opens the file viewer.
 */
export function useOpenLibraryFile() {
  const api = useApiClient();
  const router = useRouter();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { openFileEntry } = useOpenFileEntry();
  const requestTokenRef = useRef(0);
  const inFlightRef = useRef<{ entryId: string; token: number } | null>(null);

  useLayoutEffect(
    () => () => {
      requestTokenRef.current += 1;
      inFlightRef.current = null;
    },
    [],
  );

  return useCallback(
    async (file: ResolvedFile) => {
      const { entry } = file;
      if (inFlightRef.current?.entryId === entry.id) return;
      const token = ++requestTokenRef.current;
      inFlightRef.current = { entryId: entry.id, token };
      try {
        if (entry.provenance === 'generated' && isComposerImageMediaType(entry.mediaType)) {
          const painting = await api.get(`/paintings/by-output/${entry.id}`).catch(() => null);
          if (requestTokenRef.current !== token) return;
          if (painting) {
            router.push(destinations.painting({ fileEntryId: entry.id, paintingId: painting.id }));
            return;
          }
        }
        // Each edit is already a new library entry; accepting it only advances the viewer.
        openFileEntry(file, () => true);
      } catch (error) {
        if (requestTokenRef.current !== token) return;
        logger.warn('Library file open failed', error as Error, { entryId: entry.id });
        toast.show({ label: t('filePreview.openFailed'), variant: 'danger' });
      } finally {
        if (inFlightRef.current?.token === token) {
          inFlightRef.current = null;
        }
      }
    },
    [api, openFileEntry, router, t, toast],
  );
}
