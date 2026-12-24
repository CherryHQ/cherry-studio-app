import {
  Button,
  ContentState,
  type MenuItem,
  useToast,
  DocumentReader,
} from '@cherrystudio/ui/components';
import { PageFooter, PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ChatTarget } from '@/frontend/appShell/navigation/chat';
import type { FileEntryKind } from '@/frontend/components/FileEntryPreview';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import {
  MiniAppInstallSheet,
  type MiniAppInstallConfirmOptions,
} from '@/frontend/components/MiniApp';
import { queryKeys, useBackendModule } from '@/frontend/data';
import { readFileText } from '@/frontend/utils/readFileText';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { MiniAppPreview } from '@/shared/miniApp';
import { aiContentMarkdownBody } from '@/shared/utils/aiContentText';

import type { FileViewerSource } from '../fileViewerSource';
import { useAddFileToChat } from '../hooks/useAddFileToChat';
import { FileHtmlBody } from './FileHtmlBody';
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
  const router = useRouter();
  const miniApps = useBackendModule('miniApps');
  const [isSourceVisible, setIsSourceVisible] = useState(false);
  const [hasHtmlFailed, setHasHtmlFailed] = useState(false);
  const [miniAppPreview, setMiniAppPreview] = useState<MiniAppPreview | null>(null);
  const [installingMiniApp, setInstallingMiniApp] = useState(false);
  const [miniAppError, setMiniAppError] = useState<string | null>(null);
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
      items.push({
        id: 'save-as-miniapp',
        label: t('miniApps.install.saveAsMiniApp'),
        onPress: () => {
          const title = file.entry.filename.replace(/\.html?$/i, '');
          setMiniAppError(null);
          void miniApps
            .previewFromHtml({ html: content.text, title })
            .then((preview) => setMiniAppPreview(preview))
            .catch((error: unknown) => {
              toast.show({
                label: error instanceof Error ? error.message : t('miniApps.error.loadFailed'),
                variant: 'danger',
              });
            });
        },
      });
    }
  }

  return (
    <>
      <FileViewerHeader file={file} items={items} />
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
                safeArea={addToChat.returnsToSourceChat ? undefined : 'bottom'}
              >
                <FileHtmlBody html={content.text} onFailure={() => setHasHtmlFailed(true)} />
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
      {content && addToChat.returnsToSourceChat ? (
        <PageFooter>
          <Button disabled={addToChat.isResolving} onPress={addToChat.add}>
            {t('fileViewer.addToChat')}
          </Button>
        </PageFooter>
      ) : null}
      <MiniAppInstallSheet
        error={miniAppError}
        installing={installingMiniApp}
        onClose={() => setMiniAppPreview(null)}
        onConfirm={(options: MiniAppInstallConfirmOptions) => {
          if (!content) return;
          const title = file.entry.filename.replace(/\.html?$/i, '');
          setInstallingMiniApp(true);
          setMiniAppError(null);
          void miniApps
            .installFromHtml(
              { html: content.text, title, id: miniAppPreview?.manifest.id },
              {
                reviewed: options.reviewed,
                grantedOptionalPermissions: options.grantedOptionalPermissions,
                clearExistingData: options.clearExistingData,
              },
            )
            .then((installed) => {
              setMiniAppPreview(null);
              toast.show({ label: t('miniApps.install.success'), variant: 'success' });
              if (options.openAfterInstall) {
                router.push({ pathname: '/mini-apps/[appId]', params: { appId: installed.id } });
              }
            })
            .catch((error: unknown) => {
              setMiniAppError(
                error instanceof Error ? error.message : t('miniApps.error.installFailed'),
              );
            })
            .finally(() => setInstallingMiniApp(false));
        }}
        open={miniAppPreview !== null}
        preview={miniAppPreview}
      />
    </>
  );
}
