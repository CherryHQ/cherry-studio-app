import { BackgroundPressExclusion, WebSurface } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

const ORIGINS = ['*'];

/** Preserve Google's supplied search presentation in an isolated, script-free surface. */
export function GoogleSearchSuggestions({ html }: { html: string }) {
  return <SuggestionStrip key={html} html={html} />;
}

function SuggestionStrip({ html }: { html: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const hide = () => setFailed(true);
  const openLink = (url: string) => {
    if (/^https?:\/\//i.test(url)) void openExternalUrl(url);
  };
  return (
    <BackgroundPressExclusion>
      <WebSurface.Fragment
        html={html}
        contentSecurityPolicy="default-src 'none'; style-src 'unsafe-inline'; img-src data: https://www.gstatic.com; base-uri 'none'; form-action 'none'"
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        originWhitelist={ORIGINS}
        javaScriptEnabled={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        incognito
        onContentProcessDidTerminate={hide}
        onError={hide}
        onRenderProcessGone={hide}
        onOpenWindow={({ nativeEvent }) => openLink(nativeEvent.targetUrl)}
        onShouldStartLoadWithRequest={({ url }) => {
          if (url === 'about:blank') return true;
          openLink(url);
          return false;
        }}
      />
    </BackgroundPressExclusion>
  );
}
