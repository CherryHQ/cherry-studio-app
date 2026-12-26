import { TactilePressable, AttachmentImage } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';

import { useOpenFileEntry } from '../hooks/useOpenFileEntry';

/** A generated image is the deliverable, so its whole surface is visible in chat. */
export function FileEntryImage({
  entry,
  initialAspectRatio,
  uri,
}: ResolvedFile & { initialAspectRatio?: number }) {
  const { openFileEntry } = useOpenFileEntry();
  const { t } = useI18n();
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
