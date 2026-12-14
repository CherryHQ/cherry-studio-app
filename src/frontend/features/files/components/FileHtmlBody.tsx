import { ContentState, WebSurface } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { htmlNavigationAction } from '../utils/htmlNavigation';

// All navigation reaches our policy instead of the wrapper opening unknown schemes.
const ORIGIN_WHITELIST = ['*'];
const MOBILE_VIEWPORT_SCRIPT = `
  if (!document.querySelector('meta[name="viewport"]')) {
    var viewport = document.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    document.head.appendChild(viewport);
  }
  true;
`;

export function FileHtmlBody({ html, onFailure }: { html: string; onFailure: () => void }) {
  const { t } = useTranslation();

  return (
    <WebSurface
      surface="document"
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      contentMode="mobile"
      incognito
      injectedJavaScript={MOBILE_VIEWPORT_SCRIPT}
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
      originWhitelist={ORIGIN_WHITELIST}
      renderLoading={() => (
        <StateRegion placement="cover" spacing="panel">
          <ContentState.Loading title={t('fileViewer.loading')} />
        </StateRegion>
      )}
      sharedCookiesEnabled={false}
      source={{ html }}
      startInLoadingState
      thirdPartyCookiesEnabled={false}
    />
  );
}
