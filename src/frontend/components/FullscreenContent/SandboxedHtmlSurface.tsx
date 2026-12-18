import { ContentState, WebSurface } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  HTML_MOBILE_VIEWPORT_SCRIPT,
  HTML_ORIGIN_WHITELIST,
  htmlNavigationAction,
} from '@/frontend/utils/htmlNavigation';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

type SandboxedHtmlSurfaceProps = {
  html: string;
  onFailure?: () => void;
};

/**
 * Sandboxed interactive HTML surface shared by chat HTML previews, fullscreen HTML viewers, and
 * the file viewer. Blocks file URLs, disables cookies, and routes top-level http(s) links outside.
 */
export function SandboxedHtmlSurface({ html, onFailure }: SandboxedHtmlSurfaceProps) {
  const { t } = useTranslation();
  const source = useMemo(() => ({ html }), [html]);

  return (
    <WebSurface
      surface="document"
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      contentMode="mobile"
      incognito
      injectedJavaScript={HTML_MOBILE_VIEWPORT_SCRIPT}
      javaScriptCanOpenWindowsAutomatically={false}
      onContentProcessDidTerminate={onFailure}
      onError={onFailure}
      onOpenWindow={({ nativeEvent }) => {
        if (htmlNavigationAction(nativeEvent.targetUrl) === 'external') {
          void openExternalUrl(nativeEvent.targetUrl);
        }
      }}
      onRenderProcessGone={onFailure}
      onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
        const action = htmlNavigationAction(url, isTopFrame);
        if (action === 'external') void openExternalUrl(url);
        return action === 'allow';
      }}
      originWhitelist={HTML_ORIGIN_WHITELIST}
      renderLoading={() => (
        <StateRegion placement="cover" spacing="panel">
          <ContentState.Loading title={t('fileViewer.loading')} />
        </StateRegion>
      )}
      sharedCookiesEnabled={false}
      source={source}
      startInLoadingState
      thirdPartyCookiesEnabled={false}
    />
  );
}
