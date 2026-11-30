import { CardStack, ContentState, Image, useToast } from '@cherrystudio/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import {
  FileSharingError,
  prepareSharedFile,
  shareFiles,
  useExportWatermark,
  useSaveImagesToPhotos,
} from '@/frontend/appShell/fileExport';
import { getShareRequest, retainShareOperation } from '@/frontend/appShell/sharing';
import {
  fileEntryPreviewKind,
  LoadedFileEntryPreview,
} from '@/frontend/components/FileEntryPreview';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { HtmlConversionArtifact } from '@/shared/contracts/documentExport';
import { DocumentExportError, HTML_CONVERSION_MAX_PAGES } from '@/shared/contracts/documentExport';
import type { ResolvedFile } from '@/shared/contracts/file';
import type { ExportWatermark } from '@/shared/contracts/fileExport';

import { useHtmlConversion } from '../hooks/useHtmlConversion';
import { ShareFormatTabs, type ShareFormat } from './ShareFormatTabs';
import { ShareSheet } from './ShareSheet';

type Request = Extract<NonNullable<ReturnType<typeof getShareRequest>>, { kind: 'files' }>;
type Preview = { uri: string; name: string; original?: ResolvedFile };

export function FileShareSheet({ request, onClose }: { request: Request; onClose(): void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [format, setFormat] = useState<ShareFormat>('original');
  const watermark = request.watermark;
  const [index, setIndex] = useState(0);
  const canConvert =
    request.allowConversion &&
    request.files.every((file) => fileEntryPreviewKind(file.entry) === 'html');
  const areImages = request.files.every((file) => fileEntryPreviewKind(file.entry) === 'image');
  const createWatermark = useExportWatermark(watermark);
  const { convert, surface } = useHtmlConversion(request.id);
  const [conversion, setConversion] = useState<{
    attempt: number;
    format: ShareFormat;
    watermark: string;
    artifacts: readonly HtmlConversionArtifact[];
    error?: unknown;
  }>();
  const [attempt, setAttempt] = useState(0);
  const {
    isRunning: isPending,
    run: runDelivery,
    cancel: cancelDelivery,
    getState: getDeliveryState,
  } = useAsyncAction<'share' | 'save'>();
  const savePhotos = useSaveImagesToPhotos();
  const photoSaveRevision = useRef(0);
  const convertFiles = useCallback(
    async (signature: ExportWatermark, signal: AbortSignal) => {
      const artifacts: HtmlConversionArtifact[] = [];
      for (const file of request.files) {
        const artifact = await convert(
          file,
          format === 'pptx' ? 'pptx' : 'image',
          signature,
          signal,
        );
        artifacts.push(artifact);
        if (artifacts.reduce((sum, item) => sum + item.pages.length, 0) > HTML_CONVERSION_MAX_PAGES)
          throw new DocumentExportError('size-limit');
      }
      return artifacts;
    },
    [convert, format, request.files],
  );
  useEffect(() => {
    if (format === 'original' || !canConvert) return;
    const controller = new AbortController();
    void retainShareOperation(
      request.id,
      (async () => {
        try {
          const artifacts = await convertFiles(createWatermark(), controller.signal);
          if (!controller.signal.aborted) setConversion({ attempt, format, watermark, artifacts });
        } catch (error) {
          if (!controller.signal.aborted)
            setConversion({ attempt, format, watermark, artifacts: [], error });
        }
      })(),
    );
    return () => controller.abort();
  }, [attempt, canConvert, convertFiles, createWatermark, format, request.id, watermark]);
  const current =
    conversion?.format === format &&
    conversion.watermark === watermark &&
    conversion.attempt === attempt
      ? conversion
      : undefined;
  const isConverting = format !== 'original' && !current;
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

  const readPhotoUris = (signal: AbortSignal, photoSignal: AbortSignal) =>
    retainShareOperation(
      request.id,
      (async () => {
        const linkedController = new AbortController();
        const abortLinked = () => linkedController.abort();
        signal.addEventListener('abort', abortLinked, { once: true });
        photoSignal.addEventListener('abort', abortLinked, { once: true });
        if (signal.aborted || photoSignal.aborted) linkedController.abort();
        try {
          linkedController.signal.throwIfAborted();
          if (format === 'original') {
            return request.files.map((file) => ({ uri: file.uri }));
          }
          const images: { uri: string }[] = [];
          const artifacts = await convertFiles({ kind: 'none' }, linkedController.signal);
          for (const artifact of artifacts)
            images.push(
              await prepareSharedFile(artifact.file, {
                watermark: { kind: 'none' },
                signal: linkedController.signal,
              }),
            );
          return images;
        } finally {
          signal.removeEventListener('abort', abortLinked);
          photoSignal.removeEventListener('abort', abortLinked);
        }
      })(),
    );

  const perform = (action: 'share' | 'save') => {
    if (isConverting || current?.error || getDeliveryState().status === 'running') return;
    const currentArtifacts = current?.artifacts;
    void (async () => {
      const outcome = await runDelivery(
        ({ signal, isCurrent }) =>
          retainShareOperation(
            request.id,
            (async () => {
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
                const revision = photoSaveRevision.current;
                await savePhotos(async (photoSignal) => {
                  if (signal.aborted || revision !== photoSaveRevision.current) return null;
                  if (isCurrent()) return readPhotoUris(signal, photoSignal);

                  const outcome = await runDelivery(
                    ({ signal: deferredSignal }) => readPhotoUris(deferredSignal, photoSignal),
                    { kind: 'save' },
                  );
                  if (outcome.status === 'failed') throw outcome.error;
                  return outcome.status === 'completed' ? outcome.value : null;
                });
              } else {
                const artifacts = await convertFiles({ kind: 'none' }, signal);
                for (const artifact of artifacts) await artifact.save(signal);
              }
            })(),
          ),
        { kind: action },
      );
      if (outcome.status === 'completed') {
        if (action === 'save' && format !== 'original' && format !== 'image') {
          toast.show({ label: t('sharing.savedToLibrary'), variant: 'success' });
        }
      } else if (outcome.status === 'failed') {
        toast.show({
          label: t(
            outcome.error instanceof FileSharingError
              ? 'fileViewer.shareUnavailable'
              : 'documentExport.deliveryFailed',
          ),
          variant: 'danger',
        });
      }
    })();
  };
  const renderItem = useCallback((item: Preview, frame: { width: number }) => {
    const previewSize = Math.max(48, Math.min(112, frame.width - 32));
    return item.original && fileEntryPreviewKind(item.original.entry) !== 'image' ? (
      <View className="flex-1 items-center justify-center gap-5 px-4" pointerEvents="none">
        <LoadedFileEntryPreview
          entry={item.original.entry}
          previewUri={undefined}
          uri={item.original.uri}
          size={previewSize}
          iconSize={(previewSize / 112) * 60}
          variant="icon"
        />
        <Text className="text-center font-medium text-base text-foreground" numberOfLines={2}>
          {item.name}
        </Text>
      </View>
    ) : (
      <Image
        source={{ uri: item.uri }}
        contentFit="contain"
        className="h-full w-full bg-card"
        recyclingKey={item.uri}
      />
    );
  }, []);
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
        <View className="min-h-0 flex-1">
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
              <View className="flex-1 justify-center p-6">
                <ContentState.Error
                  title={t(
                    current.error instanceof DocumentExportError &&
                      ['size-limit', 'image-size-limit'].includes(current.error.code)
                      ? 'sharing.tooLarge'
                      : 'fileViewer.conversion.failed',
                  )}
                  primaryAction={{
                    children: t('common.retry'),
                    onPress: () => setAttempt((value) => value + 1),
                  }}
                />
              </View>
            ) : isConverting ? (
              <View className="flex-1 justify-center">
                <ContentState.Loading />
              </View>
            ) : (
              <View
                className="min-h-0 flex-1"
                style={{ paddingBottom: previews.length > 1 ? bottomInset : 0 }}
              >
                <CardStack
                  items={previews}
                  index={index}
                  onIndexChange={setIndex}
                  renderItem={(item, frame) => (
                    <View
                      className="flex-1"
                      style={{ paddingBottom: previews.length === 1 ? bottomInset : 0 }}
                    >
                      {renderItem(item, frame)}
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
        </View>
      )}
    </ShareSheet>
  );
}
