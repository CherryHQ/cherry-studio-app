// Named import stays lazy, so the picker's native module resolves on first use, not with the composer.
import { launchCameraAsync } from 'expo-image-picker';
import { useCallback } from 'react';

import { usePhotoUploadPicker } from '@/frontend/hooks/file';
import { useCameraAccess } from '@/frontend/hooks/useCameraAccess';

import { useComposerActions, useComposerPresentationActions } from '../context/ComposerProvider';
import {
  type ComposerAttachmentSource,
  createCameraAttachmentDraft,
  createPhotoAttachmentDraft,
} from '../utils/composerAttachments';

/** Camera and photo-library handoffs shared by anchored menus and chat's bottom sheet. */
export function useComposerMediaActions() {
  const { addAttachments } = useComposerActions();
  const { runInputReplacement } = useComposerPresentationActions();
  const pickPhotos = usePhotoUploadPicker();
  const requestCameraAccess = useCameraAccess();

  const captureCameraPhoto = useCallback(
    (): Promise<ComposerAttachmentSource | null> =>
      runInputReplacement(async () => {
        if (!(await requestCameraAccess())) return null;
        const result = await launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
        const asset = result.canceled ? undefined : result.assets[0];
        return asset ? createCameraAttachmentDraft({ uri: asset.uri }) : null;
      }),
    [requestCameraAccess, runInputReplacement],
  );
  const openCamera = useCallback(async () => {
    const shot = await captureCameraPhoto();
    if (shot) addAttachments([shot]);
  }, [addAttachments, captureCameraPhoto]);
  const openPhotoLibrary = useCallback(async () => {
    await runInputReplacement(async () => {
      const photos = await pickPhotos();
      if (photos.length === 0) return;

      addAttachments(
        photos.map((photo) => {
          const attachment = createPhotoAttachmentDraft({
            fileName: photo.name,
            id: photo.id,
            uri: photo.uri,
          });

          return {
            ...attachment,
            mediaType: photo.mediaType ?? attachment.mediaType,
            size: photo.size ?? attachment.size,
          };
        }),
      );
    });
  }, [addAttachments, pickPhotos, runInputReplacement]);
  return { captureCameraPhoto, openCamera, openPhotoLibrary };
}
