import { CardStack, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { prepareSharedFile, shareFiles, useExportWatermark } from '@/frontend/appShell/fileExport';
import { getShareRequest } from '@/frontend/appShell/sharing';
import { useFileShareConversionPreview } from '@/frontend/appShell/sharing/preview';
import {
  fileEntryPreviewKind,
  LoadedFileEntryPreview,
  PreviewImage,
} from '@/frontend/components/FileEntryPreview';
import { DocumentExportError } from '@/shared/contracts/documentExport';
import type { ResolvedFile } from '@/shared/contracts/file';

import { useShareDelivery } from '../hooks/useShareDelivery';
import { ShareFormatTabs, type ShareFormat } from './ShareFormatTabs';
import { ShareSheet } from './ShareSheet';

type Request = Extract<NonNullable<ReturnType<typeof getShareRequest>>, { kind: 'files' }>;
type Preview = { uri: string; name: string; original?: ResolvedFile };

export function FileShareSheet({ request, onClose }: { request: Request; onClose(): void }) {
  const { t } = useTranslation();
  const [format, setFormat] = useState<ShareFormat>('original');
  const watermark = request.watermark;
  const [index, setIndex] = useState(0);
  const [aspectRatios, setAspectRatios] = useState<Record<string, number>>({});
  const [failedUris, setFailedUris] = useState<Record<string, true>>({});
  const recordAspectRatio = useCallback((uri: string, width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    const ratio = width / height;
    setAspectRatios((current) => (current[uri] === ratio ? current : { ...current, [uri]: ratio }));
  }, []);
  const recordFailure = useCallback((uri: string) => {
    setFailedUris((current) => (current[uri] ? current : { ...current, [uri]: true }));
  }, []);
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
  const renderItem = useCallback(
    (item: Preview, frame: { width: number; height: number }, bottomInset: number) => {
      const previewSize = Math.max(48, Math.min(112, frame.width - 32));
      if (item.original && fileEntryPreviewKind(item.original.entry) !== 'image') {
        return (
          <View
            className="flex-1 items-center justify-center gap-5 overflow-hidden rounded-3xl bg-card px-4 dark:border dark:border-border dark:bg-background"
            pointerEvents="none"
          >
            <LoadedFileEntryPreview
              entry={item.original.entry}
              previewUri={undefined}
              uri={item.original.uri}
              size={previewSize}
              iconSize={(previewSize / 112) * 60}
              variant="icon"
            />
            <Typography.Body align="center" emphasis="medium" numberOfLines={2}>
              {item.name}
            </Typography.Body>
          </View>
        );
      }
      if (format !== 'original') {
        return (
          <PreviewImage
            key={item.uri}
            label={item.name}
            source={{ uri: item.uri }}
            contentFit="contain"
            className="h-full w-full bg-card"
            recyclingKey={item.uri}
          />
        );
      }
      const isSingle = previews.length === 1;
      const horizontalMargin = isSingle ? 16 : 0;
      const availWidth = Math.max(1, frame.width - horizontalMargin * 2);
      const availHeight = Math.max(1, frame.height - (isSingle ? bottomInset : 0));
      const ratio = aspectRatios[item.uri];
      const hasFailed = Boolean(failedUris[item.uri]);
      const fittedWidth = ratio ? Math.min(availWidth, availHeight * ratio) : availWidth;
      const fittedHeight = ratio ? fittedWidth / ratio : Math.min(availWidth, availHeight);
      return (
        <ContentStack align="center" justify="center" size="fill">
          <View
            className={
              hasFailed
                ? 'overflow-hidden rounded-3xl bg-card dark:border dark:border-border dark:bg-background'
                : 'overflow-hidden rounded-3xl border border-border-subtle'
            }
            style={{ height: fittedHeight, width: fittedWidth }}
          >
            <PreviewImage
              key={item.uri}
              label={item.name}
              source={{ uri: item.uri }}
              contentFit={ratio ? 'cover' : 'contain'}
              className="h-full w-full"
              onError={() => recordFailure(item.uri)}
              onLoad={({ source }) => recordAspectRatio(item.uri, source.width, source.height)}
              recyclingKey={item.uri}
            />
          </View>
        </ContentStack>
      );
    },
    [aspectRatios, failedUris, format, previews.length, recordAspectRatio, recordFailure],
  );
  return (
    <ShareSheet
      height={552}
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
        <ContentStack size="viewport">
          <ScrollView
            accessibilityElementsHidden
            className="absolute inset-0"
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            removeClippedSubviews={false}
          >
            {surface}
          </ScrollView>
          <View className="min-h-0 flex-1 pt-3.5 pb-2">
            {current?.error ? (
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
            ) : (
              <View
                className="min-h-0 flex-1"
                style={{ paddingBottom: previews.length > 1 ? bottomInset : 0 }}
              >
                <CardStack
                  items={previews}
                  index={index}
                  onIndexChange={setIndex}
                  surface={format === 'original' ? 'none' : 'card'}
                  renderItem={(item, frame) => (
                    <View
                      className="flex-1"
                      style={{ paddingBottom: previews.length === 1 ? bottomInset : 0 }}
                    >
                      {renderItem(item, frame, bottomInset)}
                    </View>
                  )}
                  labels={{
                    previous: t('sharing.previous'),
                    next: t('sharing.next'),
                    page: (page, total) => t('documentExport.page', { page, total }),
                  }}
                />
              </View>
            )}
          </View>
        </ContentStack>
      )}
    </ShareSheet>
  );
}
