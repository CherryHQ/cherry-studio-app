import {
  Button,
  ContentState,
  FullscreenContentViewer,
  type MenuItem,
  useToast,
  DocumentReader,
} from '@cherrystudio/ui/components';
import { PageFooter, PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { useEffectEvent, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePaneChrome } from '@/frontend/appShell/layout';
import type { ChatTarget } from '@/frontend/appShell/navigation/chat';
import { useLibraryMasterDetail } from '@/frontend/appShell/pane/state';
import type { FileEntryKind } from '@/frontend/components/FileEntryPreview';
import { HtmlFullscreenModal } from '@/frontend/components/FullscreenContent';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import { queryKeys } from '@/frontend/data';
import { readFileText } from '@/frontend/utils/readFileText';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { aiContentMarkdownBody } from '@/shared/utils/aiContentText';

import type { FileViewerSource } from '../fileViewerSource';
import { useAddFileToChat } from '../hooks/useAddFileToChat';
import { FileViewerHeader } from './FileViewerHeader';

const logger = loggerService.withContext('FileViewer');

export function FileTextViewer({
  file,
  kind,
  sourceChat,
}: {
  file: FileViewerSource;
  kind: FileEntryKind;
  sourceChat?: ChatTarget;
}) {
  const addToChat = useAddFileToChat(file.kind === 'managed' ? file : undefined, sourceChat);
  const { t } = useTranslation();
  const { toast } = useToast();
  const isInPane = usePaneChrome() !== null;
  const masterDetail = useLibraryMasterDetail();
  const [isSourceVisible, setIsSourceVisible] = useState(false);
  const [hasHtmlFailed, setHasHtmlFailed] = useState(false);
  const [isHtmlFullscreen, setIsHtmlFullscreen] = useState(false);
  // Sample the list once on entry. Only restore it if this preview collapsed it.
  const collapseFileList = useEffectEvent(() => {
    if (!masterDetail?.isMasterDetail || masterDetail.isListCollapsed) return;
    masterDetail.toggleListCollapsed();
    return masterDetail.toggleListCollapsed;
  });
  useLayoutEffect(() => {
    if (isHtmlFullscreen && isInPane) return collapseFileList();
  }, [isHtmlFullscreen, isInPane]);

  const textQuery = useQuery({
    gcTime: 60_000,
    networkMode: 'always',
    queryFn: async () => {
      try {
        return await readFileText(file.uri);
      } catch (error) {
        logger.warn('File text read failed', error as Error, { entryId: file.entry.id });
        throw error;
      }
    },
    queryKey: queryKeys.files.viewerText(file.entry, file.uri),
    retry: false,
    staleTime: Infinity,
  });
  const content = textQuery.data;
  const displayText = useMemo(() => {
    if (!content || kind !== 'markdown') return content?.text;
    try {
      return aiContentMarkdownBody(content.text);
    } catch {
      return content.text;
    }
  }, [content, kind]);
  const isHtml = kind === 'html';
  const isPlainText = file.entry.mediaType.split(';')[0].trim().toLowerCase() === 'text/plain';
  const showHtml = isHtml && !isSourceVisible && !hasHtmlFailed && !content?.isTruncated;
  const items: MenuItem[] = [];

  if (content) {
    items.push({
      id: 'copy',
      label: t(content.isTruncated ? 'fileViewer.copyVisibleText' : 'fileViewer.copyText'),
      onPress: () => {
        void Clipboard.setStringAsync(content.text).then(
          () => toast.show({ label: t('fileViewer.copied'), variant: 'success' }),
          () => toast.show({ label: t('fileViewer.copyFailed'), variant: 'danger' }),
        );
      },
    });
    if (isHtml && !content.isTruncated) {
      items.push({
        id: 'html-source',
        label: t(showHtml ? 'fileViewer.showSource' : 'fileViewer.showPage'),
        onPress: () => {
          setIsSourceVisible(showHtml);
          setHasHtmlFailed(false);
        },
      });
    }
  }

  return (
    <>
      {isHtml && !isInPane ? (
        <Stack.Screen
          options={{ gestureEnabled: !isHtmlFullscreen, headerShown: !isHtmlFullscreen }}
        />
      ) : null}
      {isHtmlFullscreen ? null : <FileViewerHeader file={file} items={items} />}
      <PageContainer clip flex gutter="none" surface="background">
        {textQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('fileViewer.loading')} />
          </StateRegion>
        ) : !content ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error
              description={t('fileViewer.readFailedDescription')}
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void textQuery.refetch(),
              }}
              title={t('fileViewer.readFailed')}
            />
          </StateRegion>
        ) : (
          <>
            {content.isTruncated || hasHtmlFailed ? (
              <DocumentReader.Notice>
                {t(content.isTruncated ? 'fileViewer.truncated' : 'fileViewer.htmlFailed')}
              </DocumentReader.Notice>
            ) : null}
            {displayText?.length === 0 ? (
              <StateRegion placement="center" spacing="panel">
                <ContentState.Empty title={t('fileViewer.empty')} />
              </StateRegion>
            ) : showHtml ? (
              <PageContainer
                flex
                gutter="none"
                safeArea={isHtmlFullscreen || addToChat.returnsToSourceChat ? undefined : 'bottom'}
              >
                <HtmlFullscreenModal
                  html={content.text}
                  onClose={() => setIsHtmlFullscreen(false)}
                  onFailure={() => {
                    setIsHtmlFullscreen(false);
                    setHasHtmlFailed(true);
                  }}
                  open={isHtmlFullscreen}
                  previewTrigger={
                    <FullscreenContentViewer.Trigger
                      accessibilityLabel={t('chat.fullscreen.expandHtml')}
                      onPress={() => setIsHtmlFullscreen(true)}
                      testID="file-html-expand"
                    />
                  }
                  title={file.entry.filename}
                />
              </PageContainer>
            ) : kind === 'markdown' && !content.isTruncated ? (
              <DocumentReader hasFooter={addToChat.returnsToSourceChat} variant="formatted">
                <MarkdownText markdown={displayText ?? content.text} selectable={false} />
              </DocumentReader>
            ) : (
              <DocumentReader
                hasFooter={addToChat.returnsToSourceChat}
                text={displayText ?? content.text}
                variant={isPlainText ? 'text' : 'source'}
              />
            )}
          </>
        )}
      </PageContainer>
      {content && !isHtmlFullscreen && addToChat.returnsToSourceChat ? (
        <PageFooter>
          <Button disabled={addToChat.isResolving} onPress={addToChat.add}>
            {t('fileViewer.addToChat')}
          </Button>
        </PageFooter>
      ) : null}
    </>
  );
}
