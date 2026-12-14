import { ContentState, ExportPreview } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { prepareSharedFile, shareFiles, useExportWatermark } from '@/frontend/appShell/fileExport';
import { getShareRequest } from '@/frontend/appShell/sharing';
import { useFileShareConversionPreview } from '@/frontend/appShell/sharing/preview';
import {
  fileEntryPreviewKind,
  LoadedFileEntryPreview,
} from '@/frontend/components/FileEntryPreview';
import { DocumentExportError } from '@/shared/contracts/documentExport';
import type { ResolvedFile } from '@/shared/contracts/file';

import { useShareDelivery } from '../hooks/useShareDelivery';
import { ShareFormatTabs, type ShareFormat } from './ShareFormatTabs';

type Request = Extract<NonNullable<ReturnType<typeof getShareRequest>>, { kind: 'files' }>;
type Preview = { uri: string; name: string; original?: ResolvedFile };

export function FileShareSheet({ request, onClose }: { request: Request; onClose(): void }) {
  const { t } = useTranslation();
  const [format, setFormat] = useState<ShareFormat>('original');
  const watermark = request.watermark;
  const [index, setIndex] = useState(0);
  const canConvert =
    request.allowConversion &&
    request.files.every((file) => fileEntryPreviewKind(file.entry) === 'html');
  const areImages = request.files.every((file) => fileEntryPreviewKind(file.entry) === 'image');
  const createWatermark = useExportWatermark(watermark);
  const { convertFiles, current, isConverting, surface, retry } = useFileShareConversionPreview(
    request,
    format,
    canConvert,
    createWatermark,
  );
  const {
    isPending,
    cancelDelivery,
    getDeliveryState,
    photoSaveRevision,
    performDelivery,
    saveDeliveryPhotos,
  } = useShareDelivery(request.id);
  const originals: Preview[] = request.files.map((file) => ({
    uri: file.uri,
    name: file.entry.filename,
    original: file,
  }));
  const previews: Preview[] =
    format === 'original'
      ? originals
      : (current?.artifacts.flatMap((artifact) =>
          artifact.pages.map((page) => ({ uri: page.file.uri, name: artifact.file.filename })),
        ) ?? []);

  const readPhotoUris = async (signal: AbortSignal) => {
    if (format === 'original') return request.files.map((file) => ({ uri: file.uri }));
    const images: { uri: string }[] = [];
    const artifacts = await convertFiles({ kind: 'none' }, signal);
    for (const artifact of artifacts)
      images.push(await prepareSharedFile(artifact.file, { watermark: { kind: 'none' }, signal }));
    return images;
  };

  const perform = (action: 'share' | 'save') => {
    if (isConverting || current?.error || getDeliveryState().status === 'running') return;
    const currentArtifacts = current?.artifacts;
    const saveToLibrary = action === 'save' && format !== 'original' && format !== 'image';
    void performDelivery(action, saveToLibrary, async (context) => {
      const { signal } = context;
      if (action === 'share') {
        await shareFiles(
          format === 'original'
            ? request.files
            : currentArtifacts!.map((artifact) => artifact.file),
          {
            watermark: format === 'original' ? createWatermark() : { kind: 'none' },
            signal,
          },
        );
      } else if (format === 'original' || format === 'image') {
        await saveDeliveryPhotos(context, {
          kind: 'save',
          revision: photoSaveRevision.current,
          read: readPhotoUris,
        });
      } else {
        const artifacts = await convertFiles({ kind: 'none' }, signal);
        for (const artifact of artifacts) await artifact.save(signal);
      }
    });
  };
  return (
    <ExportPreview.Sheet
      kind="files"
      capture={surface}
      shareLabel={t('common.share')}
      isPending={isPending || isConverting}
      canShare={!current?.error}
      onClose={() => {
        photoSaveRevision.current += 1;
        cancelDelivery();
        onClose();
      }}
      onShare={() => perform('share')}
      onSave={areImages || format !== 'original' ? () => perform('save') : undefined}
      saveLabel={t(
        format === 'original' || format === 'image'
          ? 'sharing.saveToPhotos'
          : 'sharing.saveToLibrary',
      )}
      formatControls={
        canConvert ? (
          <ShareFormatTabs
            formats={['original', 'image', 'pptx']}
            format={format}
            disabled={isPending}
            onSelect={(next) => {
              if (getDeliveryState().status === 'running') return;
              if (next !== format) photoSaveRevision.current += 1;
              setFormat(next);
              setIndex(0);
            }}
          />
        ) : undefined
      }
    >
      {(bottomInset) => (
        <ExportPreview.FilePages
          items={previews}
          index={index}
          onIndexChange={setIndex}
          original={format === 'original'}
          bottomInset={bottomInset}
          failureLabel={t('fileViewer.previewFailed')}
          renderFileIcon={(item, metrics) =>
            item.original && fileEntryPreviewKind(item.original.entry) !== 'image' ? (
              <LoadedFileEntryPreview
                entry={item.original.entry}
                previewUri={undefined}
                uri={item.original.uri}
                {...metrics}
                variant="icon"
              />
            ) : null
          }
          labels={{
            previous: t('sharing.previous'),
            next: t('sharing.next'),
            page: (page, total) => t('documentExport.page', { page, total }),
          }}
          fallback={
            current?.error ? (
              <StateRegion placement="fill" spacing="panel">
                <ContentState.Error
                  title={t(
                    current.error instanceof DocumentExportError &&
                      ['size-limit', 'image-size-limit'].includes(current.error.code)
                      ? 'sharing.tooLarge'
                      : 'fileViewer.conversion.failed',
                  )}
                  primaryAction={{
                    children: t('common.retry'),
                    onPress: retry,
                  }}
                />
              </StateRegion>
            ) : isConverting ? (
              <ContentStack justify="center" size="fill">
                <ContentState.Loading />
              </ContentStack>
            ) : null
          }
        />
      )}
    </ExportPreview.Sheet>
  );
}
