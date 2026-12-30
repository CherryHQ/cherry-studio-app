import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import {
  type FileUploadSelection,
  useFileUploadPicker,
  usePhotoUploadPicker,
} from '@/frontend/hooks/file';
import { useI18n } from '@/frontend/i18n';
import type { CreateInternalEntryInput } from '@/shared/contracts/file';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import {
  FALLBACK_MEDIA_TYPE,
  filenameExtension,
  MediaTypeSchema,
  SafeNameSchema,
} from '@/shared/data/types/file';
import { imageMediaTypeFromExtension, isImageFileExtension } from '@/shared/utils/imageFileTypes';

const logger = loggerService.withContext('FileLibraryUpload');

export type LibraryUploadProgress = {
  completed: number;
  total: number;
};

function toImportInput(
  folderId: string | null,
  selection: FileUploadSelection,
): CreateInternalEntryInput {
  const name = selection.name.trim();
  const safeName = name && SafeNameSchema.safeParse(name).success ? name : undefined;
  const rawMediaType = selection.mediaType?.split(';', 1)[0]?.trim();
  const specificMediaType =
    rawMediaType &&
    rawMediaType.toLowerCase() !== FALLBACK_MEDIA_TYPE &&
    !rawMediaType.endsWith('/*') &&
    MediaTypeSchema.safeParse(rawMediaType).success
      ? rawMediaType
      : undefined;
  const extension = safeName ? filenameExtension(safeName) : null;
  const mediaType =
    specificMediaType ??
    (isImageFileExtension(extension) ? imageMediaTypeFromExtension(extension) : undefined);
  return {
    folderId,
    ...(mediaType ? { mediaType } : {}),
    ...(safeName ? { name: safeName } : {}),
    uri: selection.uri,
  };
}

/** Imports chosen system files or photos directly into the active library folder (or root). */
export function useUploadLibraryFiles(targetFolderId: string | null) {
  const { t, format } = useI18n();
  const { toast } = useToast();
  const files = useBackendModule('file');
  const pickFiles = useFileUploadPicker();
  const pickPhotos = usePhotoUploadPicker();
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<LibraryUploadProgress | null>(null);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runUpload = useCallback(
    async (pick: () => Promise<readonly FileUploadSelection[]>) => {
      if (pendingRef.current) return;
      const destinationFolderId = targetFolderId;
      pendingRef.current = true;
      setIsUploading(true);

      let uploaded = 0;
      let failed = 0;
      let picked = false;

      try {
        let sources: readonly FileUploadSelection[];
        try {
          sources = (await pick()).filter((asset) => Boolean(asset.uri));
        } catch (error) {
          logger.warn('Library upload picker failed', error instanceof Error ? error : { error });
          if (mountedRef.current) {
            toast.show({ label: t('library.actionFailed'), variant: 'danger' });
          }
          return;
        }

        if (sources.length === 0) return;

        picked = true;
        if (mountedRef.current) {
          setProgress({ completed: 0, total: sources.length });
        }

        for (let index = 0; index < sources.length; index += 1) {
          try {
            await files.createInternalEntry(toImportInput(destinationFolderId, sources[index]));
            uploaded += 1;
          } catch (error) {
            logger.warn(
              'Failed to import file into library',
              error instanceof Error ? error : { error },
              { folderId: destinationFolderId },
            );
            if (
              destinationFolderId !== null &&
              isDataApiError(error) &&
              error.code === ErrorCode.NOT_FOUND
            ) {
              failed += sources.length - index;
              break;
            }
            failed += 1;
          }
          if (mountedRef.current) {
            setProgress({ completed: index + 1, total: sources.length });
          }
        }
      } finally {
        pendingRef.current = false;
        if (mountedRef.current) {
          setIsUploading(false);
          setProgress(null);
        }
      }

      if (!picked || !mountedRef.current) return;

      toast.show(
        failed === 0
          ? { label: t('library.changed'), variant: 'success' }
          : {
              label:
                uploaded > 0
                  ? t('library.upload.partialFailed', {
                      failed: format.number(failed),
                      uploaded: format.number(uploaded),
                    })
                  : t('library.actionFailed'),
              variant: 'danger',
            },
      );
    },
    [files, format, t, targetFolderId, toast],
  );

  const uploadFiles = useCallback(() => runUpload(pickFiles), [pickFiles, runUpload]);
  const uploadPhotos = useCallback(() => runUpload(pickPhotos), [pickPhotos, runUpload]);

  return {
    isUploading,
    progress,
    uploadFiles,
    uploadPhotos,
  };
}
