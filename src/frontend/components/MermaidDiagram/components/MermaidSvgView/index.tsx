import { WebSurface } from '@cherrystudio/ui/components';
import { useMemo } from 'react';

import { createMermaidDocument, type MermaidDocumentVariant } from '../../utils/mermaidDocument';
import type { MermaidRenderResult } from '../../utils/mermaidRenderer';

const ORIGIN_WHITELIST = ['about:blank'];

type MermaidSvgViewProps = {
  diagram: Extract<MermaidRenderResult, { status: 'rendered' }>;
  variant: MermaidDocumentVariant;
  attempt: number;
  onFailure(): void;
};

/** Displays rendered SVG in a script-free WebView. */
export function MermaidSvgView({ diagram, variant, attempt, onFailure }: MermaidSvgViewProps) {
  const source = useMemo(
    () => ({ html: createMermaidDocument(diagram, variant) }),
    [diagram, variant],
  );

  return (
    <WebSurface
      key={attempt}
      surface="transparent"
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      incognito
      javaScriptEnabled={false}
      onContentProcessDidTerminate={onFailure}
      onError={onFailure}
      onRenderProcessGone={onFailure}
      onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'}
      originWhitelist={ORIGIN_WHITELIST}
      sharedCookiesEnabled={false}
      source={source}
      thirdPartyCookiesEnabled={false}
    />
  );
}
