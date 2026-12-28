import * as DocumentPicker from 'expo-document-picker';
// Named imports stay lazy, so the picker's native module resolves on first use.
import {
  launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode,
} from 'expo-image-picker';
import { useCallback } from 'react';

const FALLBACK_PHOTO_NAME = 'Image';

export type FileUploadSelection = {
  mediaType?: string;
  name: string;
  size?: number;
  uri: string;
};

export type PhotoUploadSelection = FileUploadSelection & {
  id: string;
};

/**
 * The app-wide system entry point for choosing files to import. Consumers own
 * what happens after selection: the composer stages attachments, while a file
 * library surface can import the same normalized sources directly.
 */
export function useFileUploadPicker() {
  return useCallback(async (): Promise<FileUploadSelection[]> => {
    const result = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: true,
      type: '*/*',
    });

    if (result.canceled) {
      return [];
    }

    return result.assets.map((asset) => ({
      ...(asset.mimeType === undefined ? {} : { mediaType: asset.mimeType }),
      name: asset.name,
      ...(asset.size === undefined ? {} : { size: asset.size }),
      uri: asset.uri,
    }));
  }, []);
}

/** Shared multi-photo library picker for composer attachments and file library uploads. */
export function usePhotoUploadPicker() {
  return useCallback(async (): Promise<PhotoUploadSelection[]> => {
    const result = await launchImageLibraryAsync({
      allowsMultipleSelection: true,
      mediaTypes: ['images'],
      orderedSelection: true,
      preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible,
      quality: 1,
    });

    if (result.canceled) {
      return [];
    }

    return result.assets.map((asset) => ({
      id: asset.assetId ?? asset.uri,
      ...(asset.mimeType ? { mediaType: asset.mimeType } : {}),
      name: asset.fileName || FALLBACK_PHOTO_NAME,
      ...(asset.fileSize == null ? {} : { size: asset.fileSize }),
      uri: asset.uri,
    }));
  }, []);
}
