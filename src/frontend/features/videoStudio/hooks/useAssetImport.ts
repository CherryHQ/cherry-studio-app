import { useToast } from '@cherrystudio/ui/components';
import {
  launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode,
} from 'expo-image-picker';

import { useBackendModule } from '@/frontend/data';
import { useFileUploadPicker, type FileUploadSelection } from '@/frontend/hooks/file';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import type { AssetKind } from '@/shared/data/types/videoBoard';

import { assetKind, libraryAsset, type StudioAsset } from '../utils/assets';

async function photos(required?: AssetKind): Promise<FileUploadSelection[]> {
  const selected = await launchImageLibraryAsync({
    mediaTypes: required ? [required === 'video' ? 'videos' : 'images'] : ['images', 'videos'],
    allowsMultipleSelection: !required,
    orderedSelection: !required,
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible,
    quality: 1,
  });
  if (selected.canceled) return [];
  return selected.assets.map((asset) => ({
    uri: asset.uri,
    mediaType: asset.mimeType,
    name:
      asset.fileName ??
      asset.uri.split('/').at(-1) ??
      (asset.type === 'video' ? 'video.mp4' : 'image.jpg'),
  }));
}

export function useAssetImport(onImport: (assets: StudioAsset[]) => void, required?: AssetKind) {
  const { t } = useI18n();
  const { toast } = useToast();
  const files = useBackendModule('file');
  const picker = useFileUploadPicker();
  const action = useAsyncAction({ mode: 'drop' });

  async function pick(origin: 'photos' | 'files') {
    const result = await action.run(async ({ signal }) => {
      const selection = await (origin === 'photos' ? photos(required) : picker());
      const accepted: StudioAsset[] = [];
      for (const input of selection) {
        signal.throwIfAborted();
        if (
          input.mediaType &&
          input.mediaType !== 'application/octet-stream' &&
          (!assetKind(input.mediaType) || (required && assetKind(input.mediaType) !== required))
        )
          continue;
        try {
          const { entry } = await files.createInternalEntry({
            uri: input.uri,
            name: input.name,
            mediaType: input.mediaType,
          });
          const asset = libraryAsset(entry);
          if (asset && (!required || asset.media === required)) accepted.push(asset);
        } catch {
          // A rejected source does not discard other successfully imported files.
        }
      }
      return { accepted, skipped: accepted.length !== selection.length };
    });
    if (result.status === 'failed' || (result.status === 'completed' && result.value.skipped))
      toast.show({ label: t('videoStudio.importError'), variant: 'danger' });
    if (result.status === 'completed' && result.value.accepted.length)
      onImport(result.value.accepted);
  }
  return { pick, busy: action.isRunning };
}
