import { AttachmentImage, Spinner, Typography } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';

import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { queryKeys, useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';

import { assetKind } from '../../utils/assets';

export function AssetPoster({ fileId }: { fileId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useResolvedFile(fileId);
  if (isLoading) return <Spinner accessibilityLabel={t('fileViewer.loading')} />;
  if (!data)
    return <Typography.Caption tone="error">{t('filePreview.unavailable')}</Typography.Caption>;
  return <Poster file={data} />;
}
function Poster({ file: { entry, uri } }: { file: ResolvedFile }) {
  const { t } = useI18n();
  const kind = assetKind(entry.mediaType);
  const file = useBackendModule('file');
  const preview = useQuery({
    enabled: kind === 'image' || kind === 'video',
    networkMode: 'always',
    queryKey: queryKeys.files.mediaPreview(entry.id),
    queryFn: async () => (await file.generatePreviewUri(entry)) ?? null,
    meta: { fileEntryIds: [entry.id] },
    retry: false,
    staleTime: Infinity,
  });
  const source = preview.data;
  return source && (kind === 'image' || source !== uri) ? (
    <AttachmentImage
      key={source}
      label={entry.filename}
      failureLabel={t('fileViewer.previewFailed')}
      uri={source}
    />
  ) : (
    <Typography.Caption numberOfLines={2}>{entry.filename}</Typography.Caption>
  );
}
