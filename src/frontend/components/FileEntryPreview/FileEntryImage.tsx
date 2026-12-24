import { TactilePressable, AttachmentImage } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type { ResolvedFile } from '@/shared/contracts/file';

import { useOpenFileEntry } from './hooks/useOpenFileEntry';

/** A generated image is the deliverable, so its whole surface is visible in chat. */
export function FileEntryImage({
  entry,
  initialAspectRatio,
  uri,
}: ResolvedFile & { initialAspectRatio?: number }) {
  const { openFileEntry } = useOpenFileEntry();
  const { t } = useTranslation();
  const preview = useImagePreview({ entry, uri });

  return (
    <TactilePressable
      accessibilityLabel={entry.filename}
      accessibilityRole="button"
      onPress={() => openFileEntry({ entry, uri })}
    >
      <AttachmentImage
        initialAspectRatio={initialAspectRatio}
        label={entry.filename}
        failureLabel={t('fileViewer.previewFailed')}
        uri={preview.data?.previewUri ?? (preview.isPending ? undefined : uri)}
      />
    </TactilePressable>
  );
}

export function useImagePreview({ entry, uri }: ResolvedFile) {
  const file = useBackendModule('file');
  return useQuery({
    networkMode: 'always',
    queryFn: async () => ({ entry, uri, previewUri: await file.generatePreviewUri(entry) }),
    queryKey: queryKeys.files.previewUri(entry),
    retry: false,
    staleTime: Infinity,
  });
}
