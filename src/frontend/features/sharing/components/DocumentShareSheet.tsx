import { CardStack, ContentState, useToast } from '@cherrystudio/ui/components';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import {
  FileSharingError,
  prepareSharedFile,
  shareFiles,
  useSaveImagesToPhotos,
} from '@/frontend/appShell/fileExport';
import { getShareRequest, retainShareOperation } from '@/frontend/appShell/sharing';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { ExportFormat, ExportPresentation } from '@/shared/contracts/documentExport';
import { DocumentExportError } from '@/shared/contracts/documentExport';

import { useDocumentExportHtmlCapture } from '../hooks/useDocumentExportHtmlCapture';
import { useDocumentExportPreview } from '../hooks/useDocumentExportPreview';
import { useExportPresentation } from '../hooks/useExportPresentation';
import { DocumentFilePreview } from './DocumentFilePreview';
import { DocumentPagePreview } from './DocumentPagePreview';
import { ShareFormatTabs } from './ShareFormatTabs';
import { ShareSheet } from './ShareSheet';

type Request = Extract<NonNullable<ReturnType<typeof getShareRequest>>, { kind: 'document' }>;

export function DocumentShareSheet({ request, onClose }: { request: Request; onClose(): void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [format, setFormat] = useState(request.initialFormat);
  const [index, setIndex] = useState(0);
  const isMessageCard = request.session.document.sections.some((section) =>
    Boolean(section.presentation),
  );
  const livePresentation = useExportPresentation(
    request.watermark,
    format === 'image',
    isMessageCard,
  );
  const [deliveryPresentation, setDeliveryPresentation] = useState<ExportPresentation>();
  const {
    isRunning: isPending,
    run: runDelivery,
    cancel: cancelDelivery,
    getState: getDeliveryState,
  } = useAsyncAction<'share' | 'save' | 'save-photos'>();
  const presentation = isPending && deliveryPresentation ? deliveryPresentation : livePresentation;
  const { capture, surface, onCaptureLayout } = useDocumentExportHtmlCapture();
  const preview = useDocumentExportPreview(request.session, format, presentation, capture);
  const error = preview.error;
  const isSizeLimit =
    error instanceof DocumentExportError && ['size-limit', 'image-size-limit'].includes(error.code);
  const savePhotos = useSaveImagesToPhotos();
  const photoSaveRevision = useRef(0);

  const readImagePages = (signal: AbortSignal, photoSignal: AbortSignal) =>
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
          const artifact = await preview.getArtifact(linkedController.signal, {
            watermark: { kind: 'none' },
          });
          if (artifact.format !== 'image') throw new Error('Expected image output');
          const images: { uri: string }[] = [];
          for (const page of artifact.pages)
            images.push(
              await prepareSharedFile(page.file, {
                signal: linkedController.signal,
                watermark: { kind: 'none' },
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
    if (getDeliveryState().status === 'running') return;
    void (async () => {
      const outcome = await runDelivery(
        ({ signal }) => {
          setDeliveryPresentation(presentation);
          return retainShareOperation(
            request.id,
            (async () => {
              if (action === 'share') {
                await shareFiles(
                  async () => {
                    const artifact = await preview.getArtifact(signal);
                    return artifact.format === 'image'
                      ? artifact.pages.map((page) => page.file)
                      : [artifact.file];
                  },
                  { signal, watermark: { kind: 'none' } },
                );
              } else {
                const artifact = await preview.getArtifact(signal, { watermark: { kind: 'none' } });
                await request.session.save(artifact, signal);
                signal.throwIfAborted();
              }
            })(),
          );
        },
        { kind: action },
      );
      if (outcome.status === 'completed') {
        if (action === 'save') {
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

  const saveImages = () => {
    if (getDeliveryState().status === 'running') return;
    const revision = photoSaveRevision.current;
    void runDelivery(
      ({ signal, isCurrent }) => {
        setDeliveryPresentation(presentation);
        return retainShareOperation(
          request.id,
          savePhotos(async (photoSignal) => {
            if (signal.aborted || revision !== photoSaveRevision.current) return null;
            if (isCurrent()) return readImagePages(signal, photoSignal);

            const outcome = await runDelivery(
              ({ signal: deferredSignal }) => {
                setDeliveryPresentation(presentation);
                return readImagePages(deferredSignal, photoSignal);
              },
              { kind: 'save-photos' },
            );
            if (outcome.status === 'failed') throw outcome.error;
            return outcome.status === 'completed' ? outcome.value : null;
          }),
        );
      },
      { kind: 'save-photos' },
    );
  };

  return (
    <ShareSheet
      isPending={isPending}
      canShare={!preview.isPreparing && !error}
      onClose={() => {
        photoSaveRevision.current += 1;
        cancelDelivery();
        onClose();
      }}
      onShare={() => perform('share')}
      onSave={format === 'image' ? saveImages : () => perform('save')}
      saveLabel={t(format === 'image' ? 'sharing.saveToPhotos' : 'sharing.saveToLibrary')}
      formatControls={
        <ShareFormatTabs
          disabled={isPending}
          formats={request.allowedFormats}
          format={format}
          onSelect={(value) => {
            if (getDeliveryState().status === 'running') return;
            if (value !== format) photoSaveRevision.current += 1;
            setFormat(value as ExportFormat);
            setIndex(0);
          }}
        />
      }
    >
      {(bottomInset) => (
        <View className="min-h-0 flex-1" onLayout={onCaptureLayout}>
          <ScrollView
            accessibilityElementsHidden
            className="absolute inset-0"
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            removeClippedSubviews={false}
          >
            {surface}
          </ScrollView>
          <View className="min-h-0 flex-1 px-4 pt-2.5">
            {preview.issues.length ? (
              <Text
                accessibilityLiveRegion="polite"
                className="px-2 pt-2 text-muted-foreground text-xs"
              >
                {t('documentExport.issues', { count: preview.issues.length })}
              </Text>
            ) : null}
            {error ? (
              <View className="flex-1 justify-center p-6">
                <ContentState.Error
                  title={t(
                    isSizeLimit
                      ? 'sharing.tooLarge'
                      : preview.isPaused
                        ? 'documentExport.paused'
                        : 'documentExport.deliveryFailed',
                  )}
                  primaryAction={{ children: t('common.retry'), onPress: preview.retry }}
                />
              </View>
            ) : preview.isPreparing ? (
              <View className="flex-1 justify-center p-6">
                <ContentState.Loading />
              </View>
            ) : (
              <View
                className="min-h-0 flex-1"
                style={{ paddingBottom: preview.pages.length > 1 ? bottomInset : 0 }}
              >
                <CardStack
                  layout="fill"
                  items={preview.pages}
                  index={index}
                  onIndexChange={setIndex}
                  labels={{
                    previous: t('sharing.previous'),
                    next: t('sharing.next'),
                    page: (page, total) => t('documentExport.page', { page, total }),
                  }}
                  renderItem={(page, frame) => {
                    if (!frame.isFront) return <View className="flex-1 bg-card" />;
                    const content = (
                      <DocumentPagePreview
                        html={preview.html}
                        page={page}
                        width={frame.width}
                        height={frame.height}
                        bottomInset={
                          format === 'image' && preview.pages.length > 1 ? 0 : bottomInset
                        }
                        isImage={format === 'image'}
                        layout={presentation.imageFrame?.layout ?? 'pages'}
                        onPages={preview.onPages}
                        onError={preview.onPreviewError}
                      />
                    );
                    return format === 'image' ? (
                      content
                    ) : (
                      <DocumentFilePreview
                        filename={
                          preview.filename ??
                          `${request.session.document.title ?? t('documentExport.document')}.${format === 'markdown' ? 'md' : 'html'}`
                        }
                        messageCount={
                          isMessageCard ? request.session.document.sections.length : undefined
                        }
                        source={format === 'markdown' ? preview.text : preview.html}
                        format={format}
                        bottomInset={bottomInset}
                      >
                        {content}
                      </DocumentFilePreview>
                    );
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
