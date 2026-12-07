// Named imports stay lazy, so the picker's native module resolves on first use, not with the composer.
import {
  launchCameraAsync,
  launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode,
} from 'expo-image-picker';
import { useCallback } from 'react';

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
  const requestCameraAccess = useCameraAccess();

  const captureCameraPhoto = useCallback(
    (shouldContinue?: () => boolean): Promise<ComposerAttachmentSource | null> =>
      runInputReplacement(async () => {
        if (shouldContinue && !shouldContinue()) return null;
        if (!(await requestCameraAccess())) return null;
        if (shouldContinue && !shouldContinue()) return null;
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
      const result = await launchImageLibraryAsync({
        allowsMultipleSelection: true,
        mediaTypes: ['images'],
        orderedSelection: true,
        preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible,
        quality: 1,
      });

      if (result.canceled) {
        return;
      }

      addAttachments(
        result.assets.map((asset) => {
          const attachment = createPhotoAttachmentDraft({
            fileName: asset.fileName ?? undefined,
            id: asset.assetId ?? asset.uri,
            uri: asset.uri,
          });

          return {
            ...attachment,
            mediaType: asset.mimeType ?? attachment.mediaType,
            size: asset.fileSize ?? attachment.size,
          };
        }),
      );
    });
  }, [addAttachments, runInputReplacement]);
  return { captureCameraPhoto, openCamera, openPhotoLibrary };
}
