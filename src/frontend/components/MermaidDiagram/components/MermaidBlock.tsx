import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { Button, useToast, Glyph, WebSurface } from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useMermaidRender } from '../hooks/useMermaidRender';
import { createMermaidViewerHandoff } from '../utils/mermaidViewerHandoff';
import { MermaidSvgView } from './MermaidSvgView';

type MermaidBlockProps = {
  source: string;
  /** The fence as an ordinary code block, shown when the diagram cannot be rendered. */
  fallback: ReactElement;
};

/**
 * A complete Mermaid fence inside Markdown. It keeps the code block's frame and 192-point height,
 * so finishing a streamed fence or remounting a scrolled-away message does not move the transcript.
 */
export function MermaidBlock({ source, fallback }: MermaidBlockProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const theme = useProductColorScheme();
  const result = useMermaidRender(source, theme === 'dark');

  if (result?.status === 'failed') return fallback;

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(source);
      toast.show({ label: t('mermaid.copied'), variant: 'success' });
    } catch {
      toast.show({ label: t('mermaid.copyFailed'), variant: 'danger' });
    }
  };
  const open = () => {
    router.push({
      pathname: '/mermaid-diagram',
      params: { handoff: createMermaidViewerHandoff(source) },
    });
  };

  return (
    <WebSurface.DiagramPreview
      title="mermaid"
      accessibilityHint={t('mermaid.openHint')}
      accessibilityLabel={t('mermaid.diagram')}
      loadingLabel={t('mermaid.rendering')}
      onPress={open}
      action={
        <Button
          accessibilityLabel={t('mermaid.copySource')}
          icon={<Glyph icon={CopyIcon} size="inherit" tone="muted" />}
          onPress={() => void copy()}
          size="sm"
          variant="ghost"
        />
      }
    >
      {result ? <MermaidSvgView {...result.view} variant="preview" /> : null}
    </WebSurface.DiagramPreview>
  );
}
