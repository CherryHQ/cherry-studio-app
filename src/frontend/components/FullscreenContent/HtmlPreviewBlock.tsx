import CodeIcon from '@cherrystudio/app-icons/icons/code';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import {
  Button,
  FullscreenContentViewer,
  Glyph,
  useToast,
  WebSurface,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { type ReactElement, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { HtmlFullscreenModal } from './HtmlFullscreenModal';
import { SandboxedHtmlSurface } from './SandboxedHtmlSurface';

const HTML_MARKUP_RE = /<[a-z][\s\S]*>/i;

type HtmlPreviewBlockProps = {
  fallback: ReactElement;
  source: string;
};

/**
 * Interactive preview card for settled `html` Markdown code fences in chat messages.
 * Keeps a compact preview height inline, allows toggling raw source, and opens a fullscreen
 * interactive viewer on tap or via its expand trigger.
 */
export function HtmlPreviewBlock({ fallback, source }: HtmlPreviewBlockProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [showCode, setShowCode] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  if (hasFailed || !HTML_MARKUP_RE.test(source.trim())) {
    return fallback;
  }

  const copySource = async () => {
    try {
      const copied = await Clipboard.setStringAsync(source);
      if (copied === false) throw new Error('Clipboard write failed');
      toast.show({ label: t('chat.fullscreen.copiedHtml'), variant: 'success' });
    } catch {
      toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
    }
  };

  if (showCode) {
    return (
      <ContentStack gap="tight">
        <Inline align="center" gap="tight" justify="end">
          <Button
            accessibilityLabel={t('chat.fullscreen.htmlShowPreview')}
            icon={<Glyph icon={EyeIcon} size="inherit" tone="muted" />}
            onPress={() => setShowCode(false)}
            size="sm"
            testID="html-block-show-preview"
            variant="ghost"
          />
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

  return (
    <>
      <WebSurface.DiagramPreview
        accessibilityHint={t('chat.fullscreen.expandHtml')}
        accessibilityLabel={t('chat.fullscreen.htmlTitle')}
        action={
          <Inline align="center" gap="tight">
            <Button
              accessibilityLabel={t('chat.fullscreen.htmlShowCode')}
              icon={<Glyph icon={CodeIcon} size="inherit" tone="muted" />}
              onPress={() => setShowCode(true)}
              size="sm"
              testID="html-block-show-code"
              variant="ghost"
            />
            <Button
              accessibilityLabel={t('chat.fullscreen.copyHtml')}
              icon={<Glyph icon={CopyIcon} size="inherit" tone="muted" />}
              onPress={() => void copySource()}
              size="sm"
              testID="html-block-copy"
              variant="ghost"
            />
            <FullscreenContentViewer.Trigger
              accessibilityLabel={t('chat.fullscreen.expandHtml')}
              onPress={() => setIsFullscreen(true)}
              testID="html-block-expand"
            />
          </Inline>
        }
        loadingLabel={t('fileViewer.loading')}
        onPress={() => setIsFullscreen(true)}
        title="html"
      >
        <SandboxedHtmlSurface html={source} onFailure={() => setHasFailed(true)} />
      </WebSurface.DiagramPreview>
      {isFullscreen ? (
        <HtmlFullscreenModal html={source} onClose={() => setIsFullscreen(false)} open />
      ) : null}
    </>
  );
}
