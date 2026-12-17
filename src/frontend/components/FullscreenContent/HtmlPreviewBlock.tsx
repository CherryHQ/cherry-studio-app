import { FullscreenContentViewer } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { type ReactElement, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { HtmlFullscreenModal } from './HtmlFullscreenModal';

const HTML_MARKUP_RE = /<[a-z][\s\S]*>/i;

type HtmlPreviewBlockProps = {
  fallback: ReactElement;
  source: string;
};

/**
 * Lightweight fullscreen trigger above settled `html` Markdown code fences in chat messages.
 * Keeps standard code-block rendering inline with zero WebView sandbox mounted in the chat
 * transcript; the sandboxed interactive viewer mounts only on explicit fullscreen open.
 */
export function HtmlPreviewBlock({ fallback, source }: HtmlPreviewBlockProps) {
  const { t } = useTranslation();
  const [isFullscreen, setIsFullscreen] = useState(false);

  if (!HTML_MARKUP_RE.test(source.trim())) {
    return fallback;
  }

  return (
    <ContentStack gap="tight">
      <Inline align="center" justify="end">
        <FullscreenContentViewer.Trigger
          accessibilityLabel={t('chat.fullscreen.expandHtml')}
          onPress={() => setIsFullscreen(true)}
          testID="html-block-expand"
        />
      </Inline>
      {fallback}
      {isFullscreen ? (
        <HtmlFullscreenModal html={source} onClose={() => setIsFullscreen(false)} open />
      ) : null}
    </ContentStack>
  );
}
