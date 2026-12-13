/* oxlint-disable react/style-prop-object -- Expo StatusBar style is a string union. */
import {
  Button,
  ContentState,
  ImageEditor,
  type MenuItem,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { useSaveImageToPhotos } from '@/frontend/appShell/fileExport';
import { mainHeaderRowHeight } from '@/frontend/appShell/header';
import { usePaneChrome } from '@/frontend/appShell/layout';
import type { ChatTarget } from '@/frontend/appShell/navigation/chat';
import { ArtifactImagePages, ArtifactImageViewer } from '@/frontend/components/ArtifactPreview';
import { queryKeys } from '@/frontend/data';
import { imageEditorLabels } from '@/frontend/utils/imageEditorLabels';
import { imageEditGeometry } from '@/shared/utils/imageEditGeometry';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';

import type { FileViewerSource } from '../fileViewerSource';
import { useAddFileToChat } from '../hooks/useAddFileToChat';
import { useFileImageEdit } from '../hooks/useFileImageEdit';
import { resolveFileImageViewerBottomBalanceInset } from '../utils/imageViewerLayout';
import { readPngDimensions } from '../utils/readPngDimensions';
import { FileViewerFooter } from './FileViewerFooter';
import { FileViewerHeader } from './FileViewerHeader';

export function FileImageViewer({
  file: initialFile,
  imageEditRequestId,
  sourceChat,
}: {
  file: FileViewerSource;
  imageEditRequestId?: string;
  sourceChat?: ChatTarget;
}) {
  const { t } = useTranslation();
  const { theme } = useUniwind();
  const { toast } = useToast();
  const insets = useSafeAreaInsets();
  const reportedHeaderHeight = useHeaderHeight();
  const editing = useFileImageEdit(initialFile, imageEditRequestId);
  // A pane is not a stack screen: it has no screen options to set, and sits below the status bar.
  const isInPane = usePaneChrome() !== null;
  const { file } = editing;
  const saveToPhotos = useSaveImageToPhotos({ uri: file.uri });
  const addToChat = useAddFileToChat(file.kind === 'managed' ? file : undefined, sourceChat);
  const [isZoomed, setIsZoomed] = useState(false);
  const [stillImageUri, setStillImageUri] = useState<string>();
  const [width, setWidth] = useState(0);
  const isDocument =
    file.entry.provenance === 'document-export' && file.entry.mediaType === 'image/png';
  const bottomBalanceInset = resolveFileImageViewerBottomBalanceInset({
    bottomInset: insets.bottom,
    defaultHeaderRowHeight: mainHeaderRowHeight,
    headerHeight: reportedHeaderHeight,
    isDocument,
    isInPane,
    returnsToSourceChat: addToChat.returnsToSourceChat,
    topInset: insets.top,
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
  if (editing.canEdit && (isDocument || stillImageUri === file.uri)) {
    items.push({
      id: 'edit',
      label: t('common.edit'),
      onPress: () => {
        setIsZoomed(false);
        editing.start();
      },
    });
  }
  if (!isSvgMediaType(file.entry.mediaType)) {
    items.push({
      id: 'save',
      label: t('sharing.saveToPhotos'),
      onPress: () => void saveToPhotos(),
    });
  }

  if (editing.isEditing) {
    return (
      <View
        className={
          isInPane
            ? 'flex-1 bg-background px-safe pb-safe'
            : 'flex-1 bg-background px-safe pt-safe pb-safe'
        }
      >
        {isInPane ? null : <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />}
        <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
        <ImageEditor
          uri={file.uri}
          getGeometry={imageEditGeometry}
          isSaving={editing.isSaving}
          labels={imageEditorLabels(t)}
          onCancel={editing.cancel}
          onSubmit={(edit) => void editing.save(edit)}
          onError={() => {
            editing.cancel();
            toast.show({ label: t('fileViewer.previewFailed'), variant: 'danger' });
          }}
        />
      </View>
    );
  }

  return (
    <>
      {isInPane ? null : (
        <Stack.Screen options={{ gestureEnabled: !isZoomed, headerShown: true }} />
      )}
      <FileViewerHeader file={file} items={items} />
      <View
        className={
          addToChat.returnsToSourceChat
            ? 'flex-1 bg-background px-safe'
            : 'flex-1 bg-background px-safe pb-safe'
        }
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
            <View className="flex-1 justify-center bg-background p-6">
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
            </View>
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
            <View className="flex-1 justify-center bg-background p-6">
              <ContentState.Loading title={t('fileViewer.loading')} />
            </View>
          )}
        </ContentStack>
      </View>
      {addToChat.returnsToSourceChat ? (
        <FileViewerFooter>
          <Button disabled={addToChat.isResolving} onPress={addToChat.add}>
            {t('fileViewer.addToChat')}
          </Button>
        </FileViewerFooter>
      ) : null}
    </>
  );
}
