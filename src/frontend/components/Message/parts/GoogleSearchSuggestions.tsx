import { BackgroundPressExclusion, ContextMenuExclusion } from '@cherrystudio/ui/components';
import { WebView } from 'react-native-webview';
import { useUniwind } from 'uniwind';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

const ORIGINS = ['*'];
const SUGGESTIONS_HEIGHT = 58;

/** Preserve Google's supplied search presentation in an isolated, script-free surface. */
export function GoogleSearchSuggestions({ html }: { html: string }) {
  const { theme } = useUniwind();
  const colorScheme = theme === 'dark' ? 'dark' : 'light';
  const openLink = (url: string) => {
    if (/^https?:\/\//i.test(url)) void openExternalUrl(url);
  };
  return (
    <ContextMenuExclusion>
      <BackgroundPressExclusion>
        <WebView
          containerStyle={{ flex: 0, height: SUGGESTIONS_HEIGHT, backgroundColor: 'transparent' }}
          style={{ height: SUGGESTIONS_HEIGHT, backgroundColor: 'transparent' }}
          source={{
            html: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="${colorScheme}"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https://www.gstatic.com; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}body{padding:2px 1px;box-sizing:border-box}</style></head><body>${html}</body></html>`,
          }}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          textZoom={100}
          originWhitelist={ORIGINS}
          javaScriptEnabled={false}
          javaScriptCanOpenWindowsAutomatically={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          incognito
          onOpenWindow={({ nativeEvent }) => openLink(nativeEvent.targetUrl)}
          onShouldStartLoadWithRequest={({ url }) => {
            if (url === 'about:blank') return true;
            openLink(url);
            return false;
          }}
        />
      </BackgroundPressExclusion>
    </ContextMenuExclusion>
  );
}
