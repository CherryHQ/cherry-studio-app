import {
  Button,
  ContentState,
  ImageEditor,
  type MenuItem,
  useToast,
  SurfaceStatusBar,
} from '@cherrystudio/ui/components';
import {
  ContentStack,
  PageFooter,
  PageContainer,
  routeOptions,
  StateRegion,
  useImageBalanceInset,
} from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useState } from 'react';

import { usePaneChrome } from '@/frontend/appShell/layout';
import type { ChatTarget } from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useFileActions } from '@/frontend/appShell/sharing';
import { ArtifactImagePages, ArtifactImageViewer } from '@/frontend/components/ArtifactPreview';
import { useAddFileToChat } from '@/frontend/components/Composer/fileHandoff';
import { queryKeys } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { imageEditorLabels } from '@/frontend/utils/imageEditorLabels';
import { imageEditGeometry } from '@/shared/utils/imageEditGeometry';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';

import type { FileViewerSource } from '../../fileViewerSource';
import { useFileImageEdit } from '../../hooks/useFileImageEdit';
import { readPngDimensions } from '../../utils/readPngDimensions';
import { FileViewerHeader } from '../FileViewerHeader';

export function FileImageViewer({
  file: initialFile,
  imageEditRequestId,
  sourceChat,
}: {
  file: FileViewerSource;
  imageEditRequestId?: string;
  sourceChat?: ChatTarget;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const { toast } = useToast();

  const reportedHeaderHeight = useHeaderHeight();
  const editing = useFileImageEdit(initialFile, imageEditRequestId);
  // A pane is not a stack screen: it has no screen options to set, and sits below the status bar.
  const isInPane = usePaneChrome() !== null;
  const { file } = editing;
  const { saveToPhotos } = useFileActions();
  const addToChat = useAddFileToChat(file.kind === 'managed' ? file : undefined, sourceChat);
  const [isZoomed, setIsZoomed] = useState(false);
  const [stillImageUri, setStillImageUri] = useState<string>();
  const [width, setWidth] = useState(0);
  const isDocument =
    file.entry.provenance === 'document-export' && file.entry.mediaType === 'image/png';
  const bottomBalanceInset = useImageBalanceInset({
    headerHeight: reportedHeaderHeight,
    isPaged: isDocument,
    isInPane,
    hasFooter: addToChat.returnsToSourceChat,
  });
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dimensionsQuery = useQuery({
    enabled: isDocument,
    queryKey: queryKeys.files.imageDimensions(file.entry, file.uri),
    queryFn: () => {
      const dimensions = readPngDimensions(file.uri);
      if (!dimensions) throw new Error('Invalid PNG');
      return dimensions;
    },
    networkMode: 'always',
    retry: false,
    staleTime: Infinity,
    gcTime: 60_000,
  });
  const dimensions = dimensionsQuery.data;

  const items: MenuItem[] = [];
  if (file.kind === 'managed' && !isSvgMediaType(file.entry.mediaType)) {
    items.push({
      id: 'generate-video',
      label: t('settings.provider.models.classification.videoGeneration'),
      onPress: () =>
        router.push(destinations.videoStudio({ fileEntryId: file.entry.id, sourceChat })),
    });
  }
  if (editing.canEdit && (isDocument || stillImageUri === file.uri)) {
    items.push(
      {
        id: 'edit',
        label: t('common.edit'),
        onPress: () => {
          setIsZoomed(false);
          editing.start('crop');
        },
      },
      {
        id: 'annotate',
        label: t('imageEditor.annotate'),
        onPress: () => {
          setIsZoomed(false);
          editing.start('annotate');
        },
      },
    );
  }
  if (!isSvgMediaType(file.entry.mediaType)) {
    items.push({
      id: 'save',
      label: t('sharing.saveToPhotos'),
      onPress: () => void saveToPhotos(file.uri),
    });
  }

  if (editing.isEditing) {
    return (
      <PageContainer
        flex
        gutter="none"
        surface="background"
        safeArea={isInPane ? 'sidesAndBottom' : 'all'}
      >
        {isInPane ? null : <Stack.Screen options={routeOptions.mediaViewerMode('editing')} />}
        <SurfaceStatusBar />
        <ImageEditor
          uri={file.uri}
          getGeometry={imageEditGeometry}
          initialTab={editing.initialTab}
          isSaving={editing.isSaving}
          labels={imageEditorLabels(t)}
          onCancel={editing.cancel}
          onSubmit={(edit) => void editing.save(edit)}
          onError={() => {
            editing.cancel();
            toast.show({ label: t('fileViewer.previewFailed'), variant: 'danger' });
          }}
        />
      </PageContainer>
    );
  }

  return (
    <>
      {isInPane ? null : (
        <Stack.Screen options={routeOptions.mediaViewerMode(isZoomed ? 'zoomed' : 'default')} />
      )}
      <FileViewerHeader file={file} items={items} />
      <PageContainer
        flex
        gutter="none"
        surface="background"
        safeArea={addToChat.returnsToSourceChat ? 'sides' : 'sidesAndBottom'}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      >
        <ContentStack size="fill">
          {!isDocument ? (
            <ArtifactImageViewer
              accessibilityLabel={file.entry.filename}
              bottomBalanceInset={bottomBalanceInset}
              onZoomChange={setIsZoomed}
              onLoad={({ source }) => setStillImageUri(source.isAnimated ? undefined : file.uri)}
              uri={file.uri}
            />
          ) : failed || dimensionsQuery.isError ? (
            <StateRegion placement="screen" spacing="panel">
              <ContentState.Error
                title={t('fileViewer.previewFailed')}
                primaryAction={{
                  children: t('common.retry'),
                  onPress: () => {
                    setFailed(false);
                    setIsZoomed(false);
                    setAttempt((value) => value + 1);
                    void dimensionsQuery.refetch();
                  },
                }}
              />
            </StateRegion>
          ) : dimensions && width > 0 ? (
            <ArtifactImagePages
              key={attempt}
              images={[{ ...dimensions, uri: file.uri, label: file.entry.filename }]}
              onError={() => {
                setFailed(true);
                setIsZoomed(false);
              }}
              onZoomChange={setIsZoomed}
              width={width}
            />
          ) : (
            <StateRegion placement="screen" spacing="panel">
              <ContentState.Loading title={t('fileViewer.loading')} />
            </StateRegion>
          )}
        </ContentStack>
      </PageContainer>
      {addToChat.returnsToSourceChat ? (
        <PageFooter>
          <Button disabled={addToChat.isResolving} onPress={addToChat.add}>
            {t('fileViewer.addToChat')}
          </Button>
        </PageFooter>
      ) : null}
    </>
  );
}
