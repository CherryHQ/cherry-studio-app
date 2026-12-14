import { CardStack, ContentState } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion, PageContainer } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { prepareSharedFile, shareFiles } from '@/frontend/appShell/fileExport';
import { getShareRequest } from '@/frontend/appShell/sharing';
import {
  DocumentPagePreview,
  useDocumentExportHtmlCapture,
  useDocumentExportPreview,
} from '@/frontend/appShell/sharing/preview';
import type { ExportFormat, ExportPresentation } from '@/shared/contracts/documentExport';
import { DocumentExportError } from '@/shared/contracts/documentExport';

import { useExportPresentation } from '../hooks/useExportPresentation';
import { useShareDelivery } from '../hooks/useShareDelivery';
import { DocumentFilePreview } from './DocumentFilePreview';
import { ShareFormatTabs } from './ShareFormatTabs';
import { ShareSheet } from './ShareSheet';

type Request = Extract<NonNullable<ReturnType<typeof getShareRequest>>, { kind: 'document' }>;

export function DocumentShareSheet({ request, onClose }: { request: Request; onClose(): void }) {
  const { t } = useTranslation();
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
    isPending,
    runDelivery,
    cancelDelivery,
    getDeliveryState,
    photoSaveRevision,
    performDelivery,
    saveDeliveryPhotos,
  } = useShareDelivery(request.id);
  const presentation = isPending && deliveryPresentation ? deliveryPresentation : livePresentation;
  const { capture, surface, onCaptureLayout } = useDocumentExportHtmlCapture();
  const preview = useDocumentExportPreview(request.session, format, presentation, capture);
  const error = preview.error;
  const isSizeLimit =
    error instanceof DocumentExportError && ['size-limit', 'image-size-limit'].includes(error.code);

  const readImagePages = async (signal: AbortSignal) => {
    const artifact = await preview.getArtifact(signal, { watermark: { kind: 'none' } });
    if (artifact.format !== 'image') throw new Error('Expected image output');
    const images: { uri: string }[] = [];
    for (const page of artifact.pages)
      images.push(await prepareSharedFile(page.file, { signal, watermark: { kind: 'none' } }));
    return images;
  };

  const perform = (action: 'share' | 'save') => {
    if (getDeliveryState().status === 'running') return;
    void performDelivery(action, action === 'save', async ({ signal }) => {
      setDeliveryPresentation(presentation);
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
    });
  };

  const saveImages = () => {
    if (getDeliveryState().status === 'running') return;
    const revision = photoSaveRevision.current;
    void runDelivery('save-photos', (context) => {
      setDeliveryPresentation(presentation);
      return saveDeliveryPhotos(context, {
        kind: 'save-photos',
        revision,
        read: readImagePages,
        beforeResume: () => setDeliveryPresentation(presentation),
      });
    });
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
        <ContentStack size="viewport" onLayout={onCaptureLayout}>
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
              <StateRegion placement="fill" spacing="panel">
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
              </StateRegion>
            ) : preview.isPreparing ? (
              <StateRegion placement="fill" spacing="panel">
                <ContentState.Loading />
              </StateRegion>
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
                    if (!frame.isFront) return <PageContainer flex gutter="none" surface="card" />;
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
        </ContentStack>
      )}
    </ShareSheet>
  );
}
