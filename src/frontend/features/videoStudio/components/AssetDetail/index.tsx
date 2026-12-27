import { Button, ContentState, Section, Typography } from '@cherrystudio/ui/components';
import { Inline, ScrollPage } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useFileActions } from '@/frontend/appShell/sharing';
import { FileEntryImage, useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';

import { assetKind, type StudioAsset } from '../../utils/assets';
import { SourcePlayer } from '../SourcePlayer';

export function AssetDetail({
  asset,
  children,
  onRemix,
  onFrame,
  unavailable,
}: {
  asset: StudioAsset;
  onFrame?: (asset: StudioAsset) => void;
  onRemix?: (source: Creation) => void;
  children?: ReactNode;
  unavailable?: ReactNode;
}) {
  const { t, format } = useI18n();
  const router = useRouter();
  const { data, isLoading, refetch } = useResolvedFile(asset.fileId);
  const { isSharing, share, saveToPhotos } = useFileActions({ allowConversion: false });
  const receipt = useQuery('/creations/:id', {
    enabled: Boolean(asset.creationId),
    params: { id: asset.creationId ?? '' },
  });
  const source = receipt.data?.files.output.includes(asset.fileId) ? receipt.data : undefined;
  if (isLoading) return <ContentState.Loading title={t('fileViewer.loading')} />;
  if (!data || assetKind(data.entry.mediaType) !== asset.media)
    return (
      <ScrollPage gap="group">
        <ContentState.Error
          title={t('filePreview.unavailable')}
          primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
        />
        {unavailable}
      </ScrollPage>
    );
  const open = () => router.push(destinations.file({ fileEntryId: asset.fileId }));
  return (
    <ScrollPage gap="group">
      {asset.media === 'video' ? (
        <SourcePlayer
          source={data}
          onFrame={onFrame}
          fallback={
            <Button variant="secondary" onPress={open}>
              <Button.Label>{t('filePreview.openWith')}</Button.Label>
            </Button>
          }
        />
      ) : asset.media === 'image' ? (
        <FileEntryImage {...data} />
      ) : (
        <Button variant="secondary" onPress={open}>
          <Button.Label>{t('fileViewer.systemPreview')}</Button.Label>
        </Button>
      )}
      <Typography.Body selectable emphasis="medium">
        {data.entry.filename}
      </Typography.Body>
      {children}
      {onRemix && source?.kind === 'video' ? (
        <Button variant="secondary" onPress={() => onRemix(source)}>
          <Button.Label>{t('videoStudio.remix')}</Button.Label>
        </Button>
      ) : null}
      <Inline gap="compact" wrap>
        <Button variant="secondary" loading={isSharing} onPress={() => void share([data.entry.id])}>
          <Button.Label>{t('common.share')}</Button.Label>
        </Button>
        {asset.media !== 'audio' ? (
          <Button variant="secondary" onPress={() => void saveToPhotos(data.uri)}>
            <Button.Label>{t('sharing.saveToPhotos')}</Button.Label>
          </Button>
        ) : null}
      </Inline>
      {source ? (
        <Section title={format.dateTime(new Date(source.createdAt))}>
          <Section.Item
            label={source.modelId ?? source.providerId}
            description={source.providerId}
          />
          <Section.Item
            label={t('painting.focus.info.prompt')}
            description={<Typography.Body selectable>{source.prompt}</Typography.Body>}
          />
          {onRemix
            ? source.files.input.map((fileEntryId, i) => (
                <Section.Item
                  key={fileEntryId}
                  label={[t('videoStudio.input'), format.number(i + 1)].join(' ')}
                  description={fileEntryId}
                  onPress={() => router.push(destinations.file({ fileEntryId }))}
                  showChevron
                />
              ))
            : null}
        </Section>
      ) : null}
    </ScrollPage>
  );
}
