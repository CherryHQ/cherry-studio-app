import {
  FILE_PREVIEW_BASE_URL,
  type HostMessage,
  type FilePreviewSelection,
  PageMessageSchema,
} from '@cherrystudio/file-preview-webview/protocol';
import { ContentState } from '@cherrystudio/ui/components';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useUniwind, withUniwind } from 'uniwind';

import { useFileDocumentPreviewBridge } from '@/frontend/appShell/filePreview';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { FilePreviewSource } from '@/shared/contracts/file';
import { loggerService } from '@/shared/core/logger/LoggerService';

import type { DocumentPreviewPage } from '../hooks/useDocumentPreviewPage';
import {
  documentPreviewNavigationAction,
  isDocumentPreviewOrigin,
} from '../utils/documentPreviewNavigation';

const logger = loggerService.withContext('FileDocumentPreview');
const PreviewWebView = withUniwind(WebView);
// All navigation reaches our policy instead of the wrapper opening unknown schemes.
const ORIGIN_WHITELIST = ['*'];
// Touch-sized toolbar controls; the package default is 1.75rem.
const TOOLBAR_BUTTON_SIZE = '2.75rem';

export function FileDocumentPreview({
  file,
  page,
  onDocumentError,
  onFailure,
  onTooLarge,
  onUnsupported,
  onSelection,
  bottomInset,
}: {
  file: FilePreviewSource;
  page: DocumentPreviewPage;
  /** The package gave up on this document; the code distinguishes oversized files. */
  onDocumentError: (code: string) => void;
  onFailure: () => void;
  /** The PDF range fallback asked the host to open the file elsewhere. */
  onTooLarge: () => void;
  onUnsupported: () => void;
  onSelection?: (selection: FilePreviewSelection | null) => void;
  bottomInset?: number;
}) {
  const { t, i18n } = useTranslation();
  const { theme } = useUniwind();
  const { bottom } = useSafeAreaInsets();
  const [background, foreground, primary, secondary, mutedForeground, border, borderSubtle, ring] =
    useThemeColor([
      'background',
      'foreground',
      'primary',
      'secondary',
      'muted-foreground',
      'border',
      'border-subtle',
      'ring',
    ]);
  const { id: entryId, filename, mediaType, updatedAt } = file.entry;
  const renderMessage: HostMessage = {
    type: 'render',
    captureSelection: Boolean(onSelection),
    source: { id: entryId, name: filename, mediaType, revision: updatedAt },
    locale: i18n.language,
    isDark: theme === 'dark',
    style: {
      '--background': background,
      '--foreground': foreground,
      '--primary': primary,
      // HeroUI reserves `muted`; `secondary` is Cherry's neutral secondary surface.
      '--muted': secondary,
      '--muted-foreground': mutedForeground,
      '--border': border,
      '--border-subtle': borderSubtle,
      '--ring': ring,
      '--file-preview-toolbar-button-size': TOOLBAR_BUTTON_SIZE,
      '--file-preview-bottom-inset': `${bottomInset ?? bottom}px`,
    },
  };
  const webViewRef = useRef<WebView>(null);
  const preview = useFileDocumentPreviewBridge(webViewRef, {
    fileUri: file.uri,
    revision: String(updatedAt),
    pdfResources: page.pdfResources,
    render: JSON.stringify(renderMessage),
  });

  const handleMessage = ({ nativeEvent }: WebViewMessageEvent) => {
    if (!isDocumentPreviewOrigin(nativeEvent.url)) return;
    let data: unknown;
    try {
      data = JSON.parse(nativeEvent.data);
    } catch {
      return;
    }
    const parsed = PageMessageSchema.safeParse(data);
    if (!parsed.success) {
      logger.warn('Ignored malformed preview message', { entryId });
      return;
    }
    const message = parsed.data;
    switch (message.type) {
      case 'selection': {
        if (!onSelection) return;
        const selection = message.selection;
        if (!selection) {
          onSelection(null);
          return;
        }
        if (
          selection.sourceId !== entryId ||
          selection.revision !== String(updatedAt) ||
          selection.anchor.format === 'pdf'
        )
          return;
        onSelection(selection);
        return;
      }
      case 'ready':
        preview.notifyReady();
        return;
      case 'diagnostic':
        // Oversized or malformed documents are expected outcomes, not app failures.
        logger.warn(message.message, {
          entryId,
          level: message.level,
          code: message.code,
          context: message.context,
          detail: message.detail,
        });
        return;
      case 'error':
        logger.warn('Document preview failed', {
          entryId,
          code: message.code,
          message: message.message,
        });
        onDocumentError(message.code);
        return;
      case 'requestOpen':
        if (message.reason === 'unsupported') onUnsupported();
        else onTooLarge();
        return;
      default:
        preview.handle(message);
    }
  };

  const handleFailure = () => {
    preview.resetReady();
    onFailure();
  };

  return (
    <PreviewWebView
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      // The preview reserves the bottom safe area itself through `--file-preview-bottom-inset`.
      automaticallyAdjustContentInsets={false}
      bounces={false}
      className="flex-1 bg-background"
      containerClassName="flex-1 bg-background"
      contentInsetAdjustmentBehavior="never"
      contentMode="mobile"
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      mixedContentMode="never"
      onContentProcessDidTerminate={() => {
        logger.warn('Document preview process terminated', { code: 'content_process_terminated' });
        handleFailure();
      }}
      onError={({ nativeEvent }) => {
        logger.warn('Document preview page failed', {
          code: 'webview_load_error',
          statusCode: nativeEvent.code,
          description: nativeEvent.description,
        });
        handleFailure();
      }}
      onMessage={handleMessage}
      onOpenWindow={({ nativeEvent }) => {
        if (documentPreviewNavigationAction(nativeEvent.targetUrl) === 'external') {
          void openExternalUrl(nativeEvent.targetUrl);
        }
      }}
      onRenderProcessGone={({ nativeEvent }) => {
        logger.warn('Document preview process terminated', {
          code: nativeEvent.didCrash ? 'render_process_crashed' : 'render_process_terminated',
        });
        handleFailure();
      }}
      onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
        const action = documentPreviewNavigationAction(url, isTopFrame);
        if (action === 'external') void openExternalUrl(url);
        return action === 'allow';
      }}
      originWhitelist={ORIGIN_WHITELIST}
      overScrollMode="never"
      ref={webViewRef}
      renderLoading={() => (
        <View className="absolute inset-0 items-center justify-center bg-background p-6">
          <ContentState.Loading title={t('fileViewer.loading')} />
        </View>
      )}
      // The page frame never scrolls; the preview's own panes scroll and zoom.
      scrollEnabled={false}
      setBuiltInZoomControls={false}
      sharedCookiesEnabled={false}
      source={{ html: page.html, baseUrl: FILE_PREVIEW_BASE_URL }}
      startInLoadingState
      thirdPartyCookiesEnabled={false}
      webviewDebuggingEnabled={__DEV__}
    />
  );
}
