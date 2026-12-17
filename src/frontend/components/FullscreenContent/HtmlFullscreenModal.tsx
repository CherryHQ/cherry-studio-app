import { FullscreenContentViewer } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { SandboxedHtmlSurface } from './SandboxedHtmlSurface';
import { useFullscreenExportActions } from './useFullscreenExportActions';

type HtmlFullscreenModalProps = {
  html: string;
  onClose: () => void;
  open: boolean;
  title?: string;
};

/**
 * Fullscreen interactive viewer for sandboxed HTML documents and chat HTML blocks.
 * Gives full touch/scroll ownership to the WebSurface while offering landscape rotation,
 * Copy HTML, Save image, and Share (.html).
 */
export function HtmlFullscreenModal({ html, onClose, open, title }: HtmlFullscreenModalProps) {
  const { t } = useTranslation();
  const shareFallbackText = useMemo(
    () => ({
      filename: 'preview.html',
      mediaType: 'text/html',
      text: html,
    }),
    [html],
  );

  const exportActions = useFullscreenExportActions({
    copyPrimaryLabel: t('chat.fullscreen.copyHtml'),
    copyPrimarySuccessLabel: t('chat.fullscreen.copiedHtml'),
    filenameBase: 'html-preview',
    markdownText: html,
    preferTextShare: true,
    shareFallbackText,
  });

  return (
    <FullscreenContentViewer
      captureRef={exportActions.stageRef}
      interaction="interactive"
      isSavingImage={exportActions.isSavingImage}
      isSharing={exportActions.isSharing}
      labels={exportActions.labels}
      onClose={onClose}
      onCopyMarkdown={exportActions.onCopyMarkdown}
      onSaveImage={exportActions.onSaveImage}
      onShare={exportActions.onShare}
      open={open}
      testID="html-fullscreen-viewer"
      title={title ?? t('chat.fullscreen.htmlTitle')}
    >
      <SandboxedHtmlSurface html={html} />
    </FullscreenContentViewer>
  );
}
