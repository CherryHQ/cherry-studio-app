import { FullscreenContentViewer } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { type ReactElement, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SandboxedHtmlSurface } from './SandboxedHtmlSurface';
import { useFullscreenExportActions } from './useFullscreenExportActions';

const HTML_MARKUP_RE = /<[a-z][\s\S]*>/i;

type HtmlFullscreenModalProps = {
  html: string;
  onClose: () => void;
  onFailure?: () => void;
  open: boolean;
  previewTrigger?: ReactElement;
  title?: string;
};

/** Fullscreen interactive viewer for sandboxed HTML files and on-demand HTML code inspection. */
export function HtmlFullscreenModal({
  html,
  onClose,
  onFailure,
  open,
  previewTrigger,
  title,
}: HtmlFullscreenModalProps) {
  const { t } = useTranslation();
  const shareFallbackText = useMemo(
    () => ({ filename: 'preview.html', mediaType: 'text/html', text: html }),
    [html],
  );
  const viewerProps = useFullscreenExportActions({
    copyPrimaryLabel: t('chat.fullscreen.copyHtml'),
    copyPrimarySuccessLabel: t('chat.fullscreen.copiedHtml'),
    filenameBase: 'html-preview',
    markdownText: html,
    preferTextShare: true,
    shareFallbackText,
  });

  return (
    <FullscreenContentViewer
      {...viewerProps}
      interaction="interactive"
      onClose={onClose}
      open={open}
      previewTrigger={previewTrigger}
      testID="html-fullscreen-viewer"
      title={title ?? t('chat.fullscreen.htmlTitle')}
    >
      <SandboxedHtmlSurface html={html} onFailure={onFailure} />
    </FullscreenContentViewer>
  );
}

/**
 * Keeps settled `html` Markdown fences rendered as standard native code blocks inline (zero
 * inline WebView sandbox in chat bubbles) with a lightweight trigger for fullscreen viewing.
 */
export function HtmlCodeFullscreenBlock({
  fallback,
  source,
}: {
  fallback: ReactElement;
  source: string;
}) {
  const { t } = useTranslation();
  const [isFullscreen, setIsFullscreen] = useState(false);

  if (!HTML_MARKUP_RE.test(source.trim())) return fallback;

  return (
    <>
      {/* Native code blocks own the entire header, including Copy and Wrap on both platforms. */}
      <Inline justify="end">
        <FullscreenContentViewer.Trigger
          accessibilityLabel={t('chat.fullscreen.expandHtml')}
          onPress={() => setIsFullscreen(true)}
          surface="inline"
          testID="html-block-expand"
        />
      </Inline>
      {fallback}
      {isFullscreen ? (
        <HtmlFullscreenModal html={source} onClose={() => setIsFullscreen(false)} open />
      ) : null}
    </>
  );
}
